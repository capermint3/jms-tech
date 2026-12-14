"""Daily entry/exit accuracy report, built from what staff answered on the dashboard.

Read-only on the database. It combines:
  - person_identities   entries (new visitors + re-entries) and exits (with / without an exit photo)
  - unmatched_exits     exit photos that matched nobody
  - logs/exit_review_labels.jsonl   staff answers to "Same person?" (Yes = same, No = different / undo)
  - logs/accuracy/manual_issues.jsonl   problems you record yourself (missed exit, duplicate, ...)

Usage (from the project root):
  .venv\\Scripts\\python.exe scripts/exit_accuracy_report.py                    # today
  .venv\\Scripts\\python.exe scripts/exit_accuracy_report.py --date 2026-12-14
  .venv\\Scripts\\python.exe scripts/exit_accuracy_report.py --days 7          # last 7 days + trend

  # Record a problem the dashboard cannot capture (counts as an error in the report):
  .venv\\Scripts\\python.exe scripts/exit_accuracy_report.py add VIS-2026-1398 missed_exit --note "left ~11:30, no exit"
  .venv\\Scripts\\python.exe scripts/exit_accuracy_report.py add VIS-2026-1404 duplicate --note "same as VIS-2026-1386"
  .venv\\Scripts\\python.exe scripts/exit_accuracy_report.py remove VIS-2026-1398 missed_exit   # undo a wrong entry

Outputs (logs/accuracy/):
  visits_<date>.csv   one row per visit (entry, exit, how it matched, staff answer, issues, photo files)
  history.csv         one row per day, so you can see the error rate go down over time
"""
import argparse
import csv
import json
import os
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Optional

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, ROOT)
os.chdir(ROOT)

from app.db.models.person_identity import PersonIdentity  # noqa: E402
from app.db.models.unmatched_exit import UnmatchedExit  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
# Same rules the dashboard uses for Confirmed / Likely / Best guess (getExitVerdict).
from app.services.exit_recheck_service import exit_level  # noqa: E402
from app.services.visitor_service import IST, latest_exit_match_pct, to_ist  # noqa: E402

LABELS_FILE = os.path.join("logs", "exit_review_labels.jsonl")
OUT_DIR = os.path.join("logs", "accuracy")
ISSUES_FILE = os.path.join(OUT_DIR, "manual_issues.jsonl")
HISTORY_FILE = os.path.join(OUT_DIR, "history.csv")

ISSUE_TYPES = {
    "missed_exit": "person left but no exit was recorded",
    "wrong_exit": "exit photo is someone else (if not already answered No on the dashboard)",
    "wrong_reentry": "a different person was matched as this visitor's re-entry",
    "duplicate": "same person got two visitor IDs (note which one)",
    "missed_entry": "person entered but no visitor was created",
    "false_entry": "visitor created for nobody / staff / a passer-by",
    "other": "anything else",
}
LEVEL_NAMES = {"confirmed": "Confirmed", "likely": "Likely", "guess": "Best guess"}


# ------------------------------------------------------------------------------------------------
# Inputs
# ------------------------------------------------------------------------------------------------
def read_jsonl(path: str) -> List[dict]:
    if not os.path.isfile(path):
        return []
    rows = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    rows.append(json.loads(line))
                except json.JSONDecodeError:
                    pass
    return rows


def base(url: Optional[str]) -> Optional[str]:
    return os.path.basename((url or "").split("?")[0]) or None


def parse_dt(value) -> Optional[datetime]:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value)).astimezone(IST)
    except ValueError:
        return None


def shown_level(notes: Optional[str]) -> Optional[str]:
    """How the latest exit was shown BEFORE staff answered (staff confirmation hides the original level).

    Approximate: confirming also removes the Needs Review flag, so a flagged face match reads as Confirmed.
    """
    if not notes or "Exit Match:" not in notes:
        return None
    return exit_level(notes.replace("Exit confirmed by staff", ""))


def visits_of(rec: PersonIdentity) -> List[dict]:
    """The visitor's visits: visit_log segments, or one visit built from the record itself."""
    segs = []
    if rec.visit_log:
        try:
            segs = json.loads(rec.visit_log) or []
        except (TypeError, ValueError):
            segs = []
    if not segs:
        segs = [{
            "in": rec.created_at.isoformat() if rec.created_at else None,
            "out": rec.exit_time,  # display string; only its presence matters here
            "out_img": rec.exit_avatar_url,
            "in_img": rec.avatar_url,
        }]
    return segs


# ------------------------------------------------------------------------------------------------
# Report
# ------------------------------------------------------------------------------------------------
def day_bounds(d: date):
    start = datetime(d.year, d.month, d.day, tzinfo=IST)
    return start, start + timedelta(days=1)


def build_day(db, d: date, labels: List[dict], issues: List[dict]) -> dict:
    start, end = day_bounds(d)
    # created_at is stored aware on PostgreSQL; one hour of slack covers naive timestamps, exact check below.
    recs = (
        db.query(PersonIdentity)
        .filter(PersonIdentity.created_at >= (start - timedelta(hours=6)).astimezone(timezone.utc),
                PersonIdentity.created_at < (end + timedelta(hours=6)).astimezone(timezone.utc))
        .all()
    )
    recs = [r for r in recs if to_ist(r.created_at) and start <= to_ist(r.created_at) < end]
    recs.sort(key=lambda r: to_ist(r.created_at))
    unmatched = [
        u for u in db.query(UnmatchedExit).filter(
            UnmatchedExit.exit_at >= start.astimezone(timezone.utc),
            UnmatchedExit.exit_at < end.astimezone(timezone.utc)).all()
    ]

    by_exit_file = {l.get("exit"): l for l in labels if l.get("exit")}
    labels_by_pid = defaultdict(list)  # only labels without an exit file name (older log format)
    for l in labels:
        if not l.get("exit"):
            labels_by_pid[l.get("person_id")].append(l)
    pids = {r.person_id for r in recs}
    day_issues = [i for i in issues if i.get("person_id") in pids or (
        i.get("person_id") not in pids and i.get("date") == d.isoformat())]
    issues_by_pid = defaultdict(list)
    for i in day_issues:
        issues_by_pid[i["person_id"]].append(i["issue"])

    rows = []
    c = Counter()
    for rec in recs:
        segs = visits_of(rec)
        level = shown_level(rec.notes)
        pct = latest_exit_match_pct(rec.notes)
        notes = rec.notes or ""
        latest_part = notes[notes.rfind("Exit Match:"):] if "Exit Match:" in notes else ""
        for n, seg in enumerate(segs):
            is_last = n == len(segs) - 1
            out_img = base(seg.get("out_img"))
            has_out = bool(seg.get("out"))
            if not has_out:
                exit_kind = "no exit (still open)"
            elif out_img:
                exit_kind = "exit matched"
            else:
                exit_kind = "closed without exit photo"
            label = by_exit_file.get(out_img) if out_img else None
            if label is None and is_last and has_out and labels_by_pid.get(rec.person_id):
                label = labels_by_pid[rec.person_id][-1]  # older labels may predate the exit file name
            answer = {"same": "Yes", "different": "No"}.get((label or {}).get("verdict"), "")
            seg_level = (level if is_last else None) if exit_kind == "exit matched" else None
            pending = bool(is_last and exit_kind == "exit matched" and not answer and "Needs Review" in latest_part)
            row = {
                "date": d.isoformat(),
                "person_id": rec.person_id,
                "visit_no": n + 1,
                "entry": "re-entry" if n else "new visitor",
                "entry_time": (parse_dt(seg.get("in")) or to_ist(rec.created_at)).strftime("%H:%M:%S")
                if (seg.get("in") or rec.created_at) else "",
                "exit_time": (rec.exit_time or "") if is_last else (parse_dt(seg.get("out")).strftime("%H:%M:%S")
                                                                    if parse_dt(seg.get("out")) else ""),
                "exit_kind": exit_kind,
                "exit_shown_as": LEVEL_NAMES.get(seg_level, ""),
                "exit_match_pct": pct if (is_last and exit_kind == "exit matched") else "",
                "needs_review_pending": "yes" if pending else "",
                "staff_answer": answer,
                "issues": ";".join(issues_by_pid.get(rec.person_id, [])) if n == 0 else "",
                "entry_photo": base(seg.get("in_img")) or (base(rec.avatar_url) if n == 0 else ""),
                "exit_photo": out_img or "",
            }
            rows.append(row)
            c["entries"] += 1
            c["new_visitors" if n == 0 else "re_entries"] += 1
            c[exit_kind] += 1
            if seg_level:
                c["shown_" + seg_level] += 1
            if answer == "Yes":
                c["answered_yes"] += 1
            elif answer == "No":
                c["answered_no"] += 1
            if pending:
                c["pending_review"] += 1
            if exit_kind == "exit matched" and not answer and seg_level == "confirmed":
                c["auto_confirmed_unreviewed"] += 1

    # "No" answers whose exit was undone: the visit no longer shows that exit photo, count them from the log.
    shown_no = {r["exit_photo"] for r in rows if r["staff_answer"] == "No"}
    undone = [l for l in labels if l.get("verdict") == "different" and l.get("person_id") in pids
              and l.get("exit") not in shown_no]
    c["answered_no"] += len(undone)

    issue_counts = Counter(i["issue"] for i in day_issues)
    answered = c["answered_yes"] + c["answered_no"]
    # A wrong exit staff already answered No to must not also be recorded as wrong_exit (see ISSUE_TYPES).
    known_errors = c["answered_no"] + sum(issue_counts.values())
    summary = {
        "date": d.isoformat(),
        "entries": c["entries"],
        "new_visitors": c["new_visitors"],
        "re_entries": c["re_entries"],
        "exits_matched": c["exit matched"],
        "closed_without_exit_photo": c["closed without exit photo"],
        "still_open_no_exit": c["no exit (still open)"],
        "unmatched_exit_photos": len(unmatched),
        "shown_confirmed": c["shown_confirmed"],
        "shown_likely": c["shown_likely"],
        "shown_best_guess": c["shown_guess"],
        "staff_answered": answered,
        "answered_yes": c["answered_yes"],
        "answered_no": c["answered_no"],
        "pending_review": c["pending_review"],
        "confirmed_not_reviewed": c["auto_confirmed_unreviewed"],
        "reviewed_exit_accuracy_pct": round(100.0 * c["answered_yes"] / answered, 1) if answered else "",
        "manual_issues": sum(issue_counts.values()),
        **{f"issue_{k}": issue_counts.get(k, 0) for k in ISSUE_TYPES},
        "known_errors": known_errors,
        "known_error_rate_pct": round(100.0 * known_errors / c["entries"], 1) if c["entries"] else "",
    }
    return {"summary": summary, "rows": rows, "undone": undone, "issues": day_issues, "unmatched": unmatched}


def write_csv(path: str, rows: List[dict]) -> None:
    if not rows:
        return
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)


def update_history(summaries: List[dict]) -> List[dict]:
    hist: Dict[str, dict] = {}
    if os.path.isfile(HISTORY_FILE):
        with open(HISTORY_FILE, newline="", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                hist[r["date"]] = r
    for s in summaries:
        hist[s["date"]] = s
    ordered = [hist[k] for k in sorted(hist)]
    keys = list(summaries[0].keys())
    with open(HISTORY_FILE, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=keys, extrasaction="ignore")
        w.writeheader()
        for r in ordered:
            w.writerow({k: r.get(k, "") for k in keys})
    return ordered


def print_day(res: dict) -> None:
    s = res["summary"]
    print(f"\n=== {s['date']} ===")
    print(f"Entries: {s['entries']}  (new visitors {s['new_visitors']}, re-entries {s['re_entries']})")
    print(f"Exits:   matched {s['exits_matched']} | closed without exit photo {s['closed_without_exit_photo']}"
          f" | no exit yet {s['still_open_no_exit']} | unmatched exit photos {s['unmatched_exit_photos']}")
    print(f"Latest exit per visitor shown as: Confirmed {s['shown_confirmed']} | Likely {s['shown_likely']}"
          f" | Best guess {s['shown_best_guess']}")
    acc = f"{s['reviewed_exit_accuracy_pct']}%" if s["reviewed_exit_accuracy_pct"] != "" else "n/a"
    print(f"'Same person?' answered: {s['staff_answered']}  (Yes {s['answered_yes']}, No {s['answered_no']})"
          f"  -> accuracy of reviewed exits {acc}")
    print(f"Still waiting for an answer: {s['pending_review']} | Confirmed automatically, never reviewed:"
          f" {s['confirmed_not_reviewed']}")
    if s["manual_issues"]:
        parts = ", ".join(f"{k} {s['issue_' + k]}" for k in ISSUE_TYPES if s["issue_" + k])
        print(f"Issues you recorded: {s['manual_issues']}  ({parts})")
    rate = f"{s['known_error_rate_pct']}%" if s["known_error_rate_pct"] != "" else "n/a"
    print(f"Known errors: {s['known_errors']} of {s['entries']} entries = {rate}"
          " (lower bound: unreviewed exits may hide more)")

    wrong = [r for r in res["rows"] if r["staff_answer"] == "No"]
    if wrong or res["undone"] or res["issues"]:
        print("Wrong matches / issues:")
        for r in wrong:
            pct = f" ({r['exit_match_pct']}%)" if r["exit_match_pct"] != "" else ""
            print(f"  {r['person_id']} visit {r['visit_no']}: staff said No to exit {r['exit_time']}{pct}"
                  f"  entry={r['entry_photo']}  exit={r['exit_photo']}")
        for l in res["undone"]:
            print(f"  {l['person_id']}: exit undone by staff at {l['ts'][11:16]} ({l.get('exit_match_pct')}%)"
                  f"  entry={l.get('entry')}  exit={l.get('exit')} (exit photo deleted on undo)")
        for i in res["issues"]:
            print(f"  {i['person_id']}: {i['issue']}" + (f" - {i['note']}" if i.get("note") else ""))


def cmd_report(args) -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    today = datetime.now(IST).date()
    if args.date:
        days = [date.fromisoformat(args.date)]
    else:
        days = [today - timedelta(days=i) for i in range(args.days - 1, -1, -1)]
    labels = read_jsonl(LABELS_FILE)
    issues = read_jsonl(ISSUES_FILE)
    summaries = []
    db = SessionLocal()
    try:
        for d in days:
            res = build_day(db, d, labels, issues)
            if not res["rows"]:
                print(f"\n=== {d.isoformat()} ===\nNo visitors.")
                continue
            write_csv(os.path.join(OUT_DIR, f"visits_{d.isoformat()}.csv"), res["rows"])
            print_day(res)
            summaries.append(res["summary"])
    finally:
        db.close()
    if not summaries:
        return
    hist = update_history(summaries)
    if len(hist) > 1:
        print("\nTrend (logs/accuracy/history.csv):")
        print(f"  {'date':10s} {'entries':>7s} {'answered':>8s} {'No':>4s} {'issues':>6s} {'reviewed acc':>12s}"
              f" {'error rate':>10s}")
        for r in hist[-14:]:
            acc = f"{r['reviewed_exit_accuracy_pct']}%" if str(r["reviewed_exit_accuracy_pct"]) else "-"
            err = f"{r['known_error_rate_pct']}%" if str(r["known_error_rate_pct"]) else "-"
            print(f"  {r['date']:10s} {r['entries']:>7} {r['staff_answered']:>8} {r['answered_no']:>4}"
                  f" {r['manual_issues']:>6} {acc:>12s} {err:>10s}")
    print(f"\nPer-visit details: {os.path.join(OUT_DIR, 'visits_<date>.csv')}")


def cmd_add(args) -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    db = SessionLocal()
    try:
        rec = db.query(PersonIdentity).filter(PersonIdentity.person_id == args.person_id).first()
    finally:
        db.close()
    if rec is None and not args.date:
        sys.exit(f"{args.person_id} not found in the database; pass --date YYYY-MM-DD to record it anyway.")
    day = args.date or to_ist(rec.created_at).date().isoformat()
    event = {"ts": datetime.now(IST).isoformat(timespec="seconds"), "date": day,
             "person_id": args.person_id, "issue": args.issue, "note": args.note or ""}
    with open(ISSUES_FILE, "a", encoding="utf-8") as f:
        f.write(json.dumps(event) + "\n")
    print(f"Recorded {args.issue} for {args.person_id} ({day}).")


def cmd_remove(args) -> None:
    issues = read_jsonl(ISSUES_FILE)
    keep, removed = [], 0
    for i in reversed(issues):  # remove the most recent matching entry only
        if not removed and i.get("person_id") == args.person_id and i.get("issue") == args.issue:
            removed = 1
            continue
        keep.append(i)
    if not removed:
        sys.exit(f"No {args.issue} issue recorded for {args.person_id}.")
    with open(ISSUES_FILE, "w", encoding="utf-8") as f:
        for i in reversed(keep):
            f.write(json.dumps(i) + "\n")
    print(f"Removed {args.issue} for {args.person_id}.")


def main() -> None:
    p = argparse.ArgumentParser(description="Entry/exit accuracy report from staff answers.")
    sub = p.add_subparsers(dest="cmd")
    p.add_argument("--date", help="report one day, YYYY-MM-DD (default: today)")
    p.add_argument("--days", type=int, default=1, help="report the last N days (default 1)")
    a = sub.add_parser("add", help="record a problem the dashboard cannot capture")
    a.add_argument("person_id")
    a.add_argument("issue", choices=sorted(ISSUE_TYPES), help="; ".join(f"{k}: {v}" for k, v in ISSUE_TYPES.items()))
    a.add_argument("--note", default="")
    a.add_argument("--date", help="day it happened, if the visitor ID is not in the database")
    r = sub.add_parser("remove", help="remove the latest recorded issue of this type for a visitor")
    r.add_argument("person_id")
    r.add_argument("issue", choices=sorted(ISSUE_TYPES))
    args = p.parse_args()
    if args.cmd == "add":
        cmd_add(args)
    elif args.cmd == "remove":
        cmd_remove(args)
    else:
        cmd_report(args)


if __name__ == "__main__":
    main()
