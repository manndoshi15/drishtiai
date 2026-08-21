"""F2 -- homography stabilization.

Slight camera shake registers as full-frame motion and everything
downstream (background model, seat detection, scoring) depends on this
being removed first. Chains against a fixed anchor frame, not the
previous frame, or error accumulates as drift; re-anchors periodically so
a single bad match doesn't poison the rest of the video.
"""

from __future__ import annotations

import cv2
import numpy as np


class Stabilizer:
    def __init__(self, cfg: dict):
        s = cfg.get("stabilize", {})
        self.enabled = s.get("enabled", True)
        self.orb = cv2.ORB_create(nfeatures=s.get("orb_features", 1000))
        self.matcher = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True)
        self.min_inliers = s.get("min_inliers", 30)
        self.reanchor_every = s.get("reanchor_every", 300)
        self.crop_pct = s.get("crop_pct", 0.03)
        self.detect_scale = 0.5

        self._anchor_gray_small = None
        self._anchor_kp = None
        self._anchor_desc = None
        self._frame_i = 0
        self.flagged_frames: list[int] = []

    def _detect(self, gray_small: np.ndarray):
        kp, desc = self.orb.detectAndCompute(gray_small, None)
        return kp, desc

    def set_anchor(self, frame_bgr: np.ndarray) -> None:
        small = cv2.resize(frame_bgr, None, fx=self.detect_scale, fy=self.detect_scale)
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        self._anchor_gray_small = gray
        self._anchor_kp, self._anchor_desc = self._detect(gray)
        self._frame_i = 0

    def warp(self, frame_bgr: np.ndarray) -> tuple[np.ndarray, bool]:
        """Returns (stabilized_and_cropped_frame, ok). ok is False when the
        frame was passed through unwarped because inliers were too low --
        the caller should flag it rather than trust it."""
        if not self.enabled:
            return self._crop(frame_bgr), True

        if self._anchor_gray_small is None:
            self.set_anchor(frame_bgr)
            return self._crop(frame_bgr), True

        if self._frame_i > 0 and self._frame_i % self.reanchor_every == 0:
            self.set_anchor(frame_bgr)
            return self._crop(frame_bgr), True

        h, w = frame_bgr.shape[:2]
        small = cv2.resize(frame_bgr, None, fx=self.detect_scale, fy=self.detect_scale)
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        kp, desc = self._detect(gray)
        self._frame_i += 1

        if desc is None or self._anchor_desc is None or len(desc) < 4 or len(self._anchor_desc) < 4:
            self.flagged_frames.append(self._frame_i)
            return self._crop(frame_bgr), False

        matches = self.matcher.match(self._anchor_desc, desc)
        matches = sorted(matches, key=lambda m: m.distance)[:150]
        if len(matches) < 4:
            self.flagged_frames.append(self._frame_i)
            return self._crop(frame_bgr), False

        src = np.float32([self._anchor_kp[m.queryIdx].pt for m in matches]).reshape(-1, 1, 2)
        dst = np.float32([kp[m.trainIdx].pt for m in matches]).reshape(-1, 1, 2)
        H_small, mask = cv2.findHomography(dst, src, cv2.RANSAC, 3.0)

        inliers = int(mask.sum()) if mask is not None else 0
        if H_small is None or inliers < self.min_inliers:
            self.flagged_frames.append(self._frame_i)
            return self._crop(frame_bgr), False

        scale = self.detect_scale
        S = np.diag([scale, scale, 1.0])
        H_full = S @ H_small @ np.linalg.inv(S)

        warped = cv2.warpPerspective(frame_bgr, H_full, (w, h))
        return self._crop(warped), True

    def _crop(self, frame: np.ndarray) -> np.ndarray:
        if self.crop_pct <= 0:
            return frame
        h, w = frame.shape[:2]
        dy, dx = int(h * self.crop_pct), int(w * self.crop_pct)
        return frame[dy : h - dy, dx : w - dx]
