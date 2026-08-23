"use client";

import React, { useState } from "react";
import {
  X,
  Zap,
  Play,
  Loader2,
  CheckCircle2,
  Settings2,
} from "lucide-react";
import { type VideoItem, startPipelineRun } from "@/lib/api";

interface AutoRunModalProps {
  isOpen: boolean;
  onClose: () => void;
  videos: VideoItem[];
  onFinishRun?: () => void;
}

export default function AutoRunModal({
  isOpen,
  onClose,
  videos,
  onFinishRun,
}: AutoRunModalProps) {
  const [selectedVideos, setSelectedVideos] = useState<string[]>(
    videos.map((v) => v.path)
  );
  const [detYoloe, setDetYoloe] = useState(true);
  const [detYolo11, setDetYolo11] = useState(false);
  const [trkByte, setTrkByte] = useState(true);
  const [trkBotsort, setTrkBotsort] = useState(false);
  const [flowFarneback, setFlowFarneback] = useState(true);
  const [flowRaft, setFlowRaft] = useState(false);
  const [vlmModel, setVlmModel] = useState("qwen3-vl-4b-instruct");
  const [isRunning, setIsRunning] = useState(false);
  const [logLines, setLogLines] = useState<string[]>([]);

  if (!isOpen) return null;

  const toggleVideo = (path: string) => {
    setSelectedVideos((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const applyQuickPreset = (index: number) => {
    switch (index) {
      case 0: // Best Accuracy
        setDetYoloe(true);
        setDetYolo11(false);
        setTrkByte(true);
        setTrkBotsort(false);
        setFlowFarneback(true);
        setFlowRaft(false);
        break;
      case 1: // Fast Run
        setDetYoloe(false);
        setDetYolo11(true);
        setTrkByte(true);
        setTrkBotsort(false);
        setFlowFarneback(true);
        setFlowRaft(false);
        break;
      case 2: // All Detectors
        setDetYoloe(true);
        setDetYolo11(true);
        setTrkByte(true);
        setTrkBotsort(false);
        setFlowFarneback(true);
        setFlowRaft(false);
        break;
      case 3: // Tracker Compare
        setDetYoloe(true);
        setDetYolo11(false);
        setTrkByte(true);
        setTrkBotsort(true);
        setFlowFarneback(true);
        setFlowRaft(false);
        break;
      case 4: // Full Grid
        setDetYoloe(true);
        setDetYolo11(true);
        setTrkByte(true);
        setTrkBotsort(true);
        setFlowFarneback(true);
        setFlowRaft(true);
        break;
    }
  };

  const numDets = (detYoloe ? 1 : 0) + (detYolo11 ? 1 : 0) || 1;
  const numTrks = (trkByte ? 1 : 0) + (trkBotsort ? 1 : 0) || 1;
  const numFlows = (flowFarneback ? 1 : 0) + (flowRaft ? 1 : 0) || 1;
  const totalCombos = selectedVideos.length * numDets * numTrks * numFlows;

  const handleStartAutoRun = async () => {
    if (selectedVideos.length === 0) return;
    setIsRunning(true);
    setLogLines([`[${new Date().toLocaleTimeString()}] Starting ${totalCombos} automated runs...`]);

    const dets = [];
    if (detYoloe) dets.push("yoloe26");
    if (detYolo11) dets.push("yolo11");
    if (dets.length === 0) dets.push("yoloe26");

    const trks = [];
    if (trkByte) trks.push("bytetrack");
    if (trkBotsort) trks.push("botsort");
    if (trks.length === 0) trks.push("bytetrack");

    const flows = [];
    if (flowFarneback) flows.push("farneback");
    if (flowRaft) flows.push("raft");
    if (flows.length === 0) flows.push("farneback");

    let count = 0;
    for (const v of selectedVideos) {
      for (const d of dets) {
        for (const t of trks) {
          for (const fl of flows) {
            count++;
            const vname = v.split(/[/\\]/).pop();
            setLogLines((prev) => [
              ...prev,
              `[${new Date().toLocaleTimeString()}] (${count}/${totalCombos}) Launching ${vname} with ${d} + ${t}...`,
            ]);
            try {
              await startPipelineRun({
                video_path: v,
                detector: d,
                vlm_model: vlmModel,
                frame_skip: 4,
                event_open_th: 0.015,
                event_close_th: 0.006,
                conf_threshold: 0.25,
                lm_studio_url: "http://localhost:1235/v1",
                w_motion: 0.15,
                w_detection: 0.35,
                w_vlm: 0.35,
                tracker: t,
                flow_backend: fl,
                lavad_mode: true,
                enable_pose: true,
              });
            } catch (e: any) {
              setLogLines((prev) => [
                ...prev,
                `[${new Date().toLocaleTimeString()}] ⚠ Failed combo: ${e.message}`,
              ]);
            }
          }
        }
      }
    }

    setLogLines((prev) => [
      ...prev,
      `[${new Date().toLocaleTimeString()}] 🏁 Batch auto-run dispatched successfully!`,
    ]);
    setIsRunning(false);
    onFinishRun?.();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-md">
      <div className="relative w-full max-w-2xl rounded-2xl border border-line bg-panel p-6 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line pb-4">
          <div>
            <h2 className="text-lg font-bold text-text flex items-center gap-2">
              <Zap className="h-5 w-5 text-accent" />
              <span>Auto-Run All Model Combinations</span>
            </h2>
            <p className="mt-0.5 text-xs text-dim">
              Batch test multiple videos against different YOLO detectors, trackers, and optical flows.
            </p>
          </div>

          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-lane text-dim hover:text-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Video Selection */}
        <div className="mt-4">
          <label className="text-xs font-semibold text-text">Select Videos</label>
          <div className="mt-2 space-y-1.5 max-h-28 overflow-y-auto rounded-xl border border-line bg-lane p-2.5">
            {videos.map((v) => (
              <label
                key={v.path}
                className="flex items-center gap-2 text-xs text-text cursor-pointer hover:text-accent"
              >
                <input
                  type="checkbox"
                  checked={selectedVideos.includes(v.path)}
                  onChange={() => toggleVideo(v.path)}
                  className="rounded border-line accent-accent"
                />
                <span className="truncate">{v.name}</span>
                <span className="ml-auto font-mono text-[10px] text-dim">({v.size_mb} MB)</span>
              </label>
            ))}
          </div>
        </div>

        {/* Grid Options */}
        <div className="mt-4 grid grid-cols-2 gap-4 text-xs">
          <div className="space-y-1.5">
            <span className="font-semibold text-text">Detectors</span>
            <label className="flex items-center gap-2 text-dim cursor-pointer">
              <input
                type="checkbox"
                checked={detYoloe}
                onChange={(e) => setDetYoloe(e.target.checked)}
                className="accent-accent"
              />
              <span>YOLOE-26s (Open-vocab)</span>
            </label>
            <label className="flex items-center gap-2 text-dim cursor-pointer">
              <input
                type="checkbox"
                checked={detYolo11}
                onChange={(e) => setDetYolo11(e.target.checked)}
                className="accent-accent"
              />
              <span>YOLO11n</span>
            </label>
          </div>

          <div className="space-y-1.5">
            <span className="font-semibold text-text">Trackers</span>
            <label className="flex items-center gap-2 text-dim cursor-pointer">
              <input
                type="checkbox"
                checked={trkByte}
                onChange={(e) => setTrkByte(e.target.checked)}
                className="accent-accent"
              />
              <span>ByteTrack</span>
            </label>
            <label className="flex items-center gap-2 text-dim cursor-pointer">
              <input
                type="checkbox"
                checked={trkBotsort}
                onChange={(e) => setTrkBotsort(e.target.checked)}
                className="accent-accent"
              />
              <span>BoT-SORT</span>
            </label>
          </div>
        </div>

        {/* Quick Config Presets */}
        <div className="mt-4">
          <span className="text-xs font-semibold text-text">Quick Presets</span>
          <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {[
              "① Best Accuracy (YOLOE-26s + ByteTrack)",
              "② Fast Run (YOLO11n + ByteTrack)",
              "③ All Detectors (YOLOE-26s + YOLO11n)",
              "④ Tracker Compare (ByteTrack vs BoT-SORT)",
              "⑤ Full Grid (All Combinations)",
            ].map((preset, idx) => (
              <button
                key={idx}
                onClick={() => applyQuickPreset(idx)}
                className="rounded-lg border border-line bg-lane px-2.5 py-1.5 text-left text-[11px] font-medium text-dim transition hover:border-accent hover:text-text"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        {/* Combos Estimate */}
        <div className="mt-4 rounded-xl border border-accent/20 bg-accent-soft/30 p-3 font-mono text-xs text-text flex items-center justify-between">
          <span>
            <b>{totalCombos}</b> combination(s) selected
          </span>
          <span className="text-dim">Est. runtime: ~{totalCombos * 2}–{totalCombos * 4} min</span>
        </div>

        {/* Action Button */}
        <button
          onClick={handleStartAutoRun}
          disabled={isRunning || selectedVideos.length === 0}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-xs font-semibold text-bg shadow-md transition hover:opacity-90 disabled:opacity-50"
        >
          {isRunning ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Running Auto-Run Batch...</span>
            </>
          ) : (
            <>
              <Play className="h-4 w-4 fill-current" />
              <span>Start Auto-Run</span>
            </>
          )}
        </button>

        {/* Live Logs */}
        {logLines.length > 0 && (
          <div className="mt-4 max-h-32 overflow-y-auto rounded-xl border border-line bg-black p-3 font-mono text-[10px] text-green-400">
            {logLines.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
