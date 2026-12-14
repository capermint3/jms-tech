"""Regressions from 2026-12-14 15:15 (VIS-2026-1472 / 1474 / 1475, one man on the phone at the door).

- Same-track re-entry: he left on tracker #39 and walked straight back in on #39. His face was covered and
  his entry photo was a waist-up close-up, so face and body Re-ID missed and he became VIS-2026-1474. An
  entry the edge flags as the same unbroken track that just crossed out now resumes that exit's visitor.
- Full-body entry photo: the edge kept the sharpest-face frame, a close-up cut at the waist; full-body
  framing now outranks it (is_full_body_box).

Vision models are not needed; runs in a temp directory.
"""
import json
from datetime import datetime, timedelta, timezone

import pytest

from app.db.models.person_identity import PersonIdentity
from app.schemas.visitor import VisitorDetectRequest
from app.services.visitor_service import IST, VisitorService

CAM = "Showroom Camera 101 (Main Glass Entrance)"


def _departed(db, person_id, tracker, secs_ago, cam=CAM, notes=None):
    now = datetime.now(timezone.utc)
    out = (now - timedelta(seconds=secs_ago)).astimezone(IST)
    seg = {"in": (out - timedelta(minutes=2)).isoformat(), "out": out.isoformat(), "out_trk": str(tracker)}
    if cam:
        seg["out_cam"] = cam
    rec = PersonIdentity(
        person_id=person_id,
        notes=notes or f"Appearance: Black / Dark Attire | Tracker #{tracker} | Exit Match: 86.0% (Re-ID: 86%, Cloth: 75%, Continuous Track)",
        created_at=now - timedelta(minutes=2, seconds=secs_ago),
        last_seen_at=now - timedelta(seconds=secs_ago),
        exit_time=out.strftime("%I:%M %p"),
        visit_log=json.dumps([seg]),
    )
    db.add(rec)
    db.commit()
    return rec


def _req(tracker="39", flag=True, cam=CAM):
    return VisitorDetectRequest(tracker_id=tracker, camera_name=cam, is_entrance=True,
                                same_track_as_last_exit=flag)


@pytest.fixture
def svc(db_session, monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    return VisitorService(db_session)


def _now():
    return datetime.now(timezone.utc)


# --- backend: which visitor a same-track entry resumes --------------------------------------------------

def test_exit_records_tracker_and_camera_on_segment(db_session, svc):
    now = _now()
    rec = PersonIdentity(person_id="VIS-2026-9001", notes="Appearance: Test | Tracker #39",
                         created_at=now - timedelta(minutes=1), last_seen_at=now)
    db_session.add(rec)
    db_session.commit()
    svc._close_visit_segment(rec, now, "39", CAM)
    seg = svc._load_visit_log(rec)[-1]
    assert seg["out"] and seg["out_trk"] == "39" and seg["out_cam"] == CAM


def test_same_track_reentry_resumes_the_visitor_that_just_left(db_session, svc):
    rec = _departed(db_session, "VIS-2026-9002", 39, secs_ago=5)
    assert svc._match_same_track_reentry(_req(), _now()) is rec


def test_no_resume_without_the_edge_flag(db_session, svc):
    """A bare tracker number is not proof: numbers are reused after a tracker reset."""
    _departed(db_session, "VIS-2026-9003", 39, secs_ago=5)
    assert svc._match_same_track_reentry(_req(flag=False), _now()) is None
    assert svc._match_same_track_reentry(_req(flag=None), _now()) is None


def test_no_resume_after_the_window(db_session, svc):
    _departed(db_session, "VIS-2026-9004", 39, secs_ago=120)
    assert svc._match_same_track_reentry(_req(), _now()) is None


def test_no_resume_for_another_tracker_or_camera(db_session, svc):
    _departed(db_session, "VIS-2026-9005", 39, secs_ago=5)
    assert svc._match_same_track_reentry(_req(tracker="40"), _now()) is None
    assert svc._match_same_track_reentry(_req(cam="Showroom Camera 201 (Side Door)"), _now()) is None


def test_no_resume_when_two_visitors_fit(db_session, svc):
    _departed(db_session, "VIS-2026-9006", 39, secs_ago=5)
    _departed(db_session, "VIS-2026-9007", 39, secs_ago=20, cam=None)
    assert svc._match_same_track_reentry(_req(), _now()) is None


@pytest.mark.parametrize("exit_note", [
    "Exit Match: 70.0% (Re-ID: 76%, Cloth: 64%, Only Candidate) | Needs Review: picked by elimination",
    "Exit Match: 78.0% (Re-ID: 80%, Cloth: 70%) | Needs Review: clothing differs",
])
def test_no_resume_onto_an_untrusted_exit(db_session, svc, exit_note):
    """A doubtful exit may belong to someone else; resuming that visitor would carry the mistake forward."""
    _departed(db_session, "VIS-2026-9008", 39, secs_ago=5, notes=f"Appearance: Test | Tracker #39 | {exit_note}")
    assert svc._match_same_track_reentry(_req(), _now()) is None


def test_process_detection_reopens_instead_of_minting(db_session, svc):
    rec = _departed(db_session, "VIS-2026-9009", 39, secs_ago=5)
    before = db_session.query(PersonIdentity).count()
    resp = svc.process_detection(_req())
    assert resp.person_id == "VIS-2026-9009" and resp.is_new is False
    assert db_session.query(PersonIdentity).count() == before
    db_session.refresh(rec)
    assert rec.exit_time is None
    assert "Re-entry #1 (Tracker #39) | Same Track as Exit" in rec.notes
    segs = svc._load_visit_log(rec)
    assert len(segs) == 2 and segs[-1]["out"] is None


# --- edge: full-body entry photo ------------------------------------------------------------------------

def test_full_body_box_rejects_frames_cut_off_by_the_frame_edge():
    from local_detector import is_full_body_box

    hw = (1080, 1920)
    assert is_full_body_box((900, 300, 1100, 800), hw)          # standing, feet in frame
    assert not is_full_body_box((800, 500, 1200, 1079), hw)     # walking up close: cut at the bottom edge
    assert not is_full_body_box((900, 2, 1100, 700), hw)        # head cut at the top edge
    assert not is_full_body_box((700, 300, 1150, 900), hw)      # waist-up / occluded proportions (w/h 0.75)
    assert not is_full_body_box(None, hw)


def test_zone_update_carries_camera_and_detect_carries_same_track_flag():
    from unittest.mock import MagicMock

    from local_detector import DashboardSyncClient

    client = DashboardSyncClient.__new__(DashboardSyncClient)
    client.camera_name = CAM
    client.camera_id = None
    client.is_entrance = True
    client._in_exit_area = lambda tid: False
    client._enqueue = MagicMock()

    client.send_visitor_zone_update({"tracker_id": "39", "exit_time": "03:15 PM"})
    assert client._enqueue.call_args[0][1]["camera_name"] == CAM

    client.send_visitor_detect(tracker_id="39", same_track_as_last_exit=True)
    assert client._enqueue.call_args[0][1]["same_track_as_last_exit"] is True
    client.send_visitor_detect(tracker_id="40")
    assert "same_track_as_last_exit" not in client._enqueue.call_args[0][1]
