#!/usr/bin/env python3
"""Generate contracts/mock_session.json for RetroScope demos."""

from __future__ import annotations

import json
import math
import os
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "contracts" / "mock_session.json"

DURATION = 900
BIN_S = 1
VIDEO_W, VIDEO_H = 1280, 720
RNG = random.Random(42)


def seat_grid(rows: int, cols: int) -> list[dict]:
    seats = []
    margin_x, margin_y = 80, 60
    cell_w = (VIDEO_W - 2 * margin_x) / cols
    cell_h = (VIDEO_H - 2 * margin_y) / rows
    bw, bh = cell_w * 0.55, cell_h * 0.55
    for r in range(rows):
        for c in range(cols):
            sid = f"{chr(ord('A') + r)}{c + 1}"
            cx = margin_x + cell_w * (c + 0.5)
            cy = margin_y + cell_h * (r + 0.5)
            seats.append(
                {
                    "id": sid,
                    "row": r,
                    "col": c,
                    "bbox": [
                        round(cx - bw / 2, 1),
                        round(cy - bh / 2, 1),
                        round(bw, 1),
                        round(bh, 1),
                    ],
                    "centroid": [round(cx, 1), round(cy, 1)],
                }
            )
    return seats


def empty_scores(n_seats: int) -> list[list[float]]:
    return [[round(RNG.gauss(0, 0.35), 3) for _ in range(DURATION)] for _ in range(n_seats)]


def spike(scores: list[list[float]], seat_i: int, start: int, end: int, peak: float) -> None:
    mid = (start + end) / 2
    half = max(1, (end - start) / 2)
    for t in range(start, min(end + 1, DURATION)):
        shape = math.exp(-(((t - mid) / half) ** 2))
        scores[seat_i][t] = round(max(scores[seat_i][t], peak * shape), 3)


def timeline_from_seats(seat_scores: list[list[float]]) -> dict:
    scores = []
    for t in range(DURATION):
        mx = max(seat_scores[s][t] for s in range(len(seat_scores)))
        scores.append(round(mx, 3))
    return {"bin_s": BIN_S, "scores": scores}


def make_event(
    event_id: str,
    room_id: str,
    seat_id: str,
    start_s: float,
    end_s: float,
    severity: str,
    peak_z: float,
    objects: list[dict],
    cameras: list[str],
    best_camera: str,
    partner_seats: list[str] | None = None,
) -> dict:
    return {
        "event_id": event_id,
        "room_id": room_id,
        "seat_id": seat_id,
        "start_s": start_s,
        "end_s": end_s,
        "severity": severity,
        "peak_z": peak_z,
        "objects": objects,
        "partner_seats": partner_seats or [],
        "visible_in": cameras,
        "best_camera": best_camera,
        "clip_path": f"clips/{event_id}.mp4",
        "keyframes": [
            f"keyframes/{event_id}_0.jpg",
            f"keyframes/{event_id}_1.jpg",
        ],
        "summary": f"Elevated motion at seat {seat_id}",
        "reviewed": False,
    }


def obj(label: str, conf: float, bbox: list[float], quality: str = "ok") -> dict:
    return {"label": label, "conf": conf, "bbox": bbox, "quality_flag": quality}


def hall_301() -> dict:
    room_id = "hall-301"
    seats = seat_grid(5, 5)  # 25 seats
    seat_index = {s["id"]: i for i, s in enumerate(seats)}
    scores = empty_scores(len(seats))

    cams = [
        {
            "camera_id": "cam-301-a",
            "label": "Front L",
            "video_path": "footage/hall301_front_l.mp4",
            "fps": 25,
            "duration_s": DURATION,
            "reference_frame": "refs/hall301_front_l.jpg",
            "time_offset_s": 0.0,
            "is_primary": True,
            "sync_confidence": 1.0,
        },
        {
            "camera_id": "cam-301-b",
            "label": "Rear R",
            "video_path": "footage/hall301_rear_r.mp4",
            "fps": 25,
            "duration_s": DURATION,
            "reference_frame": "refs/hall301_rear_r.jpg",
            "time_offset_s": 1.2,
            "is_primary": False,
            "sync_confidence": 0.92,
        },
    ]

    specs = [
        ("C3", 118, 132, "red", 4.8, "phone", ["cam-301-a", "cam-301-b"], "cam-301-a", ["C4"]),
        ("C4", 120, 128, "red", 4.2, "note", ["cam-301-a", "cam-301-b"], "cam-301-b", ["C3"]),
        ("B2", 245, 258, "yellow", 3.1, "hand", ["cam-301-a"], "cam-301-a", []),
        ("D5", 410, 425, "red", 5.1, "phone", ["cam-301-a", "cam-301-b"], "cam-301-a", []),
        ("A1", 560, 572, "yellow", 2.8, "bag", ["cam-301-b"], "cam-301-b", []),
        ("E3", 702, 718, "yellow", 3.4, "note", ["cam-301-a"], "cam-301-a", []),
        ("C3", 780, 792, "red", 4.0, "phone", ["cam-301-a", "cam-301-b"], "cam-301-a", []),
    ]

    events = []
    for i, (sid, start, end, sev, peak, label, vis, best, partners) in enumerate(specs, 1):
        si = seat_index[sid]
        spike(scores, si, start, end, peak)
        bbox = seats[si]["bbox"]
        events.append(
            make_event(
                f"evt-301-{i:02d}",
                room_id,
                sid,
                float(start),
                float(end),
                sev,
                peak,
                [obj(label, round(0.7 + RNG.random() * 0.25, 2), list(bbox))],
                vis,
                best,
                partners,
            )
        )

    red = sum(1 for e in events if e["severity"] == "red")
    yellow = len(events) - red
    flagged = len({e["seat_id"] for e in events})

    return {
        "room_id": room_id,
        "label": "Hall 301",
        "cameras": cams,
        "seats": seats,
        "events": events,
        "interactions": [
            {"pair": ["C3", "C4"], "count": 2, "p_value": 0.012},
        ],
        "seat_scores": scores,
        "timeline": timeline_from_seats(scores),
        "heatmap": "heatmaps/hall301.png",
        "stats": {
            "duration_s": DURATION,
            "events_total": len(events),
            "events_red": red,
            "events_yellow": yellow,
            "seats_flagged": flagged,
            "seats_total": len(seats),
            "processed_s": DURATION,
        },
    }


def hall_302() -> dict:
    room_id = "hall-302"
    seats = seat_grid(4, 6)  # 24 seats
    seat_index = {s["id"]: i for i, s in enumerate(seats)}
    scores = empty_scores(len(seats))

    cams = [
        {
            "camera_id": "cam-302-a",
            "label": "Center",
            "video_path": "footage/hall302_center.mp4",
            "fps": 25,
            "duration_s": DURATION,
            "reference_frame": "refs/hall302_center.jpg",
            "time_offset_s": 0.0,
            "is_primary": True,
            "sync_confidence": 1.0,
        },
    ]

    specs = [
        ("B4", 210, 224, "yellow", 3.0, "hand", ["cam-302-a"], "cam-302-a", []),
        ("D2", 640, 655, "red", 4.5, "phone", ["cam-302-a"], "cam-302-a", []),
    ]

    events = []
    for i, (sid, start, end, sev, peak, label, vis, best, partners) in enumerate(specs, 1):
        si = seat_index[sid]
        spike(scores, si, start, end, peak)
        bbox = seats[si]["bbox"]
        events.append(
            make_event(
                f"evt-302-{i:02d}",
                room_id,
                sid,
                float(start),
                float(end),
                sev,
                peak,
                [obj(label, round(0.75 + RNG.random() * 0.2, 2), list(bbox))],
                vis,
                best,
                partners,
            )
        )

    red = sum(1 for e in events if e["severity"] == "red")
    yellow = len(events) - red
    flagged = len({e["seat_id"] for e in events})

    return {
        "room_id": room_id,
        "label": "Hall 302",
        "cameras": cams,
        "seats": seats,
        "events": events,
        "interactions": [],
        "seat_scores": scores,
        "timeline": timeline_from_seats(scores),
        "heatmap": "heatmaps/hall302.png",
        "stats": {
            "duration_s": DURATION,
            "events_total": len(events),
            "events_red": red,
            "events_yellow": yellow,
            "seats_flagged": flagged,
            "seats_total": len(seats),
            "processed_s": DURATION,
        },
    }


def hall_305() -> dict:
    room_id = "hall-305"
    seats = seat_grid(4, 5)  # 20 seats — nearly empty activity
    seat_index = {s["id"]: i for i, s in enumerate(seats)}
    scores = empty_scores(len(seats))

    cams = [
        {
            "camera_id": "cam-305-a",
            "label": "Wide",
            "video_path": "footage/hall305_wide.mp4",
            "fps": 25,
            "duration_s": DURATION,
            "reference_frame": "refs/hall305_wide.jpg",
            "time_offset_s": 0.0,
            "is_primary": True,
            "sync_confidence": 1.0,
        },
    ]

    sid, start, end, sev, peak, label = ("C2", 430, 438, "yellow", 2.9, "bag")
    si = seat_index[sid]
    spike(scores, si, start, end, peak)
    bbox = seats[si]["bbox"]
    events = [
        make_event(
            "evt-305-01",
            room_id,
            sid,
            float(start),
            float(end),
            sev,
            peak,
            [obj(label, 0.81, list(bbox))],
            ["cam-305-a"],
            "cam-305-a",
            [],
        )
    ]

    return {
        "room_id": room_id,
        "label": "Hall 305",
        "cameras": cams,
        "seats": seats,
        "events": events,
        "interactions": [],
        "seat_scores": scores,
        "timeline": timeline_from_seats(scores),
        "heatmap": "heatmaps/hall305.png",
        "stats": {
            "duration_s": DURATION,
            "events_total": 1,
            "events_red": 0,
            "events_yellow": 1,
            "seats_flagged": 1,
            "seats_total": len(seats),
            "processed_s": DURATION,
        },
    }


def main() -> None:
    rooms = [hall_301(), hall_302(), hall_305()]
    session = {
        "session_id": "sess-2024-06-12-am",
        "label": "June 12 Morning, Physics Paper I",
        "date": "2024-06-12",
        "status": "ready",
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

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(session, indent=2), encoding="utf-8")
    print(f"Wrote {OUT}")


if __name__ == "__main__":
    main()
