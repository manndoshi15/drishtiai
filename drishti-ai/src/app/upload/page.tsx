"use client";

// Real upload path: POST /api/upload (multipart files[] + assignments +
// label), matching web/src/routes/UploadView.jsx's staging pattern -- drop
// files, assign each to a room + camera, start analysis. Bulk/URL upload
// stay UI-only, see the note near the drop zone below: api/main.py only
// exposes a multipart file upload endpoint, nothing that accepts a remote
// URL or a server-side batch import.
//
// This route is gated by middleware.ts (signed-in Google session
// required), and the upload + recent-sessions list are both scoped to
// that session's email -- see lib/api.ts's ownerEmail params and
// api/db.py's owner_email column.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { listSessions, startJob, type SessionListItem, type UploadAssignment } from "@/lib/api";
import { fmtDate } from "@/lib/format";

interface Row {
  id: string;
  file: File;
  room: string;
  camera: string;
}

let seq = 0;

function suggestRoomName(filename: string): string {
  const base = filename.replace(/\.[^/.]+$/, "");
  const hallMatch = base.match(/hall[\s_-]?(\d+)/i);
  if (hallMatch) return `Hall ${hallMatch[1]}`;
  const roomMatch = base.match(/room[\s_-]?([a-z0-9]+)/i);
  if (roomMatch) return `Room ${roomMatch[1].toUpperCase()}`;
  const words = base.replace(/[_-]+/g, " ").split(" ").filter(Boolean);
  if (!words.length) return "Untitled room";
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

const CAMERA_KEYWORDS = ["front", "rear", "back", "side", "left", "right", "center", "centre", "wide", "main", "entrance"];

function suggestCameraLabel(filename: string, existingCountForRoom: number): string {
  const base = filename.toLowerCase();
  const found = CAMERA_KEYWORDS.find((k) => base.includes(k));
  if (found) return found[0].toUpperCase() + found.slice(1);
  return `Camera ${existingCountForRoom + 1}`;
}

function normalizeRoomKey(name: string): string {
  return name.trim().toLowerCase();
}

export default function UploadView() {
  const router = useRouter();
  const { data: authSession, status: authStatus } = useSession();
  const ownerEmail = authSession?.user?.email ?? undefined;
  const [label, setLabel] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recentSessions, setRecentSessions] = useState<SessionListItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (authStatus === "loading") return;
    let alive = true;
    listSessions(ownerEmail).then((s) => alive && setRecentSessions(s));
    return () => {
      alive = false;
    };
  }, [authStatus, ownerEmail]);

  const existingRooms = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of rows) {
      const trimmed = r.room.trim();
      if (!trimmed) continue;
      const key = normalizeRoomKey(trimmed);
      if (!seen.has(key)) seen.set(key, trimmed);
    }
    return [...seen.values()];
  }, [rows]);

  const { groups, unassigned } = useMemo(() => {
    const map = new Map<string, { room: string; rows: Row[] }>();
    const rest: Row[] = [];
    for (const r of rows) {
      const trimmed = r.room.trim();
      if (!trimmed) {
        rest.push(r);
        continue;
      }
      const key = normalizeRoomKey(trimmed);
      if (!map.has(key)) map.set(key, { room: trimmed, rows: [] });
      map.get(key)!.rows.push(r);
    }
    return { groups: [...map.values()], unassigned: rest };
  }, [rows]);

  const addFiles = useCallback((fileList: FileList) => {
    const incoming: Row[] = Array.from(fileList).map((file) => ({
      id: `f${seq++}`,
      file,
      room: suggestRoomName(file.name),
      camera: "",
    }));
    setRows((prev) => {
      const next = [...prev, ...incoming];
      const perRoomCount = new Map<string, number>();
      return next.map((r) => {
        const key = normalizeRoomKey(r.room);
        const count = perRoomCount.get(key) || 0;
        perRoomCount.set(key, count + 1);
        return r.camera ? r : { ...r, camera: suggestCameraLabel(r.file.name, count) };
      });
    });
  }, []);

  const updateRoom = (id: string, value: string) =>
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, room: value } : r)));
  const updateCamera = (id: string, value: string) =>
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, camera: value } : r)));
  const removeRow = (id: string) => setRows((prev) => prev.filter((r) => r.id !== id));

  const handleDrop = (ev: React.DragEvent) => {
    ev.preventDefault();
    if (ev.dataTransfer.files.length) addFiles(ev.dataTransfer.files);
  };

  const allAssigned = rows.length > 0 && rows.every((r) => r.room.trim().length > 0);

  const handleStart = async () => {
    setError(null);
    setStarting(true);
    try {
      const assignments: UploadAssignment[] = rows.map((r) => ({
        fileName: r.file.name,
        room: r.room.trim(),
        camera: r.camera.trim() || "Camera 1",
      }));
      const { jobId } = await startJob(
        rows.map((r) => r.file),
        assignments,
        label.trim(),
        false,
        ownerEmail,
      );
      router.push(`/processing/${jobId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
      setStarting(false);
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 py-10 sm:px-6">
      <div>
        <h1 className="text-lg font-medium text-text">Upload</h1>
        <p className="mt-1 text-sm text-dim">Drop examination recordings to begin.</p>
      </div>

      <div className="space-y-1">
        <label className="text-xs text-dim" htmlFor="session-label">
          Session label
        </label>
        <input
          id="session-label"
          className="w-full rounded border border-line bg-panel px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent"
          placeholder="June 12 Morning, Physics Paper I"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
      </div>

      <div
        className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line py-16 text-center transition hover:border-accent"
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
        }}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="video/*"
          className="hidden"
          onChange={(e) => e.target.files && addFiles(e.target.files)}
        />
        <p className="text-text">
          {rows.length === 0 ? "Drop examination recordings to begin." : "Drop more recordings, or click to browse."}
        </p>
        <p className="max-w-md text-xs text-dim">
          One file, several angles of one room, several rooms, or any mix, all in one drop. Assign
          each file to a room below; matching room names group into one room with multiple
          cameras.
        </p>
      </div>

      <p className="text-xs text-dim">
        URL upload and bulk import from a folder are not wired to real data yet, the backend only
        exposes a multipart file-upload endpoint (<code className="font-mono">POST /api/upload</code>);
        use the drop zone above.
      </p>

      {rows.length > 0 && (
        <div className="space-y-3">
          {groups.map((g) => (
            <div key={g.room} className="space-y-2 rounded border border-line p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-text">{g.room}</span>
                <span className="font-mono text-xs text-dim">
                  {g.rows.length} {g.rows.length === 1 ? "camera" : "cameras"}
                </span>
              </div>
              <div className="space-y-2">
                {g.rows.map((r) => (
                  <FileRow
                    key={r.id}
                    row={r}
                    existingRooms={existingRooms}
                    onRoomChange={(v) => updateRoom(r.id, v)}
                    onCameraChange={(v) => updateCamera(r.id, v)}
                    onRemove={() => removeRow(r.id)}
                  />
                ))}
              </div>
            </div>
          ))}

          {unassigned.length > 0 && (
            <div className="space-y-2 rounded border border-dashed border-line p-3">
              <span className="text-xs text-warn">Needs a room</span>
              <div className="space-y-2">
                {unassigned.map((r) => (
                  <FileRow
                    key={r.id}
                    row={r}
                    existingRooms={existingRooms}
                    onRoomChange={(v) => updateRoom(r.id, v)}
                    onCameraChange={(v) => updateCamera(r.id, v)}
                    onRemove={() => removeRow(r.id)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {error && <p className="text-sm text-alert">{error}</p>}

      <button
        className="self-start rounded bg-accent px-4 py-2 text-sm font-medium text-bg transition disabled:cursor-not-allowed disabled:opacity-30"
        disabled={!allAssigned || starting}
        onClick={handleStart}
      >
        {starting ? "Starting..." : "Start analysis"}
      </button>

      {rows.length === 0 && recentSessions.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-xs text-dim">Recent sessions</h2>
          <div className="space-y-2">
            {recentSessions.map((s) => (
              <button
                key={s.job_id}
                className="flex w-full items-center justify-between gap-3 rounded border border-line bg-panel px-3 py-2 text-left transition hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
                disabled={s.status !== "complete"}
                onClick={() => router.push(`/review/${s.job_id}`)}
              >
                <span className="truncate text-sm text-text">{s.label || "Untitled session"}</span>
                <span className="shrink-0 font-mono text-xs text-dim">
                  {s.status === "complete" ? fmtDate(s.created_at) : s.status}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}

function FileRow({
  row,
  existingRooms,
  onRoomChange,
  onCameraChange,
  onRemove,
}: {
  row: Row;
  existingRooms: string[];
  onRoomChange: (v: string) => void;
  onCameraChange: (v: string) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const q = row.room.trim().toLowerCase();
  const filtered = existingRooms.filter((o) => o.toLowerCase().includes(q) && o.toLowerCase() !== q);

  return (
    <div className="flex items-center gap-3 rounded border border-line bg-panel px-3 py-2">
      <span className="min-w-0 flex-1 truncate font-mono text-sm text-text">{row.file.name}</span>
      <div className="relative w-40">
        <input
          className="w-full rounded border border-line bg-bg px-2 py-1 font-mono text-xs text-text focus-visible:outline-2 focus-visible:outline-accent"
          value={row.room}
          onChange={(e) => {
            onRoomChange(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 100)}
          placeholder="Room"
          aria-label="Room"
        />
        {open && filtered.length > 0 && (
          <ul className="absolute top-full left-0 z-10 mt-1 max-h-32 w-full overflow-auto rounded border border-line bg-panel">
            {filtered.map((o) => (
              <li key={o}>
                <button
                  className="w-full px-2 py-1 text-left font-mono text-xs text-text transition hover:bg-line"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onRoomChange(o);
                  }}
                >
                  {o}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <input
        className="w-32 rounded border border-line bg-bg px-2 py-1 font-mono text-xs text-text focus-visible:outline-2 focus-visible:outline-accent"
        value={row.camera}
        onChange={(e) => onCameraChange(e.target.value)}
        placeholder="Camera"
      />
      <button className="text-xs text-dim transition hover:text-alert" onClick={onRemove} aria-label={`Remove ${row.file.name}`}>
        Remove
      </button>
    </div>
  );
}
