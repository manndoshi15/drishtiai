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
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen import canvas as pdf_canvas

from pipeline import narrate
from . import db, jobs

ROOT = Path(__file__).resolve().parent.parent

app = FastAPI(title="RetroScope API")

app.add_middleware(
    CORSMiddleware,
    # 5173/5174 = the Vite frontend (web/); 3000 = the Next.js frontend
    # (drishti-ai/) added per that app's integration task, CORS-only change.
    allow_origins=[
        "http://localhost:5173", "http://127.0.0.1:5173",
        "http://localhost:3000", "http://127.0.0.1:3000",
    ],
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
    owner_email: str = Form(""),
):
    assignments_in = json.loads(assignments)  # [{"fileName","room","camera"}]
    job_id = jobs.new_job_id()

    saved = jobs.save_uploaded_files(job_id, files)
    total_footage_s = sum(_video_duration_s(Path(s["path"])) for s in saved)

    built = jobs.build_assignments(job_id, saved, assignments_in, label)
    room_ids = [r["room_id"] for r in built["rooms"]]
    # owner_email comes from drishti-ai's signed-in Google session (see
    # NEXT_PUBLIC app's UploadView) and is trusted as-is -- there is no
    # server-side identity verification of it, matching this backend's
    # having no auth layer at all yet. Fine for a prototype scoping
    # "recent sessions" to whoever uploaded them; not an access control.
    db.create_job(job_id, label, room_ids, total_footage_s, owner_email or None)

    background_tasks.add_task(jobs.run_job, job_id, built, fast)
    return {"job_id": job_id}


@app.get("/api/sessions")
async def list_sessions(owner: str | None = None):
    """Recent sessions, so a completed review is reachable again without
    re-uploading -- see UploadView's "Recent sessions" list. Pass
    ?owner=<email> to scope to one signed-in drishti-ai user; omitted
    entirely, this returns every session (what the Vite frontend uses)."""
    return db.list_jobs(owner_email=owner)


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


@app.get("/api/ollama/status")
async def ollama_status():
    """Lets the frontend show a real message ("Ollama not running") instead
    of a generic failure when the narrative feature can't reach Gemma."""
    return {"available": narrate.is_ollama_available()}


@app.get("/api/narrative/{job_id}")
async def get_narrative(job_id: str, refresh: bool = False):
    """Observational LLM report (see pipeline/narrate.py for the framing
    rules) -- an overview + one paragraph per event, per room. Cached to
    disk since generation takes real wall-clock time; pass ?refresh=1 to
    regenerate."""
    session = db.get_result(job_id)
    if session is None:
        return JSONResponse({"error": "no result yet"}, status_code=404)

    cache_path = ROOT / "data" / "results" / f"{job_id}_narrative.json"
    if refresh and cache_path.exists():
        cache_path.unlink()
    report_data = narrate.generate_session_report(session, cache_path=cache_path)
    return report_data


def _draw_wrapped(c: pdf_canvas.Canvas, text: str, x: float, y: float, max_width: float, font: str, size: float, leading: float) -> float:
    c.setFont(font, size)
    for line in simpleSplit(text, font, size, max_width):
        c.drawString(x, y, line)
        y -= leading
        if y < 50:
            c.showPage()
            c.setFont(font, size)
            y = letter[1] - 50
    return y


@app.get("/api/report/{job_id}")
async def report(job_id: str, narrative: bool = False):
    session = db.get_result(job_id)
    if session is None:
        return JSONResponse({"error": "no result yet"}, status_code=404)

    narrative_data = None
    if narrative:
        cache_path = ROOT / "data" / "results" / f"{job_id}_narrative.json"
        narrative_data = narrate.generate_session_report(session, cache_path=cache_path)

    out_path = ROOT / "data" / "results" / f"{job_id}_report{'_narrative' if narrative else ''}.pdf"
    c = pdf_canvas.Canvas(str(out_path), pagesize=letter)
    width, height = letter
    margin, max_w = 50, width - 100
    y = height - 50
    c.setFont("Helvetica-Bold", 16)
    c.drawString(margin, y, session["label"])
    y -= 20
    c.setFont("Helvetica", 10)
    c.drawString(margin, y, f"{session['date']}  |  profile: {session.get('profile', 'n/a')}  |  {session['stats']['rooms_total']} rooms")
    y -= 14
    if narrative_data:
        c.setFillGray(0.4)
        c.drawString(margin, y, "Report text is model-generated from pipeline measurements. It describes observed motion only -- see SPEC.md.")
        c.setFillGray(0)
    y -= 26

    for room in session["rooms"]:
        c.setFont("Helvetica-Bold", 12)
        c.drawString(margin, y, f"{room['label']}  ({room['stats']['events_red']} red, {room['stats']['events_yellow']} yellow)")
        y -= 16

        if narrative_data:
            room_report = narrative_data["rooms"].get(room["room_id"], {})
            y = _draw_wrapped(c, room_report.get("overview", ""), margin, y, max_w, "Helvetica-Oblique", 9, 12)
            y -= 8
            narratives_by_id = {e["event_id"]: e["narrative"] for e in room_report.get("events", [])}
            for event in sorted(room["events"], key=lambda e: e["start_s"]):
                header = f"{event['seat_id']}  {event['start_s']:.0f}s-{event['end_s']:.0f}s  z{event['peak_z']:.1f}  {event['severity']}"
                c.setFont("Helvetica-Bold", 9)
                if y < 60:
                    c.showPage()
                    y = height - 50
                c.drawString(margin, y, header)
                y -= 12
                text = narratives_by_id.get(event["event_id"], event["summary"])
                y = _draw_wrapped(c, text, margin, y, max_w, "Helvetica", 9, 11)
                y -= 8
        else:
            c.setFont("Helvetica", 9)
            for event in room["events"]:
                line = f"  {event['seat_id']}  {event['start_s']:.0f}s-{event['end_s']:.0f}s  z{event['peak_z']:.1f}  {event['severity']}  {event['summary']}"
                c.drawString(margin, y, line[:110])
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
