/** Video observations are milliseconds. Avoid making a short touch look like zero. */
export function sampleTime(ms: number) {
  if (ms > 0 && ms < 100) return "<0.1 s";
  if (ms < 59950) return `${Number((ms / 1000).toFixed(1))} s`;
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
