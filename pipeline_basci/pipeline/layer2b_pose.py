"""
Layer 2b — Pose Estimation & Head Angle Analysis
=================================================
Runs YOLO26-pose on the same candidate-event frames as L2 detection.
Extracts per-person head/shoulder angle time-series.
Applies threshold-based behavioural rules (adapted from SamratSengupta/gembancud pattern).

Outputs a `pose_signal` dict per event:
  {
    "pose_available": bool,
    "persons_detected": int,
    "suspicious_pose_events": [...],  # list of flagged moments
    "talking_signal": float,          # 0-1, based on head-turn frequency
    "looking_away_frac": float,       # fraction of frames looking off-screen
    "method": "yolo_pose" | "fallback_skip"
  }
"""

import logging
import math
from typing import Optional, List, Callable, Dict

import cv2
import numpy as np

logger = logging.getLogger(__name__)

# ── COCO 17-keypoint indices ─────────────────────────────────────────────────
KP_NOSE       = 0
KP_L_EYE      = 1
KP_R_EYE      = 2
KP_L_EAR      = 3
KP_R_EAR      = 4
KP_L_SHOULDER = 5
KP_R_SHOULDER = 6
KP_L_WRIST    = 9
KP_R_WRIST    = 10
KP_L_HIP      = 11
KP_R_HIP      = 12

# NOTE on "lip movement": COCO-17 (what yolo11n-pose outputs) has NO mouth/lip
# landmarks — nose, eyes, ears, shoulders, elbows, wrists, hips, knees, ankles
# only. There is no cheap way to track lip motion from this keypoint set. The
# best available proxy — used below — is inter-ear-distance jitter: the visible
# gap between ears (a face-width proxy) oscillates measurably as the jaw moves
# during speech but stays flat when static. A proper lip-movement signal would
# need a face-mesh model (e.g. MediaPipe FaceMesh) as an additional dependency
# — not added here, flag if you want that upgrade.

# ── Behavioural thresholds ───────────────────────────────────────────────────
# Head yaw angle (degrees) beyond which a person is "looking sideways"
YAW_SUSPICIOUS_DEG = 22.0          # FIX: was 30° — too strict for CCTV, person talking to neighbour turns 20-25°
# Fraction of event frames with suspicious yaw to trigger "talking/looking away" signal
LOOKING_AWAY_FRAC_THRESHOLD = 0.25  # FIX: was 0.30 — lower so sustained but modest head-turns register
# Pitch angle (degrees) — looking down toward lap (possible phone use)
PITCH_DOWN_DEG = 18.0               # FIX: was 20° — slightly looser to catch phone-in-lap look-down
# P6: Visual talking detection
EAR_VARIANCE_THRESHOLD = 0.0015    # FIX: was 0.003 — halved; CCTV resolution gives smaller jaw-move jitter
F_FORM_YAW_TOWARDS = 20.0          # degrees toward a neighbour = mutually facing (was 25°)
F_FORM_FRAC_THRESHOLD = 0.25       # FIX: was 0.30 — lower so brief-but-real conversations register
# "Looking at each other for a long time" — a brief 1-frame glance shouldn't
# count as talking; require a CONTIGUOUS run of mutual-facing frames lasting
# at least this many seconds before treating it as a real conversation.
SUSTAINED_FACING_MIN_S = 1.5       # FIX: was 2.0 — at frame_sample_rate=8 fewer frames sampled

# ── Pre-phone-retrieval "scan then reach" gesture ───────────────────────────
# The behaviour pattern: candidate looks left/right (checking if anyone's
# watching) BEFORE reaching down toward a pocket or below the desk — often
# happening before the phone is even visible to the object detector. Using
# this as a corroborating "worth a closer look" signal, not a standalone verdict.
SCAN_YAW_DEG              = 20.0   # yaw magnitude to count as "looked to a side"
REACH_WRIST_BELOW_HIP     = 0.05   # wrist below hip line by this much (normalised by shoulder width)
PRECURSOR_SCAN_WINDOW_FRAC = 0.5   # scan must happen in the first half of the event
PRECURSOR_REACH_WINDOW_FRAC = 0.5  # reach must happen in the (overlapping) second half


def _kp(keypoints_xy: np.ndarray, idx: int) -> Optional[tuple]:
    """Return (x, y) for keypoint idx if confidence > 0, else None."""
    if keypoints_xy is None or len(keypoints_xy) <= idx:
        return None
    x, y = float(keypoints_xy[idx][0]), float(keypoints_xy[idx][1])
    return (x, y) if (x > 0 or y > 0) else None


def _head_yaw_from_keypoints(kps: np.ndarray) -> Optional[float]:
    """
    Estimate head yaw angle in degrees from shoulder and ear landmarks.
    Positive = turned right, negative = turned left.
    A simple heuristic: compare left-ear vs right-ear x-position relative to the shoulder midpoint.
    Full face-forward → ears roughly symmetric. Turned = one ear hidden.
    """
    l_ear = _kp(kps, KP_L_EAR)
    r_ear = _kp(kps, KP_R_EAR)
    l_sh  = _kp(kps, KP_L_SHOULDER)
    r_sh  = _kp(kps, KP_R_SHOULDER)

    if not l_sh or not r_sh:
        return None

    sh_mid_x = (l_sh[0] + r_sh[0]) / 2.0
    sh_width  = abs(r_sh[0] - l_sh[0]) + 1e-6  # normalising denominator

    # If both ears visible: compute asymmetry
    if l_ear and r_ear:
        ear_mid_x = (l_ear[0] + r_ear[0]) / 2.0
        offset = (ear_mid_x - sh_mid_x) / sh_width  # -0.5..0.5 range approx
        # Convert to degrees (rough linear mapping: ±0.5 shoulder-width offset → ±45°)
        yaw_deg = offset * 90.0
        return yaw_deg

    # Only one ear visible → roughly ±40-60° turn
    if l_ear and not r_ear:
        return -45.0   # turned right (right ear hidden)
    if r_ear and not l_ear:
        return 45.0    # turned left (left ear hidden)

    return None  # no ear landmarks — fallback to nose


def _inter_ear_distance(kps: np.ndarray) -> Optional[float]:
    """
    P6 Tier 1 — Compute inter-ear distance as a face-width proxy.
    This value oscillates when a person is talking (head moves, jaw opens)
    but stays constant when static. Track its variance over a window.
    COCO-17 has no lip landmarks, so this is the best available signal.
    """
    l_ear = _kp(kps, KP_L_EAR)
    r_ear = _kp(kps, KP_R_EAR)
    if l_ear and r_ear:
        dx = r_ear[0] - l_ear[0]
        dy = r_ear[1] - l_ear[1]
        return math.sqrt(dx * dx + dy * dy)
    return None


def _face_direction_x(kps: np.ndarray) -> Optional[float]:
    """
    P6 Tier 4 — Return the x-position of the nose (face gaze center).
    Used for pairwise F-formation: if person A's nose points toward person B's
    shoulder and vice versa, they are mutually facing each other.
    """
    nose = _kp(kps, KP_NOSE)
    l_sh = _kp(kps, KP_L_SHOULDER)
    r_sh = _kp(kps, KP_R_SHOULDER)
    if nose and l_sh and r_sh:
        sh_mid_x = (l_sh[0] + r_sh[0]) / 2.0
        return nose[0] - sh_mid_x  # positive = nose right of shoulder center
    return None


def _compute_visual_talking_signal(
    ear_dist_sequence: list,  # per-frame inter-ear distances, one value per person (avg) — mouth-movement proxy
    face_x_per_frame: list,   # per-frame list of (person_x_positions)
    frame_time_step_s: float = 0.2,   # seconds between consecutive SAMPLED frames (accounts for frame_sample_rate)
) -> dict:
    """
    P6 — Combine Tier1 (ear variance, the mouth-movement proxy) + Tier4
    (F-formation) into talking_signal.

    F-formation now requires SUSTAINED mutual facing, not just a scattered
    fraction of frames: two people glancing at each other for one sampled
    frame out of twenty shouldn't score the same as two people facing each
    other continuously for several seconds. f_formation_signal is the min of
    "how often do they face each other" and "how long was the longest
    continuous stretch of facing each other" — both must hold.
    """
    # Tier 1: inter-ear variance over event (mouth-movement proxy — see module docstring)
    ear_variance = float(np.var(ear_dist_sequence)) if len(ear_dist_sequence) >= 3 else 0.0
    tier1_signal = min(ear_variance / max(EAR_VARIANCE_THRESHOLD, 1e-9), 1.0)

    # Tier 4: F-formation — pairwise mutual facing, per-frame + longest contiguous run
    mutual_facing_frames = 0
    n_multi_person_frames = 0
    facing_this_frame: List[bool] = []   # aligned to face_x_per_frame, only where >=2 persons seen
    for face_xs in face_x_per_frame:
        if len(face_xs) < 2:
            continue
        n_multi_person_frames += 1
        is_facing = False
        for i in range(len(face_xs)):
            for j in range(i + 1, len(face_xs)):
                xi, xj = face_xs[i], face_xs[j]
                # Person i is to the left of person j:
                # They face each other if i's nose points right (positive x-offset)
                # AND j's nose points left (negative x-offset)
                if xi is not None and xj is not None:
                    if (xi > F_FORM_YAW_TOWARDS and xj < -F_FORM_YAW_TOWARDS) or \
                       (xi < -F_FORM_YAW_TOWARDS and xj > F_FORM_YAW_TOWARDS):
                        is_facing = True
                        break
            if is_facing:
                break
        facing_this_frame.append(is_facing)
        if is_facing:
            mutual_facing_frames += 1

    frac_signal = 0.0
    max_run_s = 0.0
    if n_multi_person_frames > 0:
        facing_frac = mutual_facing_frames / n_multi_person_frames
        frac_signal = 1.0 if facing_frac >= F_FORM_FRAC_THRESHOLD else round(facing_frac / F_FORM_FRAC_THRESHOLD, 3)

        # Longest contiguous run of "facing" samples → duration in seconds
        run = 0
        max_run = 0
        for f in facing_this_frame:
            run = run + 1 if f else 0
            max_run = max(max_run, run)
        max_run_s = max_run * frame_time_step_s

    sustained_signal = min(max_run_s / max(SUSTAINED_FACING_MIN_S, 1e-9), 1.0)
    f_form_signal = round(min(frac_signal, sustained_signal), 3) if n_multi_person_frames > 0 else 0.0

    combined = max(tier1_signal, f_form_signal)
    return {
        "visual_talking_signal":  round(combined, 3),
        "ear_variance_signal":    round(tier1_signal, 3),   # mouth-movement proxy
        "f_formation_signal":     f_form_signal,
        "max_facing_duration_s":  round(max_run_s, 2),
        "ear_variance_raw":       round(ear_variance, 6),
    }


def _head_pitch_from_keypoints(kps: np.ndarray) -> Optional[float]:
    """
    Estimate head pitch (looking down) from nose vs shoulder midpoint vertical offset.
    Negative = looking down (toward lap/desk).
    """
    nose  = _kp(kps, KP_NOSE)
    l_sh  = _kp(kps, KP_L_SHOULDER)
    r_sh  = _kp(kps, KP_R_SHOULDER)

    if not nose or not l_sh or not r_sh:
        return None

    sh_mid_y   = (l_sh[1] + r_sh[1]) / 2.0
    shoulder_w = abs(r_sh[0] - l_sh[0]) + 1e-6
    vertical_ratio = (sh_mid_y - nose[1]) / shoulder_w
    pitch_deg = (vertical_ratio - 0.7) * 90.0
    return pitch_deg


def _wrist_reach_below_hip(kps: np.ndarray) -> Optional[bool]:
    """
    True if either wrist is below the hip line by a meaningful margin
    (normalised by shoulder width) — the "reaching toward pocket / below the
    desk" motion. Image y grows downward, so "below" means a larger y.
    """
    l_sh = _kp(kps, KP_L_SHOULDER)
    r_sh = _kp(kps, KP_R_SHOULDER)
    l_hip = _kp(kps, KP_L_HIP)
    r_hip = _kp(kps, KP_R_HIP)
    if not l_sh or not r_sh or not l_hip or not r_hip:
        return None
    shoulder_w = abs(r_sh[0] - l_sh[0]) + 1e-6
    hip_y = (l_hip[1] + r_hip[1]) / 2.0

    for wrist in (_kp(kps, KP_L_WRIST), _kp(kps, KP_R_WRIST)):
        if wrist is None:
            continue
        if (wrist[1] - hip_y) / shoulder_w > REACH_WRIST_BELOW_HIP:
            return True
    return False


class Layer2bPose:
    """
    L2b: YOLO pose estimation + behavioural rule engine.
    Designed to run on the same event frame list as L2 detection.
    """

    DEFAULT_CONFIG = dict(
        backend="yolo11n-pose",    # yolo11n-pose (correct name — yolo26s-pose DOES NOT EXIST)
        device="cuda",
        conf_threshold=0.3,
        imgsz=640,
        frame_sample_rate=8,       # SPEED: was 5 — pose is the least critical signal, sample sparser
        models_dir="models",
    )

    def __init__(self, config: Optional[dict] = None):
        self.cfg = {**self.DEFAULT_CONFIG, **(config or {})}
        self._model = None
        self._device = self._resolve_device(self.cfg["device"])

    def _resolve_device(self, preferred: str) -> str:
        try:
            import torch
            if preferred == "cuda" and torch.cuda.is_available():
                return "cuda"
        except ImportError:
            pass
        return "cpu"

    def load_model(self):
        if self._model is None:
            try:
                from ultralytics import YOLO
                self._model = YOLO(self.cfg["backend"])
                logger.info(f"[L2b] Loaded pose model: {self.cfg['backend']}")
            except Exception as e:
                logger.warning(f"[L2b] Could not load pose model: {e} — pose signals will be skipped")
        return self._model

    def process_events(
        self,
        video_path: str,
        events: list,      # List[CandidateEvent] or list of dicts with start/end frame
        progress_cb: Optional[Callable] = None,
    ) -> List[dict]:
        """
        For each event, analyse per-person head angles and return pose_signal dicts.
        Returns a list (same length as events) of pose_signal dicts.
        """
        model = self.load_model()
        if model is None:
            # Graceful fallback — return null signals
            return [_null_signal("model_unavailable") for _ in events]

        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            return [_null_signal("video_open_failed") for _ in events]

        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        frame_time_step_s = (self.cfg["frame_sample_rate"] / fps) if fps else 0.2

        signals = []
        for ev_idx, event in enumerate(events):
            if progress_cb:
                pct = 20 + (ev_idx / max(len(events), 1)) * 18
                progress_cb(pct, f"L2b pose: event {ev_idx+1}/{len(events)}")

            # Collect frame indices for this event
            start_f = event.get("start_frame", 0) if isinstance(event, dict) else event.start_frame
            end_f   = event.get("end_frame", 0)   if isinstance(event, dict) else event.end_frame
            rate    = self.cfg["frame_sample_rate"]
            frame_indices = list(range(start_f, end_f + 1, rate)) or [start_f]
            event_span = max(end_f - start_f, 1)

            yaw_list: List[float] = []
            pitch_list: List[float] = []
            ear_dist_list: List[float] = []         # P6 Tier1
            face_x_per_frame: List[list] = []       # P6 Tier4
            persons_seen = 0
            suspicious_moments = []

            # Pre-phone-retrieval "scan then reach" gesture — coarse, candidate-level
            # (not per-track-id: pools all detected persons, since this file doesn't
            # do identity tracking across frames). saw_left/saw_right within the first
            # half of the event = "checked surroundings"; saw_reach in the (overlapping)
            # second half = "reached toward pocket/below desk" afterwards.
            scan_saw_left = False
            scan_saw_right = False
            reach_seen = False

            for fidx in frame_indices:
                t_frac = (fidx - start_f) / event_span   # 0.0 at event start, 1.0 at event end
                cap.set(cv2.CAP_PROP_POS_FRAMES, fidx)
                ret, frame = cap.read()
                if not ret:
                    continue

                try:
                    results = model(
                        frame,
                        conf=self.cfg["conf_threshold"],
                        imgsz=self.cfg["imgsz"],
                        device=self._device,
                        verbose=False,
                    )
                    if not results or results[0].keypoints is None:
                        continue

                    kps_all = results[0].keypoints.xy.cpu().numpy()  # shape: [N, 17, 2]
                    persons_seen = max(persons_seen, len(kps_all))

                    frame_face_xs = []   # P6 Tier4: face direction per person this frame
                    frame_ear_dists = [] # P6 Tier1: per-person ear distance this frame

                    for person_kps in kps_all:
                        yaw   = _head_yaw_from_keypoints(person_kps)
                        pitch = _head_pitch_from_keypoints(person_kps)

                        if yaw is not None:
                            yaw_list.append(yaw)
                            if abs(yaw) > YAW_SUSPICIOUS_DEG:
                                suspicious_moments.append({
                                    "frame": fidx,
                                    "type": "looking_sideways",
                                    "yaw_deg": round(yaw, 1),
                                })
                            # Scan phase: did they look both left AND right early in the event?
                            if t_frac <= PRECURSOR_SCAN_WINDOW_FRAC:
                                if yaw > SCAN_YAW_DEG:
                                    scan_saw_right = True
                                elif yaw < -SCAN_YAW_DEG:
                                    scan_saw_left = True
                        if pitch is not None:
                            pitch_list.append(pitch)
                            if pitch < -PITCH_DOWN_DEG:
                                suspicious_moments.append({
                                    "frame": fidx,
                                    "type": "head_down",
                                    "pitch_deg": round(pitch, 1),
                                })

                        # P6: visual talking signals
                        ear_d = _inter_ear_distance(person_kps)
                        if ear_d is not None:
                            frame_ear_dists.append(ear_d)
                        face_x = _face_direction_x(person_kps)
                        frame_face_xs.append(face_x)

                        # Reach phase: wrist dropping below hip line, later in the event
                        if t_frac >= (1.0 - PRECURSOR_REACH_WINDOW_FRAC):
                            reach = _wrist_reach_below_hip(person_kps)
                            if reach:
                                reach_seen = True
                                suspicious_moments.append({
                                    "frame": fidx, "type": "reach_below_hip",
                                })

                    if frame_ear_dists:
                        ear_dist_list.append(float(np.mean(frame_ear_dists)))
                    face_x_per_frame.append(frame_face_xs)

                except Exception as e:
                    logger.debug(f"[L2b] Frame {fidx} pose failed: {e}")

            # ── Aggregate signals ─────────────────────────────────────
            n_frames = max(len(yaw_list), 1)
            looking_away_frac = sum(1 for y in yaw_list if abs(y) > YAW_SUSPICIOUS_DEG) / n_frames
            head_down_frac    = sum(1 for p in pitch_list if p < -PITCH_DOWN_DEG) / max(len(pitch_list), 1)
            head_turn_signal  = round(min(looking_away_frac * 1.5, 1.0), 3)  # original head-turn proxy

            # P6: visual talking signals (Tier1 mouth-movement proxy + Tier4 sustained F-formation)
            visual_talk = _compute_visual_talking_signal(
                ear_dist_list, face_x_per_frame, frame_time_step_s=frame_time_step_s
            )
            visual_talking_signal = visual_talk["visual_talking_signal"]

            # Combined talking_signal: take max of head-turn heuristic + visual talking
            # FIX: head_turn_signal already covers single-person talking (person turning head
            # to speak to neighbour). For exam CCTV, F-formation (2-person facing) rarely
            # fires because persons are far apart and facing the screen. Weight head-turn
            # more strongly: if looking_away_frac ≥ 0.25 for a sustained period, that IS a
            # talking signal even without a second person detected.
            talking_signal = round(max(head_turn_signal, visual_talking_signal), 3)
            # Boost: sustained head-turning (>40% of event) is very strong talking evidence
            if looking_away_frac >= 0.40:
                talking_signal = round(min(talking_signal + 0.25, 1.0), 3)

            # Pre-phone-retrieval precursor: scanned both directions early, then
            # reached below the hip line later. Partial credit (0.5) if only one
            # half of the pattern was observed — full credit (1.0) needs both.
            scanned_both_ways = scan_saw_left and scan_saw_right
            precursor_signal = (
                1.0 if (scanned_both_ways and reach_seen) else
                0.5 if (scanned_both_ways or reach_seen) else
                0.0
            )

            signals.append({
                "pose_available":          True,
                "persons_detected":        persons_seen,
                "suspicious_pose_events":  suspicious_moments[:20],
                "talking_signal":          talking_signal,
                "head_turn_signal":        head_turn_signal,
                "visual_talking_signal":   visual_talking_signal,
                "f_formation_signal":      visual_talk["f_formation_signal"],
                "ear_variance_signal":     visual_talk["ear_variance_signal"],
                "max_facing_duration_s":   visual_talk["max_facing_duration_s"],
                "looking_away_frac":       round(looking_away_frac, 3),
                "head_down_frac":          round(head_down_frac, 3),
                "avg_yaw_deg":             round(float(np.mean(yaw_list)) if yaw_list else 0.0, 1),
                "precursor_phone_retrieval_signal": precursor_signal,
                "precursor_scanned_both_ways": scanned_both_ways,
                "precursor_reach_below_hip":   reach_seen,
                "method":                  "yolo_pose+visual_talking+precursor_gesture",
            })

        cap.release()
        return signals


def _null_signal(reason: str) -> dict:
    return {
        "pose_available": False,
        "persons_detected": 0,
        "suspicious_pose_events": [],
        "talking_signal": 0.0,
        "f_formation_signal": 0.0,
        "looking_away_frac": 0.0,
        "head_down_frac": 0.0,
        "avg_yaw_deg": 0.0,
        "precursor_phone_retrieval_signal": 0.0,
        "precursor_scanned_both_ways": False,
        "precursor_reach_below_hip": False,
        "method": f"fallback_skip ({reason})",
    }


# ── CLI self-test ─────────────────────────────────────────────────────────────
if __name__ == "__main__":
    import sys
    video = sys.argv[1] if len(sys.argv) > 1 else r"d:\Dirshi hackathon\04.CCTV Candidate Talking.mkv"
    print(f"[L2b self-test] video={video}")

    # Fake a minimal event dict
    fake_events = [{"start_frame": 0, "end_frame": 150, "start_ts": 0.0, "end_ts": 6.0}]

    layer2b = Layer2bPose({"device": "cuda"})

    def cb(pct, msg):
        print(f"  [{pct:.1f}%] {msg}")

    signals = layer2b.process_events(video, fake_events, progress_cb=cb)
    for i, sig in enumerate(signals):
        print(f"\nEvent {i+1} pose signal:")
        for k, v in sig.items():
            print(f"  {k}: {v}")
