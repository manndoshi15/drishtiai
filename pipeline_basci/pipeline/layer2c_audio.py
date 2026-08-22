"""
Layer 2c — Audio Analysis (VAD + Speaker Diarization)
======================================================
Spec reference: Part A10 of PS2_MotionScope_Full_Technical_Reference.md

Pipeline:
  1. ffprobe  → check if video has audio track (MUST check first — many CCTV files have no audio)
  2. ffmpeg   → extract audio to temp WAV
  3. Silero VAD (or webrtcvad fallback) → speech presence per event window
  4. pyannote.audio  → overlapping-speaker diarization (if VAD says speech present)

Outputs a `audio_signal` dict per event:
  {
    "audio_available": bool,
    "has_audio_track": bool,
    "speech_detected": bool,        # VAD says speech in this event window
    "speech_fraction": float,       # fraction of event duration with speech
    "speaker_count_estimate": int,  # 1=monologue, 2+=conversation
    "talking_signal": float,        # 0-1 composite (speech_frac × speaker_bonus)
    "method": "silero_vad+pyannote" | "webrtcvad" | "no_audio_track" | "ffmpeg_unavailable"
  }
"""

import logging
import os
import subprocess
import tempfile
from typing import Optional, List, Callable

logger = logging.getLogger(__name__)


def probe_audio_track(video_path: str) -> dict:
    """
    Use ffprobe to check if the video file has an audio stream.
    Returns {"has_audio": bool, "sample_rate": int|None, "channels": int|None}
    """
    try:
        result = subprocess.run(
            [
                "ffprobe", "-v", "quiet",
                "-print_format", "json",
                "-show_streams",
                "-select_streams", "a",
                video_path,
            ],
            capture_output=True, text=True, timeout=10,
        )
        import json
        data = json.loads(result.stdout or "{}")
        streams = data.get("streams", [])
        if streams:
            s = streams[0]
            return {
                "has_audio": True,
                "sample_rate": int(s.get("sample_rate", 16000)),
                "channels": int(s.get("channels", 1)),
                "codec": s.get("codec_name", "unknown"),
            }
        return {"has_audio": False}
    except FileNotFoundError:
        logger.warning("[L2c] ffprobe not found — install ffmpeg to enable audio analysis")
        return {"has_audio": False, "error": "ffprobe_not_found"}
    except Exception as e:
        return {"has_audio": False, "error": str(e)}


def _extract_audio_segment(video_path: str, start_s: float, end_s: float, out_wav: str) -> bool:
    """Use ffmpeg to extract a time-bounded WAV segment from the video."""
    try:
        subprocess.run(
            [
                "ffmpeg", "-y",
                "-ss", str(start_s),
                "-to", str(end_s),
                "-i", video_path,
                "-vn",                # no video
                "-ar", "16000",       # Silero/WebRTC expect 16kHz
                "-ac", "1",           # mono
                "-f", "wav",
                out_wav,
            ],
            capture_output=True, timeout=30,
        )
        return os.path.exists(out_wav) and os.path.getsize(out_wav) > 0
    except Exception as e:
        logger.warning(f"[L2c] ffmpeg extraction failed: {e}")
        return False


def _silero_vad(wav_path: str, sample_rate: int = 16000) -> float:
    """
    Run Silero VAD on a WAV file.
    Returns fraction of audio that contains speech (0.0–1.0).
    """
    try:
        import torch
        model, utils = torch.hub.load(
            "snakers4/silero-vad",
            model="silero_vad",
            force_reload=False,
            trust_repo=True,
        )
        (get_speech_timestamps, _, read_audio, *_) = utils

        audio = read_audio(wav_path, sampling_rate=sample_rate)
        speech_ts = get_speech_timestamps(audio, model, sampling_rate=sample_rate)

        total_audio_samples = len(audio)
        speech_samples = sum(ts["end"] - ts["start"] for ts in speech_ts)
        return min(float(speech_samples) / max(total_audio_samples, 1), 1.0)
    except Exception as e:
        logger.warning(f"[L2c] Silero VAD failed: {e}")
        return _webrtc_vad_fallback(wav_path, sample_rate)


def _webrtc_vad_fallback(wav_path: str, sample_rate: int = 16000) -> float:
    """
    WebRTC VAD fallback when Silero is unavailable.
    Uses the webrtcvad library (pip install webrtcvad-wheels).
    Returns speech fraction.
    """
    try:
        import webrtcvad
        import wave
        import struct

        vad = webrtcvad.Vad(2)  # aggressiveness 0-3; 2 is balanced

        with wave.open(wav_path, "rb") as wf:
            n_channels = wf.getnchannels()
            sw = wf.getsampwidth()
            fr = wf.getframerate()
            raw = wf.readframes(wf.getnframes())

        # webrtcvad requires 10/20/30 ms frames at 8/16/32kHz, mono, 16-bit
        frame_ms = 20
        frame_bytes = int(fr * frame_ms / 1000) * 2  # 16-bit = 2 bytes/sample
        frames = [raw[i:i+frame_bytes] for i in range(0, len(raw) - frame_bytes, frame_bytes)]

        if not frames:
            return 0.0

        speech_frames = sum(1 for f in frames if len(f) == frame_bytes and vad.is_speech(f, fr))
        return speech_frames / len(frames)
    except ImportError:
        logger.info("[L2c] webrtcvad not installed — pip install webrtcvad-wheels")
        return 0.0
    except Exception as e:
        logger.warning(f"[L2c] WebRTC VAD fallback failed: {e}")
        return 0.0


def _pyannote_diarize(wav_path: str) -> int:
    """
    Run pyannote.audio speaker diarization.
    Returns estimated number of distinct speakers (1 = solo, 2+ = conversation).
    """
    try:
        from pyannote.audio import Pipeline as PyannotePipeline
        pipeline = PyannotePipeline.from_pretrained(
            "pyannote/speaker-diarization-3.1",
            # Note: requires HuggingFace token for gated model:
            # export HUGGINGFACE_TOKEN=hf_...  or pass use_auth_token=
        )
        diarization = pipeline(wav_path)
        speakers = set()
        for _, _, speaker in diarization.itertracks(yield_label=True):
            speakers.add(speaker)
        return len(speakers)
    except ImportError:
        logger.info("[L2c] pyannote.audio not installed — pip install pyannote.audio")
        return 1   # assume monologue as fallback
    except Exception as e:
        logger.warning(f"[L2c] pyannote diarization failed (may need HF token): {e}")
        return 1


class Layer2cAudio:
    """
    L2c: VAD + optional speaker diarization for exam hall CCTV audio.
    Designed to run on event time windows, not full video.

    Usage:
      layer2c = Layer2cAudio()
      signals = layer2c.process_events(video_path, events)
    """

    DEFAULT_CONFIG = dict(
        run_diarization=False,   # set True only if pyannote is available + HF token ready
        min_speech_frac=0.20,    # events with > 20% speech time are flagged
    )

    def __init__(self, config: Optional[dict] = None):
        self.cfg = {**self.DEFAULT_CONFIG, **(config or {})}
        self._audio_probe_cache: dict = {}

    def process_events(
        self,
        video_path: str,
        events: list,
        progress_cb: Optional[Callable] = None,
    ) -> List[dict]:
        """
        For each event, extract the audio segment and run VAD.
        Returns a list of audio_signal dicts.
        """
        # First: probe audio track
        if video_path not in self._audio_probe_cache:
            self._audio_probe_cache[video_path] = probe_audio_track(video_path)
        probe = self._audio_probe_cache[video_path]

        if not probe.get("has_audio"):
            reason = probe.get("error", "no_audio_track")
            logger.info(f"[L2c] No audio track in {os.path.basename(video_path)} ({reason}) — skipping audio analysis")
            return [_null_audio_signal(reason) for _ in events]

        sample_rate = probe.get("sample_rate", 16000)
        signals = []

        with tempfile.TemporaryDirectory() as tmpdir:
            for ev_idx, event in enumerate(events):
                if progress_cb:
                    pct = 38 + (ev_idx / max(len(events), 1)) * 5
                    progress_cb(pct, f"L2c audio: event {ev_idx+1}/{len(events)}")

                start_s = float(event.get("start_ts", 0) if isinstance(event, dict) else event.start_ts)
                end_s   = float(event.get("end_ts",   0) if isinstance(event, dict) else event.end_ts)

                # Add 1s buffer either side for better VAD context
                buf_start = max(0.0, start_s - 1.0)
                buf_end   = end_s + 1.0

                wav_path = os.path.join(tmpdir, f"event_{ev_idx}.wav")
                ok = _extract_audio_segment(video_path, buf_start, buf_end, wav_path)

                if not ok:
                    signals.append(_null_audio_signal("ffmpeg_extraction_failed"))
                    continue

                speech_frac = _silero_vad(wav_path, sample_rate)
                speech_detected = speech_frac >= self.cfg["min_speech_frac"]

                speaker_count = 1
                if speech_detected and self.cfg["run_diarization"]:
                    speaker_count = _pyannote_diarize(wav_path)

                # Composite talking signal:
                # speech_frac × speaker bonus (multi-speaker = stronger signal)
                speaker_bonus = 1.0 + max(0, speaker_count - 1) * 0.3
                talking_signal = min(speech_frac * speaker_bonus, 1.0)

                signals.append({
                    "audio_available":       True,
                    "has_audio_track":       True,
                    "speech_detected":       speech_detected,
                    "speech_fraction":       round(speech_frac, 3),
                    "speaker_count_estimate": speaker_count,
                    "talking_signal":        round(talking_signal, 3),
                    "method": (
                        "silero_vad+pyannote" if self.cfg["run_diarization"] and speech_detected
                        else "silero_vad"
                    ),
                })

        return signals


def _null_audio_signal(reason: str) -> dict:
    return {
        "audio_available":        False,
        "has_audio_track":        False,
        "speech_detected":        False,
        "speech_fraction":        0.0,
        "speaker_count_estimate": 0,
        "talking_signal":         0.0,
        "method":                 f"skip ({reason})",
    }


# ── CLI self-test ─────────────────────────────────────────────────────────────
if __name__ == "__main__":
    import sys
    video = sys.argv[1] if len(sys.argv) > 1 else r"d:\Dirshi hackathon\04.CCTV Candidate Talking.mkv"
    print(f"[L2c self-test] Probing: {video}")

    probe = probe_audio_track(video)
    print(f"  Audio probe: {probe}")

    if not probe.get("has_audio"):
        print("  → No audio track found. Skipping VAD test.")
        sys.exit(0)

    fake_events = [{"start_ts": 0.0, "end_ts": 10.0}]
    layer2c = Layer2cAudio()

    def cb(pct, msg):
        print(f"  [{pct:.1f}%] {msg}")

    signals = layer2c.process_events(video, fake_events, progress_cb=cb)
    for i, sig in enumerate(signals):
        print(f"\nEvent {i+1} audio signal:")
        for k, v in sig.items():
            print(f"  {k}: {v}")
