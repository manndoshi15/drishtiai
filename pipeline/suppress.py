"""F5 -- noise suppression. Three distinct sources, three fixes.

Fans / flicker: FFT the temporal signal, drop DC, flag pixels whose
largest remaining bin dominates the spectrum -- that's a periodic
oscillator, not a person. Illumination: difference chromaticity, not raw
grayscale, so brightness swings cancel. Shadows: MOG2's own shadow flag.
"""

from __future__ import annotations

import cv2
import numpy as np


def periodic_mask(video_path: str, cfg_periodic: dict, stabilizer=None) -> np.ndarray:
    """Sample fft_frames consecutive frames from a quiet (early, low-
    motion-vector) section at 320x180 grayscale, FFT along time, flag
    pixels dominated by one non-DC frequency (fan blades, flicker)."""
    if not cfg_periodic.get("enabled", True):
        return np.zeros((180, 320), dtype=np.uint8)

    n_frames = cfg_periodic.get("fft_frames", 512)
    cap = cv2.VideoCapture(video_path)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 1
    n = min(n_frames, total)

    stack = np.empty((n, 180, 320), dtype=np.float32)
    got = 0
    for i in range(n):
        ok, frame = cap.read()
        if not ok:
            break
        if stabilizer is not None:
            frame, _ = stabilizer.warp(frame)
        small = cv2.resize(frame, (320, 180), interpolation=cv2.INTER_AREA)
        stack[got] = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY).astype(np.float32)
        got += 1
    cap.release()

    if got < 8:
        return np.zeros((180, 320), dtype=np.uint8)
    stack = stack[:got]

    stack -= stack.mean(axis=0, keepdims=True)
    spectrum = np.fft.rfft(stack, axis=0)
    power = np.abs(spectrum) ** 2
    power[0] = 0  # drop DC bin

    total_energy = power.sum(axis=0) + 1e-9
    peak_energy = power.max(axis=0)
    ratio = peak_energy / total_energy

    thresh = cfg_periodic.get("ratio_thresh", 0.40)
    mask = (ratio > thresh).astype(np.uint8) * 255

    dilate = cfg_periodic.get("dilate", 5)
    if dilate > 0:
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (dilate, dilate))
        mask = cv2.dilate(mask, kernel)
    return mask


def to_chromaticity(frame_bgr: np.ndarray) -> np.ndarray:
    """r = R/(R+G+B), g = G/(R+G+B). Differencing here cancels brightness
    swings since the ratio is preserved under uniform illumination change."""
    f = frame_bgr.astype(np.float32) + 1e-3
    total = f[..., 0] + f[..., 1] + f[..., 2]
    r = f[..., 2] / total
    g = f[..., 1] / total
    return np.stack([r, g], axis=-1)


class ShadowAwareBackgroundSubtractor:
    """Thin wrapper over MOG2 with detectShadows=True. Shadow pixels come
    back as 127; threshold at 200 to drop them, keep only real foreground."""

    def __init__(self):
        self.mog2 = cv2.createBackgroundSubtractorMOG2(detectShadows=True)

    def apply(self, frame_bgr: np.ndarray) -> np.ndarray:
        fg = self.mog2.apply(frame_bgr)
        _, fg_no_shadow = cv2.threshold(fg, 200, 255, cv2.THRESH_BINARY)
        return fg_no_shadow


def clean_mask(mask: np.ndarray, min_component_px: int = 40) -> np.ndarray:
    """3x3 morphological opening, then drop components under min_component_px."""
    kernel = np.ones((3, 3), np.uint8)
    opened = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(opened, connectivity=8)
    out = np.zeros_like(opened)
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_AREA] >= min_component_px:
            out[labels == i] = 255
    return out
