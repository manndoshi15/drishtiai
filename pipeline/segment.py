"""F8 -- event segmentation. Hysteresis, not a single threshold, or
events fragment into flicker: enter above enter_z, stay until below
exit_z, discard anything under min_duration_s, merge same-seat events
separated by less than merge_gap_s, split anything over max_duration_s.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np


@dataclass
class RawEvent:
    seat_index: int
    start_bin: int
    end_bin: int
    peak_z: float
    bin_s: float

    @property
    def start_s(self) -> float:
        return self.start_bin * self.bin_s

    @property
    def end_s(self) -> float:
        return (self.end_bin + 1) * self.bin_s


def _hysteresis_runs(z: np.ndarray, enter_z: float, exit_z: float) -> list[tuple[int, int]]:
    runs = []
    active = False
    start = 0
    for t, v in enumerate(z):
        if not active and v >= enter_z:
            active = True
            start = t
        elif active and v < exit_z:
            runs.append((start, t - 1))
            active = False
    if active:
        runs.append((start, len(z) - 1))
    return runs


def segment_seat(z: np.ndarray, seat_index: int, cfg_segment: dict, bin_s: float) -> list[RawEvent]:
    enter_z = cfg_segment.get("enter_z", 2.5)
    exit_z = cfg_segment.get("exit_z", 1.5)
    min_duration_s = cfg_segment.get("min_duration_s", 1.5)
    merge_gap_s = cfg_segment.get("merge_gap_s", 2.0)
    max_duration_s = cfg_segment.get("max_duration_s", 30.0)

    runs = _hysteresis_runs(z, enter_z, exit_z)

    # merge same-seat runs separated by < merge_gap_s
    merged: list[list[int]] = []
    gap_bins = merge_gap_s / bin_s
    for s, e in runs:
        if merged and (s - merged[-1][1]) <= gap_bins:
            merged[-1][1] = e
        else:
            merged.append([s, e])

    events = []
    max_bins = max(1, int(round(max_duration_s / bin_s)))
    for s, e in merged:
        dur_bins = e - s + 1
        if dur_bins * bin_s < min_duration_s:
            continue
        # split anything over max_duration_s into consecutive chunks
        chunk_start = s
        while chunk_start <= e:
            chunk_end = min(e, chunk_start + max_bins - 1)
            peak = float(z[chunk_start : chunk_end + 1].max())
            events.append(RawEvent(seat_index=seat_index, start_bin=chunk_start, end_bin=chunk_end, peak_z=peak, bin_s=bin_s))
            chunk_start = chunk_end + 1
    return events


def segment_all(seat_scores: np.ndarray, cfg_segment: dict, bin_s: float) -> list[RawEvent]:
    events = []
    for seat_i in range(seat_scores.shape[0]):
        events.extend(segment_seat(seat_scores[seat_i], seat_i, cfg_segment, bin_s))
    return events


def classify_severity(event: RawEvent, cfg_segment: dict, has_object: bool, has_partner: bool) -> str:
    red_z = cfg_segment.get("red_z", 4.0)
    enter_z = cfg_segment.get("enter_z", 2.5)
    if event.peak_z >= red_z:
        return "red"
    if event.peak_z >= enter_z and (has_object or has_partner):
        return "red"
    return "yellow"
