"""F3 -- background model.

Samples frames uniformly across the video and takes the per-pixel median.
Median removes people because nobody occupies one pixel for more than
half the footage; a mean would leave ghosts. Used as the heatmap base,
for seat detection, and as the frontend's display background.
"""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np


def sample_reference_frame(video_path: str, n_samples: int = 300, stabilizer=None) -> np.ndarray:
    cap = cv2.VideoCapture(video_path)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 1
    n = min(n_samples, max(1, total))
    idxs = np.linspace(0, total - 1, n, dtype=int)

    frames = []
    for i in idxs:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(i))
        ok, frame = cap.read()
        if not ok:
            continue
        if stabilizer is not None:
            frame, _ = stabilizer.warp(frame)
        frames.append(frame)
    cap.release()

    if not frames:
        raise IOError(f"could not sample any frames from {video_path}")

    # Frames stabilize-crop to a fixed size; guard against the rare
    # off-by-one from rounding by cropping every frame to the min shape.
    min_h = min(f.shape[0] for f in frames)
    min_w = min(f.shape[1] for f in frames)
    stack = np.stack([f[:min_h, :min_w] for f in frames], axis=0).astype(np.float32)
    median = np.median(stack, axis=0).astype(np.uint8)
    return median


def save_reference_frame(frame: np.ndarray, room_id: str, camera_id: str, out_dir: Path) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{room_id}_{camera_id}_bg.jpg"
    cv2.imwrite(str(path), frame, [cv2.IMWRITE_JPEG_QUALITY, 90])
    return path
