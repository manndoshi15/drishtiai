# Drishti AI

Drishti AI is a local-first examination-video review system. It turns long CCTV recordings into a short, searchable set of reviewable activity windows, rather than making an invigilator watch every minute of footage.

It is an assistive review tool: detected activity is evidence for human review, not an automated finding of misconduct.

## What it does

- Upload one or more camera recordings and group them into rooms.
- Process videos in the background while reporting live stage and progress data.
- Detect motion outliers, seat-level activity, phones and other configured objects, and adjacent-seat interaction signals.
- Verify flagged evidence with an optional local vision-language model (VLM).
- Review events by room, seat, time, severity, source clip, and still image.
- Search prior event summaries, apply manual seat-grid calibration, generate PDF reports, and optionally produce observational narrative summaries.

## Architecture

```text
                        Google sign-in (optional)
                                  |
                                  v
Next.js 16 web app (drishti-ai, :3000) <-----> FastAPI API (api, :8000)
       |                                             |
       |                              SQLite jobs/results + local media files
       |                                             |
       |                                             v
       |                       ML adapter (api/ml.py, subprocess boundary)
       |                                             |
       |                                             v
       |                   Developer pipeline (pipeline_basci/pipeline)
       |                    L1 motion -> L2 objects -> L2b pose ->
       |                           L3 VLM -> L4 fusion scoring
       |
       +---- review dashboard, reports, search, session history
```

The API runs `pipeline_basci` in a subprocess. Both the host project and the integrated developer project use a top-level Python package named `pipeline`; the subprocess prevents those imports from colliding.

## Repository map

| Path | Purpose |
| --- | --- |
| `drishti-ai/` | Primary Next.js application used by the current product UI. |
| `api/` | FastAPI routes, background job runner, SQLite persistence, and ML adapter. |
| `pipeline/` | Drishti-side result assembly, narrative/report support, and configurable analytical utilities. |
| `pipeline_basci/pipeline/` | Integrated four-layer computer-vision pipeline used for inference. |
| `pipeline_basci/backend/` | Standalone developer FastAPI backend kept with the imported pipeline. |
| `pipeline_basci/offline-exam-malpractice-detector/` | Earlier standalone Django application and assets retained as reference. |
| `web/` | Earlier Vite/React interface retained as a legacy alternative; it is not the primary UI. |
| `tests/` | Focused Python tests for scoring floors, screen detection, and safe narratives. |
| `data/` | Runtime uploads, clips, generated frames, results, and SQLite database. It is gitignored. |
| `contracts/`, `SPEC.md`, `BACKEND_SPEC.md`, `PIPELINE_NOTES.md` | Product, API, pipeline, and output-contract documentation. |

## Technology

| Area | Used technologies |
| --- | --- |
| Web UI | Next.js 16, React 19, TypeScript, Tailwind CSS 4, Framer Motion, Lucide icons. |
| Authentication | Auth.js / NextAuth v5 with Google OAuth and JWT sessions. |
| API | FastAPI, Uvicorn, Pydantic-compatible JSON responses, CORS for local web clients. |
| Persistence | SQLite and FTS5 full-text search. |
| Video and vision | OpenCV, PyAV, NumPy, SciPy, PyTorch, Torchvision, Ultralytics YOLO. |
| Reporting | ReportLab PDF generation. |
| Optional local AI | LM Studio-compatible VLM endpoint for Qwen3-VL (or another compatible vision model); Ollama for narratives. |

## How a recording is processed

1. The user uploads videos in the Next.js app and assigns each to a room and camera.
2. `POST /api/upload` stores the source files in `data/uploads/<job-id>/`, creates a SQLite job, and starts a FastAPI background task.
3. `api/jobs.py` maps pipeline progress to the ten UI stages and persists elapsed time, room progress, and failures.
4. `api/ml.py` invokes one developer `PipelineRunner` process per camera and converts its `scored_events` to Drishti's session contract.
5. Browser-safe media URLs replace local filesystem paths, and the normalized result is stored in SQLite.
6. The frontend polls the job endpoint, then opens the review page when processing is complete.

### ML stages

| Stage | What happens |
| --- | --- |
| L1 — motion triage | Background subtraction and optical flow identify candidate activity windows. |
| L2 — object detection and tracking | YOLO runs on candidate windows to look for configured objects such as cell phones. |
| L2b — pose signals | Pose estimation adds signals such as head angle and posture-based activity. |
| L3 — VLM verification | A local VLM reviews selected keyframes and returns a structured observational verdict. It can be unavailable without stopping the rest of the workflow. |
| L4 — fusion | Motion, detection, VLM, and pose signals are combined into a score and ranked severity. |

Drishti also contains its own configurable analysis modules for stabilization, periodic-motion suppression, seat discovery, peer-relative scoring with a MAD floor, hysteresis segmentation, object extraction, interaction analysis, clips, and session assembly. See `pipeline/config.yaml` and `PIPELINE_NOTES.md` for tuning details.

## Prerequisites

- Windows, macOS, or Linux with Python 3.10+ and Node.js 20+.
- `npm`.
- A CUDA-capable GPU is recommended for practical YOLO/VLM performance; CPU mode works but is slower.
- Optional: LM Studio running an OpenAI-compatible local VLM endpoint for L3 verification.
- Optional: Google OAuth credentials for sign-in.

## Local installation

From the repository root:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt

cd drishti-ai
npm install
cd ..
```

Create the local configuration files:

```powershell
Copy-Item .env.example .env
Copy-Item drishti-ai\.env.local.example drishti-ai\.env.local
```

On macOS/Linux, activate the environment with `source .venv/bin/activate` and use `cp` rather than `Copy-Item`.

## Configuration

### Backend `.env`

```dotenv
DEVELOPER_PIPELINE_ROOT=./pipeline_basci
ML_DETECTOR=yolov8s
ML_VLM_MODEL=qwen3-vl-4b-instruct
ML_DEVICE=cuda
LM_STUDIO_URL=http://localhost:1235/v1
ML_VLM_TIMEOUT=60
ML_VLM_RETRIES=0
ML_VLM_MAX_KEYFRAMES=1
API_PUBLIC_BASE_URL=http://localhost:8000
```

| Variable | Description |
| --- | --- |
| `DEVELOPER_PIPELINE_ROOT` | Directory containing `pipeline/pipeline_runner.py`. |
| `ML_DETECTOR` | Developer pipeline detector selection, for example `yolov8s`. |
| `ML_VLM_MODEL` | Local VLM model identifier. |
| `ML_DEVICE` | Inference device such as `cuda` or `cpu`. |
| `LM_STUDIO_URL` | Local OpenAI-compatible VLM base URL. |
| `ML_VLM_TIMEOUT`, `ML_VLM_RETRIES`, `ML_VLM_MAX_KEYFRAMES` | VLM latency and workload limits. |
| `API_PUBLIC_BASE_URL` | Public API URL inserted into media links returned to the browser. |

### Frontend `drishti-ai/.env.local`

```dotenv
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
AUTH_GOOGLE_ID=
AUTH_GOOGLE_SECRET=
AUTH_SECRET=
```

Google OAuth is optional only if you do not need the protected dashboard, upload, and settings routes. For Google sign-in, set the redirect URI to `http://localhost:3000/api/auth/callback/google` during local development and generate a unique `AUTH_SECRET`.

## Run locally

Start the API from the root in one terminal:

```powershell
.\.venv\Scripts\Activate.ps1
python -m uvicorn api.main:app --reload --port 8000
```

Start the web app in a second terminal:

```powershell
cd drishti-ai
npm run dev
```

Open `http://localhost:3000`. The FastAPI health endpoint is `http://localhost:8000/api/health` and interactive API documentation is available at `http://localhost:8000/docs`.

For VLM verification, start LM Studio's local server at the URL configured in `LM_STUDIO_URL`, load a compatible vision model, and ensure the URL and model identifier match the environment values.

## User flow

1. Sign in and open **Upload**.
2. Add one or more recordings, assign every file to a room/camera, and start analysis.
3. Follow live status on the processing screen.
4. Open the completed review to inspect incidents, clips, frames, severities, and room/seat context.
5. Use reports to search events or export a PDF. A manual calibration request can save a corrected seat grid for a room.

## API reference

| Method and endpoint | Purpose |
| --- | --- |
| `POST /api/upload` | Accepts multipart `files`, JSON `assignments`, optional `label`, `fast`, and `owner_email`; returns `{ "job_id": "..." }`. |
| `GET /api/sessions?owner=<email>` | Lists recent jobs, optionally scoped to an owner email. |
| `GET /api/jobs/{job_id}` | Processing status, current stage, progress, elapsed time, per-room status, and error. |
| `GET /api/results/{job_id}` | Normalized Drishti session result. |
| `GET /api/clips/{event_id}` | Generated review clip. |
| `GET /api/videos/{job_id}/{filename}` | Uploaded source video for browser playback. |
| `GET /api/frames/{path}` | Generated frame or heatmap under `data/`. |
| `GET /api/search` | FTS5 event-summary search; accepts `job_id`, `q`, `seat`, and `severity`. |
| `POST /api/calibrate/{job_id}` | Writes a manual seat-grid override for a room. |
| `GET /api/ollama/status` | Indicates whether the local narrative provider is reachable. |
| `GET /api/narrative/{job_id}` | Returns cached/generated observational summaries; `refresh=true` regenerates them. |
| `GET /api/report/{job_id}` | Downloads a PDF; `narrative=true` includes the narrative text. |
| `GET /api/health` | API health check. |

## Persistence and generated files

`data/` is created on demand and intentionally excluded from Git:

```text
data/
  retroscope.db                 SQLite jobs, results, and FTS5 search index
  uploads/<job-id>/             Original uploaded recordings
  clips/<event-id>.mp4          Extracted evidence clips
  results/<job-id>.json         Normalized session output and reports
```

The application rewrites local video, frame, and heatmap paths to API URLs before returning results, so the browser never has to access a local filesystem path.

## Testing and quality checks

```powershell
# Backend-focused tests
python -m pytest tests -q

# Quick syntax check of the API integration
python -m py_compile api/ml.py api/jobs.py

# Frontend linting
cd drishti-ai
npm run lint

# Production frontend build
npm run build
```

For an end-to-end check, run both services, upload a short video, wait for a completed job, open its review page, confirm source/clip media loads, and verify the PDF report downloads.

## Important privacy and security notes

- Video, SQLite data, clips, frames, and model inference remain local by design, except for any services you explicitly configure.
- The current FastAPI service does **not** verify the `owner_email` submitted by the frontend. It scopes convenience views only; it is not access control.
- Result and review endpoints are not presently protected by server-side authorization. Do not expose this prototype directly to the public internet.
- Google OAuth authenticates the Next.js session but does not create a backend user/role database.
- Treat LLM/VLM narratives as generated observations; they must be reviewed alongside source footage.
- Keep `.env`, `.env.local`, OAuth secrets, private footage, and generated `data/` outside commits.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Frontend cannot reach the API | Confirm `NEXT_PUBLIC_API_BASE_URL`, that Uvicorn is running on port 8000, and the local CORS origin. |
| Job immediately fails | Confirm `DEVELOPER_PIPELINE_ROOT` contains `pipeline/pipeline_runner.py` and check the error returned by `GET /api/jobs/{job_id}`. |
| YOLO/PyTorch fails to load | Verify supported Python/PyTorch/Ultralytics versions, selected `ML_DEVICE`, GPU drivers, and model weights. Try `ML_DEVICE=cpu` to isolate CUDA issues. |
| VLM checks fail or time out | Start LM Studio, load a vision-capable model, and match `LM_STUDIO_URL` and `ML_VLM_MODEL`. The rest of the pipeline can still produce non-VLM signals. |
| Google sign-in fails | Verify OAuth credentials, `AUTH_SECRET`, and the exact callback URI. |
| Uploaded media will not play | Verify `API_PUBLIC_BASE_URL` is reachable by the browser and that the relevant file exists under `data/`. |

## Further documentation

- [Product and result contract](SPEC.md)
- [Backend design](BACKEND_SPEC.md)
- [Pipeline implementation notes](PIPELINE_NOTES.md)
- [Developer-pipeline setup](pipeline_basci/docs/SETUP.md)

## License

No license file is currently included. All rights are reserved unless the project owners add a license.
