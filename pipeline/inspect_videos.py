"""One-off inspection script for PIPELINE_NOTES.md (BACKEND_SPEC.md
section 0). Uses cv2 instead of ffprobe since ffprobe isn't on PATH in
this environment (imageio-ffmpeg's bundled binary is used by artifacts.py
for actual clip extraction; this script only needs container metadata,
which cv2's own backend reads fine)."""

from __future__ import annotations

import sys
from pathlib import Path

import cv2


def inspect(path: Path) -> dict:
    cap = cv2.VideoCapture(str(path))
    fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
    frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fourcc_int = int(cap.get(cv2.CAP_PROP_FOURCC))
    fourcc = "".join([chr((fourcc_int >> 8 * i) & 0xFF) for i in range(4)])
    duration_s = frame_count / fps if fps else 0.0
    ok, _ = cap.read()
    cap.release()
    return {
        "file": path.name,
        "size_mb": round(path.stat().st_size / 1e6, 1),
        "width": width,
        "height": height,
        "fps": round(fps, 2),
        "frame_count": frame_count,
        "duration_s": round(duration_s, 1),
        "codec_fourcc": fourcc,
        "readable": ok,
    }


if __name__ == "__main__":
    videos_dir = Path(sys.argv[1] if len(sys.argv) > 1 else "vedioes")
    exts = {".mp4", ".mkv", ".mov", ".avi"}
    files = sorted(p for p in videos_dir.iterdir() if p.suffix.lower() in exts)
    for f in files:
        info = inspect(f)
        print(info)
