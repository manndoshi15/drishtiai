"""Screen detection and masking (BACKEND_SPEC.md addendum, screen mode
only). Runs after F3 background model, before F4 seat detection.

Monitors are bright, static, roughly rectangular regions. Found once on
the reference frame, validated temporally (a monitor's content changes;
a bright wall does not), then used two ways: to zero motion in the
monitor rectangles themselves (screen.mask_enabled) and to anchor seat
detection in monitor mode (seats.py).
"""

from __future__ import annotations

from dataclasses import dataclass, field

import cv2
import numpy as np


@dataclass
class ScreenRegion:
    bbox: tuple[int, int, int, int]  # x, y, w, h
    centroid: tuple[float, float]
    temporal_var: float


@dataclass
class ScreenDetectionResult:
    regions: list[ScreenRegion] = field(default_factory=list)
    mask: np.ndarray | None = None  # uint8, 255 where a screen sits (pre-dilate)


def _candidate_quads(reference_frame_bgr: np.ndarray, cfg_screens: dict) -> list[tuple[int, int, int, int]]:
    gray = cv2.cvtColor(reference_frame_bgr, cv2.COLOR_BGR2GRAY)
    thresh_val = np.percentile(gray, cfg_screens.get("bright_percentile", 85))
    _, bright = cv2.threshold(gray, thresh_val, 255, cv2.THRESH_BINARY)

    k = cfg_screens.get("close_kernel", 15)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))
    closed = cv2.morphologyEx(bright, cv2.MORPH_CLOSE, kernel)

    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    h_img, w_img = gray.shape[:2]
    frame_area = h_img * w_img
    min_area = frame_area * 0.002   # a monitor should be at least ~0.2% of frame
    max_area = frame_area * 0.25    # and not implausibly large

    aspect_min = cfg_screens.get("aspect_min", 1.1)
    aspect_max = cfg_screens.get("aspect_max", 2.2)

    quads = []
    for c in contours:
        area = cv2.contourArea(c)
        if area < min_area or area > max_area:
            continue
        peri = cv2.arcLength(c, True)
        approx = cv2.approxPolyDP(c, 0.02 * peri, True)
        if not (4 <= len(approx) <= 6):
            continue
        x, y, w, h = cv2.boundingRect(approx)
        if h == 0:
            continue
        aspect = w / h
        if not (aspect_min <= aspect <= aspect_max):
            continue
        quads.append((x, y, w, h))
    return quads


def _temporal_variance(video_path: str, bbox: tuple[int, int, int, int], n_samples: int, stabilizer=None) -> float:
    x, y, w, h = bbox
    cap = cv2.VideoCapture(video_path)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 1
    idxs = np.linspace(0, total - 1, min(n_samples, max(2, total)), dtype=int)

    means = []
    for i in idxs:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(i))
        ok, frame = cap.read()
        if not ok:
            continue
        if stabilizer is not None:
            frame, _ = stabilizer.warp(frame)
        fh, fw = frame.shape[:2]
        x0, y0, x1, y1 = max(0, x), max(0, y), min(fw, x + w), min(fh, y + h)
        if x1 <= x0 or y1 <= y0:
            continue
        roi = cv2.cvtColor(frame[y0:y1, x0:x1], cv2.COLOR_BGR2GRAY)
        means.append(float(roi.mean()))
    cap.release()
    if len(means) < 2:
        return 0.0
    return float(np.var(means))


def detect_and_validate(
    video_path: str,
    reference_frame_bgr: np.ndarray,
    cfg_screens: dict,
    stabilizer=None,
) -> ScreenDetectionResult:
    quads = _candidate_quads(reference_frame_bgr, cfg_screens)
    var_thresh = cfg_screens.get("temporal_var_thresh", 25.0)
    n_samples = cfg_screens.get("sample_frames", 40)

    regions: list[ScreenRegion] = []
    for bbox in quads:
        tvar = _temporal_variance(video_path, bbox, n_samples, stabilizer)
        if tvar < var_thresh:
            # Bright but static -- a wall, a light fixture, a window. Not a
            # monitor: monitor content changes, walls don't.
            continue
        x, y, w, h = bbox
        regions.append(ScreenRegion(bbox=bbox, centroid=(x + w / 2, y + h / 2), temporal_var=tvar))

    h_img, w_img = reference_frame_bgr.shape[:2]
    mask = np.zeros((h_img, w_img), dtype=np.uint8)
    for r in regions:
        x, y, w, h = r.bbox
        mask[y : y + h, x : x + w] = 255

    return ScreenDetectionResult(regions=regions, mask=mask)


def dilate_mask(mask: np.ndarray, mask_dilate: int) -> np.ndarray:
    if mask_dilate <= 0:
        return mask
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (mask_dilate, mask_dilate))
    return cv2.dilate(mask, kernel)


def detect_profile(video_path: str, reference_frame_bgr: np.ndarray, cfg_screens: dict, expected_seats: int) -> tuple[str, dict]:
    """profile: auto -- inspect the reference frame and decide screen vs
    paper. Returns (profile_name, evidence) for logging."""
    result = detect_and_validate(video_path, reference_frame_bgr, cfg_screens)
    n_found = len(result.regions)
    ratio = n_found / expected_seats if expected_seats else 0.0
    profile = "screen" if ratio > 0.60 else "paper"
    evidence = {
        "monitors_found": n_found,
        "expected_seats": expected_seats,
        "ratio": round(ratio, 3),
        "threshold": 0.60,
    }
    return profile, evidence
