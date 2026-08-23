"use client";

import React, { useState, useEffect } from "react";
import {
  X,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Loader2,
  RotateCcw,
  Cpu,
} from "lucide-react";
import { runSystemDiagnostics, type DiagResponse } from "@/lib/api";

interface DiagnosticsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function DiagnosticsModal({ isOpen, onClose }: DiagnosticsModalProps) {
  const [data, setData] = useState<DiagResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchDiag = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await runSystemDiagnostics();
      setData(res);
    } catch (err: any) {
      setError(err.message || "Failed to run diagnostics");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && !data) {
      fetchDiag();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-md">
      <div className="relative w-full max-w-2xl rounded-2xl border border-line bg-panel p-6 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line pb-4">
          <div>
            <h2 className="text-lg font-bold text-text flex items-center gap-2">
              <Cpu className="h-5 w-5 text-accent" />
              <span>System & Pipeline Diagnostics</span>
            </h2>
            <p className="mt-0.5 text-xs text-dim">
              Automated 10-point health check across CUDA GPU, PyTorch, YOLO weights, and LM Studio.
            </p>
          </div>

          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-lane text-dim hover:text-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Action button */}
        <div className="mt-4 flex items-center justify-between">
          <span className="font-mono text-xs text-dim">
            {data ? `${data.passed}/${data.total} passed · ${data.failed} failed` : "Checking components..."}
          </span>
          <button
            onClick={fetchDiag}
            disabled={isLoading}
            className="flex items-center gap-1.5 rounded-lg border border-line bg-lane px-3 py-1.5 text-xs font-semibold text-text transition hover:border-accent disabled:opacity-50"
          >
            {isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
            <span>Re-run Diagnostics</span>
          </button>
        </div>

        {error && <p className="mt-3 text-xs text-alert">{error}</p>}

        {/* Test Cards List */}
        <div className="mt-4 space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
          {isLoading && !data ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-dim text-xs">
              <Loader2 className="h-6 w-6 animate-spin text-accent" />
              <span>Running system tests...</span>
            </div>
          ) : (
            data?.tests.map((t, idx) => {
              const isPass = t.status === "pass";
              const isWarn = t.status === "warn";
              return (
                <div
                  key={idx}
                  className={`rounded-xl border p-3 transition ${
                    isPass
                      ? "border-calm/30 bg-calm/5"
                      : isWarn
                      ? "border-warn/30 bg-warn/5"
                      : "border-alert/30 bg-alert/5"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-text flex items-center gap-2">
                      <span>{t.icon}</span>
                      <span>{t.name}</span>
                    </span>

                    <span
                      className={`font-mono text-[10px] font-bold uppercase tracking-wider rounded px-2 py-0.5 ${
                        isPass
                          ? "bg-calm/15 text-calm"
                          : isWarn
                          ? "bg-warn/15 text-warn"
                          : "bg-alert/15 text-alert"
                      }`}
                    >
                      {isPass ? "✓ PASS" : isWarn ? "⚠ WARN" : "✗ FAIL"}
                    </span>
                  </div>

                  <p className="mt-1 text-xs text-dim">{t.detail}</p>
                  {t.extra && (
                    <p className="mt-1 font-mono text-[10px] text-accent truncate">{t.extra}</p>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
