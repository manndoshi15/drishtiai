"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { streamPipelineProgress, type JobStatus } from "@/lib/api";
import { Terminal, ChevronDown, ChevronUp, Copy, Check, Activity, ShieldAlert } from "lucide-react";

interface LogEntry {
  id: number;
  time: string;
  stage: string;
  msg: string;
  type: "info" | "l1" | "l2" | "l3" | "l4" | "success";
}

export default function ProcessingPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const router = useRouter();
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState<boolean>(true);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [copied, setCopied] = useState(false);
  const doneRef = useRef(false);
  const logContainerRef = useRef<HTMLDivElement>(null);
  const lastStageRef = useRef<string>("");

  useEffect(() => {
    let alive = true;
    let logCounter = 1;

    // Initial log
    setLogs([
      {
        id: logCounter++,
        time: new Date().toLocaleTimeString(),
        stage: "Init",
        msg: `Job ${jobId} initialized. Connecting to ML workers...`,
        type: "info",
      },
    ]);

    const startedAt = Date.now();
    const stream = streamPipelineProgress(
      jobId,
      ({ pct, msg, data }) => {
        if (!alive) return;
        const stage = msg || "Processing";
        const complete = pct >= 100 || stage.toLowerCase() === "done" || data?.status === "done";
        const progress = Math.max(0, Math.min(1, pct / 100));
        const stageIndex = stage.toLowerCase().includes("l1") ? 0
          : stage.toLowerCase().includes("l2b") ? 2
          : stage.toLowerCase().includes("l2") ? 1
          : stage.toLowerCase().includes("l3") ? 2
          : stage.toLowerCase().includes("l4") ? 3
          : 0;
        setStatus({
          jobId,
          status: complete ? "complete" : "processing",
          stage,
          stageIndex,
          stageCount: 5,
          progress,
          elapsedS: (Date.now() - startedAt) / 1000,
          speedMultiplier: 0,
          rooms: [],
          error: null,
        });

        // Append log on stage transition or significant update
        if (stage !== lastStageRef.current) {
          lastStageRef.current = stage;
          const stageLower = stage.toLowerCase();
          let logType: LogEntry["type"] = "info";
          let detail = stage;

          if (stageLower.includes("reading") || stageLower.includes("motion")) {
            logType = "l1";
            detail = `[L1 Motion Triage] Optical flow motion detection (Farneback) active`;
          } else if (stageLower.includes("object") || stageLower.includes("detecting")) {
            logType = "l2";
            detail = `[L2 Detection] YOLOv8s bounding box inference & ByteTrack tracking`;
          } else if (stageLower.includes("seat")) {
            logType = "l2";
            detail = `[L2b Pose] Pose keypoints & candidate spatial grid mapping`;
          } else if (stageLower.includes("vlm") || stageLower.includes("verification")) {
            logType = "l3";
            detail = `[L3 VLM] Multi-frame semantic keyframe review`;
          } else if (stageLower.includes("analytic") || stageLower.includes("scoring")) {
            logType = "l4";
            detail = `[L4 Fusion] Multimodal fusion scoring & risk classification`;
          }

          setLogs((prev) => [
            ...prev,
            {
              id: logCounter++,
              time: new Date().toLocaleTimeString(),
              stage,
              msg: detail,
              type: logType,
            },
          ]);
        }

        if (complete && !doneRef.current) {
          doneRef.current = true;
          setLogs((prev) => [
            ...prev,
            {
              id: logCounter++,
              time: new Date().toLocaleTimeString(),
              stage: "Done",
              msg: "Analysis finished! Redirecting to review dashboard...",
              type: "success",
            },
          ]);
          setTimeout(() => {
            router.replace(`/review/${jobId}`);
          }, 800);
        }
      },
      () => {
        if (alive && !doneRef.current) {
          setError("The backend progress stream disconnected before the analysis finished.");
        }
      },
    );
    return () => {
      alive = false;
      stream.close();
    };
  }, [jobId, router]);

  // Auto-scroll logs to bottom
  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs]);

  const handleCopyLogs = () => {
    const text = logs.map((l) => `[${l.time}] [${l.stage}] ${l.msg}`).join("\n");
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (error) {
    return (
      <main className="flex flex-1 items-center justify-center px-6 py-10 text-center">
        <div className="max-w-md space-y-3 rounded-2xl border border-alert/30 bg-alert/5 p-6">
          <ShieldAlert className="mx-auto h-8 w-8 text-alert" />
          <p className="text-sm font-semibold text-alert">{error}</p>
          <p className="font-mono text-xs text-dim">Job id: {jobId}</p>
          <button
            onClick={() => router.push("/upload")}
            className="mt-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-bg"
          >
            Return to Upload
          </button>
        </div>
      </main>
    );
  }

  if (!status) {
    return (
      <main className="flex flex-1 items-center justify-center text-sm text-dim">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 animate-spin text-accent" />
          <span>Starting analysis & initializing ML pipeline...</span>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center gap-6 px-6 py-10">
      {/* Realtime Speed & Stage Display */}
      <div className="space-y-1 text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft/30 px-3 py-1 font-mono text-[11px] font-bold uppercase tracking-wider text-accent">
          <span className="h-2 w-2 rounded-full bg-accent animate-pulse" />
          <span>{status.stage}</span>
        </span>
        <p className="font-mono text-7xl font-medium leading-none tabular-nums text-accent mt-3">
          {status.speedMultiplier.toFixed(0)}x
        </p>
        <p className="text-xs text-dim">realtime processing speed</p>
      </div>

      {/* Main Progress Bar */}
      <div className="w-full max-w-lg space-y-1.5 rounded-2xl border border-line bg-panel p-5 shadow-sm">
        <div className="flex justify-between items-center text-xs font-semibold text-text">
          <span>Overall Progress</span>
          <span className="font-mono text-accent">{Math.round(status.progress * 100)}%</span>
        </div>

        <div className="h-2.5 overflow-hidden rounded-full bg-lane">
          <div
            className="h-full rounded-full bg-gradient-to-r from-accent to-accent-bright transition-all duration-300"
            style={{ width: `${Math.max(5, status.progress * 100)}%` }}
          />
        </div>

        <div className="flex justify-between font-mono text-[11px] text-dim pt-1">
          <span>{Math.round(status.elapsedS)}s elapsed</span>
          <span>
            Stage {status.stageIndex + 1} of {status.stageCount}
          </span>
        </div>

        {/* Room / Camera Progress */}
        {status.rooms.length > 0 && (
          <div className="mt-4 space-y-2 border-t border-line pt-3">
            {status.rooms.map((r) => (
              <div key={r.room} className="flex items-center gap-3">
                <span className="w-36 shrink-0 truncate font-mono text-[11px] text-dim">{r.room}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-lane">
                  <div
                    className="h-full rounded-full bg-calm transition-all"
                    style={{ width: `${Math.max(5, r.progress * 100)}%` }}
                  />
                </div>
                <span className="w-12 shrink-0 text-right font-mono text-[11px] font-medium text-text">
                  {Math.round(r.progress * 100)}%
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live Logs Drawer Card */}
      <div className="w-full max-w-lg rounded-2xl border border-line bg-panel shadow-sm overflow-hidden">
        {/* Toggle Button Header */}
        <div
          onClick={() => setShowLogs(!showLogs)}
          className="flex cursor-pointer items-center justify-between border-b border-line bg-lane/50 px-4 py-3 text-xs font-semibold text-text hover:bg-lane transition"
        >
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-accent" />
            <span>Live ML Activity Log</span>
            <span className="rounded-md bg-panel border border-line px-1.5 py-0.2 font-mono text-[10px] text-dim">
              {logs.length} events
            </span>
          </div>

          <div className="flex items-center gap-2">
            {showLogs ? <ChevronUp className="h-4 w-4 text-dim" /> : <ChevronDown className="h-4 w-4 text-dim" />}
          </div>
        </div>

        {/* Expandable Console Box */}
        {showLogs && (
          <div className="p-3">
            <div
              ref={logContainerRef}
              className="h-48 overflow-y-auto rounded-xl border border-line bg-black p-3 font-mono text-[11px] space-y-1.5"
            >
              {logs.map((log) => {
                const colorClass =
                  log.type === "l1"
                    ? "text-sky-400"
                    : log.type === "l2"
                    ? "text-purple-400"
                    : log.type === "l3"
                    ? "text-cyan-400"
                    : log.type === "l4"
                    ? "text-amber-400"
                    : log.type === "success"
                    ? "text-green-400 font-bold"
                    : "text-neutral-300";

                return (
                  <div key={log.id} className="flex items-start gap-2 leading-relaxed">
                    <span className="text-dim/60 select-none">[{log.time}]</span>
                    <span className={colorClass}>{log.msg}</span>
                  </div>
                );
              })}
            </div>

            {/* Actions */}
            <div className="mt-2 flex items-center justify-between px-1">
              <span className="text-[10px] text-dim">Streaming live from FastAPI background worker</span>
              <button
                onClick={handleCopyLogs}
                className="flex items-center gap-1 text-[11px] font-medium text-dim hover:text-text transition"
              >
                {copied ? <Check className="h-3 w-3 text-calm" /> : <Copy className="h-3 w-3" />}
                <span>{copied ? "Copied" : "Copy logs"}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
