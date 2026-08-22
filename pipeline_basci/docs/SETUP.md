# MotionScope AI — Complete Setup & Run Guide
**Team Visioneers | PS2 | DI2_43**

---

## What's in this project

```
d:\Dirshi hackathon\
├── pipeline/              ← Core ML pipeline (L1 → L2 → L3 → L4)
│   ├── layer1_motion.py   ← Background subtraction + optical flow + event segmentation
│   ├── layer2_detection.py← YOLO detection + ByteTrack tracking + seat-swap logic
│   ├── layer3_vlm.py      ← LM Studio VLM verification (structured JSON verdict)
│   ├── layer4_fusion.py   ← Weighted score fusion + risk ranking
│   └── pipeline_runner.py ← Orchestrator
├── backend/
│   ├── app.py             ← FastAPI server (run this!)
│   └── requirements.txt
├── dashboard/
│   └── index.html         ← Open in browser after backend starts
├── models/                ← YOLO weights auto-download here
├── outputs/               ← JSON results saved here after each run
└── docs/
    └── SETUP.md           ← This file
```

---

## Step 1 — Activate your Python 3.13 venv

```powershell
# From d:\Dirshi hackathon\
venv\Scripts\activate
```

You should see `(venv)` in your prompt. **All commands below assume the venv is active.**

---

## Step 2 — Install Python dependencies (one command)

```powershell
pip install fastapi uvicorn[standard] opencv-python numpy scikit-learn requests python-multipart
```

### Install PyTorch (CUDA 12.1, RTX 4050)

```powershell
pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
```

> **If CUDA install fails** (wrong driver/version), use CPU-only temporarily:
> ```powershell
> pip install torch torchvision
> ```
> The pipeline will still run — just slower on CPU for YOLO inference.

### Install Ultralytics (YOLO)

```powershell
pip install ultralytics>=8.3.0
```

### Full one-liner (if you want everything at once)

```powershell
pip install fastapi uvicorn[standard] opencv-python numpy scikit-learn requests python-multipart ultralytics && pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
```

---

## Step 3 — YOLO model weights

Weights **auto-download** the first time you run with a given model. They cache to:
```
C:\Users\<you>\.cache\ultralytics\
```

If you want to **pre-download** manually (e.g. before internet-limited venue):

| Model key | What to download | Download command |
|---|---|---|
| `yoloe26` (recommended) | YOLOE-26s | `python -c "from ultralytics import YOLO; YOLO('yoloe-26s.pt')"` |
| `yoloe26n` | YOLOE-26n (faster) | `python -c "from ultralytics import YOLO; YOLO('yoloe-26n.pt')"` |
| `yolo26` | YOLO26n | `python -c "from ultralytics import YOLO; YOLO('yolo26n.pt')"` |
| `yolo11` (fallback) | YOLO11n | `python -c "from ultralytics import YOLO; YOLO('yolo11n.pt')"` |
| `yolo_world` | YOLOv8s-World | `python -c "from ultralytics import YOLO; YOLO('yolov8s-world.pt')"` |

> **If `yoloe-26s.pt` / `yolo26n.pt` aren't found** (depends on your Ultralytics version), the pipeline automatically falls back to YOLO11n. Just pick `yolo11` in the UI dropdown as a reliable starting point.

---

## Step 4 — LM Studio setup (for L3 VLM verification)

> [!NOTE]
> L3 VLM runs on your local GPU via LM Studio. If LM Studio isn't running, the pipeline still works — it just marks all events as "unclear" with a note saying VLM was unavailable.

### Download LM Studio
- https://lmstudio.ai/ → Download for Windows

### Load a VLM model (pick one to start)

In LM Studio: **Discover** tab → search the model name → click Download

| Dashboard label | Search in LM Studio | GGUF variant to pick | VRAM |
|---|---|---|---|
| **Qwen3-VL-4B** ← start here | `qwen3-vl-4b` or `Qwen/Qwen3-VL-4B-Instruct-GGUF` | `Q4_K_M` | ~3-4 GB |
| Qwen3-VL-8B | `qwen3-vl-8b` or `Qwen/Qwen3-VL-8B-Instruct-GGUF` | `Q4_K_S` (tight on 6GB) | ~6 GB |
| Moondream 2/3 | `moondream` or `vikhyatk/moondream2-GGUF` | `Q4_K_M` | <2 GB |
| Gemma 3 4B | `gemma-3-4b` | `Q4_K_M` | ~3 GB |
| LLaVA-OneVision | `llava-onevision` | any Q4 | varies |

### Start LM Studio server

1. Load the downloaded model → click **Load**
2. Go to **Local Server** tab (or Developer tab)
3. Click **Start Server** → default port is **1234**
4. Endpoint will be: `http://localhost:1234/v1`

The dashboard will show 🟢 **LM Studio: connected** in the header when it's running.

---

## Step 5 — Start the backend

```powershell
# From d:\Dirshi hackathon\ with venv active:
python backend\app.py
```

You should see:
```
INFO:     Uvicorn running on http://0.0.0.0:8000
INFO:     Application startup complete.
```

> API docs are at: http://localhost:8000/docs

---

## Step 6 — Open the dashboard

Open this file directly in your browser (no web server needed):
```
d:\Dirshi hackathon\dashboard\index.html
```

Or navigate to: `file:///d:/Dirshi hackathon/dashboard/index.html`

> **CORS note**: The dashboard calls `http://localhost:8000` — the FastAPI backend allows all origins. If you see CORS errors, make sure the backend is running.

---

## Step 7 — Run your first test

1. **Select video**: Start with `04.CCTV Candidate Talking.mkv` (4 MB, fastest)
2. **Detector**: `YOLO11n (stable fallback)` for first run — always works
3. **VLM**: `Qwen3-VL-4B` (if LM Studio running) or `Skip L3 VLM`
4. **Thresholds**: leave defaults
5. Click **▶ Run Pipeline**

Watch the progress bar and live log. Events appear on the right panel as they're detected. Click any event to see the annotated frame + VLM verdict.

---

## How to test each detector

| Detector | What it's good at | Expected on your clips |
|---|---|---|
| `yoloe26` / `yoloe26n` | Open-vocab: phone + chit + paper | Best for chit detection |
| `yolo26` | Standard objects, fast | Phones, persons |
| `yolo11` | Most stable, always works | Phones (class "cell phone" built in) |
| `yolo_world` | Open-vocab alternative | Sanity check |

**Recommended test sequence**:
1. Run `yolo11` → see baseline results
2. Run `yoloe26` → compare — does it detect more? (right panel Compare tab)
3. Adjust confidence slider if too many/few detections

---

## How to test each VLM

| VLM | What to check |
|---|---|
| Qwen3-VL-4B | Default — good at reading text/chit detail |
| Moondream | Much faster, check if verdict quality is similar |
| Gemma 3 4B | Try if Qwen3-VL has any loading issues |

Switch VLM in the dropdown and run again — the Compare tab shows all runs side-by-side.

---

## Layer-by-layer self-test (CLI)

If you want to test each layer independently without the dashboard:

```powershell
# L1 only
python -m pipeline.layer1_motion "d:\Dirshi hackathon\04.CCTV Candidate Talking.mkv"

# L2 only (runs L1 first internally)
python -m pipeline.layer2_detection "d:\Dirshi hackathon\04.CCTV Candidate Talking.mkv" yolo11

# L3 only (needs LM Studio running)
python -m pipeline.layer3_vlm "d:\Dirshi hackathon\04.CCTV Candidate Talking.mkv" qwen3-vl-4b

# Full pipeline (all 4 layers)
python -m pipeline.pipeline_runner "d:\Dirshi hackathon\04.CCTV Candidate Talking.mkv" yolo11 qwen3-vl-4b
```

Results JSON are saved to `d:\Dirshi hackathon\outputs\`.

---

## Tuning guide

| Parameter | Slider | Effect |
|---|---|---|
| **Frame skip** | 1–8 | Higher = faster L1 but may miss short events |
| **Event open threshold** | 0.001–0.08 | Lower = detects subtler motion (more events) |
| **Event close threshold** | 0.001–0.04 | Lower = events stay open longer |
| **Detection confidence** | 0.10–0.90 | Lower = more detections (also more false positives) |
| **Motion weight** | 0–1 | How much L1 motion contributes to final score |
| **Detection weight** | 0–1 | How much YOLO confidence contributes |
| **VLM weight** | 0–1 | How much VLM verdict contributes |

**Recommended for small (4 MB) clips**: defaults are fine.
**Recommended for large (2+ GB) clips**: frame_skip=4, keep L3 VLM on (it only runs on flagged clips, not all frames).

---

## Optional: Fine-tune on your footage (Kaggle)

> Only if zero-shot YOLO is missing detections on your specific clips.

1. **Extract frames**:
   ```powershell
   python -c "
   import cv2, os
   cap = cv2.VideoCapture(r'd:\Dirshi hackathon\01.Candidate was found using a mobile phone in the examination hall..mkv')
   os.makedirs('data/raw_frames', exist_ok=True)
   i = 0
   while cap.read()[0]:
       ret, f = cap.read()
       if i % 30 == 0: cv2.imwrite(f'data/raw_frames/frame_{i:05d}.jpg', f)
       i += 1
   cap.release()
   print('Done')
   "
   ```

2. **Label**: Upload frames to [Roboflow](https://roboflow.com) (free) → auto-label with YOLOE → correct mistakes → export as YOLO format.

3. **Train on Kaggle** (free T4 GPU):
   ```python
   # In a Kaggle notebook:
   !pip install ultralytics
   from ultralytics import YOLO
   model = YOLO("yolo11n.pt")
   model.train(data="your_data.yaml", epochs=75, imgsz=640, device=0)
   ```

4. **Download** `best.pt` from Kaggle → place in `d:\Dirshi hackathon\models\` → load it in the pipeline by pointing `model_file` to it.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `Backend not reachable` toast | Run `python backend\app.py` first |
| `CUDA out of memory` | Switch device to `cpu` in the backend (edit `app.py` default `device`) or reduce `imgsz` to 320 |
| `yoloe-26s.pt not found` | Pick `yolo11` in dropdown — YOLOE-26 may not be in your Ultralytics version |
| LM Studio shows offline | Open LM Studio → load a model → start server on port 1234 |
| Events not detected | Lower the "Event open threshold" slider (try 0.005) |
| Too many false events | Raise "Event open threshold" (try 0.04) |
| VLM verdict always "unclear" | Check LM Studio has a model loaded that supports vision (look for "vision" in model name) |

---

## File outputs

Each run saves a JSON to `d:\Dirshi hackathon\outputs\<job_id>_results.json`:

```json
{
  "job_id": "abc12345",
  "video": "...",
  "config": { "detector": "yoloe26", "vlm_model": "qwen3-vl-4b" },
  "summary": {
    "total_events": 5,
    "by_risk_level": { "HIGH": 2, "MEDIUM": 1, "LOW": 1, "NONE": 1 }
  },
  "scored_events": [
    {
      "camera_id": "...",
      "start_ts": 12.4,
      "end_ts": 18.1,
      "activity_score": 0.812,
      "risk_level": "HIGH",
      "vlm_verdict": "phone_use",
      "vlm_explanation": "Candidate is holding a smartphone under the desk.",
      "detected_classes": ["person", "cell phone"],
      "motion_score": 0.72,
      "detection_confidence": 0.85,
      "vlm_confidence": 0.91
    }
  ]
}
```

---

## Architecture diagram (text)

```
Video file
    │
    ▼
┌─────────────────────────────────┐
│ L1 — Motion Triage              │  Every frame
│  MOG2 background subtraction    │  (frame_skip = N for speed)
│  Farneback optical flow          │
│  DBSCAN ROI clustering          │
│  Hysteresis event segmentation  │
└─────────────┬───────────────────┘
              │ Candidate events (5–15% of video)
              ▼
┌─────────────────────────────────┐
│ L2 — Detection & Tracking       │  Only candidate frames
│  YOLOE-26 / YOLO26 / YOLO11    │
│  Open-vocab: phone, chit, paper │
│  ByteTrack person IDs           │
│  Seat-zone swap detection       │
└─────────────┬───────────────────┘
              │ Enriched events (<1% of video → flagged clips)
              ▼
┌─────────────────────────────────┐
│ L3 — VLM Verification           │  Only flagged keyframes
│  LM Studio (localhost:1234)     │
│  Qwen3-VL / Moondream / Gemma  │
│  Structured JSON verdict        │
│  {verdict, confidence, reason}  │
└─────────────┬───────────────────┘
              │
              ▼
┌─────────────────────────────────┐
│ L4 — Fusion & Scoring           │
│  Weighted avg: 20% L1 +         │
│    40% L2 + 40% L3              │
│  Risk level: HIGH/MED/LOW/NONE  │
│  Sorted event list              │
└─────────────┬───────────────────┘
              │
              ▼
     Dashboard / JSON output
```
