"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  Activity,
  AlertTriangle,
  Cpu,
  Flame,
  Layers,
  Play,
  RotateCcw,
  Scan,
  ShieldAlert,
  Sparkles,
  Zap,
  FolderOpen,
  CheckCircle2,
} from "lucide-react";
import {
  API_BASE,
  fetchVideos,
  fetchMLModels,
  checkVLMStatus,
  startPipelineRun,
  fetchPipelineResults,
  fetchAnnotatedFrame,
  fetchHeatmap,
  fetchPastRuns,
  loadPastRun,
  type VideoItem,
  type DetectorOption,
  type VlmOption,
  type VlmStatus,
  type PipelineRunPayload,
  type PipelineRunResult,
  type PipelineScoredEvent,
  type SavedRunItem,
} from "@/lib/api";
import PipelineControls from "@/components/dashboard/PipelineControls";
import FrameViewer from "@/components/dashboard/FrameViewer";
import EventsPanel from "@/components/dashboard/EventsPanel";
import ModelTesterModal from "@/components/dashboard/ModelTesterModal";
import DiagnosticsModal from "@/components/dashboard/DiagnosticsModal";
import AutoRunModal from "@/components/dashboard/AutoRunModal";

interface ActivityLogItem {
  timestamp: string;
  msg: string;
  layer?: "l1" | "l2" | "l3" | "l4" | "done" | "error";
}

export default function DashboardPage() {
  // Config state
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [detectors, setDetectors] = useState<DetectorOption[]>([
    { id: "yolov8s", label: "YOLOv8s ✓ (Recommended, COCO Phone Recall)" },
    { id: "yoloe26", label: "YOLOE-26s (Open-vocab)" },
    { id: "yolov8n", label: "YOLOv8n (Fast)" },
    { id: "yolo11", label: "YOLO11n (Stable Fallback)" },
  ]);
  const [vlmModels, setVlmModels] = useState<VlmOption[]>([
    { id: "qwen3-vl-8b-instruct", label: "Qwen3-VL-8B-Instruct (~6 GB)" },
    { id: "qwen3-vl-4b-instruct", label: "Qwen3-VL-4B-Instruct (~3 GB)" },
    { id: "qwen2.5-vl-7b-instruct", label: "Qwen2.5-VL-7B-Instruct (~5 GB)" },
    { id: "moondream", label: "Moondream 2/3 (<2 GB, Fast)" },
    { id: "none", label: "Skip L3 VLM (L1+L2 only)" },
  ]);
  const [vlmStatus, setVlmStatus] = useState<VlmStatus>({
    available: false,
    active_model: null,
  });

  const [config, setConfig] = useState<PipelineRunPayload>({
    video_path: "",
    detector: "yolov8s",
    vlm_model: "qwen3-vl-8b-instruct",
    frame_skip: 4,
    event_open_th: 0.015,
    event_close_th: 0.006,
    conf_threshold: 0.25,
    lm_studio_url: "http://localhost:1235/v1",
    w_motion: 0.15,
    w_detection: 0.35,
    w_vlm: 0.35,
    w_pose: 0.15,
    tracker: "bytetrack",
    flow_backend: "farneback",
    lavad_mode: true,
    enable_pose: true,
  });

  // Pipeline Execution State
  const [isRunning, setIsRunning] = useState(false);
  const [currentJobId, setCurrentJobId] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [progressMsg, setProgressMsg] = useState("Ready — select video and click Run Pipeline");
  const [activityLogs, setActivityLogs] = useState<ActivityLogItem[]>([
    { timestamp: new Date().toLocaleTimeString(), msg: "MotionScope AI System Ready", layer: "l1" },
  ]);

  // Results State
  const [results, setResults] = useState<PipelineRunResult | null>(null);
  const [selectedEventIdx, setSelectedEventIdx] = useState<number>(0);
  const [currentFrameB64, setCurrentFrameB64] = useState<string | null>(null);
  const [currentFrameIdx, setCurrentFrameIdx] = useState<number>(0);
  const [currentFrameTs, setCurrentFrameTs] = useState<number>(0);
  const [keyframesList, setKeyframesList] = useState<number[]>([]);
  const [keyframePos, setKeyframePos] = useState<number>(0);
  const [isPhoneDetected, setIsPhoneDetected] = useState<boolean>(false);

  // Heatmap State
  const [heatmapB64, setHeatmapB64] = useState<string | null>(null);
  const [isGeneratingHeatmap, setIsGeneratingHeatmap] = useState(false);

  // Saved Runs & Compare Matrix
  const [savedRuns, setSavedRuns] = useState<SavedRunItem[]>([]);
  const [runHistory, setRunHistory] = useState<
    Array<{
      timestamp: string;
      detector: string;
      vlm: string;
      total: number;
      high: number;
      medium: number;
      elapsed: number;
    }>
  >([]);

  // Modals State
  const [isModelTesterOpen, setIsModelTesterOpen] = useState(false);
  const [isDiagOpen, setIsDiagOpen] = useState(false);
  const [isAutoRunOpen, setIsAutoRunOpen] = useState(false);

  const eventSourceRef = useRef<EventSource | null>(null);

  // Log Helper
  const addLog = (msg: string, layer?: ActivityLogItem["layer"]) => {
    let autoLayer = layer;
    if (!autoLayer) {
      if (msg.includes("L1") || msg.includes("optical")) autoLayer = "l1";
      else if (msg.includes("L2") || msg.includes("YOLO") || msg.includes("detection")) autoLayer = "l2";
      else if (msg.includes("L3") || msg.includes("VLM")) autoLayer = "l3";
      else if (msg.includes("L4") || msg.includes("fusion")) autoLayer = "l4";
      else if (msg.includes("Done") || msg.includes("ranked")) autoLayer = "done";
      else if (msg.includes("Error") || msg.includes("fail")) autoLayer = "error";
    }
    setActivityLogs((prev) => [
      ...prev,
      { timestamp: new Date().toLocaleTimeString(), msg, layer: autoLayer },
    ]);
  };

  // Initial Data Fetch
  useEffect(() => {
    fetchVideos().then((v) => {
      setVideos(v);
      if (v.length > 0) {
        setConfig((prev) => ({ ...prev, video_path: v[0].path }));
      }
    });

    fetchMLModels().then((m) => {
      if (m.detectors?.length) setDetectors(m.detectors);
      if (m.vlm_models?.length) setVlmModels(m.vlm_models);
    });

    checkVLMStatus().then(setVlmStatus);
    const interval = setInterval(() => {
      checkVLMStatus().then(setVlmStatus);
    }, 10000);

    fetchPastRuns().then((runs) => {
      setSavedRuns(runs);
      if (runs.length > 0 && !results) {
        // Auto-load most recent saved run
        handleReviewSavedRun(runs[0].job_id);
      }
    });

    return () => clearInterval(interval);
  }, []);

  // Update Frame on Event Change
  useEffect(() => {
    if (!results || !results.scored_events || results.scored_events.length === 0) {
      setCurrentFrameB64(null);
      return;
    }

    const event = results.scored_events[selectedEventIdx];
    if (!event) return;

    const detections = event.detections || [];
    const phoneDets = detections.filter((d) =>
      d.class_name?.toLowerCase().includes("phone") ||
      d.class_name?.toLowerCase().includes("cell") ||
      d.class_name?.toLowerCase().includes("mobile")
    );

    let frames: number[] = [];
    if (phoneDets.length > 0) {
      frames = Array.from(new Set(phoneDets.map((d) => d.frame_idx))).sort((a, b) => a - b);
    } else {
      const allFrames = new Set(detections.map((d) => d.frame_idx));
      (event.keyframes || []).forEach((f) => allFrames.add(f));
      frames = Array.from(allFrames).sort((a, b) => a - b);
      if (frames.length === 0) frames = [event.start_frame || 0];
    }

    setKeyframesList(frames);
    setKeyframePos(0);
    const targetFrame = frames[0] || event.start_frame || 0;
    setCurrentFrameIdx(targetFrame);
    setIsPhoneDetected(phoneDets.length > 0);

    if (currentJobId) {
      fetchAnnotatedFrame(currentJobId, selectedEventIdx, targetFrame)
        .then((res) => {
          setCurrentFrameB64(res.frame_b64);
          setCurrentFrameTs(res.timestamp_s || event.start_ts);
        })
        .catch(() => {
          setCurrentFrameB64(null);
          setCurrentFrameTs(event.start_ts);
        });
    }
  }, [selectedEventIdx, results, currentJobId]);

  // Frame Scrubber Navigation
  const handlePrevFrame = () => {
    if (keyframePos <= 0 || !currentJobId) return;
    const nextPos = keyframePos - 1;
    setKeyframePos(nextPos);
    const targetFrame = keyframesList[nextPos];
    setCurrentFrameIdx(targetFrame);
    fetchAnnotatedFrame(currentJobId, selectedEventIdx, targetFrame)
      .then((res) => {
        setCurrentFrameB64(res.frame_b64);
        setCurrentFrameTs(res.timestamp_s);
      })
      .catch(() => {});
  };

  const handleNextFrame = () => {
    if (keyframePos >= keyframesList.length - 1 || !currentJobId) return;
    const nextPos = keyframePos + 1;
    setKeyframePos(nextPos);
    const targetFrame = keyframesList[nextPos];
    setCurrentFrameIdx(targetFrame);
    fetchAnnotatedFrame(currentJobId, selectedEventIdx, targetFrame)
      .then((res) => {
        setCurrentFrameB64(res.frame_b64);
        setCurrentFrameTs(res.timestamp_s);
      })
      .catch(() => {});
  };

  // Launch Pipeline Run
  const handleRunPipeline = async () => {
    if (!config.video_path) return;
    setIsRunning(true);
    setProgressPct(5);
    setProgressMsg("Initialising ML pipeline & workers...");
    setActivityLogs([]);
    addLog(`Starting Pipeline job with video: ${config.video_path.split(/[/\\]/).pop()}`, "l1");

    try {
      const { job_id } = await startPipelineRun(config);
      setCurrentJobId(job_id);
      addLog(`Job ID ${job_id} queued on backend`, "l1");

      // Connect SSE
      if (eventSourceRef.current) eventSourceRef.current.close();
      const es = new EventSource(`${API_BASE}/api/stream/${job_id}`);
      eventSourceRef.current = es;

      es.onmessage = (e) => {
        if (e.data === "[DONE]") {
          es.close();
          handleJobDone(job_id);
          return;
        }
        try {
          const ev = JSON.parse(e.data);
          setProgressPct(ev.pct || 0);
          setProgressMsg(ev.msg || "");
          addLog(ev.msg || "");

          if (ev.data && ev.data.scored_events) {
            handleReceivedResults(ev.data);
          }
        } catch {
          // ignore stream parse errors
        }
      };

      es.onerror = () => {
        es.close();
        setTimeout(() => handleJobDone(job_id), 1000);
      };
    } catch (err: any) {
      addLog(`Error starting pipeline: ${err.message}`, "error");
      setIsRunning(false);
    }
  };

  const handleJobDone = async (jobId: string) => {
    try {
      const data = await fetchPipelineResults(jobId);
      handleReceivedResults(data);
    } catch (err: any) {
      addLog(`Failed to fetch final results: ${err.message}`, "error");
    } finally {
      setIsRunning(false);
    }
  };

  const handleReceivedResults = (data: PipelineRunResult) => {
    setResults(data);
    setSelectedEventIdx(0);
    const scored = data.scored_events || [];
    const summary = data.summary || { total_events: scored.length, by_risk_level: {} };
    const byRisk = summary.by_risk_level || {};

    setRunHistory((prev) => [
      ...prev,
      {
        timestamp: new Date().toLocaleTimeString(),
        detector: config.detector || "yolov8s",
        vlm: config.vlm_model || "qwen3-vl-8b-instruct",
        total: scored.length,
        high: byRisk.HIGH || 0,
        medium: byRisk.MEDIUM || 0,
        elapsed: data.elapsed_s || 0,
      },
    ]);

    addLog(`✅ Pipeline Complete: ${scored.length} suspicious events ranked & verified.`, "done");
  };

  // Review a Saved Run
  const handleReviewSavedRun = async (jobId: string) => {
    try {
      await loadPastRun(jobId);
      const data = await fetchPipelineResults(jobId);
      setCurrentJobId(jobId);
      setResults(data);
      setSelectedEventIdx(0);
      addLog(`📂 Loaded saved run: job-${jobId}`, "done");
    } catch (err: any) {
      addLog(`Could not load saved run ${jobId}: ${err.message}`, "error");
    }
  };

  // Generate Motion Heatmap
  const handleGenerateHeatmap = async () => {
    if (!config.video_path) return;
    const vname = config.video_path.split(/[/\\]/).pop() || "";
    setIsGeneratingHeatmap(true);
    addLog(`Generating optical flow motion heatmap for ${vname}...`, "l1");
    try {
      const res = await fetchHeatmap(vname);
      setHeatmapB64(res.heatmap_b64);
      addLog(`✅ Motion heatmap ready (${res.width}x${res.height})`, "done");
    } catch (err: any) {
      addLog(`Failed to generate heatmap: ${err.message}`, "error");
    } finally {
      setIsGeneratingHeatmap(false);
    }
  };

  const summary = results?.summary || { total_events: 0, by_risk_level: {} };
  const totalEvents = summary.total_events || results?.scored_events?.length || 0;
  const highRisk = summary.by_risk_level?.HIGH || 0;
  const mediumRisk = summary.by_risk_level?.MEDIUM || 0;
  const selectedEvent = results?.scored_events?.[selectedEventIdx] || null;

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-text">
              Drishti AI · Exam Hall Malpractice Detector
            </h1>
            <span className="rounded-md border border-accent/30 bg-accent-soft/30 px-2 py-0.5 font-mono text-[10px] font-bold text-accent">
              DI2_43 Visioneers
            </span>
          </div>
          <p className="mt-1 text-xs text-dim">
            4-Layer Offline Computer Vision + VLM Forensic Incident Review System.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => setIsModelTesterOpen(true)}
            className="flex items-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft/30 px-3.5 py-2 text-xs font-semibold text-accent transition hover:border-accent"
          >
            <span>🔬 Model Tester</span>
          </button>

          <button
            onClick={() => setIsDiagOpen(true)}
            className="flex items-center gap-1.5 rounded-xl border border-line bg-panel px-3 py-2 text-xs font-semibold text-text transition hover:border-accent"
          >
            <span>🧪 Diag</span>
          </button>

          <button
            onClick={() => setIsAutoRunOpen(true)}
            className="flex items-center gap-1.5 rounded-xl bg-accent px-3 py-2 text-xs font-semibold text-bg shadow-sm transition hover:opacity-90"
          >
            <Zap className="h-3.5 w-3.5 fill-current" />
            <span>⚡ Auto-Run All</span>
          </button>

          {/* VLM Status Badge */}
          <div className="flex items-center gap-2 rounded-xl border border-line bg-lane px-3 py-2 text-xs">
            <span
              className={`h-2 w-2 rounded-full ${
                vlmStatus.available
                  ? "bg-calm shadow-[0_0_8px_rgba(63,122,82,0.6)]"
                  : "bg-alert shadow-[0_0_8px_rgba(173,68,51,0.6)]"
              }`}
            />
            <span className="font-mono text-[11px] text-dim">
              {vlmStatus.available
                ? `LM Studio: ${vlmStatus.active_model || "Online"}`
                : "LM Studio: Offline"}
            </span>
          </div>
        </div>
      </div>

      {/* Top 4 Stats Grid */}
      <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-2xl border border-line bg-panel p-4 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-medium text-dim">
            <Scan className="h-3.5 w-3.5 text-accent" />
            <span>Flagged Incidents</span>
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-text">{totalEvents}</p>
        </div>

        <div className="rounded-2xl border border-alert/30 bg-alert/5 p-4 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-medium text-alert">
            <ShieldAlert className="h-3.5 w-3.5 text-alert" />
            <span>HIGH Risk Severity</span>
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-alert">{highRisk}</p>
        </div>

        <div className="rounded-2xl border border-warn/30 bg-warn/5 p-4 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-medium text-warn">
            <AlertTriangle className="h-3.5 w-3.5 text-warn" />
            <span>MEDIUM Risk Incidents</span>
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-warn">{mediumRisk}</p>
        </div>

        <div className="rounded-2xl border border-line bg-panel p-4 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-medium text-dim">
            <Activity className="h-3.5 w-3.5 text-accent" />
            <span>Pipeline Elapsed</span>
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-text">
            {results?.elapsed_s ? `${results.elapsed_s}s` : "0s"}
          </p>
        </div>
      </div>

      {/* Main 3-Column Interactive Layout */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[290px_1fr_320px]">
        {/* LEFT COLUMN: Pipeline Controls */}
        <PipelineControls
          videos={videos}
          detectors={detectors}
          vlmModels={vlmModels}
          config={config}
          onChangeConfig={setConfig}
          isRunning={isRunning}
          onRun={handleRunPipeline}
          onGenerateHeatmap={handleGenerateHeatmap}
          isGeneratingHeatmap={isGeneratingHeatmap}
        />

        {/* CENTER COLUMN: Progress, Log, Heatmap & Frame Viewer */}
        <div className="flex flex-col gap-6">
          {/* Progress Card */}
          <div className="rounded-2xl border border-line bg-panel p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-semibold text-text">
              <span className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-accent animate-pulse" />
                <span>Pipeline Execution Progress</span>
              </span>
              <span className="font-mono text-accent">{Math.round(progressPct)}%</span>
            </div>

            <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-line">
              <div
                className="h-full rounded-full bg-gradient-to-r from-accent to-accent-bright transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <p className="mt-2 font-mono text-[11px] text-dim">{progressMsg}</p>
          </div>

          {/* Activity Console Log Card */}
          <div className="rounded-2xl border border-line bg-panel p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-semibold text-text border-b border-line pb-2 mb-2">
              <span className="flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-accent" />
                <span>Live Activity & ML Inference Log</span>
              </span>
              <span className="font-mono text-[10px] text-dim">{activityLogs.length} events</span>
            </div>

            <div className="max-h-36 overflow-y-auto space-y-1 font-mono text-[11px] pr-1">
              {activityLogs.map((log, i) => {
                const colorClass =
                  log.layer === "l1"
                    ? "text-sky-400"
                    : log.layer === "l2"
                    ? "text-purple-400"
                    : log.layer === "l3"
                    ? "text-cyan-400"
                    : log.layer === "l4"
                    ? "text-amber-400"
                    : log.layer === "done"
                    ? "text-green-400"
                    : log.layer === "error"
                    ? "text-red-400"
                    : "text-dim";

                return (
                  <div key={i} className="flex items-start gap-2 leading-relaxed">
                    <span className="text-dim/60 select-none">[{log.timestamp}]</span>
                    <span className={colorClass}>{log.msg}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Generated Heatmap Card (if any) */}
          {heatmapB64 && (
            <div className="rounded-2xl border border-line bg-panel p-4 shadow-sm">
              <div className="flex items-center gap-2 font-semibold text-xs text-text mb-3">
                <Flame className="h-4 w-4 text-accent" />
                <span>L1 Optical Flow Motion Heatmap</span>
              </div>
              <div className="overflow-hidden rounded-xl border border-line bg-black">
                <img
                  src={`data:image/png;base64,${heatmapB64}`}
                  alt="Motion Heatmap"
                  className="w-full object-contain"
                />
              </div>
            </div>
          )}

          {/* Frame & Evidence Chain Viewer */}
          <FrameViewer
            selectedEvent={selectedEvent}
            eventIndex={selectedEventIdx}
            currentFrameB64={currentFrameB64}
            frameIndex={currentFrameIdx}
            frameTimestamp={currentFrameTs}
            totalKeyframes={keyframesList.length}
            currentKeyframePos={keyframePos}
            isPhoneDetected={isPhoneDetected}
            onPrevFrame={handlePrevFrame}
            onNextFrame={handleNextFrame}
            savedRuns={savedRuns}
            onReviewSavedRun={handleReviewSavedRun}
            runHistory={runHistory}
          />
        </div>

        {/* RIGHT COLUMN: Events Panel & Interactive Timeline */}
        <EventsPanel
          events={results?.scored_events || []}
          selectedEventIdx={selectedEventIdx}
          onSelectEvent={setSelectedEventIdx}
          videoDurationS={summary.video_duration_s || 0}
        />
      </div>

      {/* Modal Dialogs */}
      <ModelTesterModal
        isOpen={isModelTesterOpen}
        onClose={() => setIsModelTesterOpen(false)}
      />

      <DiagnosticsModal
        isOpen={isDiagOpen}
        onClose={() => setIsDiagOpen(false)}
      />

      <AutoRunModal
        isOpen={isAutoRunOpen}
        onClose={() => setIsAutoRunOpen(false)}
        videos={videos}
        onFinishRun={() => {
          fetchPastRuns().then(setSavedRuns);
        }}
      />
    </main>
  );
}
