"""Synthetic validation for screens.py, since none of the footage in
vedioes/ is actually screen-mode (auto-detection correctly picks "paper"
for all of it -- see PIPELINE_NOTES.md). Builds a fake reference frame
with a bright static rectangle (a wall/light) and a bright rectangle whose
content changes across samples (a monitor), and checks that only the
second one survives temporal validation -- this is the specific check
BACKEND_SPEC.md's addendum flags as "the difference between a working
system and noise."
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline import screens

CFG_SCREENS = {
    "bright_percentile": 85,
    "close_kernel": 15,
    "aspect_min": 1.1,
    "aspect_max": 2.2,
    "temporal_var_thresh": 25.0,
    "sample_frames": 20,
}


def _make_synthetic_video(path: Path, static_bbox, monitor_bbox, n_frames=30, size=(480, 640)):
    """Writes an image-sequence "video" (path is a %03d-pattern PNG path,
    which cv2.VideoCapture reads natively) instead of an actually encoded
    video. Lossy codecs (mp4v et al) quantize the random per-frame noise
    used below to fake "monitor content changes" into something nearly
    constant, which defeats the exact thing this test checks -- PNG frames
    keep every frame's noise intact, and CAP_PROP_FRAME_COUNT /
    POS_FRAMES work the same way over an image sequence."""
    h, w = size
    rng = np.random.default_rng(0)
    frame = None
    for i in range(n_frames):
        frame = np.full((h, w, 3), 40, dtype=np.uint8)  # dark room
        sx, sy, sw, sh = static_bbox
        frame[sy : sy + sh, sx : sx + sw] = 230  # bright, unchanging wall/light

        mx, my, mw, mh = monitor_bbox
        # Real monitor content (a slide change, a scrolled page, a video
        # cut) shifts the *region's overall brightness*, not just individual
        # pixels -- per-pixel iid noise averages itself out across
        # thousands of pixels and barely moves the regional mean, which
        # would defeat this exact test. Alternate a light "slide" and a
        # dark "slide" with per-pixel texture on top, matching what a real
        # screen capture looks like from frame to frame.
        base_level = 60.0 if i % 5 == 0 else 220.0  # occasional dark "slide"; last frame stays bright
        noise = np.clip(rng.normal(base_level, 15.0, size=(mh, mw)), 0, 255).astype(np.uint8)
        frame[my : my + mh, mx : mx + mw] = noise[..., None]

        cv2.imwrite(str(path.parent / (path.stem % i + ".png")), frame)
    return frame  # last frame stands in for the reference frame


def test_screen_mask_ignores_static_bright_region_and_keeps_monitor():
    static_bbox = (40, 40, 140, 100)     # aspect 1.4, bright, static -> should be REJECTED
    monitor_bbox = (300, 150, 180, 130)  # aspect ~1.38, bright, changing -> should be KEPT

    with tempfile.TemporaryDirectory() as tmp:
        video_path = Path(tmp) / "synthetic_%03d.png"
        ref_frame = _make_synthetic_video(video_path, static_bbox, monitor_bbox)

        result = screens.detect_and_validate(str(video_path), ref_frame, CFG_SCREENS)

        centroids = [r.centroid for r in result.regions]
        mx, my, mw, mh = monitor_bbox
        monitor_centroid = (mx + mw / 2, my + mh / 2)

        found_monitor = any(
            abs(cx - monitor_centroid[0]) < 20 and abs(cy - monitor_centroid[1]) < 20 for cx, cy in centroids
        )
        sx, sy, sw, sh = static_bbox
        static_centroid = (sx + sw / 2, sy + sh / 2)
        found_static = any(
            abs(cx - static_centroid[0]) < 20 and abs(cy - static_centroid[1]) < 20 for cx, cy in centroids
        )

        assert found_monitor, f"monitor (content changes) should be detected; regions found: {centroids}"
        assert not found_static, (
            f"static bright region (wall/light) should be rejected by temporal validation; "
            f"regions found: {centroids}"
        )

        # the mask itself should be nonzero only near the monitor, not the wall
        mask = result.mask
        sy_i, sx_i = int(static_centroid[1]), int(static_centroid[0])
        my_i, mx_i = int(monitor_centroid[1]), int(monitor_centroid[0])
        assert mask[sy_i, sx_i] == 0, "static wall leaked into the screen mask"
        assert mask[my_i, mx_i] == 255, "monitor missing from the screen mask"

        print(f"OK: {len(result.regions)} region(s) validated, monitor kept, static wall rejected.")


if __name__ == "__main__":
    test_screen_mask_ignores_static_bright_region_and_keeps_monitor()
    print("Screen detection validation passed.")
