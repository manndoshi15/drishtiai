# Drishti

Drishti is an offline examination-video review application. The Next.js frontend uploads recordings to the FastAPI backend, which runs the `pipeline_basci` ML application and returns the existing session schema for review.

## Architecture

```text
Next.js frontend (drishti-ai)
        |
        v
FastAPI API (api/main.py)
        |
        v
pipeline_basci ML adapter (api/ml.py)
        |
        v
pipeline_basci model runner
        |
        v
SQLite job/result storage and frontend review UI
```

`pipeline_basci` is the only ML implementation used by the backend. It is isolated in a subprocess because both codebases use a top-level Python package named `pipeline`; this prevents Python import collisions inside the API process.

## Installation

From the repository root:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
cd drishti-ai
npm install
```

Copy `.env.example` to `.env` for backend settings. Copy `drishti-ai/.env.local.example` to `drishti-ai/.env.local` for frontend and authentication settings.

## Running locally

Start the backend from the repository root:

```powershell
.\.venv\Scripts\Activate.ps1
python -m uvicorn api.main:app --reload --port 8000
```

Start the frontend in another terminal:

```powershell
cd drishti-ai
npm run dev
```

Open `http://localhost:3000`, sign in when authentication is configured, upload recordings, and monitor the job until the review page opens.

## ML configuration

The backend always runs the developer model code:

```text
DEVELOPER_PIPELINE_ROOT=./pipeline_basci
ML_DETECTOR=yolov8s
ML_VLM_MODEL=qwen3-vl-4b-instruct
ML_DEVICE=cuda
LM_STUDIO_URL=http://localhost:1235/v1
ML_VLM_TIMEOUT=60
ML_VLM_RETRIES=0
ML_VLM_MAX_KEYFRAMES=1
```

The developer provider invokes `pipeline_basci/pipeline/pipeline_runner.py` once per uploaded camera and maps its `scored_events` into Drishti's session contract. The original developer files remain available and are not rewritten. Its model weights are resolved by the developer runner and Ultralytics; place local weights in the configured developer project or allow the model library to download them.

## Environment variables

- `DEVELOPER_PIPELINE_ROOT`: path to the integrated ML project.
- `ML_DETECTOR`: developer detector name.
- `ML_VLM_MODEL`: developer VLM model name.
- `ML_DEVICE`: developer inference device, such as `cuda` or `cpu`.
- `LM_STUDIO_URL`: local VLM endpoint used by the developer pipeline.
- `API_PUBLIC_BASE_URL`: backend URL embedded in media links returned to the browser.
- `NEXT_PUBLIC_API_BASE_URL`: frontend URL for the FastAPI backend.
- `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_SECRET`: NextAuth configuration; see `drishti-ai/.env.local.example`.

## API contract

The frontend uses the existing centralized client in `drishti-ai/src/lib/api.ts`.

- `POST /api/upload`: multipart `files`, JSON `assignments`, `label`, optional `fast`, and optional `owner_email`; returns `{ "job_id": "..." }`.
- `GET /api/jobs/{job_id}`: polled processing status.
- `GET /api/results/{job_id}`: normalized Drishti session JSON.
- `GET /api/health`: backend health check.

The adapter returns Drishti's existing session shape, so the frontend does not need a second API client or ML-specific UI.

## Testing

Run the available focused tests after installing development dependencies:

```powershell
python -m pytest tests -q
```

A lightweight provider/schema check can run without model weights:

```powershell
python -m py_compile api/ml.py api/jobs.py
```

For a real integration test, start the backend, upload a short video through `http://localhost:3000/upload`, poll the returned job, and verify the completed review page and media links.

## Troubleshooting

- If the frontend cannot reach the API, check `NEXT_PUBLIC_API_BASE_URL`, CORS origins, and that port 8000 is running.
- If the developer provider cannot start, verify `DEVELOPER_PIPELINE_ROOT` points to a directory containing `pipeline/pipeline_runner.py`.
- If developer inference fails while loading models, verify the selected `ML_DEVICE`, installed PyTorch/Ultralytics versions, and local model availability.
- The backend always invokes `pipeline_basci/pipeline/pipeline_runner.py`; verify the configured model weights and inference device if a job fails.
