"use client";

// Reports & Analytics: search wired to GET /api/search (SQLite FTS5 over
// event summaries, scoped to this job), and Export report wired to the
// real GET /api/report/{id} endpoint (plain or Gemma-narrated PDF),
// triggering an actual file download rather than a no-op button.
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import ReviewHeader from "@/components/ReviewHeader";
import { useSession } from "@/lib/useSession";
import { exportReport, getReportModelStatus, searchEvents, type SearchResult } from "@/lib/api";
import { fmtDuration } from "@/lib/format";

export default function ReportsAnalyticsPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const { session, error } = useSession(jobId);

  if (error) {
    return (
      <main className="flex flex-1 items-center justify-center px-6 py-10 text-center text-sm text-alert">
        {error}
      </main>
    );
  }
  if (!session) {
    return <main className="flex flex-1 items-center justify-center text-sm text-dim">Loading session...</main>;
  }

  const rooms = [...session.rooms].sort((a, b) => b.stats.events_red - a.stats.events_red);
  const maxEvents = Math.max(1, ...session.rooms.map((r) => r.stats.events_total));

  return (
    <div className="flex flex-1 flex-col">
      <ReviewHeader jobId={jobId} session={session} />
      <main className="mx-auto w-full max-w-6xl flex-1 space-y-10 px-4 py-6 sm:px-6">
        <section>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-medium text-dim">Export</h2>
            <ExportButtons jobId={jobId} sessionLabel={session.label} />
          </div>
        </section>

        <section>
          <h2 className="text-sm font-medium text-dim">Search events</h2>
          <SearchPanel jobId={jobId} rooms={session.rooms.map((r) => ({ id: r.room_id, label: r.label }))} />
        </section>

        <section>
          <h2 className="text-sm font-medium text-dim">Events per room</h2>
          <div className="mt-3 space-y-2">
            {rooms.map((room) => (
              <div key={room.room_id} className="flex items-center gap-3">
                <span className="w-32 shrink-0 truncate font-mono text-xs text-dim">{room.label}</span>
                <div className="h-4 flex-1 overflow-hidden rounded bg-lane">
                  <div
                    className="h-full bg-accent transition-all"
                    style={{ width: `${(room.stats.events_total / maxEvents) * 100}%` }}
                  />
                </div>
                <span className="w-8 shrink-0 text-right font-mono text-xs text-text">{room.stats.events_total}</span>
              </div>
            ))}
          </div>
        </section>

        <section>
          <h2 className="text-sm font-medium text-dim">Room summary</h2>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {rooms.map((room) => (
              <div key={room.room_id} className="rounded border border-line bg-panel p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate text-sm font-medium text-text">{room.label}</h3>
                  <span className="shrink-0 font-mono text-xs text-dim">
                    {room.cameras.length} cam · {fmtDuration(room.stats.duration_s)}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2 font-mono text-xs">
                  <span className="rounded bg-alert/20 px-2 py-0.5 text-alert">{room.stats.events_red} red</span>
                  <span className="rounded bg-warn/20 px-2 py-0.5 text-warn">{room.stats.events_yellow} yellow</span>
                  <span className="rounded bg-line px-2 py-0.5 text-dim">
                    {room.stats.seats_flagged}/{room.stats.seats_total} seats
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

function ExportButtons({ jobId, sessionLabel }: { jobId: string; sessionLabel: string }) {
  const [modelAvailable, setModelAvailable] = useState<boolean | null>(null);
  const [state, setState] = useState<"idle" | "generating-plain" | "generating-narrative" | "error">("idle");

  useEffect(() => {
    let alive = true;
    getReportModelStatus().then((s) => alive && setModelAvailable(s.available));
    return () => {
      alive = false;
    };
  }, []);

  const download = async (narrative: boolean) => {
    setState(narrative ? "generating-narrative" : "generating-plain");
    try {
      const blob = await exportReport(jobId, { narrative });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${jobId}-report${narrative ? "-narrative" : ""}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setState("idle");
    } catch (err) {
      console.error("report export failed:", err);
      setState("error");
    }
  };

  const busy = state === "generating-plain" || state === "generating-narrative";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        className="rounded border border-line px-3 py-1.5 text-xs text-text transition hover:border-accent disabled:opacity-50"
        onClick={() => download(false)}
        disabled={busy}
      >
        {state === "generating-plain" ? "Generating..." : "Export report"}
      </button>
      <button
        className="rounded border border-line px-3 py-1.5 text-xs text-text transition hover:border-accent disabled:opacity-50"
        onClick={() => download(true)}
        disabled={busy}
        title={
          modelAvailable === false
            ? "Gemma 3 report model unavailable, falls back to the template summary"
            : `Generate an observational report for "${sessionLabel}"`
        }
      >
        {state === "generating-narrative"
          ? "Generating..."
          : modelAvailable === false
            ? "Export report (narrated, template fallback)"
            : "Export report (narrated)"}
      </button>
      {state === "error" && <span className="text-xs text-alert">Export failed, retry.</span>}
    </div>
  );
}

function SearchPanel({ jobId, rooms }: { jobId: string; rooms: { id: string; label: string }[] }) {
  const [q, setQ] = useState("");
  const [severity, setSeverity] = useState("");
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSearch = async () => {
    setSearching(true);
    setError(null);
    try {
      const r = await searchEvents({ jobId, q: q.trim() || undefined, severity: severity || undefined });
      setResults(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setSearching(false);
    }
  };

  const roomLabel = (roomId: string) => rooms.find((r) => r.id === roomId)?.label ?? roomId;

  return (
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && runSearch()}
          placeholder="Search event summaries..."
          className="min-w-[220px] flex-1 rounded border border-line bg-panel px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent"
        />
        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="rounded border border-line bg-panel px-2 py-2 text-xs text-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <option value="">Any severity</option>
          <option value="red">Red</option>
          <option value="yellow">Yellow</option>
        </select>
        <button
          onClick={runSearch}
          disabled={searching}
          className="rounded bg-accent px-4 py-2 text-sm font-medium text-bg transition disabled:opacity-50"
        >
          {searching ? "Searching..." : "Search"}
        </button>
      </div>

      {error && <p className="text-sm text-alert">{error}</p>}

      {results !== null && (
        <div className="space-y-1.5">
          {results.length === 0 ? (
            <p className="text-sm text-dim">No events match these filters. Clear one to widen the search.</p>
          ) : (
            results.map((r) => (
              <Link
                key={r.event_id}
                href={`/review/${r.job_id}`}
                className="block rounded border border-line bg-panel px-3 py-2 text-sm transition hover:border-accent"
              >
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                  <span className="text-text">{roomLabel(r.room_id)}</span>
                  <span className="text-dim">seat {r.seat_id}</span>
                  <span className={r.severity === "red" ? "text-alert" : "text-warn"}>{r.severity}</span>
                </div>
                <p className="mt-1 text-xs text-dim">{r.summary}</p>
              </Link>
            ))
          )}
        </div>
      )}
    </div>
  );
}
