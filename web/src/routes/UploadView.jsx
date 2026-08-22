import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getSession, listSessions, startJob } from '../lib/api';
import { useSessionContext } from '../state/SessionContext';
import { normalizeRoomKey, resolveRoomName } from '../lib/rooms';
import { suggestCameraLabel, suggestRoomName } from '../lib/parseFilename';

let fileSeq = 0;

// The entry point of the whole product. Multi-file drop zone, then a
// staging list where every file gets a room + camera. Rows are grouped by
// room as soon as two files share one, so every combination is visible at
// a glance: one video, several angles of one room (a group with several
// rows), several separate rooms (several groups), and any mix of the two
// in the same batch. There are no separate upload modes.
export default function UploadView() {
  const { session, setSession } = useSessionContext();
  const [label, setLabel] = useState('');
  const [rows, setRows] = useState([]);
  const [starting, setStarting] = useState(false);
  const [recentSessions, setRecentSessions] = useState([]);
  const inputRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    let alive = true;
    listSessions().then((s) => alive && setRecentSessions(s));
    return () => {
      alive = false;
    };
  }, []);

  const openRecentSession = async (jobId) => {
    const result = await getSession(jobId);
    setSession(result);
    navigate('/');
  };

  const existingRooms = useMemo(() => {
    const seen = new Map();
    for (const r of rows) {
      const trimmed = r.room.trim();
      if (!trimmed) continue;
      const key = normalizeRoomKey(trimmed);
      if (!seen.has(key)) seen.set(key, trimmed);
    }
    return [...seen.values()];
  }, [rows]);

  // Rows grouped by resolved room name, in first-seen order, so the
  // staging list reads as "these files are one room" instead of a flat
  // list the user has to cross-reference by eye.
  const { groups, unassigned } = useMemo(() => {
    const map = new Map();
    const rest = [];
    for (const r of rows) {
      const trimmed = r.room.trim();
      if (!trimmed) {
        rest.push(r);
        continue;
      }
      const key = normalizeRoomKey(trimmed);
      if (!map.has(key)) map.set(key, { room: trimmed, rows: [] });
      map.get(key).rows.push(r);
    }
    return { groups: [...map.values()], unassigned: rest };
  }, [rows]);

  const addFiles = useCallback((fileList) => {
    const incoming = Array.from(fileList).map((file) => ({
      id: `f${fileSeq++}`,
      file,
      room: suggestRoomName(file.name),
      camera: '',
    }));
    setRows((prev) => {
      const next = [...prev, ...incoming];
      const perRoomCount = new Map();
      return next.map((r) => {
        const key = normalizeRoomKey(r.room);
        const count = perRoomCount.get(key) || 0;
        perRoomCount.set(key, count + 1);
        return r.camera ? r : { ...r, camera: suggestCameraLabel(r.file.name, count) };
      });
    });
  }, []);

  const updateRoom = (id, value) =>
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, room: value } : r)));

  const commitRoom = (id, value) =>
    setRows((prev) => {
      const others = prev.filter((r) => r.id !== id).map((r) => r.room);
      const resolved = resolveRoomName(value, others);
      return prev.map((r) => (r.id === id ? { ...r, room: resolved } : r));
    });

  const updateCamera = (id, value) =>
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, camera: value } : r)));

  const removeRow = (id) => setRows((prev) => prev.filter((r) => r.id !== id));

  const handleDrop = (ev) => {
    ev.preventDefault();
    if (ev.dataTransfer.files.length) addFiles(ev.dataTransfer.files);
  };

  const allAssigned = rows.length > 0 && rows.every((r) => r.room.trim().length > 0);

  const handleStart = async () => {
    setStarting(true);
    const assignments = rows.map((r) => ({
      fileName: r.file.name,
      room: r.room.trim(),
      camera: r.camera.trim() || 'Camera 1',
    }));
    const { jobId } = await startJob(
      rows.map((r) => r.file),
      assignments,
      label.trim(),
    );
    navigate(`/processing/${jobId}`);
  };

  return (
    <div className="min-h-full flex flex-col items-center px-6 py-10 gap-8">
      <div className="w-full max-w-3xl flex items-center justify-between">
        <h1 className="text-sm font-medium text-text">Upload</h1>
        {session && (
          <button className="text-xs text-accent hover:underline" onClick={() => navigate('/')}>
            Back to review
          </button>
        )}
      </div>

      <div className="w-full max-w-3xl space-y-1">
        <label className="text-xs text-dim" htmlFor="session-label">
          Session label
        </label>
        <input
          id="session-label"
          className="w-full bg-panel border border-line rounded px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent"
          placeholder="June 12 Morning, Physics Paper I"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
      </div>

      <div
        className="w-full max-w-3xl border-2 border-dashed border-line rounded-lg py-16 flex flex-col items-center justify-center gap-2 text-center cursor-pointer hover:border-accent transition"
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click();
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
          {rows.length === 0
            ? 'Drop examination recordings to begin.'
            : 'Drop more recordings, or click to browse.'}
        </p>
        <p className="text-xs text-dim">
          One file, several angles of one room, several rooms, or any mix, all in one drop.
          Assign each file to a room below; matching room names group into one room with
          multiple cameras.
        </p>
      </div>

      {rows.length > 0 && (
        <div className="w-full max-w-3xl space-y-3">
          {groups.map((g) => (
            <div key={g.room} className="border border-line rounded p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-text">{g.room}</span>
                <span className="text-xs font-mono text-dim">
                  {g.rows.length} {g.rows.length === 1 ? 'camera' : 'cameras'}
                </span>
              </div>
              <div className="space-y-2">
                {g.rows.map((r) => (
                  <FileRow
                    key={r.id}
                    row={r}
                    existingRooms={existingRooms}
                    onRoomChange={(v) => updateRoom(r.id, v)}
                    onRoomCommit={(v) => commitRoom(r.id, v)}
                    onCameraChange={(v) => updateCamera(r.id, v)}
                    onRemove={() => removeRow(r.id)}
                  />
                ))}
              </div>
            </div>
          ))}

          {unassigned.length > 0 && (
            <div className="border border-dashed border-line rounded p-3 space-y-2">
              <span className="text-xs text-warn">Needs a room</span>
              <div className="space-y-2">
                {unassigned.map((r) => (
                  <FileRow
                    key={r.id}
                    row={r}
                    existingRooms={existingRooms}
                    onRoomChange={(v) => updateRoom(r.id, v)}
                    onRoomCommit={(v) => commitRoom(r.id, v)}
                    onCameraChange={(v) => updateCamera(r.id, v)}
                    onRemove={() => removeRow(r.id)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <button
        className="px-4 py-2 rounded bg-accent text-bg text-sm font-medium disabled:opacity-30 disabled:cursor-not-allowed transition"
        disabled={!allAssigned || starting}
        onClick={handleStart}
      >
        Start analysis
      </button>

      {rows.length === 0 && recentSessions.length > 0 && (
        <div className="w-full max-w-3xl space-y-2">
          <h2 className="text-xs text-dim">Recent sessions</h2>
          <div className="space-y-2">
            {recentSessions.map((s) => (
              <button
                key={s.job_id}
                className="w-full flex items-center justify-between gap-3 bg-panel border border-line rounded px-3 py-2 text-left transition hover:border-accent disabled:opacity-40 disabled:cursor-not-allowed"
                disabled={s.status !== 'complete'}
                onClick={() => openRecentSession(s.job_id)}
              >
                <span className="text-sm text-text truncate">{s.label || 'Untitled session'}</span>
                <span className="text-xs font-mono text-dim shrink-0">
                  {s.status === 'complete' ? s.created_at && new Date(s.created_at * 1000).toLocaleDateString() : s.status}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function FileRow({ row, existingRooms, onRoomChange, onRoomCommit, onCameraChange, onRemove }) {
  return (
    <div className="flex items-center gap-3 bg-panel border border-line rounded px-3 py-2">
      <span className="flex-1 min-w-0 truncate text-sm font-mono text-text">{row.file.name}</span>
      <RoomCombobox value={row.room} options={existingRooms} onChange={onRoomChange} onCommit={onRoomCommit} />
      <input
        className="w-32 bg-bg border border-line rounded px-2 py-1 text-xs font-mono text-text focus-visible:outline-2 focus-visible:outline-accent"
        value={row.camera}
        onChange={(e) => onCameraChange(e.target.value)}
        placeholder="Camera"
      />
      <button
        className="text-dim hover:text-alert text-xs transition"
        onClick={onRemove}
        aria-label={`Remove ${row.file.name}`}
      >
        Remove
      </button>
    </div>
  );
}

function RoomCombobox({ value, options, onChange, onCommit }) {
  const [open, setOpen] = useState(false);
  const q = value.trim().toLowerCase();
  const filtered = options.filter((o) => o.toLowerCase().includes(q) && o.toLowerCase() !== q);

  return (
    <div className="relative w-40">
      <input
        className="w-full bg-bg border border-line rounded px-2 py-1 text-xs font-mono text-text focus-visible:outline-2 focus-visible:outline-accent"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          onCommit(e.target.value);
          setTimeout(() => setOpen(false), 100);
        }}
        placeholder="Room"
        aria-label="Room"
      />
      {open && filtered.length > 0 && (
        <ul className="absolute z-10 top-full left-0 w-full bg-panel border border-line rounded mt-1 max-h-32 overflow-auto">
          {filtered.map((o) => (
            <li key={o}>
              <button
                className="w-full text-left px-2 py-1 text-xs font-mono text-text hover:bg-line transition"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(o);
                  onCommit(o);
                }}
              >
                {o}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
