// Single point of data access. Every component reads through here.
// Talks to the real pipeline API (api/main.py) by default; set
// VITE_USE_MOCK=1 to fall back to the static fixture if the backend is
// down (e.g. `VITE_USE_MOCK=1 npm run dev`).
import mock from '../mockSession.json';

const BASE = import.meta.env.VITE_API ?? 'http://localhost:8000';
const USE_MOCK = import.meta.env.VITE_USE_MOCK === '1' || import.meta.env.VITE_USE_MOCK === 'true';

const STAGES = [
  'Reading video',
  'Stabilizing',
  'Filtering noise',
  'Detecting seats',
  'Measuring motion',
  'Scoring activity',
  'Segmenting events',
  'Detecting objects',
  'Extracting clips',
  'Building analytics',
];

// --- mock fallback (unchanged behaviour, used only when the real API is
// unreachable or VITE_USE_MOCK is set) --------------------------------
const STAGE_DURATION_MS = 900;
const mockJobs = new Map();
let mockJobSeq = 0;

async function mockStartJob(files, assignments, label) {
  const jobId = `mock-job-${Date.now()}-${mockJobSeq++}`;
  const rooms = [...new Set(assignments.map((a) => a.room.trim()).filter(Boolean))];
  const totalFootageS = files.reduce((sum, f) => sum + Math.max(30, f.size / 500_000), 0);
  mockJobs.set(jobId, { startedAt: Date.now(), label: label || 'Untitled session', rooms, totalFootageS });
  return { jobId };
}

async function mockGetJobStatus(jobId) {
  const job = mockJobs.get(jobId);
  if (!job) throw new Error(`Unknown job: ${jobId}`);
  const elapsedMs = Date.now() - job.startedAt;
  const elapsedS = elapsedMs / 1000;
  const totalMs = STAGES.length * STAGE_DURATION_MS;
  const progress = Math.min(1, elapsedMs / totalMs);
  const stageIndex = Math.min(STAGES.length - 1, Math.floor(elapsedMs / STAGE_DURATION_MS));
  const done = progress >= 1;
  const speedMultiplier = elapsedS > 0 ? job.totalFootageS / elapsedS : 0;
  return {
    jobId,
    status: done ? 'complete' : 'processing',
    stage: STAGES[stageIndex],
    stageIndex,
    stageCount: STAGES.length,
    progress,
    elapsedS,
    speedMultiplier,
    rooms: job.rooms.map((room, i) => {
      const offset = i * 0.08;
      const raw = (progress - offset) / (1 - offset || 1);
      return { room, progress: Math.min(1, Math.max(0, raw)) };
    }),
  };
}

// --- real API ------------------------------------------------------------

// Recent sessions, so a completed review is reachable again without
// re-uploading. Used by UploadView's "Recent sessions" list.
export async function listSessions() {
  if (USE_MOCK) return [];
  try {
    const res = await fetch(`${BASE}/api/sessions`);
    if (!res.ok) throw new Error(`sessions ${res.status}`);
    return await res.json();
  } catch (err) {
    console.warn('RetroScope API unreachable, no recent sessions:', err);
    return [];
  }
}

// Whether the local Gemma 3 report model is actually reachable, so the UI
// can say "using template report" instead of just failing silently.
export async function getReportModelStatus() {
  if (USE_MOCK) return { available: false };
  try {
    const res = await fetch(`${BASE}/api/ollama/status`);
    if (!res.ok) return { available: false };
    return await res.json();
  } catch {
    return { available: false };
  }
}

// Observational narrative report (see pipeline/narrate.py) as a PDF blob.
// Generation can take real time (one LLM call per event), so callers
// should show a loading state around this.
export async function exportReport(jobId, { narrative = true } = {}) {
  const res = await fetch(`${BASE}/api/report/${jobId}?narrative=${narrative ? 1 : 0}`);
  if (!res.ok) throw new Error(`report ${res.status}`);
  return res.blob();
}

export async function getSession(id) {
  if (USE_MOCK) return mock;
  try {
    const res = await fetch(`${BASE}/api/results/${id}`);
    if (!res.ok) throw new Error(`results ${res.status}`);
    return await res.json();
  } catch (err) {
    console.warn('RetroScope API unreachable, falling back to mock session:', err);
    return mock;
  }
}

export async function startJob(files, assignments, label) {
  if (USE_MOCK) return mockStartJob(files, assignments, label);

  const form = new FormData();
  for (const file of files) form.append('files', file);
  form.append(
    'assignments',
    JSON.stringify(assignments.map((a) => ({ fileName: a.fileName, room: a.room, camera: a.camera }))),
  );
  form.append('label', label || '');

  try {
    const res = await fetch(`${BASE}/api/upload`, { method: 'POST', body: form });
    if (!res.ok) throw new Error(`upload ${res.status}`);
    const { job_id: jobId } = await res.json();
    return { jobId };
  } catch (err) {
    console.warn('RetroScope API unreachable, falling back to mocked processing:', err);
    return mockStartJob(files, assignments, label);
  }
}

export async function getJobStatus(jobId) {
  if (USE_MOCK || jobId.startsWith('mock-job-')) return mockGetJobStatus(jobId);

  const res = await fetch(`${BASE}/api/jobs/${jobId}`);
  if (!res.ok) throw new Error(`job status ${res.status}`);
  const s = await res.json();

  if (s.status === 'error') {
    throw new Error(s.error || 'pipeline job failed');
  }

  // Adapt the API's field names to what ProcessingView already reads
  // (built against the mock before the backend existed) -- this is the
  // one place that translation belongs, per the working agreement.
  const stageIndex = Math.max(0, STAGES.indexOf(s.stage));
  return {
    jobId: s.job_id,
    status: s.status,
    stage: s.stage,
    stageIndex,
    stageCount: STAGES.length,
    progress: s.progress,
    elapsedS: s.elapsed,
    speedMultiplier: s.speed_multiplier,
    rooms: (s.rooms || []).map((r) => ({ room: r.room_id, progress: r.progress })),
  };
}
