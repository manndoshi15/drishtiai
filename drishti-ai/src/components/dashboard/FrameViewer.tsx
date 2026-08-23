"use client";

import React, { useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  FileText,
  Users,
  MessageSquare,
  HelpCircle,
  Sparkles,
  Layers,
  Activity,
  Scan,
  RotateCcw,
  CheckCircle2,
  Clock,
  ExternalLink,
} from "lucide-react";
import {
  type PipelineScoredEvent,
  type SavedRunItem,
} from "@/lib/api";

interface FrameViewerProps {
  selectedEvent: PipelineScoredEvent | null;
  eventIndex: number;
  currentFrameB64: string | null;
  frameIndex: number;
  frameTimestamp: number;
  totalKeyframes: number;
  currentKeyframePos: number;
  isPhoneDetected: boolean;
  onPrevFrame: () => void;
  onNextFrame: () => void;
  savedRuns: SavedRunItem[];
  onReviewSavedRun: (jobId: string) => void;
  runHistory: Array<{
    timestamp: string;
    detector: string;
    vlm: string;
    total: number;
    high: number;
    medium: number;
    elapsed: number;
  }>;
}

export default function FrameViewer({
  selectedEvent,
  eventIndex,
  currentFrameB64,
  frameIndex,
  frameTimestamp,
  totalKeyframes,
  currentKeyframePos,
  isPhoneDetected,
  onPrevFrame,
  onNextFrame,
  savedRuns,
  onReviewSavedRun,
  runHistory,
}: FrameViewerProps) {
  const [activeTab, setActiveTab] = useState<"frame" | "verdict" | "compare" | "past">("frame");

  const verdictEmoji = (v?: string) => {
    switch (v) {
      case "phone_use":
        return <Smartphone className="h-4 w-4 text-alert" />;
      case "chit_use":
        return <FileText className="h-4 w-4 text-warn" />;
      case "seat_exchange":
        return <RotateCcw className="h-4 w-4 text-accent" />;
      case "talking":
        return <MessageSquare className="h-4 w-4 text-sky-400" />;
      case "false_positive":
        return <CheckCircle2 className="h-4 w-4 text-calm" />;
      default:
        return <HelpCircle className="h-4 w-4 text-dim" />;
    }
  };

  const verdictLabel = (v?: string) => {
    switch (v) {
      case "phone_use":
        return "Phone Use Detected";
      case "chit_use":
        return "Chit / Paper Use";
      case "seat_exchange":
        return "Seat Exchange / Swap";
      case "talking":
        return "Candidate Talking";
      case "false_positive":
        return "False Positive (Benign)";
      default:
        return v || "Unclear";
    }
  };

  const riskBadgeClass = (risk?: string) => {
    switch (risk) {
      case "HIGH":
        return "bg-alert/20 text-alert border-alert/30";
      case "MEDIUM":
        return "bg-warn/20 text-warn border-warn/30";
      case "LOW":
        return "bg-accent/20 text-accent border-accent/30";
      default:
        return "bg-calm/20 text-calm border-calm/30";
    }
  };

  if (!selectedEvent) {
    return (
      <div className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-line bg-panel p-8 text-center shadow-sm">
        <Scan className="h-10 w-10 text-dim/40" />
        <h3 className="mt-3 text-sm font-medium text-text">No Event Selected</h3>
        <p className="mt-1 max-w-sm text-xs text-dim">
          Run the ML pipeline or select a detected suspicious incident from the right events list.
        </p>
      </div>
    );
  }

  const motionPct = Math.round((selectedEvent.motion_score || 0) * 100);
  const detConfPct = Math.round((selectedEvent.detection_confidence || 0) * 100);
  const vlmConfPct = Math.round((selectedEvent.vlm_confidence || 0) * 100);
  const fusionPct = Math.round((selectedEvent.activity_score || 0) * 100);

  return (
    <div className="flex flex-col rounded-2xl border border-line bg-panel p-5 shadow-sm">
      {/* Tab Navigation */}
      <div className="flex items-center justify-between border-b border-line pb-3">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setActiveTab("frame")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "frame"
                ? "bg-accent/15 text-accent border border-accent/30"
                : "text-dim hover:text-text"
            }`}
          >
            Annotated Frame View
          </button>

          <button
            onClick={() => setActiveTab("verdict")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "verdict"
                ? "bg-accent/15 text-accent border border-accent/30"
                : "text-dim hover:text-text"
            }`}
          >
            VLM Verdict & Evidence Chain
          </button>

          <button
            onClick={() => setActiveTab("compare")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "compare"
                ? "bg-accent/15 text-accent border border-accent/30"
                : "text-dim hover:text-text"
            }`}
          >
            Run Compare Matrix
          </button>

          <button
            onClick={() => setActiveTab("past")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "past"
                ? "bg-accent/15 text-accent border border-accent/30"
                : "text-dim hover:text-text"
            }`}
          >
            Saved Runs ({savedRuns.length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-bold tracking-wider ${riskBadgeClass(
              selectedEvent.risk_level
            )}`}
          >
            {selectedEvent.risk_level} RISK
          </span>
        </div>
      </div>

      {/* TAB 1: FRAME VIEW */}
      {activeTab === "frame" && (
        <div className="mt-4 flex flex-col">
          <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-line bg-black flex items-center justify-center">
            {currentFrameB64 ? (
              <img
                src={`data:image/jpeg;base64,${currentFrameB64}`}
                alt={`Annotated Frame ${frameIndex}`}
                className="h-full w-full object-contain"
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-dim">
                <Scan className="h-8 w-8 animate-pulse" />
                <span className="text-xs">Loading annotated frame #{frameIndex}...</span>
              </div>
            )}
          </div>

          {/* Frame Scrubber Bar */}
          <div className="mt-3 flex items-center justify-between rounded-xl border border-line bg-lane px-3.5 py-2">
            <button
              onClick={onPrevFrame}
              disabled={currentKeyframePos <= 0}
              className="flex items-center gap-1 rounded-lg border border-line bg-panel px-2.5 py-1 text-xs font-medium text-text transition hover:border-accent disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Prev</span>
            </button>

            <div className="flex items-center gap-3">
              <span
                className={`flex items-center gap-1.5 text-xs font-semibold ${
                  isPhoneDetected ? "text-alert" : "text-calm"
                }`}
              >
                {isPhoneDetected ? (
                  <>
                    <Smartphone className="h-3.5 w-3.5" />
                    <span>Suspicious Object Detected</span>
                  </>
                ) : (
                  <>
                    <Users className="h-3.5 w-3.5" />
                    <span>Candidate Tracking Frame</span>
                  </>
                )}
              </span>
              <span className="font-mono text-xs text-dim">
                Frame #{frameIndex} · t={frameTimestamp.toFixed(1)}s ({currentKeyframePos + 1}/
                {Math.max(totalKeyframes, 1)})
              </span>
            </div>

            <button
              onClick={onNextFrame}
              disabled={currentKeyframePos >= totalKeyframes - 1}
              className="flex items-center gap-1 rounded-lg border border-line bg-panel px-2.5 py-1 text-xs font-medium text-text transition hover:border-accent disabled:opacity-40"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: VLM VERDICT & EVIDENCE CHAIN */}
      {activeTab === "verdict" && (
        <div className="mt-4 space-y-5">
          {/* Main Verdict Card */}
          <div className="rounded-xl border border-line bg-lane/60 p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {verdictEmoji(selectedEvent.vlm_verdict)}
                <span className="text-sm font-bold text-text">
                  {verdictLabel(selectedEvent.vlm_verdict)}
                </span>
              </div>
              <span className="font-mono text-xs font-semibold text-accent">
                {vlmConfPct}% VLM Confidence
              </span>
            </div>

            {/* Confidence Bar */}
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-line">
              <div
                className="h-full rounded-full bg-accent transition-all duration-500"
                style={{ width: `${vlmConfPct}%` }}
              />
            </div>

            {/* Explanation */}
            <p className="mt-3 text-xs leading-relaxed text-dim">
              {selectedEvent.vlm_explanation || "No textual explanation generated for this event."}
            </p>

            {/* LAVAD Scene Summary & Captions */}
            {selectedEvent.vlm_scene_summary && (
              <div className="mt-3 rounded-lg border border-accent/20 bg-accent-soft/30 p-3">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-accent">
                  Scene Summary (LAVAD CVPR 2024):
                </span>
                <p className="mt-1 text-xs text-text">{selectedEvent.vlm_scene_summary}</p>
              </div>
            )}

            {/* Signals row */}
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[10px]">
              {selectedEvent.pose_talking_signal !== undefined && (
                <span className="rounded-md border border-line bg-panel px-2 py-1 font-mono text-dim">
                  Pose Signal: {Math.round(selectedEvent.pose_talking_signal * 100)}%
                </span>
              )}
              {selectedEvent.f_formation_signal !== undefined && (
                <span className="rounded-md border border-line bg-panel px-2 py-1 font-mono text-dim">
                  2-Person Facing: {Math.round(selectedEvent.f_formation_signal * 100)}%
                </span>
              )}
              {selectedEvent.agreement_boost !== undefined && selectedEvent.agreement_boost > 0 && (
                <span className="rounded-md border border-accent/30 bg-accent/10 px-2 py-1 font-mono font-semibold text-accent">
                  Agreement Boost: +{selectedEvent.agreement_boost.toFixed(2)}
                </span>
              )}
              {selectedEvent.confidence_gate && (
                <span className="rounded-md border border-line bg-panel px-2 py-1 font-mono text-dim">
                  Gate: {selectedEvent.confidence_gate}
                </span>
              )}
            </div>
          </div>

          {/* Evidence Chain: How We Got Here */}
          <div>
            <div className="flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-wider text-accent">
              <Layers className="h-3.5 w-3.5" />
              <span>Evidence Chain — How We Got Here (4-Layer Fusion)</span>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {/* L1 Motion */}
              <div className="rounded-xl border border-line bg-panel p-3">
                <div className="flex items-center justify-between text-xs font-semibold text-text">
                  <div className="flex items-center gap-1.5">
                    <Activity className="h-3.5 w-3.5 text-accent" />
                    <span>L1 · Optical Flow Motion</span>
                  </div>
                  <span className="font-mono text-accent">{motionPct}%</span>
                </div>
                <p className="mt-1 text-[11px] text-dim">
                  Peak differential velocity detected in candidate workspace.
                </p>
              </div>

              {/* L2 Object Detection */}
              <div className="rounded-xl border border-line bg-panel p-3">
                <div className="flex items-center justify-between text-xs font-semibold text-text">
                  <div className="flex items-center gap-1.5">
                    <Scan className="h-3.5 w-3.5 text-accent" />
                    <span>L2 · YOLO Object Detection</span>
                  </div>
                  <span className="font-mono text-accent">{detConfPct}% max conf</span>
                </div>
                <p className="mt-1 text-[11px] text-dim">
                  Detected: {selectedEvent.detected_classes.join(", ") || "none"}
                </p>
              </div>

              {/* L3 VLM Verification */}
              <div className="rounded-xl border border-line bg-panel p-3">
                <div className="flex items-center justify-between text-xs font-semibold text-text">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-accent" />
                    <span>L3 · VLM Verification</span>
                  </div>
                  <span className="font-mono text-accent">{vlmConfPct}%</span>
                </div>
                <p className="mt-1 text-[11px] text-dim">
                  Verdict: {verdictLabel(selectedEvent.vlm_verdict)}
                </p>
              </div>

              {/* L4 Fusion Score */}
              <div className="rounded-xl border border-line bg-panel p-3">
                <div className="flex items-center justify-between text-xs font-semibold text-text">
                  <div className="flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5 text-accent" />
                    <span>L4 · Multimodal Fusion Score</span>
                  </div>
                  <span className="font-mono text-alert font-bold">
                    {fusionPct}% → {selectedEvent.risk_level}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-dim">
                  Weighted combination across motion, visual objects, pose & VLM.
                </p>
              </div>
            </div>

            {/* Why this risk level explanation card */}
            <div className="mt-3 rounded-xl border border-line bg-lane p-3.5 text-xs text-dim">
              <span className="font-semibold text-text">💡 Why this risk level? </span>
              {fusionPct > 65
                ? "Multiple independent signals agree: elevated motion + high-confidence visual object detection + VLM corroboration."
                : fusionPct > 35
                ? "Moderate signals or ambiguous visual evidence flagged for human supervisor review."
                : "Low signal agreement. Likely benign motion without verified prohibited material."}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: COMPARE MATRIX */}
      {activeTab === "compare" && (
        <div className="mt-4 overflow-x-auto">
          {runHistory.length === 0 ? (
            <div className="py-8 text-center text-xs text-dim">
              Run the pipeline with multiple detectors or models to compare their accuracy and runtime here.
            </div>
          ) : (
            <table className="w-full text-left font-mono text-xs">
              <thead>
                <tr className="border-b border-line text-dim">
                  <th className="pb-2">Time</th>
                  <th className="pb-2">Detector</th>
                  <th className="pb-2">VLM Model</th>
                  <th className="pb-2">Total Events</th>
                  <th className="pb-2">HIGH Risk</th>
                  <th className="pb-2">MED Risk</th>
                  <th className="pb-2">Elapsed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {runHistory.map((r, i) => (
                  <tr key={i} className="hover:bg-lane/50">
                    <td className="py-2.5">{r.timestamp}</td>
                    <td className="py-2.5 font-semibold text-text">{r.detector}</td>
                    <td className="py-2.5 text-accent">{r.vlm}</td>
                    <td className="py-2.5">{r.total}</td>
                    <td className="py-2.5 font-bold text-alert">{r.high}</td>
                    <td className="py-2.5 font-bold text-warn">{r.medium}</td>
                    <td className="py-2.5 text-dim">{r.elapsed}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* TAB 4: SAVED RUNS */}
      {activeTab === "past" && (
        <div className="mt-4 space-y-2.5 max-h-[380px] overflow-y-auto">
          {savedRuns.length === 0 ? (
            <div className="py-8 text-center text-xs text-dim">
              No saved runs found in outputs directory.
            </div>
          ) : (
            savedRuns.map((run) => (
              <div
                key={run.job_id}
                className="flex items-center justify-between rounded-xl border border-line bg-lane p-3 transition hover:border-accent"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-xs text-text truncate">{run.video}</span>
                    <span className="font-mono text-[10px] text-accent">job-{run.job_id}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-3 font-mono text-[11px] text-dim">
                    <span>{run.detector}</span>
                    <span>·</span>
                    <span>{run.total_events} events</span>
                    {run.high_risk > 0 && (
                      <span className="font-bold text-alert">{run.high_risk} HIGH</span>
                    )}
                    {run.medium_risk > 0 && (
                      <span className="font-bold text-warn">{run.medium_risk} MED</span>
                    )}
                  </div>
                </div>

                <button
                  onClick={() => onReviewSavedRun(run.job_id)}
                  className="flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-bg transition hover:opacity-90"
                >
                  <span>Review Run</span>
                  <ExternalLink className="h-3 w-3" />
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
