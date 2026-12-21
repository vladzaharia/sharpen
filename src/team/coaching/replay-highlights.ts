import { filmLimits } from "./film-limits";
import type { ReplayManifest } from "./replay-format";

export const highlightId = (h: Pick<ReplayHighlight, "kind" | "at">) =>
  `highlight-${h.kind}-${h.at}`;

// An annotation on a movie never changes a score, a stat or a ruling.
export const highlightNames = {
  pass: "Completed pass",
  goal: "Goal on video",
  save: "Save",
  shot: "Shot",
  block: "Shot block",
  takeaway: "Takeaway",
  deke: "Deke",
  rush: "Rush",
  contact: "Contact to review",
  recovery: "Puck recovery",
} as const;
export type HighlightKind = keyof typeof highlightNames;
export type ReplayHighlight = {
  kind: HighlightKind;
  before: number;
  at: number;
  after: number;
};
export const highlightBytes = 64 * 1024;

export function validHighlights(
  data: unknown,
  index: ReplayManifest,
  crossChecks: number = filmLimits.own,
): data is ReplayHighlight[] {
  if (
    !Number.isInteger(crossChecks) ||
    crossChecks < 0 ||
    crossChecks > filmLimits.own ||
    !Array.isArray(data) ||
    data.length > crossChecks
  )
    return false;
  let previous = -1;
  const last = new Map<string, number>();
  for (const item of data) {
    if (
      !item ||
      typeof item !== "object" ||
      Array.isArray(item) ||
      Object.keys(item).length !== 4
    )
      return false;
    const { kind, before, at, after } = item;
    if (
      typeof kind !== "string" ||
      !Object.hasOwn(highlightNames, kind) ||
      ![before, at, after].every(
        (t) => Number.isFinite(t) && t === Math.round(t * 1e6) / 1e6,
      ) ||
      !(0 <= before && before < at && at < after && after < index.seconds) ||
      Math.round(after * 1e6) - Math.round(before * 1e6) > 60_000_000 ||
      previous > at ||
      Math.round(at * 1e6) - (last.get(kind) ?? -Infinity) <= 2_000_000
    )
      return false;
    // Three frames need one uninterrupted stretch of retained footage.
    let covered = before;
    for (const part of index.parts) {
      if (Math.round(part.start * 1e6) > Math.round(covered * 1e6)) break;
      covered = Math.max(covered, part.start + part.seconds);
      if (Math.round(covered * 1e6) > Math.round(after * 1e6)) break;
    }
    if (Math.round(covered * 1e6) <= Math.round(after * 1e6)) return false;
    previous = at;
    last.set(kind, Math.round(at * 1e6));
  }
  return true;
}
