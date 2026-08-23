"use client";

import React, { useState, useEffect } from "react";
import {
  Activity,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Play,
  RotateCcw,
  Server,
  Globe,
  Terminal,
  Copy,
  Check,
  Loader2,
  ExternalLink,
  Code2,
} from "lucide-react";
import Link from "next/link";
import { API_BASE } from "@/lib/api";

interface EndpointTest {
  id: string;
  name: string;
  method: "GET" | "POST";
  path: string;
  description: string;
  body?: any;
}

const ENDPOINTS: EndpointTest[] = [
  {
    id: "videos",
    name: "Discover Videos",
    method: "GET",
    path: "/api/videos",
    description: "Scans project root for .mkv, .mp4 CCTV video files",
  },
  {
    id: "models",
    name: "Model Registry",
    method: "GET",
    path: "/api/models",
    description: "Returns supported YOLO detectors and VLM model options",
  },
  {
    id: "vlm_status",
    name: "LM Studio VLM Status",
    method: "GET",
    path: "/api/vlm_status?url=http://localhost:1235/v1",
    description: "Checks if LM Studio is running and has a vision model loaded",
  },
  {
    id: "saved_runs",
    name: "Saved Past Runs",
    method: "GET",
    path: "/api/saved-runs",
    description: "Reads all output JSON files from outputs/ directory",
  },
  {
    id: "system_test",
    name: "System Diagnostics",
    method: "GET",
    path: "/api/system_test",
    description: "Runs 10-point health check across CUDA, PyTorch, YOLO weights, etc.",
  },
  {
    id: "sessions",
    name: "List Sessions",
    method: "GET",
    path: "/api/sessions",
    description: "Lists all processed sessions from SQLite database",
  },
  {
    id: "heatmap",
    name: "Generate Heatmap",
    method: "GET",
    path: "/api/heatmap/turn_tmp.mp4",
    description: "Tests optical flow heatmap generation for video",
  },
];

export default function DevApiPage() {
  const [baseUrl, setBaseUrl] = useState(API_BASE);
  const [pingStatus, setPingStatus] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const [pingLatency, setPingLatency] = useState<number | null>(null);
  const [pingDetail, setPingDetail] = useState<string>("");

  const [activeTestId, setActiveTestId] = useState<string>("videos");
  const [testStatus, setTestStatus] = useState<Record<string, "idle" | "loading" | "ok" | "error">>({});
  const [testResponses, setTestResponses] = useState<Record<string, any>>({});
  const [testLatencies, setTestLatencies] = useState<Record<string, number>>({});
  const [copied, setCopied] = useState(false);

  // Ping Backend on mount
  const handlePing = async (targetUrl = baseUrl) => {
    setPingStatus("loading");
    const t0 = performance.now();
    try {
      const res = await fetch(`${targetUrl}/api/health`, { cache: "no-store" });
      const latency = Math.round(performance.now() - t0);
      setPingLatency(latency);
      if (res.ok) {
        setPingStatus("ok");
        setPingDetail(`Connected successfully (HTTP ${res.status}, ${latency}ms)`);
      } else {
        setPingStatus("error");
        setPingDetail(`Server responded with HTTP ${res.status}`);
      }
    } catch (err: any) {
      setPingStatus("error");
      setPingLatency(null);
      setPingDetail(`Cannot reach ${targetUrl}. Ensure backend is running: python run_server.py`);
    }
  };

  useEffect(() => {
    handlePing();
  }, []);

  const runSingleTest = async (test: EndpointTest) => {
    setTestStatus((prev) => ({ ...prev, [test.id]: "loading" }));
    const t0 = performance.now();
    try {
      const url = `${baseUrl}${test.path}`;
      const res = await fetch(url, {
        method: test.method,
        headers: test.method === "POST" ? { "Content-Type": "application/json" } : undefined,
        body: test.body ? JSON.stringify(test.body) : undefined,
        cache: "no-store",
      });
      const latency = Math.round(performance.now() - t0);
      const data = await res.json().catch(() => ({ status_text: res.statusText }));
      setTestLatencies((prev) => ({ ...prev, [test.id]: latency }));
      setTestResponses((prev) => ({
        ...prev,
        [test.id]: {
          status: res.status,
          ok: res.ok,
          headers: Object.fromEntries(res.headers.entries()),
          data,
        },
      }));
      setTestStatus((prev) => ({ ...prev, [test.id]: res.ok ? "ok" : "error" }));
    } catch (err: any) {
      const latency = Math.round(performance.now() - t0);
      setTestLatencies((prev) => ({ ...prev, [test.id]: latency }));
      setTestResponses((prev) => ({
        ...prev,
        [test.id]: {
          error: err.message,
          hint: "Check if backend python app.py is running on port 8000 and CORS is enabled.",
        },
      }));
      setTestStatus((prev) => ({ ...prev, [test.id]: "error" }));
    }
  };

  const runAllTests = async () => {
    for (const test of ENDPOINTS) {
      await runSingleTest(test);
    }
  };

  const currentTest = ENDPOINTS.find((t) => t.id === activeTestId) || ENDPOINTS[0];
  const currentResponse = testResponses[currentTest.id];

  const handleCopy = () => {
    if (!currentResponse) return;
    navigator.clipboard.writeText(JSON.stringify(currentResponse, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-text flex items-center gap-2">
              <Terminal className="h-5 w-5 text-accent" />
              <span>Backend & API Diagnostics Workbench</span>
            </h1>
            <span className="rounded-md border border-accent/30 bg-accent-soft/30 px-2 py-0.5 font-mono text-[10px] font-bold text-accent">
              Live Dev Tool
            </span>
          </div>
          <p className="mt-1 text-xs text-dim">
            Test live connectivity and responses from the FastAPI ML Backend & endpoints.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Link
            href="/dashboard"
            className="flex items-center gap-1.5 rounded-xl border border-line bg-panel px-3.5 py-2 text-xs font-semibold text-text transition hover:border-accent"
          >
            <span>Back to Dashboard</span>
          </Link>

          <a
            href="http://localhost:8000/docs"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-bg shadow-sm transition hover:opacity-90"
          >
            <span>Open Swagger Docs</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Connection Bar */}
      <div className="mt-6 rounded-2xl border border-line bg-panel p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-1 min-w-[300px] items-center gap-3">
            <Server className="h-5 w-5 text-accent flex-shrink-0" />
            <div className="flex-1">
              <label className="text-xs font-medium text-dim">Backend Base URL</label>
              <div className="mt-1 flex items-center gap-2">
                <input
                  type="text"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  className="w-full max-w-md rounded-xl border border-line bg-lane px-3.5 py-2 font-mono text-xs text-text focus:border-accent focus:outline-none"
                />
                <button
                  onClick={() => handlePing(baseUrl)}
                  disabled={pingStatus === "loading"}
                  className="flex items-center gap-1.5 rounded-xl border border-line bg-panel px-3.5 py-2 text-xs font-semibold text-text transition hover:border-accent disabled:opacity-50"
                >
                  {pingStatus === "loading" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  <span>Ping Server</span>
                </button>
              </div>
            </div>
          </div>

          {/* Connection Pill */}
          <div className="flex items-center gap-3 rounded-xl border border-line bg-lane px-4 py-3">
            <span
              className={`h-3 w-3 rounded-full ${
                pingStatus === "ok"
                  ? "bg-calm shadow-[0_0_10px_rgba(63,122,82,0.8)]"
                  : pingStatus === "error"
                  ? "bg-alert shadow-[0_0_10px_rgba(173,68,51,0.8)]"
                  : "bg-dim animate-pulse"
              }`}
            />
            <div>
              <div className="flex items-center gap-2 font-mono text-xs font-bold text-text">
                {pingStatus === "ok" ? (
                  <span className="text-calm">BACKEND ONLINE</span>
                ) : pingStatus === "error" ? (
                  <span className="text-alert">BACKEND OFFLINE</span>
                ) : (
                  <span className="text-dim">CHECKING...</span>
                )}
                {pingLatency !== null && <span className="text-dim">({pingLatency}ms)</span>}
              </div>
              <p className="text-[11px] text-dim">{pingDetail || "Verifying API endpoints..."}</p>
            </div>
          </div>
        </div>
      </div>

      {/* 2-Column Tester Workbench */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[340px_1fr]">
        {/* LEFT: Endpoints List */}
        <div className="flex flex-col rounded-2xl border border-line bg-panel p-5 shadow-sm">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-accent">
              API Endpoints ({ENDPOINTS.length})
            </span>
            <button
              onClick={runAllTests}
              className="flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-bg transition hover:opacity-90"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>Test All</span>
            </button>
          </div>

          <div className="mt-3 space-y-2">
            {ENDPOINTS.map((t) => {
              const status = testStatus[t.id] || "idle";
              const isSelected = activeTestId === t.id;
              const latency = testLatencies[t.id];

              return (
                <div
                  key={t.id}
                  onClick={() => setActiveTestId(t.id)}
                  className={`cursor-pointer rounded-xl border p-3 transition ${
                    isSelected
                      ? "border-accent bg-accent/10 shadow-sm"
                      : "border-line bg-lane hover:border-accent/60"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-panel border border-line px-1.5 py-0.5 font-mono text-[10px] font-bold text-accent">
                        {t.method}
                      </span>
                      <span className="font-semibold text-xs text-text">{t.name}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      {latency !== undefined && (
                        <span className="font-mono text-[10px] text-dim">{latency}ms</span>
                      )}
                      {status === "loading" && <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />}
                      {status === "ok" && <CheckCircle2 className="h-3.5 w-3.5 text-calm" />}
                      {status === "error" && <XCircle className="h-3.5 w-3.5 text-alert" />}
                    </div>
                  </div>

                  <p className="mt-1 font-mono text-[11px] text-dim truncate">{t.path}</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT: Live Request & Response Viewer */}
        <div className="flex flex-col rounded-2xl border border-line bg-panel p-5 shadow-sm">
          {/* Header of selected test */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="rounded bg-accent/20 border border-accent/30 px-2 py-0.5 font-mono text-xs font-bold text-accent">
                  {currentTest.method}
                </span>
                <span className="font-mono text-xs font-semibold text-text">{currentTest.path}</span>
              </div>
              <p className="mt-1 text-xs text-dim">{currentTest.description}</p>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => runSingleTest(currentTest)}
                disabled={testStatus[currentTest.id] === "loading"}
                className="flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-bg shadow-sm transition hover:opacity-90 disabled:opacity-50"
              >
                {testStatus[currentTest.id] === "loading" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                <span>Execute Call</span>
              </button>

              {currentResponse && (
                <button
                  onClick={handleCopy}
                  className="flex items-center gap-1.5 rounded-xl border border-line bg-lane px-3 py-2 text-xs font-medium text-text transition hover:border-accent"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-calm" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copied ? "Copied" : "Copy JSON"}</span>
                </button>
              )}
            </div>
          </div>

          {/* Response payload viewer */}
          <div className="mt-4 flex-1">
            <div className="flex items-center justify-between text-xs font-medium text-dim mb-2">
              <span>Response Payload</span>
              {testLatencies[currentTest.id] !== undefined && (
                <span className="font-mono">
                  Latency: {testLatencies[currentTest.id]}ms
                </span>
              )}
            </div>

            <div className="h-[450px] overflow-auto rounded-xl border border-line bg-black p-4 font-mono text-xs text-green-400">
              {testStatus[currentTest.id] === "loading" ? (
                <div className="flex h-full items-center justify-center gap-2 text-dim">
                  <Loader2 className="h-5 w-5 animate-spin text-accent" />
                  <span>Executing HTTP request...</span>
                </div>
              ) : currentResponse ? (
                <pre>{JSON.stringify(currentResponse, null, 2)}</pre>
              ) : (
                <div className="flex h-full flex-col items-center justify-center text-center text-dim">
                  <Code2 className="h-8 w-8 text-dim/40 mb-2" />
                  <span>Click &quot;Execute Call&quot; to test this endpoint.</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
