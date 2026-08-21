"""F1 -- compressed-domain fast pass.

Reads H.264/HEVC motion vectors without a full decode to find candidate
time windows, so multi-hour video stays tractable. Falls back to sparse
frame differencing when the container/codec doesn't expose motion vectors
(PyAV missing, mjpeg source, or a container that doesn't carry MVs).
"""

from __future__ import annotations

import time
from dataclasses import dataclass

import cv2
import numpy as np


@dataclass
class FastPassResult:
    windows: list[tuple[float, float]]
    used_motion_vectors: bool
    wall_s: float
    fps: float
    duration_s: float
    frame_count: int
    width: int
    height: int


def _moving_average(x: np.ndarray, win: int) -> np.ndarray:
    if win <= 1 or len(x) == 0:
        return x
    kernel = np.ones(win) / win
    return np.convolve(x, kernel, mode="same")


def _windows_from_curve(curve: np.ndarray, times: np.ndarray, percentile: float) -> list[tuple[float, float]]:
    if len(curve) == 0:
        return []
    thresh = np.percentile(curve, percentile)
    above = curve >= thresh
    windows: list[tuple[float, float]] = []
    start = None
    for i, flag in enumerate(above):
        if flag and start is None:
            start = times[i]
        elif not flag and start is not None:
            windows.append((start, times[i]))
            start = None
    if start is not None:
        windows.append((start, times[-1]))
    return windows


def _probe_basic(video_path: str) -> tuple[float, int, int, int]:
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise IOError(f"cannot open {video_path}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    cap.release()
    return fps, frame_count, width, height


def _fast_pass_motion_vectors(video_path: str, cfg: dict) -> tuple[np.ndarray, np.ndarray, float] | None:
    """Try PyAV motion-vector accumulation. Returns (curve, times, fps) or
    None if unavailable (no PyAV, or the stream doesn't carry MVs)."""
    try:
        import av
    except ImportError:
        return None

    try:
        container = av.open(video_path)
        stream = container.streams.video[0]
        stream.codec_context.export_mvs = True
        fps = float(stream.average_rate) if stream.average_rate else 25.0

        grid = 16
        curve = []
        times = []
        saw_any_mv = False
        for frame in container.decode(stream):
            side = frame.side_data.get("MOTION_VECTORS") if hasattr(frame, "side_data") else None
            if side is not None and len(side):
                saw_any_mv = True
                mags = np.sqrt(
                    (np.asarray(side.motion_x, dtype=np.float32)) ** 2
                    + (np.asarray(side.motion_y, dtype=np.float32)) ** 2
                )
                curve.append(float(mags.sum()))
            else:
                curve.append(0.0)
            times.append(float(frame.time) if frame.time is not None else len(times) / fps)
        container.close()
        if not saw_any_mv:
            return None
        return np.asarray(curve, dtype=np.float64), np.asarray(times, dtype=np.float64), fps
    except Exception:
        return None


def _fast_pass_frame_diff(video_path: str, fps: float, frame_count: int) -> tuple[np.ndarray, np.ndarray]:
    """Fallback: decode every 10th frame at quarter resolution, frame-diff."""
    cap = cv2.VideoCapture(video_path)
    step = 10
    curve = []
    times = []
    prev = None
    idx = 0
    while True:
        ok = cap.grab()
        if not ok:
            break
        if idx % step == 0:
            ok, frame = cap.retrieve()
            if not ok:
                break
            small = cv2.resize(frame, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
            gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY).astype(np.float32)
            if prev is not None:
                diff = float(np.abs(gray - prev).mean())
                curve.append(diff)
                times.append(idx / fps)
            prev = gray
        idx += 1
    cap.release()
    return np.asarray(curve, dtype=np.float64), np.asarray(times, dtype=np.float64)


def run(video_path: str, cfg: dict) -> FastPassResult:
    t0 = time.time()
    fps, frame_count, width, height = _probe_basic(video_path)
    duration_s = frame_count / fps if fps else 0.0

    mv_result = _fast_pass_motion_vectors(video_path, cfg)
    if mv_result is not None:
        curve, times, fps = mv_result
        used_mv = True
    else:
        curve, times = _fast_pass_frame_diff(video_path, fps, frame_count)
        used_mv = False

    smooth_s = cfg.get("fast_pass", {}).get("smooth_s", 5.0)
    if len(times) > 1:
        dt = float(np.median(np.diff(times))) or (1.0 / fps)
        win = max(1, int(round(smooth_s / dt)))
    else:
        win = 1
    smoothed = _moving_average(curve, win)

    percentile = cfg.get("fast_pass", {}).get("percentile", 60)
    windows = _windows_from_curve(smoothed, times, percentile)
    if not windows and duration_s > 0:
        # Degenerate (e.g. a near-static clip): fall back to the whole thing
        # so downstream stages still have something to score.
        windows = [(0.0, duration_s)]

    return FastPassResult(
        windows=windows,
        used_motion_vectors=used_mv,
        wall_s=time.time() - t0,
        fps=fps,
        duration_s=duration_s,
        frame_count=frame_count,
        width=width,
        height=height,
    )
