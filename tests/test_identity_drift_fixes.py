"""Regressions from 2026-12-14.

- VIS-2026-1388: her entry photo was replaced three times by strangers the edge had mislabelled as her
  (_may_replace_entry_photo).
- VIS-2026-1413 / 1408: two men in black scored as one person registered twice, so the exit went to the
  lower scorer (_duplicate_record_pair visit-time check); the other man's re-entry then matched that
  flagged exit photo (_exit_photo_trusted).

Vision models are stubbed; runs in a temp directory (no files in static/uploads).
"""
import json
from datetime import datetime, timedelta, timezone

import cv2
import numpy as np
import pytest

from app.db.models.person_identity import PersonIdentity
from app.services.visitor_service import VisitorService


def _photo(name, idx):
    cv2.imwrite(name, np.full((200, 100, 3), idx * 10, dtype=np.uint8))
    return f"/{name}"


def _rec(db, person_id, idx, created_min_ago, notes=None, departed=False, visit_log=None):
    now = datetime.now(timezone.utc)
    rec = PersonIdentity(
        person_id=person_id, notes=notes or f"Appearance: Test | Tracker #{idx}",
        avatar_url=_photo(f"entry_{idx}.jpg", idx),
        created_at=now - timedelta(minutes=created_min_ago), last_seen_at=now - timedelta(minutes=5),
        exit_time="12:20 PM" if departed else None,
        visit_log=json.dumps(visit_log) if visit_log else None,
    )
    db.add(rec)
    db.commit()
    return rec


@pytest.fixture
def svc(db_session, monkeypatch, tmp_path):
    """verify_appearance returns scores[idx of crop2] for the query crop (grey 128), pair_scores otherwise."""
    monkeypatch.chdir(tmp_path)
    service = VisitorService(db_session)
    be = service.body_embedder
    monkeypatch.setattr(be, "extract_embedding", lambda img: np.ones(512, dtype=np.float32))
    scores, pair_scores = {}, {}
    idx = lambda img: int(round(float(img[0, 0, 0]) / 10.0))

    def fake_verify(crop1=None, crop2=None, emb1=None, emb2=None, extra_crops1=None):
        be.last_veto = None
        if crop1 is not None and int(crop1[0, 0, 0]) != 128:
            return pair_scores.get(tuple(sorted((idx(crop1), idx(crop2)))), (0.50, 0.50, 0.45, False))
        return scores.get(idx(crop2), (0.50, 0.50, 0.45, False))

    monkeypatch.setattr(be, "verify_appearance", fake_verify)
    service._scores, service._pair_scores = scores, pair_scores
    return service


# --- entry photo stays fixed --------------------------------------------------------------------------

def test_entry_photo_refinable_only_by_registration_tracker_early(db_session, svc):
    rec = _rec(db_session, "V-1", 1, created_min_ago=0)
    assert svc._may_replace_entry_photo(rec, "1") is True
    assert svc._may_replace_entry_photo(rec, "999") is False  # another track mislabelled as this visitor
    assert svc._may_replace_entry_photo(rec, None) is False   # SLA / zone snapshot without a tracker


def test_entry_photo_fixed_after_refine_window(db_session, svc):
    rec = _rec(db_session, "V-1", 1, created_min_ago=5)
    assert svc._may_replace_entry_photo(rec, "1") is False


def test_entry_photo_fixed_after_reentry(db_session, svc):
    now = datetime.now(timezone.utc)
    rec = _rec(db_session, "V-1", 1, created_min_ago=0, visit_log=[
        {"in": now.isoformat(), "out": now.isoformat()}, {"in": now.isoformat(), "out": None}])
    assert svc._may_replace_entry_photo(rec, "1") is False


def test_missing_entry_photo_can_be_filled(db_session, svc):
    rec = _rec(db_session, "V-1", 1, created_min_ago=30)
    rec.avatar_url = None
    assert svc._may_replace_entry_photo(rec, "999") is True


def test_refined_entry_photo_updates_first_visit_log_photo(db_session, svc):
    rec = _rec(db_session, "V-1", 1, created_min_ago=0)
    old = rec.avatar_url
    svc._set_segment_image(rec, "in_img", old, 0)

    new = svc._replace_entry_photo(rec, np.full((200, 100, 3), 50, dtype=np.uint8))

    assert new and rec.avatar_url == new
    assert svc._load_visit_log(rec)[0]["in_img"] == new


# --- duplicate pair must fit the visit times ----------------------------------------------------------

def _crops(*recs):
    return {r.person_id: cv2.imread(r.avatar_url.lstrip("/")) for r in recs}


def test_duplicate_pair_rejected_when_older_reentered_after_newer_was_created(db_session, svc):
    now = datetime.now(timezone.utc)
    older = _rec(db_session, "V-1408", 1, created_min_ago=90, visit_log=[
        {"in": (now - timedelta(minutes=90)).isoformat(), "out": (now - timedelta(minutes=85)).isoformat()},
        {"in": (now - timedelta(minutes=20)).isoformat(), "out": None},  # re-entered after V-1413 existed
    ])
    newer = _rec(db_session, "V-1413", 2, created_min_ago=60)
    svc._pair_scores[(1, 2)] = (0.90, 0.90, 0.90, True)

    assert svc._duplicate_record_pair(newer, older, _crops(older, newer)) is None


def test_duplicate_pair_kept_when_older_went_silent(db_session, svc):
    older = _rec(db_session, "V-1041", 1, created_min_ago=90)  # exit missed, never seen as itself again
    newer = _rec(db_session, "V-1050", 2, created_min_ago=60)
    svc._pair_scores[(1, 2)] = (0.90, 0.90, 0.90, True)

    got = svc._duplicate_record_pair(older, newer, _crops(older, newer))

    assert got is not None and got[0].person_id == "V-1050" and got[1].person_id == "V-1041"


# --- re-entry ignores flagged exit photos -------------------------------------------------------------

def _departed_with_exit(db, notes):
    now = datetime.now(timezone.utc)
    rec = _rec(db, "V-A", 1, created_min_ago=60, notes=notes, departed=True, visit_log=[
        {"in": (now - timedelta(minutes=60)).isoformat(), "out": (now - timedelta(minutes=30)).isoformat()}])
    rec.exit_avatar_url = _photo("exit_3.jpg", 3)
    db.commit()


def _match(service):
    return service._match_departed_by_body(np.full((200, 100, 3), 128, dtype=np.uint8), datetime.now(timezone.utc))


def test_reentry_does_not_match_a_flagged_exit_photo(db_session, svc):
    _departed_with_exit(db_session, "Appearance: Test | Tracker #1 | Exit Match: 90.8% (Re-ID: 88%, Cloth: 96%) "
                                    "| Needs Review: possible duplicate of V-B, please merge")
    svc._scores.update({3: (0.88, 0.90, 0.89, True)})  # only the exit photo matches

    assert _match(svc) is None


def test_reentry_still_matches_a_clean_exit_photo(db_session, svc):
    _departed_with_exit(db_session, "Appearance: Test | Tracker #1 | Exit Match: 90.8% (Re-ID: 88%, Cloth: 96%)")
    svc._scores.update({3: (0.88, 0.90, 0.89, True)})

    got = _match(svc)

    assert got is not None and got[0].person_id == "V-A"


def test_reentry_matches_a_staff_confirmed_exit_photo(db_session, svc):
    _departed_with_exit(db_session, "Appearance: Test | Tracker #1 | Exit Match: 70.0% (Re-ID: 80%, Cloth: 60%, "
                                    "Only Candidate) | Needs Review: x | Exit confirmed by staff")
    svc._scores.update({3: (0.88, 0.90, 0.89, True)})

    assert _match(svc) is not None
