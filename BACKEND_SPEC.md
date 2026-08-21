# RetroScope backend + CV pipeline spec

Build the complete offline video analytics pipeline and the API that serves it to the existing frontend. Read `SPEC.md` first for the data schema and product context. This document is the source of truth for everything behind `lib/api.js`.

The frontend is already built and reads `mockSession.json`. Your job is to produce a real file with that exact shape from real video, then serve it.

---

## 0. Before anything else

Videos are in `videos/`. Inspect them first and write findings to `PIPELINE_NOTES.md`:

```bash
for f in videos/*; do
  ffprobe -v error -show_entries stream=width,height,r_frame_rate,codec_name,nb_frames \
          -show_entries format=duration -of default=noprint_wrappers=1 "$f"
done
```

Record for each file: resolution, fps, duration, codec, and whether motion vectors are extractable (h264/hevc yes, mjpeg no). If any video is under 480p or 15fps, set `window_s: 5.0` instead of `3.0` in the config.

Install:

```bash
pip install opencv-python numpy scipy ultralytics av fastapi uvicorn \
            python-multipart reportlab pillow
```

---

## 1. Config

Every tunable lives in one file, `pipeline/config.yaml`. Nothing hardcoded in modules. You will tune these dozens of times.

```yaml
stabilize:
  enabled: true
  orb_features: 1000
  min_inliers: 30
  reanchor_every: 300
  crop_pct: 0.03

periodic:
  enabled: true
  fft_frames: 512
  ratio_thresh: 0.40
  dilate: 5

motion:
  stride: 2                # process every Nth frame
  flow: dis                # dis | farneback
  downscale: 0.5
  chromaticity: true

scoring:
  window_s: 3.0
  peer_weight: 0.7
  self_weight: 0.3
  self_baseline_s: 60.0

segment:
  enter_z: 2.5
  exit_z: 1.5
  min_duration_s: 1.5
  merge_gap_s: 2.0
  max_duration_s: 30.0
  red_z: 4.0

seats:
  auto_detect: true
  percentile: 70
  min_area: 500
  max_area: 20000
  pad_pct: 0.20

objects:
  enabled: true
  weights: yolov8n.pt      # COCO pretrained until fine-tuned weights exist
  conf: 0.35
  crop_pad_pct: 0.30
  coco_map:                # COCO class -> our label
    67: phone              # cell phone
  blur_thresh: 100.0
  min_region_px: 1024

interactions:
  window_s: 2.0
  permutations: 1000
  p_thresh: 0.01

fast_pass:
  enabled: true
  percentile: 60
  smooth_s: 5.0
```

---

## 2. Module layout

```
pipeline/
  config.yaml
  run.py                 CLI entry point
  ingest.py              F1  compressed-domain fast pass
  stabilize.py           F2  homography stabilization
  background.py          F3  temporal median reference
  seats.py               F4  seat detection + Voronoi map
  suppress.py            F5  periodic + illumination filtering
  motion.py              F6  per-seat motion energy
  score.py               F7  peer-relative scoring
  segment.py             F8  event segmentation
  objects.py             F9  YOLO detection + quality gating
  sync.py                F11 multi-camera alignment
  interactions.py        F12 co-occurrence graph
  artifacts.py           F13 clips, heatmap, timeline
  summarize.py           F14 event descriptions
  assemble.py            builds the final session JSON
api/
  main.py                FastAPI app
  jobs.py                background job runner
  db.py                  SQLite + FTS5
```

Every module takes a config dict and returns plain numpy arrays or dicts. No module writes the final JSON except `assemble.py`.

---

## F1 — Compressed-domain fast pass

Read H.264 motion vectors without full decode to find candidate time windows. This is what makes multi-hour video tractable.

Use PyAV with `export_mvs`. For each frame read `frame.side_data.get("MOTION_VECTORS")`, accumulate vector magnitude into a coarse 16x16 macroblock grid, sum per frame. Smooth with a `smooth_s` moving average. Windows above `percentile` become candidates. Emit `[[start_s, end_s], ...]`.

Fallback if no vectors: decode every 10th frame at quarter resolution and frame-difference.

Record wall-clock time for this pass. It goes in `stats.processed_s`.

---

## F2 — Stabilization

Slight camera shake registers as full-frame motion. Everything downstream depends on this.

ORB features on a downscaled grayscale frame, BFMatcher with Hamming and crossCheck, best 150 matches, `findHomography` with RANSAC at 3.0 threshold, `warpPerspective`, then crop `crop_pct` off each edge.

Chain against a fixed **anchor** frame, not the previous frame, or error accumulates as drift. Re-anchor every `reanchor_every` frames.

Guard: if inliers fall below `min_inliers`, skip stabilization for that frame and flag it. A bad homography destroys the frame entirely.

Note the scale correction when detecting on a downscaled image but warping the full-resolution one:

```python
S = np.diag([scale, scale, 1.0])
H_full = S @ H_small @ np.linalg.inv(S)
```

---

## F3 — Background model

Sample 300 frames uniformly across the video, `np.median` along the stack axis. Median removes people because nobody occupies one pixel for more than half the footage; mean would leave ghosts.

Save to `data/frames/{room}_{cam}_bg.jpg`. Used as the heatmap base, for seat detection, and as the frontend's display background.

---

## F4 — Seat detection and persistent IDs

This is what turns "motion at pixel (340,210)" into "Seat C7". Everything downstream depends on it.

1. Accumulate motion magnitude across the whole video into one 2D float array.
2. Gaussian blur, kernel 31.
3. Threshold at `percentile`.
4. `connectedComponentsWithStats`, filter by `min_area` / `max_area`.
5. Cluster centroid y-values into rows: sort, find gaps larger than the median gap, split there.
6. Sort by x within each row for columns.
7. Label rows A, B, C and columns 1..N.
8. Bbox padded `pad_pct` around each centroid.

**Critical:** in dense halls bboxes overlap. Do NOT assign motion pixels by bbox containment or you double-count. Build a Voronoi label map once and assign every pixel to its nearest seat centroid:

```python
from scipy.spatial import cKDTree
tree = cKDTree(centroids)
yy, xx = np.mgrid[0:H, 0:W]
seat_map = tree.query(np.stack([xx.ravel(), yy.ravel()], 1))[1].reshape(H, W)
```

Per-seat energy then becomes one `np.bincount(seat_map.ravel(), weights=mag.ravel())`.

Also accept a manual override from `data/results/{job}_seats.json` if present, since the frontend has a calibration UI. Manual always wins over auto.

---

## F5 — Noise suppression

Three distinct sources, three fixes.

**Fans (periodic motion).** Take `fft_frames` consecutive frames from a quiet section at 320x180 grayscale, subtract the temporal mean, `np.fft.rfft` along the time axis, drop the DC bin. If the largest remaining bin exceeds `ratio_thresh` of total spectral energy, that pixel is fan blade or flickering tube. Dilate by `dilate` and save the mask. Zero these pixels in every motion computation.

**Illumination.** Do not difference raw grayscale. Convert to normalised chromaticity, `r = R/(R+G+B)`, `g = G/(R+G+B)`, and difference there. Brightness changes cancel because the ratio is preserved.

**Shadows.** MOG2 with `detectShadows=True` returns 127 for shadow pixels. Threshold at 200 to drop them.

Finish with a 3x3 morphological opening and drop components under 40 px.

---

## F6 — Per-seat motion energy

For each candidate window from F1: decode at `stride`, stabilize, convert to chromaticity, apply the periodic mask, compute dense optical flow with DIS (roughly 5x faster than Farneback at similar quality), take magnitude, bincount into seats via the Voronoi map.

Also store mean flow **direction** per seat, plus the angle between it and the vector to the nearest adjacent seat. Lateral motion toward a neighbour is far more interesting than the vertical motion of writing. The interaction graph uses this.

**Cache `m[seat, t]` to `data/cache/{room}_{cam}_motion.npy`.** You will re-run scoring dozens of times while tuning and must not recompute optical flow each time. Check for the cache on startup and skip straight to scoring if it exists and the config hash matches.

---

## F7 — Peer-relative scoring

The core idea of the project. In an exam hall everyone is writing, so absolute motion is nearly useless. What matters is deviation from the room *at that same instant*.

```python
win = m[:, t-w:t+w].sum(axis=1)
med = np.median(win)
mad = np.median(np.abs(win - med))
peer_z = (win - med) / (1.4826 * mad + 1e-6)
```

Use MAD, not standard deviation. One wildly moving student inflates a standard deviation enough to hide everyone else behind it; MAD is robust to exactly that.

Second signal, self-relative: how unusual is this seat versus its own last `self_baseline_s` seconds. Combine with `peer_weight` and `self_weight`.

Two properties this gives you, both worth preserving: it needs zero labeled behaviour data, and when the whole room shifts because an invigilator walks past, every z stays near zero because the median moves with the cohort. Collective motion cancels by construction.

Output `seat_scores[seat_index][bin]` at 1s bins. The frontend colours the seat grid from this array directly.

---

## F8 — Event segmentation

Hysteresis, not single-threshold, or events fragment into flicker.

Enter above `enter_z`, stay until below `exit_z`, discard under `min_duration_s`, merge same-seat events separated by less than `merge_gap_s`, split anything over `max_duration_s`.

Severity: red if peak z exceeds `red_z`, OR z above enter with an object detection, OR z above enter with a confirmed partner seat. Yellow otherwise. Green is not logged.

---

## F9 — Object detection with quality gating

**No fine-tuned weights exist yet.** Use COCO-pretrained YOLOv8n and map class 67 (`cell phone`) to our `phone` label via `coco_map`. This genuinely works for phones with zero training. `paper_note` stays empty until fine-tuned weights land tomorrow. Structure the code so swapping `weights:` in the config to `weights/best.pt` and replacing `coco_map` with a direct class mapping is the only change needed.

Only run the detector on frames inside flagged events, never every frame. Crop to the seat bbox plus `crop_pad_pct` before detecting, since small objects get missed in a full frame and cropping effectively raises resolution on the region that matters.

**Quality gating.** For each detection region compute `cv2.Laplacian(roi, cv2.CV_64F).var()`. If it falls below `blur_thresh`, or the region is under `min_region_px`, set `quality_flag: "low_res"` and multiply confidence by 0.6. Otherwise `"ok"`.

We do not upscale or enhance. A super-resolution model can invent a phone-shaped object where there were only nine blurry pixels, and this output goes to a disciplinary committee. Flagging low confidence is correct; fabricating pixels is not.

---

## F11 — Multi-camera sync and fusion

Only if a room has more than one camera.

**Sync:** compute global motion energy per frame for each camera, normalise both to zero mean and unit variance, `np.correlate(g1, g2, mode='full')`, take the argmax, convert lag to seconds. Both cameras see the same room events, so their activity curves share structure. Store as `time_offset_s` on the non-primary camera, plus `sync_confidence` as the normalised correlation peak height.

**Fusion:** detect events independently per camera, then merge any two whose seat matches and whose time windows overlap after offset correction. Merged events get both camera IDs in `visible_in`. `best_camera` is whichever had the higher peak z. Single-camera events keep one entry.

Events are room-scoped. Never emit the same incident twice.

---

## F12 — Interaction co-occurrence graph

Cheating is almost always a two-person event, and no other approach models this.

1. Build the adjacency list of spatially neighbouring seats from the F4 grid, including diagonals.
2. For each adjacent pair, count events falling within `window_s` of each other.
3. Normalise by each seat's overall activity so a generally fidgety student doesn't dominate.
4. **Permutation test:** shuffle one seat's event timestamps uniformly across the video `permutations` times, recompute co-occurrence each time, and take the p-value as the fraction of shuffles matching or beating the observed count.
5. Emit pairs with p below `p_thresh` as `{pair, count, p_value}`.
6. Add each partner to the events' `partner_seats`.

**Directional bonus:** if the mean flow direction from F6 for seat C7 points toward C8 during a co-occurring event, weight that edge higher. Simultaneous spikes are suggestive; simultaneous spikes pointing at each other are much stronger.

---

## F13 — Artifacts

**Clips:** `ffmpeg -ss {start-2} -i src -t {dur+4} -c copy out.mp4`. Two seconds of padding each side gives context. If a clip starts black the seek landed off a keyframe, so retry that one without `-c copy`. Also produce a copy with the ROI box burned in.

**Heatmap:** accumulate flow magnitude across the whole video, apply log scaling (a few hotspots otherwise wash out everything else), normalise, `applyColorMap` with JET, alpha-blend at 0.5 over the reference frame. Also emit per-hour heatmaps.

**Timeline:** `max` z across seats per 1s bin.

---

## F14 — Summaries

Template-based, deterministic, no external API:

```
Seat {id} showed motion {peak_z:.1f}x the room baseline for {dur:.1f}s{direction}{partner}{object}.
```

Describe only observed physical motion. Never intent. Never the word cheating. "Seat C7 turned toward C8 for four seconds" is defensible; "C7 was cheating" is not, and a judge from industry will notice the difference.

---

## API

FastAPI in `api/main.py`. CORS open for the Vite dev server on 5173 or the frontend cannot talk to it.

```
POST /api/upload            multipart, files[] + assignments JSON + session label
                            -> {job_id}
GET  /api/jobs/{id}         -> {status, stage, progress, elapsed, rooms:[{room_id,stage}]}
GET  /api/results/{id}      -> the full session JSON matching SPEC.md
GET  /api/clips/{event_id}  -> video file
GET  /api/frames/{path}     -> static images
GET  /api/search            job_id, q, seat, severity, t_from, t_to, has_object
POST /api/calibrate/{id}    manual seat grid override
GET  /api/report/{id}       -> PDF
```

Use `BackgroundTasks`, not Celery. Write progress to SQLite after each pipeline stage so the frontend's ProcessingView shows a real named stage rather than a spinner. Stage names must match the list already in the frontend:

```
Reading video, Stabilizing, Filtering noise, Detecting seats,
Measuring motion, Scoring activity, Segmenting events,
Detecting objects, Extracting clips, Building analytics
```

SQLite with an FTS5 virtual table over event summaries powers `/api/search`.

---

## Frontend connection

Change only `web/src/lib/api.js`:

```js
const BASE = import.meta.env.VITE_API ?? "http://localhost:8000";

export async function getSession(id)   { return (await fetch(`${BASE}/api/results/${id}`)).json(); }
export async function getJobStatus(id) { return (await fetch(`${BASE}/api/jobs/${id}`)).json(); }
export async function startJob(files, assignments, label) { /* FormData POST /api/upload */ }
```

**No other frontend file changes.** If a component breaks, the pipeline output does not match the schema — fix the pipeline, not the component. That is the whole point of having built against the fixture.

Add a `VITE_USE_MOCK` env flag that falls back to the mock import, so the demo still runs if the backend is down.

---

## CLI

```bash
python -m pipeline.run --videos videos/ --out data/results/session1.json \
       --assignments assignments.json [--no-cache] [--fast]
```

`--fast` skips the expensive passes for a quick smoke test. Print per-stage timings and a summary table at the end: rooms, events, reds, seats flagged, wall-clock, speedup.

---

## Validation

Run on the organizer videos and check:

1. Output validates against the SPEC.md schema. Write a schema check that runs at the end of every pipeline run.
2. Every room has non-empty `timeline.scores`, `seat_scores`, and `seats`.
3. Detected seat count is plausible for the footage. If it finds 3 seats in a 30-person hall, F4 is wrong.
4. Peer scores stay near zero when the whole room moves together. If some seats spike during a collective shift, seat assignment is wrong, not scoring.
5. The frontend renders the real output with zero component changes.

---

## Working agreement

Build everything in one pass, in the order listed. Do not stop for approval and do not ask clarifying questions. Where the spec is ambiguous, make the call and leave a one-line comment explaining it.

Cache aggressively. Log every stage timing. When done, give one report: what was built, what assumptions you made, the summary table from a real run on the organizer footage, and a numbered list of what to verify in the browser.
