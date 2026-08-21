"""F6 -- per-seat motion energy.

For each candidate window from F1: decode at `stride`, stabilize, convert
to chromaticity, zero the periodic + screen masks, run dense optical flow,
bincount magnitude into seats via the Voronoi map. Also keeps mean flow
direction per seat (used by F12's directional bonus) and, in screen mode,
splits each seat's ROI into head/shoulder bands so the head band can be
weighted higher (the diagnostic screen-mode behaviour is a head turn, not
a shoulder shift).

Caches `m[seat, t]` to disk -- optical flow is the expensive part of the
whole pipeline and scoring gets re-run constantly while tuning.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from . import suppress


@dataclass
class MotionResult:
    seat_energy: np.ndarray       # [n_seats, n_bins] float
    seat_energy_head: np.ndarray  # [n_seats, n_bins] float, head band only (screen mode)
    mean_direction: np.ndarray    # [n_seats, n_bins, 2] float, mean (dx, dy) per bin
    bin_s: float
    fps: float


def _make_flow(cfg_motion: dict):
    if cfg_motion.get("flow", "dis") == "dis" and hasattr(cv2, "DISOpticalFlow_create"):
        dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
        return lambda a, b: dis.calc(a, b, None)
    return lambda a, b: cv2.calcOpticalFlowFarneback(a, b, None, 0.5, 3, 15, 3, 5, 1.2, 0)


def cache_key(video_path: str, cfg_hash: str) -> str:
    stat = Path(video_path).stat()
    raw = f"{video_path}:{stat.st_size}:{stat.st_mtime}:{cfg_hash}"
    return hashlib.sha1(raw.encode()).hexdigest()[:16]


def compute(
    video_path: str,
    windows: list[tuple[float, float]],
    stabilizer,
    periodic_mask_small: np.ndarray,
    screen_mask: np.ndarray | None,
    seat_map: np.ndarray,
    seat_map_head: np.ndarray | None,
    n_seats: int,
    cfg: dict,
    bin_s: float = 1.0,
) -> MotionResult:
    cfg_motion = cfg.get("motion", {})
    stride = cfg_motion.get("stride", 2)
    downscale = cfg_motion.get("downscale", 0.5)
    use_chroma = cfg_motion.get("chromaticity", True)
    head_weighting = cfg_motion.get("head_weighting", 1.0)

    calc_flow = _make_flow(cfg_motion)

    cap = cv2.VideoCapture(video_path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration_s = total_frames / fps if fps else 0.0
    n_bins = max(1, int(np.ceil(duration_s / bin_s)))

    seat_energy = np.zeros((n_seats, n_bins), dtype=np.float64)
    seat_energy_head = np.zeros((n_seats, n_bins), dtype=np.float64)
    direction_sum = np.zeros((n_seats, n_bins, 2), dtype=np.float64)
    direction_count = np.zeros((n_seats, n_bins), dtype=np.float64)

    seat_map_small = None
    seat_map_head_small = None
    periodic_small = None
    seat_pixel_count = None
    head_pixel_count = None

    prev_gray = None
    for start_s, end_s in windows:
        start_f = int(start_s * fps)
        end_f = int(end_s * fps)
        cap.set(cv2.CAP_PROP_POS_FRAMES, start_f)
        prev_gray = None

        for f_idx in range(start_f, end_f, stride):
            cap.set(cv2.CAP_PROP_POS_FRAMES, f_idx)
            ok, frame = cap.read()
            if not ok:
                break
            if stabilizer is not None:
                frame, _ = stabilizer.warp(frame)

            if downscale != 1.0:
                frame = cv2.resize(frame, None, fx=downscale, fy=downscale, interpolation=cv2.INTER_AREA)

            if seat_map_small is None:
                h, w = frame.shape[:2]
                seat_map_small = cv2.resize(seat_map.astype(np.int32), (w, h), interpolation=cv2.INTER_NEAREST)
                if seat_map_head is not None:
                    seat_map_head_small = cv2.resize(seat_map_head.astype(np.int32), (w, h), interpolation=cv2.INTER_NEAREST)
                if periodic_mask_small is not None and periodic_mask_small.size:
                    periodic_small = cv2.resize(periodic_mask_small, (w, h), interpolation=cv2.INTER_NEAREST)
                # Per-seat pixel counts, so energy becomes a mean magnitude
                # per pixel rather than a raw sum. Without this a large
                # seat's raw sum dwarfs a small one purely from area, and
                # the config's mad_floor_abs (calibrated for a small,
                # roughly-unitless scale) is meaningless against raw sums
                # that can run into the thousands.
                seat_pixel_count = np.maximum(
                    1, np.bincount(seat_map_small.ravel(), minlength=n_seats)[:n_seats]
                ).astype(np.float64)
                if seat_map_head_small is not None:
                    head_mask0 = (seat_map_head_small >= 0).ravel()
                    head_pixel_count = np.maximum(
                        1, np.bincount(seat_map_small.ravel()[head_mask0], minlength=n_seats)[:n_seats]
                    ).astype(np.float64)

            if use_chroma:
                chroma = suppress.to_chromaticity(frame)
                gray = (chroma[..., 0] * 255).astype(np.uint8)
            else:
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)

            if prev_gray is None:
                prev_gray = gray
                continue

            flow = calc_flow(prev_gray, gray)
            mag = np.sqrt(flow[..., 0] ** 2 + flow[..., 1] ** 2)

            if periodic_small is not None:
                mag = np.where(periodic_small > 0, 0.0, mag)
            if screen_mask is not None and screen_mask.size:
                screen_small = cv2.resize(screen_mask, (mag.shape[1], mag.shape[0]), interpolation=cv2.INTER_NEAREST)
                mag = np.where(screen_small > 0, 0.0, mag)

            t_bin = min(n_bins - 1, int((f_idx / fps) / bin_s))
            flat_mag = mag.ravel()
            flat_seat = seat_map_small.ravel()
            energy = np.bincount(flat_seat, weights=flat_mag, minlength=n_seats)[:n_seats] / seat_pixel_count
            seat_energy[:, t_bin] += energy

            if seat_map_head_small is not None:
                head_mask = (seat_map_head_small >= 0).ravel()
                head_energy = (
                    np.bincount(flat_seat[head_mask], weights=flat_mag[head_mask], minlength=n_seats)[:n_seats]
                    / head_pixel_count
                )
                seat_energy_head[:, t_bin] += head_energy
                seat_energy[:, t_bin] += head_energy * (head_weighting - 1.0)

            dx_flat = flow[..., 0].ravel()
            dy_flat = flow[..., 1].ravel()
            for seat_i in range(n_seats):
                sel = flat_seat == seat_i
                if sel.any():
                    direction_sum[seat_i, t_bin, 0] += dx_flat[sel].sum()
                    direction_sum[seat_i, t_bin, 1] += dy_flat[sel].sum()
                    direction_count[seat_i, t_bin] += sel.sum()

            prev_gray = gray

    cap.release()

    safe_count = np.maximum(direction_count, 1)[..., None]
    mean_direction = direction_sum / safe_count

    return MotionResult(
        seat_energy=seat_energy,
        seat_energy_head=seat_energy_head,
        mean_direction=mean_direction,
        bin_s=bin_s,
        fps=fps,
    )


def save_cache(result: MotionResult, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(
        path,
        seat_energy=result.seat_energy,
        seat_energy_head=result.seat_energy_head,
        mean_direction=result.mean_direction,
        bin_s=result.bin_s,
        fps=result.fps,
    )


def load_cache(path: Path) -> MotionResult | None:
    if not path.exists():
        return None
    data = np.load(path)
    return MotionResult(
        seat_energy=data["seat_energy"],
        seat_energy_head=data["seat_energy_head"],
        mean_direction=data["mean_direction"],
        bin_s=float(data["bin_s"]),
        fps=float(data["fps"]),
    )
