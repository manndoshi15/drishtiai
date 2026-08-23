"use client";

import React, { useState, useMemo } from "react";
import {
  Search,
  Filter,
  X,
  Clock,
  Smartphone,
  FileText,
  RotateCcw,
  MessageSquare,
  CheckCircle2,
  HelpCircle,
  AlertTriangle,
} from "lucide-react";
import { type PipelineScoredEvent } from "@/lib/api";

interface EventsPanelProps {
  events: PipelineScoredEvent[];
  selectedEventIdx: number;
  onSelectEvent: (idx: number) => void;
  videoDurationS: number;
}

export default function EventsPanel({
  events,
  selectedEventIdx,
  onSelectEvent,
  videoDurationS,
}: EventsPanelProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [riskFilter, setRiskFilter] = useState("");
  const [verdictFilter, setVerdictFilter] = useState("");
  const [minTime, setMinTime] = useState("");
  const [maxTime, setMaxTime] = useState("");

  const formatMMSS = (seconds: number) => {
    const s = Math.max(0, Math.round(seconds || 0));
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const riskColor = (risk: string) => {
    switch (risk) {
      case "HIGH":
        return "#ad4433";
      case "MEDIUM":
        return "#a06a0a";
      case "LOW":
        return "#b5730f";
      default:
        return "#3f7a52";
    }
  };

  const verdictEmoji = (v?: string) => {
    switch (v) {
      case "phone_use":
        return "📱";
      case "chit_use":
        return "📄";
      case "seat_exchange":
        return "🔄";
      case "talking":
        return "💬";
      case "false_positive":
        return "✅";
      default:
        return "❓";
    }
  };

  const filteredEventsWithIndex = useMemo(() => {
    const minTs = minTime !== "" ? parseFloat(minTime) : NaN;
    const maxTs = maxTime !== "" ? parseFloat(maxTime) : NaN;
    const query = searchQuery.trim().toLowerCase();

    return events
      .map((ev, originalIndex) => ({ ev, originalIndex }))
      .filter(({ ev }) => {
        if (riskFilter && ev.risk_level !== riskFilter) return false;
        if (verdictFilter && ev.vlm_verdict !== verdictFilter) return false;
        if (!isNaN(minTs) && ev.end_ts < minTs) return false;
        if (!isNaN(maxTs) && ev.start_ts > maxTs) return false;
        if (query) {
          const haystack = [
            ev.vlm_verdict,
            ev.vlm_explanation,
            ev.camera_id,
            ev.detector_used,
            ...(ev.detected_classes || []),
          ]
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(query)) return false;
        }
        return true;
      });
  }, [events, searchQuery, riskFilter, verdictFilter, minTime, maxTime]);

  const clearFilters = () => {
    setSearchQuery("");
    setRiskFilter("");
    setVerdictFilter("");
    setMinTime("");
    setMaxTime("");
  };

  const hasActiveFilters =
    searchQuery || riskFilter || verdictFilter || minTime !== "" || maxTime !== "";

  const totalDuration = useMemo(() => {
    if (videoDurationS > 0) return videoDurationS;
    return Math.max(...events.map((e) => e.end_ts), 1);
  }, [videoDurationS, events]);

  return (
    <aside className="flex flex-col rounded-2xl border border-line bg-panel p-5 shadow-sm">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-line pb-3">
        <span className="font-mono text-xs font-semibold uppercase tracking-wider text-accent">
          Detected Events
        </span>
        <span className="font-mono text-xs text-dim">
          {events.length > 0
            ? `${filteredEventsWithIndex.length} of ${events.length}`
            : "0 events"}
        </span>
      </div>

      {/* Filter Bar */}
      {events.length > 0 && (
        <div className="mt-3 space-y-2.5 border-b border-line pb-3">
          {/* Search Query */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-dim" />
            <input
              type="text"
              placeholder="Search explanation, objects..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-xl border border-line bg-lane pl-8.5 pr-3 py-1.5 text-xs text-text placeholder:text-dim transition focus:border-accent focus:outline-none"
            />
          </div>

          {/* Dropdown Filters */}
          <div className="grid grid-cols-2 gap-2">
            <select
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value)}
              className="rounded-lg border border-line bg-lane px-2 py-1.5 text-xs text-text transition focus:border-accent focus:outline-none"
            >
              <option value="">All Risk Levels</option>
              <option value="HIGH">🔴 HIGH</option>
              <option value="MEDIUM">🟡 MEDIUM</option>
              <option value="LOW">🟠 LOW</option>
              <option value="NONE">🟢 NONE</option>
            </select>

            <select
              value={verdictFilter}
              onChange={(e) => setVerdictFilter(e.target.value)}
              className="rounded-lg border border-line bg-lane px-2 py-1.5 text-xs text-text transition focus:border-accent focus:outline-none"
            >
              <option value="">All Verdicts</option>
              <option value="phone_use">📱 Phone Use</option>
              <option value="chit_use">📄 Chit / Paper</option>
              <option value="seat_exchange">🔄 Seat Swap</option>
              <option value="talking">💬 Talking</option>
              <option value="false_positive">✅ False Pos</option>
              <option value="unclear">❓ Unclear</option>
            </select>
          </div>

          {/* Time Range Filter */}
          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono text-[10px] text-dim">Time (s):</span>
            <input
              type="number"
              placeholder="min"
              min={0}
              value={minTime}
              onChange={(e) => setMinTime(e.target.value)}
              className="w-16 rounded-md border border-line bg-lane px-2 py-1 text-xs text-text focus:outline-none focus:border-accent"
            />
            <span className="text-dim">–</span>
            <input
              type="number"
              placeholder="max"
              min={0}
              value={maxTime}
              onChange={(e) => setMaxTime(e.target.value)}
              className="w-16 rounded-md border border-line bg-lane px-2 py-1 text-xs text-text focus:outline-none focus:border-accent"
            />
            {hasActiveFilters && (
              <button
                onClick={clearFilters}
                className="ml-auto flex items-center gap-1 rounded-md border border-line bg-lane px-2 py-1 text-[11px] text-dim hover:text-text"
              >
                <X className="h-3 w-3" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Interactive Activity Timeline */}
      {events.length > 0 && (
        <div className="mt-3 border-b border-line pb-3">
          <div className="flex items-center justify-between text-[11px] font-mono text-dim mb-1.5">
            <span>Activity Timeline</span>
            <span>{formatMMSS(totalDuration)}</span>
          </div>

          <div className="relative h-6 w-full cursor-pointer overflow-hidden rounded-lg bg-lane border border-line">
            {events.map((ev, i) => {
              const leftPct = Math.min(99.5, (ev.start_ts / totalDuration) * 100);
              const widthPct = Math.max(1, ((ev.end_ts - ev.start_ts) / totalDuration) * 100);
              const isSelected = i === selectedEventIdx;

              return (
                <div
                  key={i}
                  onClick={() => onSelectEvent(i)}
                  title={`${ev.risk_level} · ${ev.vlm_verdict} · ${ev.start_ts.toFixed(1)}s-${ev.end_ts.toFixed(1)}s`}
                  className={`absolute top-1 bottom-1 rounded transition ${
                    isSelected ? "ring-2 ring-accent z-10" : "opacity-85 hover:opacity-100"
                  }`}
                  style={{
                    left: `${leftPct}%`,
                    width: `${widthPct}%`,
                    backgroundColor: riskColor(ev.risk_level),
                  }}
                />
              );
            })}
          </div>

          <div className="mt-1 flex justify-between font-mono text-[9px] text-dim">
            <span>0:00</span>
            <span>{formatMMSS(totalDuration)}</span>
          </div>
        </div>
      )}

      {/* Events List */}
      <div className="mt-3 space-y-2.5 overflow-y-auto max-h-[500px] pr-0.5">
        {events.length === 0 ? (
          <div className="py-12 text-center text-xs text-dim">
            Run the pipeline to see detected incidents.
          </div>
        ) : filteredEventsWithIndex.length === 0 ? (
          <div className="py-8 text-center text-xs text-dim">
            No events match the current search filters.
          </div>
        ) : (
          filteredEventsWithIndex.map(({ ev, originalIndex }) => {
            const isSelected = originalIndex === selectedEventIdx;
            const scorePct = Math.round((ev.activity_score || 0) * 100);

            return (
              <div
                key={originalIndex}
                onClick={() => onSelectEvent(originalIndex)}
                className={`cursor-pointer rounded-xl border p-3 transition ${
                  isSelected
                    ? "border-accent bg-accent/10 shadow-sm"
                    : "border-line bg-lane hover:border-accent/60"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className="rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider"
                    style={{
                      borderColor: `${riskColor(ev.risk_level)}44`,
                      backgroundColor: `${riskColor(ev.risk_level)}20`,
                      color: riskColor(ev.risk_level),
                    }}
                  >
                    {ev.risk_level}
                  </span>

                  <span className="font-mono text-xs text-dim">
                    {ev.start_ts.toFixed(1)}s – {ev.end_ts.toFixed(1)}s
                  </span>
                </div>

                <div className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-text">
                  <span>{verdictEmoji(ev.vlm_verdict)}</span>
                  <span className="capitalize">{ev.vlm_verdict?.replace("_", " ")}</span>
                </div>

                {/* Class badges */}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {ev.detected_classes?.map((cls) => (
                    <span
                      key={cls}
                      className="rounded bg-panel border border-line px-1.5 py-0.5 text-[10px] text-dim"
                    >
                      {cls}
                    </span>
                  ))}
                  {ev.seat_exchange_detected && (
                    <span className="rounded bg-accent/15 border border-accent/30 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                      🔄 Seat swap
                    </span>
                  )}
                  {ev.agreement_boost !== undefined && ev.agreement_boost > 0 && (
                    <span className="rounded bg-calm/15 border border-calm/30 px-1.5 py-0.5 text-[10px] font-semibold text-calm">
                      +boost
                    </span>
                  )}
                </div>

                {/* Activity Score mini-bar */}
                <div className="mt-2.5 flex items-center gap-2">
                  <span className="font-mono text-[10px] text-dim">Score:</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${scorePct}%`,
                        backgroundColor: riskColor(ev.risk_level),
                      }}
                    />
                  </div>
                  <span className="font-mono text-[10px] font-semibold text-text">
                    {ev.activity_score?.toFixed(3)}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
