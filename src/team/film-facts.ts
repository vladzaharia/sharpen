import type { Film, Review } from "./film-types";
import { viewerFirst } from "./viewer-first.ts";

/** Film imports contain whole seconds. Only the per-shift mean needs rounding. */
export function filmClock(seconds: number) {
  const duration = Math.max(0, Math.round(seconds));
  return `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, "0")}`;
}

type Span = { from: number; to: number };

/** Shifts as film: none ends after it, and none is empty. */
export const shiftFilm = (spans: readonly Span[], end: number) =>
  spans.flatMap(({ from, to }) => {
    const shift = { start: Math.max(0, from), end: Math.min(to, end) };
    return shift.end > shift.start ? [shift] : [];
  });

/** Seconds on the ice, for every place that says them. */
export const iceTime = (shifts: readonly { start: number; end: number }[]) =>
  shifts.reduce((sum, { start, end }) => sum + end - start, 0);

function chart(review: Film) {
  const match =
    /^https:\/\/skyblue-hockey\.pages\.dev\/(\d{4}-\d\d-\d\d)\/(\d{1,2})\/$/.exec(
      review.url,
    );
  const date = match?.[1];
  if (
    date &&
    match[2] === String(review.number) &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date
  )
    return review.url;
}

export function filmFacts(review: Film, myNumber?: number) {
  const zones: { label: string; percent: number }[] = [];
  const overlaps: { number: number; time: string; percent: number }[] = [];
  const ice = filmClock(review.seconds);
  if (review.role !== "skater") return { ice, zones, overlaps };

  // Unlocated time is excluded at source. Never fill the remainder as neutral.
  for (const [label, percent] of [
    ["Offensive", review.offensive],
    ["Neutral", review.neutral],
    ["Defensive", review.defensive],
  ] as const)
    if (percent !== undefined && percent >= 0 && percent <= 100)
      zones.push({ label, percent });

  // Each overlap has the player's own ice time as its denominator. Multiple
  // jerseys may be on the ice at the same time, including on opposite sides.
  const seen = new Set([review.number]);
  for (const { number, seconds } of [...review.partners].sort(
    (a, b) => b.seconds - a.seconds || a.number - b.number,
  )) {
    if (
      !Number.isInteger(number) ||
      number < 0 ||
      number > 99 ||
      seen.has(number) ||
      !Number.isInteger(seconds) ||
      seconds <= 0 ||
      seconds > review.seconds
    )
      continue;
    seen.add(number);
    const share = (100 * seconds) / review.seconds;
    overlaps.push({
      number,
      time: filmClock(seconds),
      percent: share,
    });
  }
  return {
    ice,
    zones,
    overlaps: viewerFirst(overlaps, (o) => o.number === myNumber),
    source: chart(review),
    average:
      review.shifts > 1 ? filmClock(review.seconds / review.shifts) : undefined,
    longest: review.longest > 0 ? filmClock(review.longest) : undefined,
  };
}

export function comparableFilm(a: Review, b: Review) {
  const group = (r: Review) => (r.kind === "playoff" ? "game" : r.kind);
  return (
    a.personId === b.personId && a.role === b.role && group(a) === group(b)
  );
}
