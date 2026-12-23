import { filmClock } from "../../../../src/team/film-facts";

// Timestamps name the visible second. Duration estimates may round.
export function replayClock(seconds: number) {
  return filmClock(Math.floor(seconds + 1e-7));
}

export function stamp(t: number, digits: number) {
  const ms = Math.floor(t * 1000 + 1e-5) % 1000;
  return (
    replayClock(t) +
    (digits ? `.${String(ms).padStart(3, "0").slice(0, digits)}` : "")
  );
}

// After subtracting a segment start the decoder can truncate a boundary
// such as 37.4 - 35 to the preceding picture. Nudge only actual boundaries,
// and never the displayed clock or the end of a playback grant.
export function decoderOffset(offset: number, duration: number) {
  if (offset === 0) return 0;
  const onBoundary = (rate: number) =>
    Math.abs(Math.round(offset * rate) / rate - offset) < 1e-10;
  if (!onBoundary(1e6) && !onBoundary(30)) return offset;
  const inside = offset + 0.5e-6;
  return inside < duration ? inside : offset;
}

// Media clocks can round a fractional second to the nearest microsecond.
// Allow the half-step rounding error but never an adjacent clock tick.
export function sameExposure(a: number, b: number) {
  return (
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    Math.abs(a - b) <=
      0.5e-6 + Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b))
  );
}

/** The times of a moment's frames, as exact as it takes to tell them apart. */
export function stamps(times: readonly number[]): string[] {
  const digits = times.every(Number.isInteger)
    ? 0
    : ([1, 2, 3].find(
        (n) => new Set(times.map((t) => stamp(t, n))).size === times.length,
      ) ?? 3);
  return times.map((t) => stamp(t, digits));
}
