"""F7 -- peer-relative scoring, with the mandatory MAD floor.

The core idea of the project: in an exam hall everyone is writing, so
absolute motion is nearly useless. What matters is deviation from the
room *at that same instant*. MAD, not standard deviation, because one
wildly moving student inflates a standard deviation enough to hide
everyone else behind it.

The floor (BACKEND_SPEC.md addendum) is mandatory in both modes and
critical in screen mode: on a near-motionless room MAD collapses toward
zero and `z = (m - med) / (1.4826 * MAD)` explodes, turning trivial
movement into a z of 40. `mad = max(mad, mad_floor_frac * median,
mad_floor_abs)` keeps z bounded and meaningful even when the room is
dead quiet.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass
class ScoreResult:
    seat_scores: np.ndarray   # [n_seats, n_bins] peer+self combined z
    peer_z: np.ndarray        # [n_seats, n_bins]
    self_z: np.ndarray        # [n_seats, n_bins]
    timeline: np.ndarray       # [n_bins] max z across seats


def _windowed_sum(m: np.ndarray, window_bins: int) -> np.ndarray:
    """Sliding-window sum along the time axis via cumulative sum, window
    centered on each bin (matches the spec's win = m[:, t-w:t+w])."""
    n_seats, n_bins = m.shape
    pad = window_bins
    padded = np.pad(m, ((0, 0), (pad, pad)), mode="edge")
    csum = np.cumsum(padded, axis=1)
    csum = np.concatenate([np.zeros((n_seats, 1)), csum], axis=1)
    out = np.empty((n_seats, n_bins), dtype=np.float64)
    for t in range(n_bins):
        lo = t
        hi = t + 2 * pad + 1
        out[:, t] = csum[:, hi] - csum[:, lo]
    return out


def _mad_z(win_col: np.ndarray, mad_floor_frac: float, mad_floor_abs: float) -> np.ndarray:
    """win_col: [n_seats] values for one time bin, already window-summed."""
    med = np.median(win_col)
    mad = np.median(np.abs(win_col - med))
    # Mandatory floor: without it, a still room drives MAD -> 0 and z
    # explodes on any micro-movement. Validated in test_mad_floor.py.
    mad_floored = max(mad, mad_floor_frac * abs(med), mad_floor_abs)
    return (win_col - med) / (1.4826 * mad_floored + 1e-9)


def score(seat_energy: np.ndarray, cfg: dict, bin_s: float) -> ScoreResult:
    cfg_scoring = cfg.get("scoring", {})
    window_s = cfg_scoring.get("window_s", 3.0)
    peer_weight = cfg_scoring.get("peer_weight", 0.7)
    self_weight = cfg_scoring.get("self_weight", 0.3)
    self_baseline_s = cfg_scoring.get("self_baseline_s", 60.0)
    mad_floor_frac = cfg_scoring.get("mad_floor_frac", 0.05)
    mad_floor_abs = cfg_scoring.get("mad_floor_abs", 0.1)

    n_seats, n_bins = seat_energy.shape
    window_bins = max(1, int(round(window_s / bin_s)))
    win = _windowed_sum(seat_energy, window_bins)

    peer_z = np.zeros((n_seats, n_bins), dtype=np.float64)
    for t in range(n_bins):
        peer_z[:, t] = _mad_z(win[:, t], mad_floor_frac, mad_floor_abs)

    # Self-relative: how unusual is this seat vs. its own recent history.
    # A history of 1-2 samples makes the median *equal* the newest point
    # and the MAD collapse to ~0 by construction -- not "unusual", just
    # undefined. Require a minimum history before self_z means anything;
    # before that it's 0 (no opinion yet), same as "not enough evidence".
    baseline_bins = max(1, int(round(self_baseline_s / bin_s)))
    min_history = max(5, baseline_bins // 10)
    self_z = np.zeros((n_seats, n_bins), dtype=np.float64)
    for seat_i in range(n_seats):
        series = win[seat_i]
        for t in range(min_history, n_bins):
            lo = max(0, t - baseline_bins)
            history = series[lo:t]
            if len(history) < min_history:
                continue
            med = np.median(history)
            mad = np.median(np.abs(history - med))
            mad_floored = max(mad, mad_floor_frac * abs(med), mad_floor_abs)
            self_z[seat_i, t] = (series[t] - med) / (1.4826 * mad_floored + 1e-9)

    combined = peer_weight * peer_z + self_weight * self_z
    timeline = combined.max(axis=0) if n_seats else np.zeros(n_bins)

    return ScoreResult(seat_scores=combined, peer_z=peer_z, self_z=self_z, timeline=timeline)
