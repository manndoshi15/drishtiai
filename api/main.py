"""FastAPI app. CORS open for the Vite dev server on 5173, or the
frontend cannot talk to it (BACKEND_SPEC.md API section)."""

from __future__ import annotations

import json
from pathlib import Path

import cv2
from fastapi import BackgroundTasks, FastAPI, File, Form, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas as pdf_canvas

from . import db, jobs

ROOT = Path(__file__).resolve().parent.parent

app = FastAPI(title="RetroScope API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _video_duration_s(path: Path) -> float:
    cap = cv2.VideoCapture(str(path))
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    cap.release()
    return frames / fps if fps else 0.0


@app.post("/api/upload")
async def upload(
    background_tasks: BackgroundTasks,
    files: list[UploadFile] = File(...),
    assignments: str = Form(...),
    label: str = Form(""),
    fast: bool = Form(False),
):
    assignments_in = json.loads(assignments)  # [{"fileName","room","camera"}]
    job_id = jobs.new_job_id()

    saved = jobs.save_uploaded_files(job_id, files)
    total_footage_s = sum(_video_duration_s(Path(s["path"])) for s in saved)

    built = jobs.build_assignments(job_id, saved, assignments_in, label)
    room_ids = [r["room_id"] for r in built["rooms"]]
    db.create_job(job_id, label, room_ids, total_footage_s)

    background_tasks.add_task(jobs.run_job, job_id, built, fast)
    return {"job_id": job_id}


@app.get("/api/jobs/{job_id}")
async def get_job(job_id: str):
    job = db.get_job(job_id)
    if job is None:
        return JSONResponse({"error": "not found"}, status_code=404)
    rooms = json.loads(job["rooms_json"])
    return {
        "job_id": job_id,
        "status": job["status"],
        "stage": job["stage"],
        "progress": job["progress"],
        "elapsed": job["elapsed_s"],
        "speed_multiplier": job["speed_multiplier"],
        "rooms": [{"room_id": r["room"], "stage": job["stage"], "progress": r["progress"]} for r in rooms],
        "error": job["error"],
    }


@app.get("/api/results/{job_id}")
async def get_results(job_id: str):
    session = db.get_result(job_id)
    if session is None:
        job = db.get_job(job_id)
        status = job["status"] if job else "unknown"
        return JSONResponse({"error": f"no result yet (job status: {status})"}, status_code=404)
    return session


@app.get("/api/clips/{event_id}")
async def get_clip(event_id: str):
    path = ROOT / "data" / "clips" / f"{event_id}.mp4"
    if not path.exists():
        return JSONResponse({"error": "clip not found"}, status_code=404)
    return FileResponse(path, media_type="video/mp4")


@app.get("/api/videos/{job_id}/{filename}")
async def get_video(job_id: str, filename: str):
    """Serves an uploaded source video so VideoPane's <video src=...> can
    actually load it -- camera.video_path in the session JSON is rewritten
    to point here (see jobs.py:rewrite_public_urls) because a raw
    filesystem path is not something a browser is allowed to fetch."""
    path = ROOT / "data" / "uploads" / job_id / filename
    if not path.exists():
        return JSONResponse({"error": "not found"}, status_code=404)
    return FileResponse(path)


@app.get("/api/frames/{path:path}")
async def get_frame(path: str):
    full = (ROOT / "data" / path).resolve()
    if not str(full).startswith(str((ROOT / "data").resolve())) or not full.exists():
        return JSONResponse({"error": "not found"}, status_code=404)
    return FileResponse(full)


@app.get("/api/search")
async def search(job_id: str | None = None, q: str | None = None, seat: str | None = None, severity: str | None = None):
    return db.search_events(job_id, q, seat, severity)


@app.post("/api/calibrate/{job_id}")
async def calibrate(job_id: str, body: dict):
    """Manual seat grid override. body: {"room_id": "...", "seats": [...]}.
    Written where seats.apply_manual_override looks for it; takes effect
    on the next run for that room."""
    room_id = body["room_id"]
    camera_id = body.get("camera_id", f"{room_id}-cam-a")
    out_path = ROOT / "data" / "results" / f"{room_id}_{camera_id}_seats.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps({"seats": body["seats"]}, indent=2), encoding="utf-8")
    return {"ok": True}


@app.get("/api/report/{job_id}")
async def report(job_id: str):
    session = db.get_result(job_id)
    if session is None:
        return JSONResponse({"error": "no result yet"}, status_code=404)

    out_path = ROOT / "data" / "results" / f"{job_id}_report.pdf"
    c = pdf_canvas.Canvas(str(out_path), pagesize=letter)
    width, height = letter
    y = height - 50
    c.setFont("Helvetica-Bold", 16)
    c.drawString(50, y, session["label"])
    y -= 20
    c.setFont("Helvetica", 10)
    c.drawString(50, y, f"{session['date']}  |  profile: {session.get('profile', 'n/a')}  |  {session['stats']['rooms_total']} rooms")
    y -= 30

    for room in session["rooms"]:
        c.setFont("Helvetica-Bold", 12)
        c.drawString(50, y, f"{room['label']}  ({room['stats']['events_red']} red, {room['stats']['events_yellow']} yellow)")
        y -= 18
        c.setFont("Helvetica", 9)
        for event in room["events"]:
            line = f"  {event['seat_id']}  {event['start_s']:.0f}s-{event['end_s']:.0f}s  z{event['peak_z']:.1f}  {event['severity']}  {event['summary']}"
            c.drawString(50, y, line[:110])
            y -= 12
            if y < 50:
                c.showPage()
                y = height - 50
        y -= 10
        if y < 50:
            c.showPage()
            y = height - 50

    c.save()
    return FileResponse(out_path, media_type="application/pdf")


@app.get("/api/health")
async def health():
    return {"status": "ok"}
