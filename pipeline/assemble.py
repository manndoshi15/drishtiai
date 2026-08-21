"""Builds the final session JSON. The only module that writes it -- every
other module returns plain numpy arrays or dicts. Output shape matches
SPEC.md's schema exactly (see contracts/mock_session.json for the
reference fixture) with `session.profile` added per the addendum.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from . import summarize


def json_default(obj):
    """numpy scalars (row/col/etc come out of cv2 stats arrays as
    np.int32/int64) aren't JSON-serializable by default; coerce them."""
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, (np.floating,)):
        return float(obj)
    if isinstance(obj, np.ndarray):
        return obj.tolist()
    raise TypeError(f"Object of type {type(obj).__name__} is not JSON serializable")


def build_seat_json(seat) -> dict:
    return {
        "id": seat.id,
        "row": seat.row,
        "col": seat.col,
        "bbox": [round(v, 1) for v in seat.bbox],
        "centroid": [round(v, 1) for v in seat.centroid],
    }


def build_camera_json(camera_id: str, label: str, video_path: str, fps: float, duration_s: float, reference_frame: str, time_offset_s: float, is_primary: bool, sync_confidence: float) -> dict:
    return {
        "camera_id": camera_id,
        "label": label,
        "video_path": video_path,
        "fps": round(fps, 2),
        "duration_s": round(duration_s, 1),
        "reference_frame": reference_frame,
        "time_offset_s": round(time_offset_s, 3),
        "is_primary": is_primary,
        "sync_confidence": round(sync_confidence, 3),
    }


def build_event_json(
    event_id: str,
    room_id: str,
    seat_id: str,
    start_s: float,
    end_s: float,
    severity: str,
    peak_z: float,
    objects: list[dict],
    partner_seats: list[str],
    visible_in: list[str],
    best_camera: str,
    clip_path: str,
    keyframes: list[str],
    direction_note: str | None,
) -> dict:
    partner = partner_seats[0] if partner_seats else None
    obj_label = objects[0]["label"] if objects else None
    summary = summarize.summarize_event(seat_id, peak_z, end_s - start_s, direction_note, partner, obj_label)
    return {
        "event_id": event_id,
        "room_id": room_id,
        "seat_id": seat_id,
        "start_s": round(start_s, 1),
        "end_s": round(end_s, 1),
        "severity": severity,
        "peak_z": round(peak_z, 2),
        "objects": objects,
        "partner_seats": partner_seats,
        "visible_in": visible_in,
        "best_camera": best_camera,
        "clip_path": clip_path,
        "keyframes": keyframes,
        "summary": summary,
        "reviewed": False,
    }


def build_room_json(
    room_id: str,
    label: str,
    cameras: list[dict],
    seats: list[dict],
    events: list[dict],
    interactions: list[dict],
    seat_scores: list[list[float]],
    timeline_scores: list[float],
    bin_s: float,
    heatmap_path: str,
    duration_s: float,
    processed_s: float,
) -> dict:
    red = sum(1 for e in events if e["severity"] == "red")
    yellow = len(events) - red
    flagged = len({e["seat_id"] for e in events})
    return {
        "room_id": room_id,
        "label": label,
        "cameras": cameras,
        "seats": seats,
        "events": events,
        "interactions": interactions,
        "seat_scores": seat_scores,
        "timeline": {"bin_s": bin_s, "scores": timeline_scores},
        "heatmap": heatmap_path,
        "stats": {
            "duration_s": round(duration_s, 1),
            "events_total": len(events),
            "events_red": red,
            "events_yellow": yellow,
            "seats_flagged": flagged,
            "seats_total": len(seats),
            "processed_s": round(processed_s, 1),
        },
    }


def build_session_json(
    session_id: str,
    label: str,
    date: str,
    rooms: list[dict],
    profile: str,
) -> dict:
    return {
        "session_id": session_id,
        "label": label,
        "date": date,
        "status": "ready",
        "profile": profile,
        "rooms": rooms,
        "stats": {
            "rooms_total": len(rooms),
            "events_total": sum(r["stats"]["events_total"] for r in rooms),
            "events_red": sum(r["stats"]["events_red"] for r in rooms),
            "events_yellow": sum(r["stats"]["events_yellow"] for r in rooms),
            "duration_s": sum(r["stats"]["duration_s"] for r in rooms),
            "footage_s": sum(c["duration_s"] for r in rooms for c in r["cameras"]),
        },
    }


REQUIRED_ROOM_KEYS = {"room_id", "label", "cameras", "seats", "events", "interactions", "seat_scores", "timeline", "heatmap", "stats"}
REQUIRED_EVENT_KEYS = {
    "event_id", "room_id", "seat_id", "start_s", "end_s", "severity", "peak_z",
    "objects", "partner_seats", "visible_in", "best_camera", "clip_path",
    "keyframes", "summary", "reviewed",
}


def validate_session(session: dict) -> list[str]:
    """Schema check per BACKEND_SPEC.md validation section 1. Returns a
    list of problems; empty means the session is valid."""
    problems = []
    for key in ("session_id", "label", "date", "status", "rooms", "stats", "profile"):
        if key not in session:
            problems.append(f"session missing key: {key}")
    for room in session.get("rooms", []):
        missing = REQUIRED_ROOM_KEYS - room.keys()
        if missing:
            problems.append(f"room {room.get('room_id')} missing keys: {missing}")
        if not room.get("seats"):
            problems.append(f"room {room.get('room_id')} has empty seats")
        if not room.get("timeline", {}).get("scores"):
            problems.append(f"room {room.get('room_id')} has empty timeline.scores")
        if not room.get("seat_scores"):
            problems.append(f"room {room.get('room_id')} has empty seat_scores")
        for event in room.get("events", []):
            missing = REQUIRED_EVENT_KEYS - event.keys()
            if missing:
                problems.append(f"event {event.get('event_id')} missing keys: {missing}")
    return problems


def write_session(session: dict, out_path: Path) -> list[str]:
    problems = validate_session(session)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(session, indent=2, default=json_default), encoding="utf-8")
    return problems
