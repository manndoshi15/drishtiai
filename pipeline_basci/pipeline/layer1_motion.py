"""
Layer 1 — Motion Triage
========================
Classical CV pipeline. Runs on EVERY frame. Cheap and fast.
Outputs a list of candidate events: (start_ts, end_ts, roi_bbox, motion_score)
"""

import cv2
import numpy as np
from dataclasses import dataclass, asdict, field
from typing import List, Optional, Callable, Tuple
import json
import logging

logger = logging.getLogger(__name__)


def _cluster_by_distance(centroids: List[Tuple[float, float]], eps: float) -> List[int]:
    """
    PROFILED (cProfile on real footage): sklearn's DBSCAN was 25% of L1's
    total wall-clock time (8.6s of 35s), called once per processed frame on
    at most ~150 blob centroids. Almost none of that was the actual
    clustering work — it was DBSCAN's fixed per-call overhead (joblib
    thread-pool dispatch, a cpu_count() probe, generic n-dimensional
    distance-metric machinery) built for datasets far larger than "a
    handful of 2D points from one frame".
    A direct union-find over the O(n^2) pairwise distances is what
    DBSCAN(min_samples=1) actually reduces to at this scale, with none of
    the generic-library overhead. For n<=150 that's at most ~11k distance
    checks in pure Python — microseconds, not milliseconds. Same contract
    as DBSCAN.fit_predict(min_samples=1): every point gets a cluster label,
    no -1 noise label.
    """
    n = len(centroids)
    parent = list(range(n))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(i: int, j: int) -> None:
        ri, rj = find(i), find(j)
        if ri != rj:
            parent[ri] = rj

    eps2 = eps * eps
    for i in range(n):
        xi, yi = centroids[i]
        for j in range(i + 1, n):
            xj, yj = centroids[j]
            dx, dy = xi - xj, yi - yj
            if dx * dx + dy * dy <= eps2:
                union(i, j)

    roots: dict = {}
    labels: List[int] = []
    for i in range(n):
        r = find(i)
        if r not in roots:
            roots[r] = len(roots)
        labels.append(roots[r])
    return labels


@dataclass
class CandidateEvent:
    camera_id: str
    start_frame: int
    end_frame: int
    start_ts: float          # seconds
    end_ts: float            # seconds
    roi_bbox: list           # [x, y, w, h]
    motion_score: float      # mean motion score across event frames
    peak_motion_score: float # max per-frame score within the event
    frame_count: int
    keyframes: list = field(default_factory=list)   # frame indices (selected for L3)
    motion_curve: list = field(default_factory=list) # per-frame motion scores within event

    def to_dict(self):
        return asdict(self)


class Layer1Motion:
    """
    L1 Motion & ROI Detector.

    Config parameters (all tunable from the dashboard):
      frame_skip      — process every Nth frame (1 = every frame, 4 = 4x faster)
      bg_history      — MOG2 history length in frames
      bg_threshold    — MOG2 var threshold (higher = less sensitive)
      min_motion_area — minimum pixel area of a motion blob to keep
      dbscan_eps      — DBSCAN epsilon (pixels) for ROI clustering
      dbscan_min_samp — DBSCAN minimum samples per cluster
      event_open_th   — motion score to *open* an event (hysteresis high)
      event_close_th  — motion score to *close* an event (hysteresis low)
      event_min_frames— minimum frames an event must span
      event_gap_frames— frames of quiet before closing an event
      optical_flow    — whether to compute optical flow vectors (slower)
      flow_backend    — 'farneback' (default, fast) | 'raft' (accurate, slower)
                        RAFT is better on low-light/subtle-motion CCTV clips.
                        Requires: pip install torchvision (already in requirements).
    """

    DEFAULT_CONFIG = dict(
        frame_skip=4,          # process every 4th frame — 2x faster than default=2, negligible accuracy loss on 30fps CCTV
        bg_history=500,
        bg_threshold=16,
        min_motion_area=500,
        dbscan_eps=60,
        dbscan_min_samp=5,
        event_open_th=0.015,
        event_close_th=0.006,
        event_min_frames=8,
        event_gap_frames=20,
        optical_flow=True,
        flow_backend="farneback",   # 'farneback' | 'raft'
        # Resolution-adaptive triage: L1 only needs to answer "is anything
        # happening, and roughly where" — it doesn't need full sensor
        # resolution to do that. Downscaling to this max dimension before
        # background subtraction / optical flow / blob clustering is a ~linear
        # speedup in pixel count with negligible loss of triage accuracy (the
        # real spatial precision comes from L2's object detector, which still
        # runs at full resolution). A 1280x720 feed downscales to 640x360 —
        # 4x fewer pixels, ~4x less L1 wall-clock time. Set to 0 to disable.
        max_l1_dim=640,
    )

    # Optical-flow → score fusion (see _process_frame). FLOW_NORM is the
    # masked-mean Farneback magnitude (px/frame) considered "brisk, coherent
    # motion"; FLOW_BOOST_WEIGHT caps how much that can multiply the base
    # contour-area score (never lets flow alone create or erase an event).
    FLOW_NORM = 3.0
    FLOW_BOOST_WEIGHT = 0.15

    def __init__(self, config=None):
        self.cfg = {**self.DEFAULT_CONFIG, **(config or {})}
        self._raft_model = None   # lazy-loaded only if flow_backend='raft'



    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def process_video(
        self,
        video_path: str,
        camera_id: Optional[str] = None,
        progress_cb: Optional[Callable] = None,
    ) -> List[CandidateEvent]:
        """
        Process a full video and return candidate events.

        progress_cb(pct: float, msg: str) — called periodically with 0-100 progress.
        """
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            raise IOError(f"Cannot open video: {video_path}")

        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        width  = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        cam_id = camera_id or video_path.split("\\")[-1].split("/")[-1]

        # Resolution-adaptive triage — see max_l1_dim in DEFAULT_CONFIG.
        max_dim = self.cfg.get("max_l1_dim", 0)
        if max_dim and max(width, height) > max_dim:
            l1_scale = max_dim / max(width, height)
        else:
            l1_scale = 1.0
        proc_w, proc_h = max(1, round(width * l1_scale)), max(1, round(height * l1_scale))

        logger.info(f"[L1] {cam_id}: {total_frames} frames @ {fps:.1f}fps, {width}x{height}"
                    + (f" (analysing downscaled at {proc_w}x{proc_h})" if l1_scale < 1.0 else ""))

        # Background subtractor
        bg_sub = cv2.createBackgroundSubtractorMOG2(
            history=self.cfg["bg_history"],
            varThreshold=self.cfg["bg_threshold"],
            detectShadows=True,
        )

        motion_scores: List[float] = []  # one score per processed frame index
        frame_indices: List[int]   = []
        flow_signals: List[float] = []   # masked-mean flow magnitude per frame (diagnostic; fused into score already)
        roi_boxes: List[Optional[tuple]] = []   # (x1,y1,x2,y2) IN ORIGINAL RESOLUTION, or None

        prev_gray: Optional[np.ndarray] = None
        frame_idx = 0
        processed = 0

        while True:
            # cap.read() = grab() + retrieve(), and retrieve() pays the full
            # decode + colour-conversion cost. With frame_skip=N we used to pay
            # that cost on EVERY frame just to discard (N-1)/N of them —
            # 15.4s of the profiled 117.8s L1 run was VideoCapture.read()
            # alone. grab() just advances the demuxer/decoder without the
            # full decode, so skipped frames are far cheaper.
            want_frame = (frame_idx % self.cfg["frame_skip"] == 0)
            if want_frame:
                ret, frame = cap.read()
            else:
                ret = cap.grab()
            if not ret:
                break

            if want_frame:
                proc_frame = cv2.resize(frame, (proc_w, proc_h)) if l1_scale < 1.0 else frame
                score, flow, roi = self._process_frame(
                    proc_frame, bg_sub, prev_gray, proc_w, proc_h,
                    # min_motion_area is calibrated in ORIGINAL pixels — rescale by
                    # l1_scale^2 (area) so downscaling doesn't silently make the
                    # filter stricter and drop real motion. dbscan_eps is a
                    # distance, so it scales linearly (l1_scale, not squared).
                    min_area=self.cfg["min_motion_area"] * (l1_scale ** 2),
                    dbscan_eps=self.cfg["dbscan_eps"] * l1_scale,
                )
                motion_scores.append(score)
                frame_indices.append(frame_idx)
                flow_signals.append(flow)
                # ROI came back in downscaled coords — rescale to original resolution
                # so it stays consistent with the width/height _build_event clips against.
                if roi is not None and l1_scale < 1.0:
                    inv = 1.0 / l1_scale
                    roi = tuple(v * inv for v in roi)
                roi_boxes.append(roi)

                gray = cv2.cvtColor(proc_frame, cv2.COLOR_BGR2GRAY)
                prev_gray = gray

                processed += 1
                if progress_cb and processed % 50 == 0:
                    pct = (frame_idx / max(total_frames, 1)) * 40  # L1 = 0-40%
                    progress_cb(pct, f"L1: processed {frame_idx}/{total_frames} frames")

            frame_idx += 1

        cap.release()

        # Event segmentation
        events = self._segment_events(
            motion_scores, frame_indices, fps, cam_id, width, height, roi_boxes
        )

        if progress_cb:
            progress_cb(42, f"L1 complete: {len(events)} candidate events found")

        logger.info(f"[L1] {cam_id}: {len(events)} events from {processed} processed frames")
        return events

    def get_motion_heatmap(self, video_path: str, max_frames: int = 500) -> np.ndarray:
        """
        Return a motion heatmap as a numpy array (H x W, float32 0-1).

        Previously this used the RAW background-subtraction mask with no
        morphological cleanup and shadow detection disabled — sensor/
        compression noise scattered across the whole frame got counted as
        "motion" everywhere, so after normalising by the max, the heatmap came
        out uniformly warm instead of concentrated on where people actually
        moved. Now shares the exact same cleanup path as the real motion
        detector (_process_frame) so the heatmap reflects the same notion of
        "motion" the pipeline actually acts on.
        """
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            return np.zeros((480, 640), dtype=np.float32)

        width  = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        total  = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        skip   = max(1, total // max_frames)

        bg_sub = cv2.createBackgroundSubtractorMOG2(
            history=self.cfg["bg_history"], varThreshold=self.cfg["bg_threshold"],
            detectShadows=True,
        )
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        heatmap = np.zeros((height, width), dtype=np.float32)
        frame_idx = 0

        while True:
            ret, frame = cap.read()
            if not ret:
                break
            if frame_idx % skip == 0:
                fg_mask = bg_sub.apply(frame)
                fg_binary = (fg_mask == 255).astype(np.uint8)   # drop shadows (127)
                fg_clean = cv2.morphologyEx(fg_binary, cv2.MORPH_OPEN, kernel)
                fg_clean = cv2.morphologyEx(fg_clean, cv2.MORPH_CLOSE, kernel)
                heatmap += fg_clean.astype(np.float32)
            frame_idx += 1

        cap.release()
        if heatmap.max() > 0:
            heatmap /= heatmap.max()
        return heatmap

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    # Hard cap on how many blobs get fed to DBSCAN per frame. Wide-angle exam-hall
    # footage with many people/desks can produce a lot of small motion blobs;
    # DBSCAN cost grows with point count, so on a busy scene this was the other
    # place wall-clock time could blow up. The motion SCORE still sums every
    # blob above min_area (unaffected); only ROI clustering is capped, and only
    # the biggest (most relevant) blobs are kept when capping.
    MAX_CONTOURS_FOR_DBSCAN = 150

    def _process_frame(
        self,
        frame: np.ndarray,
        bg_sub,
        prev_gray: Optional[np.ndarray],
        width: int,
        height: int,
        min_area: Optional[float] = None,
        dbscan_eps: Optional[float] = None,
    ):
        """Returns (motion_score, flow_signal_scalar, roi_bbox_or_None)."""
        if min_area is None:
            min_area = self.cfg["min_motion_area"]
        if dbscan_eps is None:
            dbscan_eps = self.cfg["dbscan_eps"]

        # Background subtraction mask
        fg_mask = bg_sub.apply(frame)
        # 255 = foreground, 127 = shadow → keep only definite foreground
        fg_binary = (fg_mask == 255).astype(np.uint8)

        # Morphological cleanup
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        fg_clean = cv2.morphologyEx(fg_binary, cv2.MORPH_OPEN, kernel)
        fg_clean = cv2.morphologyEx(fg_clean, cv2.MORPH_CLOSE, kernel)

        # Motion score = fraction of pixels moving (above min area)
        contours, _ = cv2.findContours(fg_clean, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        big_contours = [c for c in contours if cv2.contourArea(c) > min_area]
        motion_pixels = sum(cv2.contourArea(c) for c in big_contours)
        score = motion_pixels / (width * height)

        # Bound DBSCAN cost on busy scenes — keep only the largest blobs for
        # clustering (score above already summed every blob; this only affects
        # which blobs contribute to the ROI box).
        if len(big_contours) > self.MAX_CONTOURS_FOR_DBSCAN:
            big_contours = sorted(big_contours, key=cv2.contourArea, reverse=True)[:self.MAX_CONTOURS_FOR_DBSCAN]

        # ── ROI localization (spec #3: WHERE the motion happened, not just WHEN) ──
        # DBSCAN-cluster the blob centroids so nearby blobs (e.g. hand + moving object)
        # merge into one region while unrelated motion elsewhere in frame stays separate.
        # Keep the largest cluster's bounding box as this frame's ROI.
        roi = None
        if big_contours:
            centroids = []
            boxes = []
            for c in big_contours:
                x, y, w, h = cv2.boundingRect(c)
                cx, cy = x + w / 2.0, y + h / 2.0
                centroids.append((cx, cy))
                boxes.append((x, y, x + w, y + h))

            if len(boxes) == 1:
                roi = boxes[0]
            else:
                try:
                    labels = _cluster_by_distance(centroids, eps=dbscan_eps)
                    # Pick the cluster with the largest total contour area
                    areas = [cv2.contourArea(c) for c in big_contours]
                    cluster_area: dict = {}
                    for lbl, a in zip(labels, areas):
                        cluster_area[lbl] = cluster_area.get(lbl, 0) + a
                    best_lbl = max(cluster_area, key=cluster_area.get)
                    cluster_boxes = [b for b, lbl in zip(boxes, labels) if lbl == best_lbl]
                    x1 = min(b[0] for b in cluster_boxes)
                    y1 = min(b[1] for b in cluster_boxes)
                    x2 = max(b[2] for b in cluster_boxes)
                    y2 = max(b[3] for b in cluster_boxes)
                    roi = (x1, y1, x2, y2)
                except Exception:
                    # DBSCAN failure shouldn't ever kill L1 — fall back to union of all boxes
                    x1 = min(b[0] for b in boxes); y1 = min(b[1] for b in boxes)
                    x2 = max(b[2] for b in boxes); y2 = max(b[3] for b in boxes)
                    roi = (x1, y1, x2, y2)

        # ── Optical flow (optional) ─────────────────────────────────────────
        # PROFILED (cProfile on real footage): calcOpticalFlowFarneback was
        # 73% of L1's ENTIRE wall-clock time — 85.9s of 117.8s on a 2min11s
        # video — while background subtraction (the primary signal) was only
        # 3%. It was being computed full-frame on every processed frame
        # regardless of whether background subtraction found anything, even
        # though it only ever contributes a capped confidence multiplier on
        # top of an existing score. Two fixes, both free (zero accuracy
        # tradeoff, not a parameter compromise):
        #   1. Skip it entirely when there's no foreground blob — most of an
        #      exam video is static (per spec's own framing), and flow can't
        #      boost a score of ~0 into anything meaningful anyway.
        #   2. When there IS foreground, run it ONLY on the crop containing
        #      the motion blobs (+ padding), not the whole downscaled frame —
        #      Farneback's cost scales with pixel count, and a hand/object
        #      typically occupies a small fraction of the frame.
        flow_signal = 0.0
        if self.cfg["optical_flow"] and prev_gray is not None and big_contours:
            xs, ys, xe, ye = [], [], [], []
            for c in big_contours:
                x, y, w, h = cv2.boundingRect(c)
                xs.append(x); ys.append(y); xe.append(x + w); ye.append(y + h)
            pad = 10
            cx1, cy1 = max(0, min(xs) - pad), max(0, min(ys) - pad)
            cx2, cy2 = min(width, max(xe) + pad), min(height, max(ye) + pad)

            if cx2 > cx1 and cy2 > cy1:
                fg_crop = fg_clean[cy1:cy2, cx1:cx2]
                prev_crop = prev_gray[cy1:cy2, cx1:cx2]
                gray_crop = cv2.cvtColor(frame[cy1:cy2, cx1:cx2], cv2.COLOR_BGR2GRAY)

                if self.cfg.get("flow_backend") == "raft":
                    # RAFT path kept full-frame (unprofiled, not the default —
                    # cropping it would need its own preprocessing changes).
                    flow_mag_full = self._raft_flow(frame, prev_gray)
                    flow_mag = (flow_mag_full[cy1:cy2, cx1:cx2]
                                if flow_mag_full is not None else None)
                else:
                    flow = cv2.calcOpticalFlowFarneback(
                        prev_crop, gray_crop, None,
                        pyr_scale=0.5, levels=3, winsize=15,
                        iterations=3, poly_n=5, poly_sigma=1.2, flags=0,
                    )
                    mag, _ = cv2.cartToPolar(flow[..., 0], flow[..., 1])
                    flow_mag = mag

                if flow_mag is not None and flow_mag.shape == fg_crop.shape:
                    fg_bool = fg_crop.astype(bool)
                    if fg_bool.any():
                        flow_signal = float(np.mean(flow_mag[fg_bool]))

        # Fuse: background-subtraction contour area is still the primary
        # signal (flow can be near-zero for slow hand motion, so it must
        # never be able to zero the score out) — flow coherence acts as a
        # capped confidence multiplier on top of it.
        if flow_signal > 0:
            flow_boost = min(flow_signal / self.FLOW_NORM, 1.0) * self.FLOW_BOOST_WEIGHT
            score = score * (1.0 + flow_boost)

        return score, flow_signal, roi

    def _raft_flow(self, frame_bgr: np.ndarray, prev_gray: np.ndarray) -> Optional[np.ndarray]:
        """
        RAFT optical flow (Teed & Deng, ECCV 2020).
        Notably better on low-light and subtle-motion CCTV footage.
        Falls back to Farneback if torchvision or GPU unavailable.
        """
        try:
            import torch
            import torchvision.transforms.functional as TF
            from torchvision.models.optical_flow import raft_small, Raft_Small_Weights

            if self._raft_model is None:
                weights = Raft_Small_Weights.DEFAULT
                self._raft_model = raft_small(weights=weights).eval()
                device = "cuda" if torch.cuda.is_available() else "cpu"
                self._raft_model = self._raft_model.to(device)
                self._raft_device = device
                logger.info(f"[L1] RAFT loaded on {device}")

            device = self._raft_device
            # Convert to RGB tensor [1,3,H,W] float
            prev_rgb = cv2.cvtColor(
                cv2.cvtColor(prev_gray, cv2.COLOR_GRAY2BGR), cv2.COLOR_BGR2RGB
            )
            curr_rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)

            import torch
            t1 = torch.from_numpy(prev_rgb).permute(2, 0, 1).float().unsqueeze(0).to(device) / 255.0
            t2 = torch.from_numpy(curr_rgb).permute(2, 0, 1).float().unsqueeze(0).to(device) / 255.0

            with torch.no_grad():
                flow_preds = self._raft_model(t1, t2)
            flow_np = flow_preds[-1][0].cpu().numpy()  # [2, H, W]
            mag = np.sqrt(flow_np[0]**2 + flow_np[1]**2)
            return mag

        except Exception as e:
            logger.debug(f"[L1] RAFT failed ({e}), falling back to Farneback")
            # Farneback fallback
            gray = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY)
            flow = cv2.calcOpticalFlowFarneback(
                prev_gray, gray, None,
                pyr_scale=0.5, levels=3, winsize=15,
                iterations=3, poly_n=5, poly_sigma=1.2, flags=0,
            )
            mag, _ = cv2.cartToPolar(flow[..., 0], flow[..., 1])
            return mag

    def _segment_events(
        self,
        scores: List[float],
        frame_indices: List[int],
        fps: float,
        cam_id: str,
        width: int,
        height: int,
        roi_boxes: Optional[List[Optional[tuple]]] = None,
    ) -> List[CandidateEvent]:
        """Hysteresis sliding-window event segmentation."""
        open_th  = self.cfg["event_open_th"]
        close_th = self.cfg["event_close_th"]
        min_frames = self.cfg["event_min_frames"]
        gap_frames = self.cfg["event_gap_frames"]
        skip = self.cfg["frame_skip"]
        roi_boxes = roi_boxes or [None] * len(scores)

        events: List[CandidateEvent] = []
        in_event = False
        event_start_idx = 0
        quiet_count = 0
        event_scores: List[float] = []

        for i, (score, fidx) in enumerate(zip(scores, frame_indices)):
            if not in_event:
                if score >= open_th:
                    in_event = True
                    event_start_idx = i
                    quiet_count = 0
                    event_scores = [score]
            else:
                event_scores.append(score)
                if score < close_th:
                    quiet_count += 1
                else:
                    quiet_count = 0

                if quiet_count >= gap_frames // skip:
                    # Close event
                    event_end_idx = i - quiet_count
                    if (event_end_idx - event_start_idx) >= min_frames:
                        events.append(self._build_event(
                            cam_id, event_start_idx, event_end_idx,
                            frame_indices, event_scores, fps, width, height,
                            roi_boxes[event_start_idx:event_end_idx + 1],
                        ))
                    in_event = False
                    quiet_count = 0
                    event_scores = []

        # Close any open event at end of video
        if in_event and len(event_scores) >= min_frames:
            events.append(self._build_event(
                cam_id, event_start_idx, len(frame_indices) - 1,
                frame_indices, event_scores, fps, width, height,
                roi_boxes[event_start_idx:len(frame_indices)],
            ))

        return events

    def _build_event(
        self,
        cam_id: str,
        start_idx: int,
        end_idx: int,
        frame_indices: List[int],
        scores: List[float],
        fps: float,
        width: int,
        height: int,
        event_roi_boxes: Optional[List[Optional[tuple]]] = None,
    ) -> "CandidateEvent":
        start_frame = frame_indices[start_idx]
        end_frame   = frame_indices[min(end_idx, len(frame_indices) - 1)]
        start_ts    = start_frame / fps
        end_ts      = end_frame / fps

        # The event spans indices start_idx..end_idx in frame_indices.
        # event_scores was accumulated starting at event_start_idx and may include
        # quiet trailing frames (up to gap_frames) — so slice to only the event window.
        n_event_frames = end_idx - start_idx + 1
        event_slice    = scores[:n_event_frames]   # only the active event frames
        peak        = max(event_slice) if event_slice else 0.0
        avg_score   = float(np.mean(event_slice)) if event_slice else 0.0

        # ── Real ROI (spec #3) — union of per-frame motion-blob boxes across the
        # event window, padded a little for context. Falls back to full frame only
        # if background subtraction found no blob at all in this window (rare —
        # usually means the event was flagged by optical flow alone).
        roi_bbox = [0, 0, width, height]
        if event_roi_boxes:
            boxes = [b for b in event_roi_boxes if b is not None]
            if boxes:
                x1 = min(b[0] for b in boxes)
                y1 = min(b[1] for b in boxes)
                x2 = max(b[2] for b in boxes)
                y2 = max(b[3] for b in boxes)
                pad = 20
                x1 = max(0, int(x1) - pad)
                y1 = max(0, int(y1) - pad)
                x2 = min(width,  int(x2) + pad)
                y2 = min(height, int(y2) + pad)
                roi_bbox = [x1, y1, x2 - x1, y2 - y1]   # [x, y, w, h]

        # Sample up to 5 keyframes from the event for L3 (motion-aware selection in L2)
        n = n_event_frames
        step = max(1, n // 5)
        kf = [frame_indices[start_idx + j] for j in range(0, min(n, 5 * step), step)]

        return CandidateEvent(
            camera_id=cam_id,
            start_frame=start_frame,
            end_frame=end_frame,
            start_ts=round(start_ts, 3),
            end_ts=round(end_ts, 3),
            roi_bbox=roi_bbox,
            motion_score=round(avg_score, 5),
            peak_motion_score=round(peak, 5),
            frame_count=end_frame - start_frame,
            keyframes=kf,
            motion_curve=[round(s, 5) for s in event_slice],  # for L2 keyframe selection
        )


# ------------------------------------------------------------------
# CLI self-test
# ------------------------------------------------------------------
if __name__ == "__main__":
    import sys, json

    video = sys.argv[1] if len(sys.argv) > 1 else r"d:\Dirshi hackathon\04.CCTV Candidate Talking.mkv"
    print(f"[L1 self-test] Processing: {video}")

    def progress(pct, msg):
        print(f"  [{pct:5.1f}%] {msg}")

    layer1 = Layer1Motion()
    events = layer1.process_video(video, progress_cb=progress)

    print(f"\n=== Found {len(events)} candidate events ===")
    for i, ev in enumerate(events):
        print(f"  Event {i+1}: t={ev.start_ts:.1f}s-{ev.end_ts:.1f}s  "
              f"score={ev.motion_score:.4f}  peak={ev.peak_motion_score:.4f}  "
              f"frames={ev.frame_count}")

    out_path = "outputs/l1_test_events.json"
    import os; os.makedirs("outputs", exist_ok=True)
    with open(out_path, "w") as f:
        json.dump([e.to_dict() for e in events], f, indent=2)
    print(f"\nSaved to {out_path}")
