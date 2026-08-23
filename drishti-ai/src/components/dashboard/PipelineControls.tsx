"use client";

import React from "react";
import {
  Play,
  Flame,
  Cpu,
  Video,
  Sliders,
  Sparkles,
  Layers,
  Settings2,
  Loader2,
  ChevronDown,
} from "lucide-react";
import {
  type VideoItem,
  type DetectorOption,
  type VlmOption,
  type PipelineRunPayload,
} from "@/lib/api";

interface PipelineControlsProps {
  videos: VideoItem[];
  detectors: DetectorOption[];
  vlmModels: VlmOption[];
  config: PipelineRunPayload;
  onChangeConfig: (updater: (prev: PipelineRunPayload) => PipelineRunPayload) => void;
  isRunning: boolean;
  onRun: () => void;
  onGenerateHeatmap: () => void;
  isGeneratingHeatmap?: boolean;
}

export default function PipelineControls({
  videos,
  detectors,
  vlmModels,
  config,
  onChangeConfig,
  isRunning,
  onRun,
  onGenerateHeatmap,
  isGeneratingHeatmap,
}: PipelineControlsProps) {
  const updateField = <K extends keyof PipelineRunPayload>(
    key: K,
    value: PipelineRunPayload[K]
  ) => {
    onChangeConfig((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <aside className="flex flex-col gap-6 overflow-y-auto rounded-2xl border border-line bg-panel p-5 shadow-sm">
      {/* 1. Video Source */}
      <div>
        <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-accent">
          <Video className="h-3.5 w-3.5" />
          <span>1. Video Source</span>
        </div>
        <div className="mt-3">
          <label className="text-xs font-medium text-dim">Select CCTV Recording</label>
          <div className="relative mt-1.5">
            <select
              value={config.video_path}
              onChange={(e) => updateField("video_path", e.target.value)}
              className="w-full appearance-none rounded-xl border border-line bg-lane px-3.5 py-2.5 pr-9 text-xs font-medium text-text transition focus:border-accent focus:outline-none"
            >
              {videos.length === 0 ? (
                <option value="">Loading videos...</option>
              ) : (
                videos.map((v) => (
                  <option key={v.path} value={v.path}>
                    {v.name} ({v.size_mb} MB)
                  </option>
                ))
              )}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-dim" />
          </div>
        </div>
      </div>

      <hr className="border-line" />

      {/* 2. L2 Detector & Tracker */}
      <div>
        <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-accent">
          <Cpu className="h-3.5 w-3.5" />
          <span>2. L2 — Detection & Tracking</span>
        </div>
        <div className="mt-3 space-y-3">
          <div>
            <label className="text-xs font-medium text-dim">YOLO Detector Model</label>
            <div className="relative mt-1.5">
              <select
                value={config.detector}
                onChange={(e) => updateField("detector", e.target.value)}
                className="w-full appearance-none rounded-xl border border-line bg-lane px-3.5 py-2 text-xs text-text transition focus:border-accent focus:outline-none"
              >
                {detectors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-dim" />
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-dim">Spatial Multi-Object Tracker</label>
            <div className="relative mt-1.5">
              <select
                value={config.tracker}
                onChange={(e) => updateField("tracker", e.target.value)}
                className="w-full appearance-none rounded-xl border border-line bg-lane px-3.5 py-2 text-xs text-text transition focus:border-accent focus:outline-none"
              >
                <option value="bytetrack">ByteTrack (Fast, Realtime Default)</option>
                <option value="botsort">BoT-SORT (Re-ID Camera Motion / Swaps)</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-dim" />
            </div>
          </div>
        </div>
      </div>

      <hr className="border-line" />

      {/* 3. L3 VLM (LM Studio) */}
      <div>
        <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-accent">
          <Sparkles className="h-3.5 w-3.5" />
          <span>3. L3 — Vision-Language Model</span>
        </div>
        <div className="mt-3 space-y-3">
          <div>
            <label className="text-xs font-medium text-dim">VLM Model (LM Studio)</label>
            <div className="relative mt-1.5">
              <select
                value={config.vlm_model}
                onChange={(e) => updateField("vlm_model", e.target.value)}
                className="w-full appearance-none rounded-xl border border-line bg-lane px-3.5 py-2 text-xs text-text transition focus:border-accent focus:outline-none"
              >
                {vlmModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-dim" />
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-dim">LM Studio Endpoint URL</label>
            <input
              type="text"
              value={config.lm_studio_url}
              onChange={(e) => updateField("lm_studio_url", e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-line bg-lane px-3.5 py-2 font-mono text-xs text-text transition focus:border-accent focus:outline-none"
            />
          </div>
        </div>
      </div>

      <hr className="border-line" />

      {/* 4. L1 Motion Thresholds */}
      <div>
        <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-accent">
          <Sliders className="h-3.5 w-3.5" />
          <span>4. L1 — Motion Thresholds</span>
        </div>
        <div className="mt-3 space-y-3.5">
          <div>
            <div className="flex justify-between text-xs font-medium">
              <span className="text-dim">Frame skip (sampling)</span>
              <span className="font-mono text-accent">{config.frame_skip}</span>
            </div>
            <input
              type="range"
              min={1}
              max={8}
              step={1}
              value={config.frame_skip}
              onChange={(e) => updateField("frame_skip", parseInt(e.target.value))}
              className="mt-2 h-1.5 w-full accent-accent"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs font-medium">
              <span className="text-dim">Event Open Threshold</span>
              <span className="font-mono text-accent">{(config.event_open_th ?? 0.015).toFixed(3)}</span>
            </div>
            <input
              type="range"
              min={0.001}
              max={0.08}
              step={0.001}
              value={config.event_open_th ?? 0.015}
              onChange={(e) => updateField("event_open_th", parseFloat(e.target.value))}
              className="mt-2 h-1.5 w-full accent-accent"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs font-medium">
              <span className="text-dim">Event Close Threshold</span>
              <span className="font-mono text-accent">{(config.event_close_th ?? 0.006).toFixed(3)}</span>
            </div>
            <input
              type="range"
              min={0.001}
              max={0.04}
              step={0.001}
              value={config.event_close_th ?? 0.006}
              onChange={(e) => updateField("event_close_th", parseFloat(e.target.value))}
              className="mt-2 h-1.5 w-full accent-accent"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs font-medium">
              <span className="text-dim">Detection Confidence</span>
              <span className="font-mono text-accent">{(config.conf_threshold ?? 0.25).toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.1}
              max={0.9}
              step={0.05}
              value={config.conf_threshold ?? 0.25}
              onChange={(e) => updateField("conf_threshold", parseFloat(e.target.value))}
              className="mt-2 h-1.5 w-full accent-accent"
            />
          </div>
        </div>
      </div>

      <hr className="border-line" />

      {/* 5. L4 Multimodal Fusion Weights */}
      <div>
        <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-accent">
          <Layers className="h-3.5 w-3.5" />
          <span>5. L4 — Fusion Weights</span>
        </div>
        <div className="mt-3 space-y-3.5">
          <div>
            <div className="flex justify-between text-xs font-medium">
              <span className="text-dim">Motion Weight</span>
              <span className="font-mono text-accent">{(config.w_motion ?? 0.15).toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={config.w_motion ?? 0.15}
              onChange={(e) => updateField("w_motion", parseFloat(e.target.value))}
              className="mt-2 h-1.5 w-full accent-accent"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs font-medium">
              <span className="text-dim">Detection Weight</span>
              <span className="font-mono text-accent">{(config.w_detection ?? 0.35).toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={config.w_detection ?? 0.35}
              onChange={(e) => updateField("w_detection", parseFloat(e.target.value))}
              className="mt-2 h-1.5 w-full accent-accent"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs font-medium">
              <span className="text-dim">VLM Weight</span>
              <span className="font-mono text-accent">{(config.w_vlm ?? 0.35).toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={config.w_vlm ?? 0.35}
              onChange={(e) => updateField("w_vlm", parseFloat(e.target.value))}
              className="mt-2 h-1.5 w-full accent-accent"
            />
          </div>
        </div>
      </div>

      <hr className="border-line" />

      {/* 6. Advanced Pipeline Options */}
      <div>
        <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-accent">
          <Settings2 className="h-3.5 w-3.5" />
          <span>6. Advanced Options</span>
        </div>
        <div className="mt-3 space-y-2.5">
          <label className="flex items-center gap-2.5 text-xs text-text cursor-pointer">
            <input
              type="checkbox"
              checked={config.lavad_mode}
              onChange={(e) => updateField("lavad_mode", e.target.checked)}
              className="h-4 w-4 rounded border-line accent-accent"
            />
            <span>L3 LAVAD mode <span className="text-[10px] text-dim">(CVPR 2024)</span></span>
          </label>

          <label className="flex items-center gap-2.5 text-xs text-text cursor-pointer">
            <input
              type="checkbox"
              checked={config.enable_pose}
              onChange={(e) => updateField("enable_pose", e.target.checked)}
              className="h-4 w-4 rounded border-line accent-accent"
            />
            <span>L2b Head Pose Analysis</span>
          </label>
        </div>
      </div>

      <hr className="border-line" />

      {/* Action Buttons */}
      <div className="mt-1 space-y-2.5">
        <button
          onClick={onRun}
          disabled={isRunning || !config.video_path}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-semibold text-bg shadow-md transition hover:opacity-90 disabled:opacity-50"
        >
          {isRunning ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Running Pipeline...</span>
            </>
          ) : (
            <>
              <Play className="h-4 w-4 fill-current" />
              <span>Run Pipeline</span>
            </>
          )}
        </button>

        <button
          onClick={onGenerateHeatmap}
          disabled={isRunning || isGeneratingHeatmap || !config.video_path}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-lane px-3.5 py-2.5 text-xs font-medium text-text transition hover:border-accent disabled:opacity-50"
        >
          {isGeneratingHeatmap ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
              <span>Generating Heatmap...</span>
            </>
          ) : (
            <>
              <Flame className="h-3.5 w-3.5 text-accent" />
              <span>Generate Motion Heatmap</span>
            </>
          )}
        </button>
      </div>
    </aside>
  );
}
