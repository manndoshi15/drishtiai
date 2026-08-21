"""BACKEND_SPEC.md addendum validation #1 (mandatory, explicit):
"Run on a segment where nothing happens and confirm no events are
generated." Synthetic since it needs a guaranteed-still room, which no
clip in vedioes/ actually is.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline import config as cfgmod
from pipeline import score, segment


def test_still_room_produces_zero_events_screen_profile():
    rng = np.random.default_rng(0)
    n_seats, n_bins = 25, 300
    # Near-motionless CBT room: tiny sensor-noise-level jitter, no signal.
    seat_energy = np.abs(rng.normal(loc=0.02, scale=0.01, size=(n_seats, n_bins)))

    cfg_raw = cfgmod.load_raw_config()
    cfg = cfgmod.resolve_profile_config(cfg_raw, "screen")

    result = score.score(seat_energy, cfg, bin_s=1.0)
    events = segment.segment_all(result.seat_scores, cfg["segment"], bin_s=1.0)

    assert events == [], (
        f"MAD floor not effective: {len(events)} spurious events on a still room "
        f"(max z={result.seat_scores.max():.1f}). If this fails, mad_floor_frac/"
        f"mad_floor_abs are not being applied."
    )
    print("OK: still room -> zero events (screen profile), max z = %.3f" % result.seat_scores.max())


def test_still_room_produces_zero_events_paper_profile():
    rng = np.random.default_rng(1)
    n_seats, n_bins = 30, 300
    seat_energy = np.abs(rng.normal(loc=0.05, scale=0.02, size=(n_seats, n_bins)))

    cfg_raw = cfgmod.load_raw_config()
    cfg = cfgmod.resolve_profile_config(cfg_raw, "paper")

    result = score.score(seat_energy, cfg, bin_s=1.0)
    events = segment.segment_all(result.seat_scores, cfg["segment"], bin_s=1.0)

    assert events == [], f"MAD floor not effective in paper mode: {len(events)} spurious events"
    print("OK: still room -> zero events (paper profile), max z = %.3f" % result.seat_scores.max())


def test_without_floor_a_still_room_would_explode():
    """Negative control: confirms the floor is actually doing something,
    not just that our synthetic data happens to be well-behaved. Uses a
    genuinely degenerate room -- most seats reporting exactly the same
    reading (real quiet-CBT-room sensor floor), so median absolute
    deviation collapses to exactly 0 without the floor, which is the
    literal failure mode the addendum describes."""
    n_seats, n_bins = 25, 50
    seat_energy = np.full((n_seats, n_bins), 0.02)
    seat_energy[3, 25] = 0.4  # one trivial movement among an otherwise dead-flat room

    cfg_raw = cfgmod.load_raw_config()
    cfg = cfgmod.resolve_profile_config(cfg_raw, "screen")
    cfg["scoring"]["mad_floor_frac"] = 0.0
    cfg["scoring"]["mad_floor_abs"] = 0.0

    result = score.score(seat_energy, cfg, bin_s=1.0)
    finite = result.seat_scores[np.isfinite(result.seat_scores)]
    assert finite.max() > 30, (
        f"expected the unfloored control to explode (it's what mad_floor prevents), "
        f"got max z={finite.max():.1f} instead"
    )
    print("OK: without the floor, max z = %.1f (confirms the floor is load-bearing)" % finite.max())


def test_collective_motion_cancels():
    """F7's other property: when the whole room shifts together, every z
    stays near zero because the median moves with the cohort."""
    rng = np.random.default_rng(2)
    n_seats, n_bins = 25, 200
    base = np.abs(rng.normal(loc=1.0, scale=0.1, size=(n_seats, n_bins)))
    # invigilator walks past at t=100: everyone bumps up together
    base[:, 95:105] += 3.0

    cfg_raw = cfgmod.load_raw_config()
    cfg = cfgmod.resolve_profile_config(cfg_raw, "paper")
    result = score.score(base, cfg, bin_s=1.0)

    collective_z = result.peer_z[:, 95:105]
    assert np.abs(collective_z).max() < cfg["segment"]["enter_z"], (
        f"collective motion did not cancel: peer_z up to {np.abs(collective_z).max():.2f} "
        f"during the synchronized bump (enter_z={cfg['segment']['enter_z']})"
    )
    print("OK: collective motion cancels, max |peer_z| during bump = %.2f" % np.abs(collective_z).max())


if __name__ == "__main__":
    test_still_room_produces_zero_events_screen_profile()
    test_still_room_produces_zero_events_paper_profile()
    test_without_floor_a_still_room_would_explode()
    test_collective_motion_cancels()
    print("\nAll MAD-floor validation checks passed.")
