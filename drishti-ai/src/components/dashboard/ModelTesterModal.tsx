"use client";

import React, { useState } from "react";
import {
  X,
  Camera,
  Scan,
  Users,
  Smartphone,
  FileText,
  AlertTriangle,
  Loader2,
  UploadCloud,
  CheckCircle2,
} from "lucide-react";
import {
  testDetection,
  testPose,
  type DetectionTestResponse,
  type PoseTestResponse,
} from "@/lib/api";

interface ModelTesterModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function ModelTesterModal({ isOpen, onClose }: ModelTesterModalProps) {
  // Detection state
  const [detFile, setDetFile] = useState<File | null>(null);
  const [detPreview, setDetPreview] = useState<string | null>(null);
  const [detModel, setDetModel] = useState("yolov8s");
  const [detConf, setDetConf] = useState(0.25);
  const [isDetLoading, setIsDetLoading] = useState(false);
  const [detResult, setDetResult] = useState<DetectionTestResponse | null>(null);
  const [detError, setDetError] = useState<string | null>(null);

  // Pose state
  const [poseFile, setPoseFile] = useState<File | null>(null);
  const [posePreview, setPosePreview] = useState<string | null>(null);
  const [poseConf, setPoseConf] = useState(0.3);
  const [isPoseLoading, setIsPoseLoading] = useState(false);
  const [poseResult, setPoseResult] = useState<PoseTestResponse | null>(null);
  const [poseError, setPoseError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleDetFile = (file: File) => {
    setDetFile(file);
    setDetError(null);
    const reader = new FileReader();
    reader.onload = (e) => setDetPreview(e.target?.result as string);
    reader.readAsDataURL(file);
  };

  const handlePoseFile = (file: File) => {
    setPoseFile(file);
    setPoseError(null);
    const reader = new FileReader();
    reader.onload = (e) => setPosePreview(e.target?.result as string);
    reader.readAsDataURL(file);
  };

  const handleRunDet = async () => {
    if (!detFile) return;
    setIsDetLoading(true);
    setDetError(null);
    try {
      const fd = new FormData();
      fd.append("file", detFile);
      fd.append("detector", detModel);
      fd.append("conf", String(detConf));
      const res = await testDetection(fd);
      setDetResult(res);
    } catch (err: any) {
      setDetError(err.message || "Detection test failed");
    } finally {
      setIsDetLoading(false);
    }
  };

  const handleRunPose = async () => {
    if (!poseFile) return;
    setIsPoseLoading(true);
    setPoseError(null);
    try {
      const fd = new FormData();
      fd.append("file", poseFile);
      fd.append("conf", String(poseConf));
      const res = await testPose(fd);
      setPoseResult(res);
    } catch (err: any) {
      setPoseError(err.message || "Pose test failed");
    } finally {
      setIsPoseLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-md">
      <div className="relative w-full max-w-5xl rounded-2xl border border-line bg-panel p-6 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line pb-4">
          <div>
            <h2 className="text-lg font-bold text-text flex items-center gap-2">
              <span>🔬 Model Diagnostics & Testing Lab</span>
            </h2>
            <p className="mt-0.5 text-xs text-dim">
              Upload any screenshot to test YOLO object detection boxes or YOLO11n pose skeleton angles.
            </p>
          </div>

          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-lane text-dim hover:text-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 2-Column Test Benches */}
        <div className="mt-5 grid grid-cols-1 gap-6 md:grid-cols-2">
          {/* LEFT: YOLO Detection Test */}
          <div className="flex flex-col rounded-xl border border-line bg-lane/50 p-4">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-xs text-text flex items-center gap-1.5">
                <Scan className="h-3.5 w-3.5 text-accent" />
                <span>1. YOLO Object Detection</span>
              </span>
              <span className="font-mono text-[10px] text-dim">Phones · Chits · Persons</span>
            </div>

            {/* Config options */}
            <div className="mt-3 flex items-center gap-2 text-xs">
              <select
                value={detModel}
                onChange={(e) => setDetModel(e.target.value)}
                className="flex-1 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-text focus:outline-none focus:border-accent"
              >
                <option value="yolov8s">YOLOv8s ✓ (Recommended)</option>
                <option value="yolov8n">YOLOv8n (Fast)</option>
                <option value="yolo11n">YOLO11n</option>
                <option value="yoloe-26s-seg">YOLOE-26s (Open-vocab)</option>
              </select>

              <div className="flex items-center gap-1">
                <span className="text-[10px] text-dim">Conf:</span>
                <input
                  type="number"
                  min={0.05}
                  max={0.9}
                  step={0.05}
                  value={detConf}
                  onChange={(e) => setDetConf(parseFloat(e.target.value))}
                  className="w-14 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-xs text-text focus:outline-none focus:border-accent"
                />
              </div>
            </div>

            {/* Dropzone */}
            <label className="mt-3 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-panel/60 p-4 text-center cursor-pointer transition hover:border-accent">
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && handleDetFile(e.target.files[0])}
              />
              {detPreview ? (
                <img
                  src={detPreview}
                  alt="Detection preview"
                  className="max-h-36 rounded-lg object-contain"
                />
              ) : (
                <div className="py-2">
                  <UploadCloud className="mx-auto h-7 w-7 text-accent" />
                  <span className="mt-1 block text-xs font-medium text-text">
                    Drop or click to upload CCTV frame
                  </span>
                  <span className="text-[10px] text-dim">JPG, PNG, WEBP</span>
                </div>
              )}
            </label>

            {/* Run Button */}
            <button
              onClick={handleRunDet}
              disabled={!detFile || isDetLoading}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-bg shadow-sm transition hover:opacity-90 disabled:opacity-50"
            >
              {isDetLoading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Analyzing with YOLO...</span>
                </>
              ) : (
                <>
                  <Scan className="h-3.5 w-3.5" />
                  <span>Run Detection Test</span>
                </>
              )}
            </button>

            {detError && <p className="mt-2 text-xs text-alert">{detError}</p>}

            {/* Result Display */}
            {detResult && (
              <div className="mt-4 space-y-3">
                <div className="overflow-hidden rounded-xl border border-line bg-black">
                  <img
                    src={`data:image/jpeg;base64,${detResult.image_b64}`}
                    alt="Detection Result"
                    className="w-full object-contain"
                  />
                </div>

                {/* Stat pills */}
                <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
                  <span className="rounded-md border border-alert/30 bg-alert/15 px-2 py-0.5 font-bold text-alert">
                    📱 {detResult.phones?.length || 0} phone(s)
                  </span>
                  <span className="rounded-md border border-warn/30 bg-warn/15 px-2 py-0.5 font-bold text-warn">
                    📄 {detResult.chits?.length || 0} chit/book(s)
                  </span>
                  <span className="rounded-md border border-calm/30 bg-calm/15 px-2 py-0.5 font-bold text-calm">
                    👤 {detResult.persons?.length || 0} person(s)
                  </span>
                  <span className="rounded-md border border-line bg-panel px-2 py-0.5 text-dim">
                    📦 {detResult.total} total
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT: YOLO11n-Pose Skeleton Test */}
          <div className="flex flex-col rounded-xl border border-line bg-lane/50 p-4">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-xs text-text flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-accent" />
                <span>2. YOLO11n-Pose Skeleton</span>
              </span>
              <span className="font-mono text-[10px] text-dim">17 COCO Keypoints</span>
            </div>

            {/* Config options */}
            <div className="mt-3 flex items-center justify-between text-xs">
              <span className="font-mono text-xs text-accent">yolo11n-pose.pt</span>

              <div className="flex items-center gap-1">
                <span className="text-[10px] text-dim">Conf:</span>
                <input
                  type="number"
                  min={0.1}
                  max={0.9}
                  step={0.05}
                  value={poseConf}
                  onChange={(e) => setPoseConf(parseFloat(e.target.value))}
                  className="w-14 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-xs text-text focus:outline-none focus:border-accent"
                />
              </div>
            </div>

            {/* Dropzone */}
            <label className="mt-3 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-panel/60 p-4 text-center cursor-pointer transition hover:border-accent">
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && handlePoseFile(e.target.files[0])}
              />
              {posePreview ? (
                <img
                  src={posePreview}
                  alt="Pose preview"
                  className="max-h-36 rounded-lg object-contain"
                />
              ) : (
                <div className="py-2">
                  <UploadCloud className="mx-auto h-7 w-7 text-accent" />
                  <span className="mt-1 block text-xs font-medium text-text">
                    Drop or click to upload exam hall photo
                  </span>
                  <span className="text-[10px] text-dim">Best with candidate pose visible</span>
                </div>
              )}
            </label>

            {/* Run Button */}
            <button
              onClick={handleRunPose}
              disabled={!poseFile || isPoseLoading}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-bg shadow-sm transition hover:opacity-90 disabled:opacity-50"
            >
              {isPoseLoading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Estimating Pose Skeletons...</span>
                </>
              ) : (
                <>
                  <Users className="h-3.5 w-3.5" />
                  <span>Run Pose Test</span>
                </>
              )}
            </button>

            {poseError && <p className="mt-2 text-xs text-alert">{poseError}</p>}

            {/* Result Display */}
            {poseResult && (
              <div className="mt-4 space-y-3">
                <div className="overflow-hidden rounded-xl border border-line bg-black">
                  <img
                    src={`data:image/jpeg;base64,${poseResult.image_b64}`}
                    alt="Pose Result"
                    className="w-full object-contain"
                  />
                </div>

                {/* Signals breakdown */}
                <div className="space-y-1.5 max-h-32 overflow-y-auto">
                  {poseResult.persons.map((p) => {
                    const hasAlert = p.head_down || p.looking_away;
                    return (
                      <div
                        key={p.person_id}
                        className="flex items-center justify-between rounded-lg border border-line bg-panel px-2.5 py-1.5 font-mono text-[11px]"
                      >
                        <span className={hasAlert ? "font-bold text-alert" : "text-calm"}>
                          Person #{p.person_id}
                          {p.head_down && " [HEAD DOWN]"}
                          {p.looking_away && " [LOOKING AWAY]"}
                        </span>
                        <span className="text-dim">
                          yaw: {p.yaw_deg !== null ? `${p.yaw_deg}°` : "n/a"} · pitch:{" "}
                          {p.pitch_deg !== null ? `${p.pitch_deg}°` : "n/a"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
