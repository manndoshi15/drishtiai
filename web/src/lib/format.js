// Shared number/time formatting. Kept in one place so every component
// renders counts, z-scores and timecodes the same way (spec constraint:
// toFixed(1) for z-scores, integers for counts, mm:ss for timecodes).

export function fmtTimecode(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${mm}:${String(ss).padStart(2, '0')}`;
}

// Human duration label, e.g. "1m 20s" / "45m 0s" / "12s". Distinct from
// fmtTimecode: used for durations and totals (SeverityPanel watch time,
// Shell footage total), not for a position on a timeline.
export function fmtDuration(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}

export function fmtZ(z) {
  return z.toFixed(1);
}
