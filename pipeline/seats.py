"""F4 -- seat detection, persistent IDs, and the Voronoi assignment map.

This is what turns "motion at pixel (340,210)" into "Seat C7". Two
methods share one output shape (Seat objects + a per-pixel label map):

`motion`  -- cluster accumulated motion magnitude into blobs (paper mode,
            and the screen-mode fallback when too few monitors are found).
`monitor` -- anchor on validated screen rectangles instead (screen mode);
            far more reliable when students barely move.

Bboxes are allowed to overlap in dense halls, so pixels are never assigned
by bbox containment -- that double-counts. A Voronoi label map assigns
every pixel to its nearest seat centroid once, and every downstream sum
uses that map.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np
from scipy.spatial import cKDTree


@dataclass
class Seat:
    id: str
    row: int
    col: int
    bbox: list[float]        # x, y, w, h -- the seat/monitor region itself
    centroid: list[float]    # anchor used for the Voronoi map (ROI centroid in screen mode)
    roi_bbox: list[float] | None = None  # head_shoulders band, screen mode only


@dataclass
class SeatDetectionResult:
    seats: list[Seat] = field(default_factory=list)
    seat_map: np.ndarray | None = None   # HxW int array, index into `seats`
    method_used: str = "motion"
    fell_back: bool = False


def _label_rows_cols(centroids: np.ndarray) -> list[tuple[int, int]]:
    """Cluster y-values into rows (gap-based split), sort by x within row.
    Returns (row, col) per input centroid, same order as input."""
    order_by_y = np.argsort(centroids[:, 1])
    ys = centroids[order_by_y, 1]

    if len(ys) <= 1:
        gaps = np.array([])
    else:
        gaps = np.diff(ys)
    split_at = np.median(gaps) * 2.5 if len(gaps) else np.inf

    row_id = 0
    row_of_sorted = [0]
    for g in gaps:
        if g > max(split_at, 1e-6):
            row_id += 1
        row_of_sorted.append(row_id)

    row_of_original = np.empty(len(centroids), dtype=int)
    row_of_original[order_by_y] = row_of_sorted

    result = [None] * len(centroids)
    for r in sorted(set(row_of_original)):
        idxs = [i for i in range(len(centroids)) if row_of_original[i] == r]
        idxs_sorted = sorted(idxs, key=lambda i: centroids[i, 0])
        for col, i in enumerate(idxs_sorted):
            result[i] = (r, col)
    return result


def _seat_ids(rows_cols: list[tuple[int, int]]) -> list[str]:
    return [f"{chr(ord('A') + r)}{c + 1}" for r, c in rows_cols]


def _build_voronoi_map(centroids: np.ndarray, shape: tuple[int, int]) -> np.ndarray:
    h, w = shape
    tree = cKDTree(centroids)
    yy, xx = np.mgrid[0:h, 0:w]
    idx = tree.query(np.stack([xx.ravel(), yy.ravel()], axis=1))[1]
    return idx.reshape(h, w)


def detect_motion_based(
    accumulated_motion: np.ndarray,
    cfg_seats: dict,
) -> SeatDetectionResult:
    blurred = cv2.GaussianBlur(accumulated_motion.astype(np.float32), (31, 31), 0)
    thresh_val = np.percentile(blurred, cfg_seats.get("percentile", 70))
    _, mask = cv2.threshold(blurred, thresh_val, 255, cv2.THRESH_BINARY)
    mask = mask.astype(np.uint8)

    n, labels, stats, centroids = cv2.connectedComponentsWithStats(mask, connectivity=8)
    min_area = cfg_seats.get("min_area", 500)
    max_area = cfg_seats.get("max_area", 20000)

    kept_idx = [i for i in range(1, n) if min_area <= stats[i, cv2.CC_STAT_AREA] <= max_area]
    if not kept_idx:
        return SeatDetectionResult(seats=[], seat_map=None, method_used="motion")

    kept_centroids = centroids[kept_idx]
    rows_cols = _label_rows_cols(kept_centroids)
    ids = _seat_ids(rows_cols)

    pad = cfg_seats.get("pad_pct", 0.20)
    h_img, w_img = accumulated_motion.shape
    seats = []
    for n_i, (i, (r, c), sid) in enumerate(zip(kept_idx, rows_cols, ids)):
        x, y, w, h = stats[i, :4]
        px, py = int(w * pad), int(h * pad)
        bbox = [
            max(0, x - px),
            max(0, y - py),
            min(w_img, x + w + px) - max(0, x - px),
            min(h_img, y + h + py) - max(0, y - py),
        ]
        cx, cy = centroids[i]
        seats.append(Seat(id=sid, row=r, col=c, bbox=bbox, centroid=[float(cx), float(cy)]))

    seat_map = _build_voronoi_map(np.array([s.centroid for s in seats]), accumulated_motion.shape)
    return SeatDetectionResult(seats=seats, seat_map=seat_map, method_used="motion")


def detect_monitor_based(
    screen_regions: list,  # list[screens.ScreenRegion]
    frame_shape: tuple[int, int],
    cfg_seats: dict,
) -> SeatDetectionResult:
    if not screen_regions:
        return SeatDetectionResult(seats=[], seat_map=None, method_used="monitor")

    monitor_centroids = np.array([r.centroid for r in screen_regions])
    rows_cols = _label_rows_cols(monitor_centroids)
    ids = _seat_ids(rows_cols)

    roi_frac = cfg_seats.get("roi_height_frac", 0.55)
    h_img, w_img = frame_shape
    seats = []
    for region, (r, c), sid in zip(screen_regions, rows_cols, ids):
        x, y, w, h = region.bbox
        # ROI band: above the monitor's top edge, roi_frac of the cell
        # height, spanning the monitor's width + 20% -- head and shoulders,
        # the only part of the student screen mode reliably exposes.
        roi_h = int(h * roi_frac)
        pad_w = int(w * 0.10)
        roi_x = max(0, x - pad_w)
        roi_w = min(w_img, x + w + pad_w) - roi_x
        roi_y = max(0, y - roi_h)
        roi_bbox = [float(roi_x), float(roi_y), float(roi_w), float(roi_h)]
        roi_centroid = [roi_x + roi_w / 2.0, roi_y + roi_h / 2.0]

        seats.append(
            Seat(
                id=sid,
                row=r,
                col=c,
                bbox=[float(x), float(y), float(w), float(h)],
                centroid=roi_centroid,       # Voronoi built from the ROI band,
                roi_bbox=roi_bbox,           # not the monitor, per addendum step 5
            )
        )

    seat_map = _build_voronoi_map(np.array([s.centroid for s in seats]), frame_shape)
    return SeatDetectionResult(seats=seats, seat_map=seat_map, method_used="monitor")


def detect_seats(
    accumulated_motion: np.ndarray,
    screen_regions: list | None,
    cfg: dict,
    expected_seat_count: int | None = None,
) -> SeatDetectionResult:
    """Top-level entry: dispatches on seats.method, with the monitor ->
    motion fallback the addendum requires when too few monitors are found."""
    cfg_seats = cfg.get("seats", {})
    method = cfg_seats.get("method", "motion")

    if method == "monitor":
        result = detect_monitor_based(screen_regions or [], accumulated_motion.shape, cfg_seats)
        if expected_seat_count and len(result.seats) < 0.6 * expected_seat_count:
            fallback = detect_motion_based(accumulated_motion, cfg_seats)
            fallback.fell_back = True
            return fallback
        if not result.seats:
            fallback = detect_motion_based(accumulated_motion, cfg_seats)
            fallback.fell_back = True
            return fallback
        return result

    return detect_motion_based(accumulated_motion, cfg_seats)


def apply_manual_override(result: SeatDetectionResult, override_path: Path, frame_shape: tuple[int, int]) -> SeatDetectionResult:
    """Manual calibration always wins over auto (per F4). Expects a JSON
    file: {"seats": [{"id","row","col","bbox","centroid"}, ...]}."""
    if not override_path.exists():
        return result
    data = json.loads(override_path.read_text(encoding="utf-8"))
    seats = [
        Seat(
            id=s["id"],
            row=s["row"],
            col=s["col"],
            bbox=s["bbox"],
            centroid=s.get("centroid", [s["bbox"][0] + s["bbox"][2] / 2, s["bbox"][1] + s["bbox"][3] / 2]),
            roi_bbox=s.get("roi_bbox"),
        )
        for s in data.get("seats", [])
    ]
    if not seats:
        return result
    seat_map = _build_voronoi_map(np.array([s.centroid for s in seats]), frame_shape)
    return SeatDetectionResult(seats=seats, seat_map=seat_map, method_used="manual")
