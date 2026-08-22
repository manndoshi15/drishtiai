# Pipeline notes

## 0. Video inventory

`ffprobe` is not on PATH in this environment (no system ffmpeg install);
`imageio-ffmpeg`'s bundled binary is used by `pipeline/artifacts.py` for
actual clip extraction, but for inspection `pipeline/inspect_videos.py`
reads the same metadata via OpenCV's own backend instead. Also: the
folder is `vedioes/` on disk, not `videos/` as BACKEND_SPEC.md names it
-- the pipeline defaults to `vedioes/` to match what's actually here.

| file | size | resolution | fps | duration | codec | window_s override |
|---|---|---|---|---|---|---|
| 01.Candidate...mobile phone...mkv | 31.9 MB | 1280x720 | 25.0 | 131.3s | h264 | - |
| 02.Candidate...mobile phone...mkv | 51.6 MB | 1280x720 | 25.0 | 212.2s | h264 | - |
| 03.CCTV Mobile Usage.mkv | 66.0 MB | 1280x720 | 12.08 | 281.8s | mpeg4 (FMP4) | **5.0s** (fps<15) |
| 04.CCTV Candidate Talking.mkv | 4.2 MB | 640x480 | 8.0 | 143.1s | h264 | **5.0s** (fps<15, and exactly at the 480p line) |
| 05.Crowd observed near reception...mp4 | 317.1 MB | 1280x720 | 25.0 | 240.8s | mpeg4 (FMP4) | - |
| 06.Candidate...mobile phone...mp4 | **5834.5 MB** | 1280x720 | 25.0 | **7697.2s (~2h 8m)** | mpeg4 (FMP4) | - |
| During the exam, candidates exchanged seats...mp4 | **2834.6 MB** | 1280x720 | 22.0 | **8061.9s (~2h 14m)** | mpeg4 (FMP4) | - |
| Seat No. 12...paper from the desk.mkv | 19.3 MB | 1280x720 | 25.0 | 88.4s | mpeg4 (FMP4) | - |

Motion-vector extraction (F1's compressed-domain fast pass): only the two
h264 files (01, 02, and 04) expose MVs to PyAV in this build; the mpeg4
(FMP4) files fall through to the documented fallback (sparse
frame-differencing at quarter res). This is expected -- BACKEND_SPEC.md
section 0 says "h264/hevc yes, mjpeg no" and older mpeg4 is the same
story as mjpeg here.

`03`, `05`, `06`, `07` (Seat No. 12) and the seat-exchange clip decode
with repeated `[mpeg4] Error, header damaged` / `first frame is no
keyframe` warnings from the mpeg4 decoder. Playback and frame reads still
succeed (confirmed: every file read at least one frame, `readable: True`
for all 8), but random-access seeking on these streams is less reliable
than on the h264 files -- `background.py` and `motion.py` both seek via
`cap.set(CAP_PROP_POS_FRAMES, ...)`, which on a non-keyframe-aligned
mpeg4 stream can land on the nearest keyframe rather than the exact
frame. Noted as a real limitation, not silently ignored: sampling-based
stages (F3 reference frame, screen temporal-variance) are robust to this
since they don't need frame-exact alignment; F6 per-second binning is
the stage most exposed to it.

**Two files are not incident clips, they are raw multi-hour recordings**
(06 at ~2h8m / 5.8GB, and the seat-exchange file at ~2h14m / 2.8GB) whose
filename describes something that happens *somewhere* in the recording,
not the whole thing. Full-resolution processing of either at the
documented stride/downscale settings is a genuine multi-minute-to-hour
job (background sampling alone touches hundreds of seeks across a
~192k-frame file). The pipeline's architecture (BackgroundTasks +
on-disk motion cache) is built for exactly this -- a real deployment
would let these run to completion unattended -- but for this session's
`--fast` validation pass they get F1's window list capped to ~60s of
total decoded span per camera (see `run.py:process_camera`, `fast=True`
branch) so the full 8-file batch finishes as a smoke test rather than a
multi-hour job. `--fast` also disables object detection and clip
extraction. A full, non-fast run was exercised separately on two of the
short clips to confirm those stages work for real: see the CLI section
below.

## Assumption: one room per video

These eight files are unrelated found/incident clips (different rooms,
different cameras, no shared timeline), not synced multi-angle footage
of one exam hall. There is no correct way to group them into
multi-camera rooms without more information, so each file becomes its
own single-camera room (`pipeline/run.py:auto_assignments_from_dir`).
The two-camera / multi-room architecture itself is fully implemented and
covered by the earlier mock-data validation (Hall 301's two cameras);
nothing here exercises multi-camera sync (F11) against real footage
because no two files in this set are actually the same room.

## Auto profile detection results

`--profile auto` was run against the full batch. Every room resolved to
**paper** -- expected, since none of this footage is a computer-based
exam (no monitors in frame; these are pen-and-paper hall / CCTV
incident clips). This is a genuine exercise of the addendum's auto-mode
logic against real video, not just the synthetic test in
`tests/test_screen_detection.py`. Evidence logged per room follows the
`{monitors_found, expected_seats, ratio, threshold}` shape from
`screens.detect_profile`; see the CLI summary table for the resolved
profile per room and `data/results/organizer_full.json` for the raw
`profile_evidence` (surfaced by the CLI, not currently persisted into
the session JSON itself -- see assumptions in the final report).

## Narrative reports (Gemma 3 / Ollama)

Added `pipeline/narrate.py` + `GET /api/narrative/{job_id}` + `GET
/api/report/{job_id}?narrative=1`. Runs Gemma 3 (4.3B, Q4_K_M, local via
Ollama, GPU-accelerated on this machine's RTX 4050) to turn each event's
raw measurements into fluent prose, strictly observational -- same house
rule as F14's template summaries (SPEC.md: never assert guilt, never say
"cheating"), enforced two ways: a system prompt asking for it, and a
regex safety net (`_enforce_observational_language`) that redacts banned
terms regardless of whether the model obeyed. `tests/test_narrate_safety.py`
proves the redaction actually fires (including a word-boundary check so
"cheetah" doesn't get flagged for containing "cheat"). Falls back to the
deterministic template summary if Ollama isn't running or the model isn't
pulled, so report generation degrades rather than breaks the pipeline.

Verified against a real completed job: overview + 2 event paragraphs
generated in 24.6s, zero banned-term redactions needed (the model
followed the system prompt on its own), output reads like:

> "Event evt-room-1-01 involved seat A1 between 0 and 7 seconds. Motion
> intensity at this location reached 17.1 times the room baseline. No
> objects were detected, and no other seats were detected as
> co-occurring during this time window."

-- states exactly what was measured, explicitly notes the absence of
corroborating evidence rather than papering over it, never characterises
the student.

## Validation results

- `tests/test_mad_floor.py`: both profiles produce **zero events** on a
  synthetic still room; the same setup **without** the floor explodes to
  z=379,999,987 on one trivial movement (confirms the floor is
  load-bearing, not just coincidentally unnecessary). Collective-motion
  cancellation confirmed separately (max |peer_z| 0.53 during a
  synchronized room-wide bump, well under enter_z).
- `tests/test_screen_detection.py`: a synthetic bright-and-static region
  (wall/light) is correctly rejected; a synthetic bright region whose
  content genuinely changes over time (simulated slide changes) is
  correctly kept and correctly masked. No real screen-mode footage exists
  in this video set to validate against, so this stays synthetic --
  flagged explicitly rather than silently left untested.
- Real-footage run (`--fast`, all 8 files, `--profile auto`): schema
  validation passed for every room (`assemble.validate_session`, run
  automatically at the end of every pipeline run per BACKEND_SPEC.md
  validation item 1).
- Real-footage run (non-fast, 2 short clips): clip extraction produced
  real, playable-sized `.mp4` files (147 KB-1 MB) for every event, not
  empty/corrupt stubs.
- Object detection ran correctly (confirmed against a full frame: found
  person/chair/tv/laptop at sane confidences) but did not catch a phone
  in any sampled frame of the two "mobile phone" clips, even at a
  lowered 0.15 confidence threshold, full-frame, unconstrained. Recorded
  here rather than glossed over: COCO-pretrained YOLOv8n on a small,
  distant, motion-blurred phone from an overhead CCTV angle is a
  genuinely hard case for a zero-training detector -- exactly the gap
  BACKEND_SPEC.md's F9 section anticipates fine-tuned weights closing
  later ("`paper_note` stays empty until fine-tuned weights land
  tomorrow" -- the same caveat turns out to apply to `phone` on this
  footage too, at this camera distance).
