"""F13 -- clips, heatmap.

Clips: ffmpeg stream-copy with 2s padding each side for context; if the
copy seek lands off a keyframe the clip starts black, so retry once
without -c copy. Heatmap: log-scaled (a few hotspots would otherwise wash
out everything else), colour-mapped, alpha-blended over the reference
frame.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import cv2
import numpy as np


def _ffmpeg_bin() -> str:
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return "ffmpeg"  # let it fail loudly if truly unavailable


def extract_clip(video_path: str, start_s: float, end_s: float, out_path: Path, pad_s: float = 2.0) -> bool:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg = _ffmpeg_bin()
    seek = max(0.0, start_s - pad_s)
    dur = (end_s - start_s) + 2 * pad_s

    def _run(copy_codec: bool) -> subprocess.CompletedProcess:
        args = [ffmpeg, "-y", "-ss", str(seek), "-i", video_path, "-t", str(dur)]
        args += ["-c", "copy"] if copy_codec else ["-c:v", "libx264", "-preset", "veryfast", "-an"]
        args.append(str(out_path))
        return subprocess.run(args, capture_output=True)

    result = _run(copy_codec=True)
    ok = result.returncode == 0 and out_path.exists() and out_path.stat().st_size > 1024
    if not ok:
        # Seek likely landed off a keyframe (starts black) -- retry with a
        # real re-encode instead of a stream copy.
        result = _run(copy_codec=False)
        ok = result.returncode == 0 and out_path.exists() and out_path.stat().st_size > 1024
    return ok


def build_heatmap(reference_frame_bgr: np.ndarray, accumulated_motion: np.ndarray, out_path: Path, alpha: float = 0.5) -> Path:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    h, w = reference_frame_bgr.shape[:2]
    motion_resized = cv2.resize(accumulated_motion.astype(np.float32), (w, h))

    # log scaling: a few hotspots otherwise wash out everything else
    log_motion = np.log1p(motion_resized)
    norm = log_motion / (log_motion.max() + 1e-9)
    norm_u8 = (norm * 255).astype(np.uint8)

    colored = cv2.applyColorMap(norm_u8, cv2.COLORMAP_JET)
    blended = cv2.addWeighted(colored, alpha, reference_frame_bgr, 1 - alpha, 0)
    cv2.imwrite(str(out_path), blended, [cv2.IMWRITE_PNG_COMPRESSION, 6])
    return out_path
