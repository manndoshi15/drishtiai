import { useCallback, useEffect, useRef, useState } from 'react';
import { fmtTimecode } from '../lib/format';

// video-native pixel space that seat bboxes are defined in (1280x720, the
// same 16:9 as the aspect-video container, so a single uniform scale works)
const NATIVE_W = 1280;
const EPS_S = 0.25; // seek/timeupdate tolerance, avoids reseek feedback loops
const STEP_S = 5;

export default function VideoPane({
  room,
  currentTime,
  selectedEventId,
  activeCameraId,
  onSeek,
  onSelectEvent,
  onSetActiveCamera,
}) {
  const camera = room.cameras.find((c) => c.camera_id === activeCameraId) || room.cameras[0];
  const videoRef = useRef(null);
  const containerRef = useRef(null);
  const [hasClip, setHasClip] = useState(true);
  const [displayW, setDisplayW] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const selectedEvent = room.events.find((e) => e.event_id === selectedEventId) || null;
  const showRoi =
    !!selectedEvent &&
    selectedEvent.visible_in.includes(camera.camera_id) &&
    currentTime >= selectedEvent.start_s &&
    currentTime <= selectedEvent.end_s;

  // video_path never resolves against real files in this fixture; each
  // camera switch gets a fresh chance in case that changes later.
  useEffect(() => setHasClip(true), [camera.camera_id]);

  // currentTime (room time) -> this camera's native time is + time_offset_s
  // (camera.time_offset_s is defined as "subtract to convert this camera's
  // time -> room time", so the inverse is addition). This is what makes
  // switching cameras preserve position instead of resetting to zero.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hasClip) return;
    const target = currentTime + camera.time_offset_s;
    if (Math.abs(video.currentTime - target) > EPS_S) {
      video.currentTime = target;
    }
  }, [currentTime, camera, hasClip]);

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    onSeek(video.currentTime - camera.time_offset_s);
  };

  // Placeholder ticking so J/K/L still mean something before real clips
  // exist. Reads currentTime/onSeek through refs so the interval itself
  // stays stable instead of restarting every 250ms.
  const currentTimeRef = useRef(currentTime);
  useEffect(() => {
    currentTimeRef.current = currentTime;
  }, [currentTime]);
  const onSeekRef = useRef(onSeek);
  useEffect(() => {
    onSeekRef.current = onSeek;
  }, [onSeek]);

  useEffect(() => {
    if (hasClip || !isPlaying) return undefined;
    const id = setInterval(() => {
      onSeekRef.current(currentTimeRef.current + 0.25);
    }, 250);
    return () => clearInterval(id);
  }, [hasClip, isPlaying]);

  const togglePlay = useCallback(() => {
    if (hasClip && videoRef.current) {
      if (videoRef.current.paused) videoRef.current.play();
      else videoRef.current.pause();
    } else {
      setIsPlaying((p) => !p);
    }
  }, [hasClip]);

  const stepEvent = useCallback(
    (dir) => {
      const sorted = [...room.events].sort((a, b) => a.start_s - b.start_s);
      if (!sorted.length) return;
      const idx = sorted.findIndex((e) => e.event_id === selectedEventId);
      const next = idx === -1 ? (dir > 0 ? sorted[0] : sorted[sorted.length - 1]) : sorted[(idx + dir + sorted.length) % sorted.length];
      onSelectEvent(next.event_id);
      onSeek(next.start_s);
    },
    [room.events, selectedEventId, onSelectEvent, onSeek],
  );

  useEffect(() => {
    const handleKey = (ev) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (ev.key === 'j' || ev.key === 'J') onSeekRef.current(currentTimeRef.current - STEP_S);
      else if (ev.key === 'l' || ev.key === 'L') onSeekRef.current(currentTimeRef.current + STEP_S);
      else if (ev.key === 'k' || ev.key === 'K') {
        ev.preventDefault();
        togglePlay();
      } else if (ev.key === 'ArrowLeft') stepEvent(-1);
      else if (ev.key === 'ArrowRight') stepEvent(1);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [togglePlay, stepEvent]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    // Seed synchronously (see LaneTimeline) so the ROI overlay can scale
    // correctly before the first ResizeObserver callback lands.
    setDisplayW(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => setDisplayW(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = displayW / NATIVE_W;

  return (
    <div className="relative border-b border-line">
      <div ref={containerRef} className="relative w-full aspect-video bg-panel overflow-hidden">
        {hasClip && (
          <video
            ref={videoRef}
            key={camera.camera_id}
            src={camera.video_path}
            className="w-full h-full object-contain"
            controls
            onTimeUpdate={handleTimeUpdate}
            onError={() => setHasClip(false)}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
          />
        )}

        {!hasClip && (
          <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-dim">
            <p className="text-xs">Clip pending</p>
            <p className="font-mono text-text text-sm">
              {selectedEvent ? `seat ${selectedEvent.seat_id} at ` : ''}
              {fmtTimecode(currentTime)}
            </p>
            <button
              className="mt-2 text-xs border border-line rounded px-2 py-1 hover:border-accent transition"
              onClick={togglePlay}
            >
              {isPlaying ? 'Pause' : 'Play'}
            </button>
          </div>
        )}

        {showRoi &&
          selectedEvent.objects.map((o, i) => (
            <div
              key={i}
              className="absolute border border-accent transition"
              style={{
                left: o.bbox[0] * scale,
                top: o.bbox[1] * scale,
                width: o.bbox[2] * scale,
                height: o.bbox[3] * scale,
              }}
            >
              <span className="absolute -top-5 left-0 text-[10px] font-mono bg-bg/80 text-accent px-1 whitespace-nowrap">
                {o.label} {(o.conf * 100).toFixed(0)}%
              </span>
            </div>
          ))}

        {room.cameras.length > 1 && (
          <div className="absolute top-2 right-2 flex gap-1 bg-bg/80 border border-line rounded p-1">
            {room.cameras.map((c) => (
              <button
                key={c.camera_id}
                className={`px-2 py-1 text-xs font-mono rounded transition ${
                  c.camera_id === activeCameraId ? 'bg-line text-text' : 'text-dim hover:text-text'
                }`}
                onClick={() => onSetActiveCamera(c.camera_id)}
              >
                {c.label}
                {!c.is_primary && (
                  <span className="ml-1 text-dim">{(c.sync_confidence * 100).toFixed(0)}%</span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
