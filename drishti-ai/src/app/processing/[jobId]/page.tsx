"use client";

// Polls GET /api/jobs/{id} every 500ms, matching
// web/src/routes/ProcessingView.jsx, and auto-navigates to the review
// page on completion so the user never has to click "view results".
import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { getJobStatus, type JobStatus } from "@/lib/api";

export default function ProcessingPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const router = useRouter();
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const s = await getJobStatus(jobId);
        if (!alive) return;
        setStatus(s);
        if (s.status === "error") {
          setError(s.error || "Pipeline job failed");
          return;
        }
        if (s.status === "complete" && !doneRef.current) {
          doneRef.current = true;
          router.replace(`/review/${jobId}`);
        }
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "Could not reach the backend");
      }
    };
    tick();
    const id = setInterval(tick, 500);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [jobId, router]);

  if (error) {
    return (
      <main className="flex flex-1 items-center justify-center px-6 py-10 text-center">
        <div className="max-w-sm space-y-2">
          <p className="text-sm text-alert">{error}</p>
          <p className="text-xs text-dim">Job id: {jobId}</p>
        </div>
      </main>
    );
  }

  if (!status) {
    return (
      <main className="flex flex-1 items-center justify-center text-sm text-dim">
        Starting analysis...
      </main>
    );
  }

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-8 px-6 py-10">
      <div className="space-y-1 text-center">
        <p className="font-mono text-xs uppercase tracking-wide text-dim">{status.stage}</p>
        <p className="font-mono text-7xl font-medium leading-none tabular-nums text-accent">
          {status.speedMultiplier.toFixed(0)}x
        </p>
        <p className="text-xs text-dim">realtime</p>
      </div>

      <div className="w-full max-w-md space-y-1">
        <div className="h-2 overflow-hidden rounded bg-lane">
          <div className="h-full bg-accent transition-all" style={{ width: `${status.progress * 100}%` }} />
        </div>
        <div className="flex justify-between font-mono text-xs text-dim">
          <span>{Math.round(status.elapsedS)}s elapsed</span>
          <span>
            {status.stageIndex + 1} / {status.stageCount}
          </span>
        </div>
      </div>

      {status.rooms.length > 0 && (
        <div className="w-full max-w-md space-y-2">
          {status.rooms.map((r) => (
            <div key={r.room} className="flex items-center gap-3">
              <span className="w-28 shrink-0 truncate font-mono text-xs text-dim">{r.room}</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded bg-lane">
                <div className="h-full bg-calm transition-all" style={{ width: `${r.progress * 100}%` }} />
              </div>
              <span className="w-10 shrink-0 text-right font-mono text-xs text-dim">
                {Math.round(r.progress * 100)}%
              </span>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
