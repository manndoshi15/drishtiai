"""
Layer 4 — Fusion & Scoring
============================
Combines L1 motion score + L2 detection confidence + L3 VLM confidence
into one final "activity score" per event.

Implements spec A11:
  - Cross-detector agreement boost: when pose + detection + VLM all agree, boost score
  - Confidence-gated escalation: flag ambiguous events (0.3-0.6) for expensive re-check
  - Weighted score fusion with normalised weights

Note: there is no audio signal — exam-hall CCTV footage never has an audio
track, so the old L2c (VAD/diarization) path was removed pipeline-wide and
its weight folded into w_pose (pose is now the only non-visual-object
behavioural signal: head angle, F-formation, talking).
"""

from dataclasses import dataclass, asdict, field
from typing import List, Optional, Dict

try:
    from pipeline.taxonomy import is_phone_class, is_paper_class, CONFIRMED_MIN_CONF
except ImportError:   # allows `python pipeline/layer4_fusion.py` standalone self-test
    from taxonomy import is_phone_class, is_paper_class, CONFIRMED_MIN_CONF


# Verdict → risk weight
VERDICT_WEIGHTS = {
    "phone_use":      1.0,
    "chit_use":       1.0,
    "copying":        0.95,   # copying from neighbor's paper/answer sheet
    "seat_exchange":  0.9,
    "talking":        0.7,
    "false_positive": 0.0,
    "unclear":        0.4,
}

# Risk labels by score
def score_to_risk(score: float) -> str:
    if score >= 0.70:
        return "HIGH"
    elif score >= 0.40:
        return "MEDIUM"
    elif score >= 0.15:
        return "LOW"
    else:
        return "NONE"


@dataclass
class ScoredEvent:
    # Identity
    camera_id: str
    event_index: int

    # Timestamps
    start_ts: float
    end_ts: float
    duration: float

    # Layer scores
    motion_score: float          # L1 (0-1, clamped)
    detection_confidence: float  # L2 (0-1)
    vlm_confidence: float        # L3 (0-1)
    vlm_verdict_weight: float    # derived from verdict label

    # New: L2b signals
    pose_talking_signal: float   # L2b head angle signal (0-1)
    f_formation_signal: float    # L2b two-person mutual-facing signal (0-1)
    precursor_gesture_signal: float  # L2b scan-then-reach precursor signal (0/0.5/1.0)

    # Agreement flags (A11 cross-detector boost)
    agreement_boost: float       # extra score when signals agree
    talking_corroboration: bool  # True when VLM=talking AND pose F-formation agree
    confidence_gate: str         # "clear" | "ambiguous" | "verified"

    # Final
    activity_score: float        # weighted fusion
    risk_level: str              # HIGH / MEDIUM / LOW / NONE

    # Rich data passthrough
    detected_classes: list
    detections: list              # ← full L2 detections with bbox + frame_idx (for frame annotation)
    seat_exchange_detected: bool
    vlm_verdict: str
    vlm_explanation: str
    vlm_model: str
    vlm_frame_captions: list
    vlm_scene_summary: str
    keyframes: list
    detector_used: str

    def to_dict(self):
        return asdict(self)


class Layer4Fusion:
    """
    Fuses L1/L2/L2b/L3 scores into a single ranked event list.

    Weights (configurable from dashboard):
      w_motion    — weight of L1 motion score   (default 0.15)
      w_detection — weight of L2 detection conf  (default 0.35)
      w_vlm       — weight of L3 VLM confidence  (default 0.35)
      w_pose      — weight of L2b pose signal     (default 0.15)

    Cross-detector agreement boost (A11):
      When 2+ independent signals independently flag suspicious activity,
      add a boost of up to +0.10 to the final score.

    Confidence gating (A11):
      Events in the ambiguous zone (0.30–0.60) are tagged for
      expensive re-check (Grounding DINO / larger VLM) in future runs.
    """

    DEFAULT_WEIGHTS = dict(
        w_motion=0.15,
        w_detection=0.35,
        w_vlm=0.35,
        w_pose=0.15,
    )

    def __init__(self, weights: Optional[Dict[str, float]] = None):
        w = {**self.DEFAULT_WEIGHTS, **(weights or {})}
        # Legacy configs/UI may still send w_audio — fold it into w_pose rather
        # than silently dropping the weight the user configured.
        if "w_audio" in w:
            w["w_pose"] = w.get("w_pose", 0.15) + w.pop("w_audio")
        # Normalise so weights sum to 1
        total = sum(w.values())
        if total > 0:
            self.w_motion    = w.get("w_motion",    0.15) / total
            self.w_detection = w.get("w_detection", 0.35) / total
            self.w_vlm       = w.get("w_vlm",       0.35) / total
            self.w_pose      = w.get("w_pose",      0.15) / total
        else:
            self.w_motion = self.w_detection = self.w_vlm = self.w_pose = 0.25

    def fuse(self, enriched_events: List[dict]) -> List[ScoredEvent]:
        """
        Take L2-enriched (+ L3-annotated) event list and produce
        a scored, sorted list of ScoredEvent.
        """
        scored: List[ScoredEvent] = []

        for idx, ev in enumerate(enriched_events):

            # ── L1 motion ──────────────────────────────────────────────────
            raw_motion = float(ev.get("peak_motion_score", ev.get("motion_score", 0)))
            motion_norm = min(raw_motion / 0.15, 1.0)

            # ── L2 detection ───────────────────────────────────────────────
            det_conf = float(ev.get("max_detection_confidence", 0))
            det_classes_list = ev.get("detected_classes", [])
            phone_detected = any(is_phone_class(cls) for cls in det_classes_list)
            paper_detected = any(is_paper_class(cls) for cls in det_classes_list)
            # max_detection_confidence is already scoped to phone/paper-only (L2 fix),
            # so requiring it clear CONFIRMED_MIN_CONF keeps a single 10-20% noise
            # blip from the low-threshold phone pass from counting as "confirmed"
            # and driving the agreement-boost / dampening logic below.
            detected_suspicious = (phone_detected or paper_detected) and det_conf >= CONFIRMED_MIN_CONF

            # ── L3 VLM ─────────────────────────────────────────────────────
            vlm_v = ev.get("vlm_verdict", {})
            vlm_verdict  = vlm_v.get("verdict", "unclear") if vlm_v else "unclear"
            vlm_conf_raw = float(vlm_v.get("confidence", 0)) if vlm_v else 0.0
            vlm_weight   = VERDICT_WEIGHTS.get(vlm_verdict, 0.4)
            vlm_conf     = vlm_conf_raw * vlm_weight  # false_positive → 0

            # ── L2b pose ───────────────────────────────────────────────────
            pose = ev.get("pose_signal") or {}
            pose_talking   = float(pose.get("talking_signal",   0))
            pose_head_down = float(pose.get("head_down_frac",  0))
            f_formation    = float(pose.get("f_formation_signal", 0))
            persons_seen   = pose.get("persons_detected", 0) or 0
            precursor_gesture = float(pose.get("precursor_phone_retrieval_signal", 0) or 0)
            # Combine: head-down is a phone-use signal; looking-away is talking signal
            pose_signal_val = max(pose_talking, pose_head_down * 0.8)

            # ── Copying detection: peeking at neighbour's paper ────────────
            # A candidate with head turned/down (f_formation toward neighbour)
            # AND paper detected on desk, with 2+ people = strong copy signal
            copying_signal = 0.0
            if paper_detected and persons_seen >= 2 and f_formation >= 0.35:
                # Head down toward neighbor's desk + paper = high copy probability
                copying_signal = min(f_formation * 0.6 + pose_head_down * 0.4, 1.0)
            elif paper_detected and pose_head_down >= 0.5:
                # Lone candidate head down over paper (could be their own) — low signal
                copying_signal = pose_head_down * 0.3


            swap_bonus = 0.15 if ev.get("seat_exchange_detected") else 0.0

            # ── Talking corroboration (make L4 "pose-aware", mirrors the phone_use
            #    cross-check): two independent detectors — the VLM's semantic read and
            #    L2b's geometric F-formation (two people mutually facing) — agreeing
            #    that this is a conversation, not phone use.
            talking_corroboration = bool(
                vlm_verdict == "talking" and persons_seen >= 2 and f_formation >= 0.5
            )

            # ── Cross-detector agreement boost (A11) ───────────────────────
            # Count how many independent signals flag something suspicious
            suspicious_signals = 0
            if det_conf > 0.35 and detected_suspicious:
                suspicious_signals += 1
            if vlm_conf_raw > 0.45 and vlm_verdict not in ("false_positive", "unclear"):
                suspicious_signals += 1
            if pose_signal_val > 0.30:
                suspicious_signals += 1

            # Boost when 2+ signals independently agree
            agreement_boost = 0.0
            if suspicious_signals >= 3:
                agreement_boost = 0.10
            elif suspicious_signals == 2:
                agreement_boost = 0.05

            # Dampen if VLM says false_positive and nothing else flags it
            if vlm_verdict == "false_positive" and suspicious_signals <= 1:
                agreement_boost = -0.05

            # Dampen phone_use/chit_use verdicts the detector never actually confirmed —
            # this is the direct fix for events like "candidate talking" scoring HIGH
            # phone_use purely off a VLM guess with zero supporting phone bbox. Dampen
            # less when a scan-then-reach precursor gesture was seen — the phone may
            # simply be occluded from the detector at the flagged moment (in a pocket,
            # under the desk) even though the behaviour pattern strongly suggests it.
            if vlm_verdict in ("phone_use", "chit_use") and not detected_suspicious:
                agreement_boost -= (0.05 if precursor_gesture >= 0.5 else 0.12)

            # Corroborated talking: two people mutually facing (pose geometry) AND the
            # VLM independently read it as a conversation — treat as confirmed talking,
            # not an ambiguous phone_use guess.
            if talking_corroboration:
                agreement_boost += 0.08

            # Precursor-gesture corroboration: "scanned surroundings, then reached
            # toward a pocket/below the desk" immediately followed by a CONFIRMED
            # phone/paper detection is behavioural + object evidence agreeing —
            # this is the strongest possible signal combination for phone_use.
            if detected_suspicious and precursor_gesture >= 0.5:
                agreement_boost += round(0.06 * precursor_gesture, 4)

            # ── Weighted fusion ─────────────────────────────────────────────
            base_score = (
                self.w_motion    * motion_norm
                + self.w_detection * det_conf
                + self.w_vlm       * vlm_conf
                + self.w_pose      * max(pose_signal_val, copying_signal)
            )
            # Copying bonus: if copying signal is strong, add it on top
            copy_bonus = round(copying_signal * 0.12, 4) if copying_signal > 0.35 else 0.0
            activity_score = min(base_score + swap_bonus + agreement_boost + copy_bonus, 1.0)
            activity_score = max(activity_score, 0.0)


            # ── Confidence gating (A11) ────────────────────────────────────
            # Tag ambiguous events for potential re-check with expensive model
            if activity_score < 0.15:
                gate = "clear_negative"
            elif activity_score < 0.30:
                gate = "low"
            elif activity_score < 0.60:
                gate = "ambiguous"    # ← these benefit from Grounding DINO re-check
            else:
                gate = "clear_positive"

            # VLM passthrough fields
            captions  = vlm_v.get("frame_captions", []) if vlm_v else []
            summary   = vlm_v.get("scene_summary", "")  if vlm_v else ""
            expl      = vlm_v.get("explanation", "")    if vlm_v else ""
            model_used= vlm_v.get("model_used", "")     if vlm_v else ""

            scored.append(ScoredEvent(
                camera_id=ev.get("camera_id", ""),
                event_index=idx,
                start_ts=float(ev.get("start_ts", 0)),
                end_ts=float(ev.get("end_ts", 0)),
                duration=round(float(ev.get("end_ts", 0)) - float(ev.get("start_ts", 0)), 2),
                motion_score=round(motion_norm, 4),
                detection_confidence=round(det_conf, 4),
                vlm_confidence=round(vlm_conf_raw, 4),
                vlm_verdict_weight=vlm_weight,
                pose_talking_signal=round(pose_signal_val, 4),
                f_formation_signal=round(f_formation, 4),
                precursor_gesture_signal=round(precursor_gesture, 4),
                agreement_boost=round(agreement_boost, 4),
                talking_corroboration=talking_corroboration,
                confidence_gate=gate,
                activity_score=round(activity_score, 4),
                risk_level=score_to_risk(activity_score),
                detected_classes=ev.get("detected_classes", []),
                detections=ev.get("detections", []),      # ← carry bbox data for frame annotation
                seat_exchange_detected=bool(ev.get("seat_exchange_detected", False)),
                vlm_verdict=vlm_verdict,
                vlm_explanation=expl,
                vlm_model=model_used,
                vlm_frame_captions=captions,
                vlm_scene_summary=summary,
                keyframes=ev.get("keyframes", []),
                detector_used=ev.get("detector_used", ""),
            ))

        # Sort descending by activity score
        scored.sort(key=lambda e: e.activity_score, reverse=True)
        return scored

    def summary(self, scored_events: List[ScoredEvent]) -> dict:
        """Return a summary dict for the dashboard."""
        total = len(scored_events)
        by_risk = {"HIGH": 0, "MEDIUM": 0, "LOW": 0, "NONE": 0}
        by_verdict: Dict[str, int] = {}
        ambiguous_count = 0
        for ev in scored_events:
            by_risk[ev.risk_level] = by_risk.get(ev.risk_level, 0) + 1
            by_verdict[ev.vlm_verdict] = by_verdict.get(ev.vlm_verdict, 0) + 1
            if ev.confidence_gate == "ambiguous":
                ambiguous_count += 1

        return {
            "total_events": total,
            "by_risk_level": by_risk,
            "by_verdict": by_verdict,
            "ambiguous_for_recheck": ambiguous_count,
            "top_event": scored_events[0].to_dict() if scored_events else None,
        }


# ------------------------------------------------------------------
# CLI self-test
# ------------------------------------------------------------------
if __name__ == "__main__":
    fake = [
        {
            "camera_id": "cam1", "start_ts": 5.0, "end_ts": 12.0,
            "peak_motion_score": 0.08, "motion_score": 0.05,
            "max_detection_confidence": 0.78,
            "detected_classes": ["person", "cell phone"],
            "seat_exchange_detected": False,
            "keyframes": [125, 150, 175, 200, 225],
            "detector_used": "yoloe26",
            "pose_signal": {"pose_available": True, "talking_signal": 0.1,
                            "head_down_frac": 0.55, "looking_away_frac": 0.1},
            "vlm_verdict": {
                "verdict": "phone_use", "confidence": 0.91,
                "explanation": "Candidate appears to be holding a smartphone under the desk.",
                "model_used": "qwen3-vl-4b",
                "frame_captions": ["Candidate looking down at lap.", "Small screen visible."],
                "scene_summary": "Candidate repeatedly looks down toward lap where a device is visible.",
            },
        },
        {
            "camera_id": "cam1", "start_ts": 30.0, "end_ts": 35.0,
            "peak_motion_score": 0.02, "motion_score": 0.01,
            "max_detection_confidence": 0.30,
            "detected_classes": ["person"],
            "seat_exchange_detected": False,
            "keyframes": [750, 800],
            "detector_used": "yoloe26",
            "pose_signal": None,
            "vlm_verdict": {
                "verdict": "false_positive", "confidence": 0.85,
                "explanation": "Candidate shifted in seat; no prohibited item visible.",
                "model_used": "qwen3-vl-4b",
                "frame_captions": [], "scene_summary": "",
            },
        },
    ]

    fusion = Layer4Fusion()
    scored = fusion.fuse(fake)
    print("=== Layer 4 Fusion Results ===")
    for ev in scored:
        print(f"  [{ev.risk_level:6s}] t={ev.start_ts:.1f}-{ev.end_ts:.1f}s  "
              f"score={ev.activity_score:.3f}  verdict={ev.vlm_verdict}  "
              f"boost={ev.agreement_boost:+.2f}  gate={ev.confidence_gate}  "
              f"pose={ev.pose_talking_signal:.2f}  f_form={ev.f_formation_signal:.2f}")

    import json
    print("\nSummary:", json.dumps(fusion.summary(scored), indent=2))
