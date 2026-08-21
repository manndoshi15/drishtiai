"""F11 -- multi-camera sync and fusion. Only relevant when a room has more
than one camera.

Sync: cross-correlate each camera's global motion-energy curve (both
cameras see the same room events, so their activity shares structure),
take the argmax lag as `time_offset_s` on the non-primary camera, and the
normalised peak height as `sync_confidence`.

Fusion: events detected independently per camera get merged when their
seat matches and their (offset-corrected) time windows overlap. Merged
events carry both camera IDs in `visible_in`; `best_camera` is whichever
had the higher peak z. Events are room-scoped -- never emit the same
incident twice.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np


def sync_offset(curve_a: np.ndarray, curve_b: np.ndarray, bin_s: float) -> tuple[float, float]:
    """Returns (time_offset_s, sync_confidence). Positive offset means
    camera B lags camera A by that many seconds."""

    def _norm(x: np.ndarray) -> np.ndarray:
        std = x.std()
        if std < 1e-9:
            return x - x.mean()
        return (x - x.mean()) / std

    a = _norm(curve_a)
    b = _norm(curve_b)
    corr = np.correlate(a, b, mode="full")
    lag = int(np.argmax(corr)) - (len(b) - 1)
    peak = float(corr.max())
    denom = max(len(a), len(b)) * max(np.abs(a).max(), 1e-9) * max(np.abs(b).max(), 1e-9)
    confidence = float(np.clip(peak / (len(a) + 1e-9) / 3.0, 0.0, 1.0)) if denom else 0.0
    return lag * bin_s, confidence


@dataclass
class MergedEvent:
    seat_id: str
    start_s: float
    end_s: float
    peak_z: float
    camera_peak_z: dict  # camera_id -> peak_z
    visible_in: list

    @property
    def best_camera(self) -> str:
        return max(self.camera_peak_z, key=self.camera_peak_z.get)


def fuse_events(events_by_camera: dict, offsets: dict) -> list[MergedEvent]:
    """events_by_camera: {camera_id: [{"seat_id","start_s","end_s","peak_z"}]}
    offsets: {camera_id: time_offset_s} (room time = camera time - offset)
    """
    normalized = []
    for cam_id, events in events_by_camera.items():
        offset = offsets.get(cam_id, 0.0)
        for e in events:
            normalized.append(
                {
                    "camera_id": cam_id,
                    "seat_id": e["seat_id"],
                    "start_s": e["start_s"] - offset,
                    "end_s": e["end_s"] - offset,
                    "peak_z": e["peak_z"],
                }
            )

    normalized.sort(key=lambda e: e["start_s"])
    merged: list[MergedEvent] = []
    used = [False] * len(normalized)

    for i, e in enumerate(normalized):
        if used[i]:
            continue
        group = [e]
        used[i] = True
        for j in range(i + 1, len(normalized)):
            if used[j]:
                continue
            o = normalized[j]
            if o["seat_id"] != e["seat_id"]:
                continue
            overlap = o["start_s"] <= e["end_s"] and e["start_s"] <= o["end_s"]
            if overlap and o["camera_id"] not in [g["camera_id"] for g in group]:
                group.append(o)
                used[j] = True

        merged.append(
            MergedEvent(
                seat_id=e["seat_id"],
                start_s=min(g["start_s"] for g in group),
                end_s=max(g["end_s"] for g in group),
                peak_z=max(g["peak_z"] for g in group),
                camera_peak_z={g["camera_id"]: g["peak_z"] for g in group},
                visible_in=[g["camera_id"] for g in group],
            )
        )
    return merged
