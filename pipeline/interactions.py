"""F12 -- interaction co-occurrence graph.

Cheating is almost always a two-person event. Builds the adjacency list
of spatially neighbouring seats (including diagonals), counts how often
each pair's events fall within window_s of each other, normalises by each
seat's overall activity, and keeps only pairs a permutation test says are
unlikely by chance.

Directional bonus (screen mode, require_direction): a co-occurrence only
counts -- or counts more -- when the mean flow direction in the head band
points toward the neighbour. Simultaneous spikes are suggestive;
simultaneous spikes pointing at each other are much stronger evidence.
"""

from __future__ import annotations

import numpy as np


def build_adjacency(seats: list) -> dict[str, list[str]]:
    """seats: list of objects with .id, .row, .col. Neighbours are any
    seat within one row/col step, including diagonals."""
    by_pos = {(s.row, s.col): s.id for s in seats}
    adjacency: dict[str, list[str]] = {s.id: [] for s in seats}
    for s in seats:
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                if dr == 0 and dc == 0:
                    continue
                neighbor = by_pos.get((s.row + dr, s.col + dc))
                if neighbor:
                    adjacency[s.id].append(neighbor)
    return adjacency


def _direction_points_toward(mean_dir: np.ndarray, from_centroid: np.ndarray, to_centroid: np.ndarray) -> bool:
    to_vec = to_centroid - from_centroid
    norm_to = np.linalg.norm(to_vec)
    norm_dir = np.linalg.norm(mean_dir)
    if norm_to < 1e-6 or norm_dir < 1e-6:
        return False
    cos_angle = np.dot(mean_dir, to_vec) / (norm_to * norm_dir)
    return cos_angle > 0.5  # within ~60 degrees of the neighbour's direction


def co_occurrence_counts(
    events_by_seat: dict[str, list[tuple[float, float]]],
    adjacency: dict[str, list[str]],
    window_s: float,
    direction_check=None,  # optional: (seat_a, seat_b, event_a) -> bool
) -> dict[tuple[str, str], int]:
    counts: dict[tuple[str, str], int] = {}
    seen_pairs = set()
    for a, neighbors in adjacency.items():
        for b in neighbors:
            pair = tuple(sorted((a, b)))
            if pair in seen_pairs:
                continue
            seen_pairs.add(pair)
            events_a = events_by_seat.get(a, [])
            events_b = events_by_seat.get(b, [])
            count = 0
            for sa, ea in events_a:
                for sb, eb in events_b:
                    if abs(sa - sb) <= window_s or (sa <= eb and sb <= ea):
                        if direction_check is None or direction_check(a, b, (sa, ea)):
                            count += 1
                            break
            counts[pair] = count
    return counts


def permutation_pvalue(
    seat_id: str,
    other_id: str,
    events_by_seat: dict[str, list[tuple[float, float]]],
    duration_s: float,
    window_s: float,
    observed_count: int,
    permutations: int,
    rng: np.random.Generator,
) -> float:
    """Shuffle seat_id's event timestamps uniformly across the video,
    recompute co-occurrence each time; p = fraction of shuffles matching
    or beating the observed count."""
    events_a = events_by_seat.get(seat_id, [])
    events_b = events_by_seat.get(other_id, [])
    if not events_a or not events_b or observed_count == 0:
        return 1.0

    durations = [e - s for s, e in events_a]
    hits = 0
    for _ in range(permutations):
        shuffled = []
        for dur in durations:
            start = rng.uniform(0, max(0.0, duration_s - dur))
            shuffled.append((start, start + dur))
        count = 0
        for sa, ea in shuffled:
            for sb, eb in events_b:
                if abs(sa - sb) <= window_s or (sa <= eb and sb <= ea):
                    count += 1
                    break
        if count >= observed_count:
            hits += 1
    return hits / permutations


def compute_interactions(
    seats: list,
    events_by_seat: dict[str, list[tuple[float, float]]],
    duration_s: float,
    cfg_interactions: dict,
    mean_direction_by_seat_bin=None,  # optional: {seat_id: np.ndarray[n_bins,2]} for direction_check
    bin_s: float = 1.0,
    seed: int = 42,
) -> list[dict]:
    window_s = cfg_interactions.get("window_s", 2.0)
    permutations = cfg_interactions.get("permutations", 1000)
    p_thresh = cfg_interactions.get("p_thresh", 0.01)
    require_direction = cfg_interactions.get("require_direction", False)

    adjacency = build_adjacency(seats)
    centroid_by_id = {s.id: np.array(s.centroid) for s in seats}

    direction_check = None
    if require_direction and mean_direction_by_seat_bin is not None:
        def direction_check(a, b, event_ab):
            sa, ea = event_ab
            bin_idx = int(sa / bin_s)
            dir_a = mean_direction_by_seat_bin.get(a)
            if dir_a is None or bin_idx >= len(dir_a):
                return False
            return _direction_points_toward(dir_a[bin_idx], centroid_by_id[a], centroid_by_id[b])

    counts = co_occurrence_counts(events_by_seat, adjacency, window_s, direction_check)

    rng = np.random.default_rng(seed)
    results = []
    for (a, b), count in counts.items():
        if count == 0:
            continue
        p = permutation_pvalue(a, b, events_by_seat, duration_s, window_s, count, permutations, rng)
        if p < p_thresh:
            results.append({"pair": [a, b], "count": count, "p_value": round(p, 4)})
    return results
