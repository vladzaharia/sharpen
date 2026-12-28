import {
  highlightId,
  highlightNames,
  type ReplayHighlight,
} from "../../../../src/team/coaching/replay-highlights";
import {
  printKey,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import type { ControlWindow } from "../../../../src/team/coaching/topics";
import { stamp } from "./clock";
import type { events, Jump, Window } from "./timeline";

export const controlLabels = {
  player: "You controlled the puck",
  ours: "Our puck",
  theirs: "Opponent’s puck",
  loose: "Loose puck",
  contested: "Puck battle",
} as const;
export const atEvent = (e: Jump) => e.stamp ?? e.at;
export { highlightId };
// Coaching reads always include the metric after the clip id.
export const isHighlightId = (id?: string) =>
  !!id && !id.includes("/") && id.startsWith("highlight-");
export const jumpId = (e: Jump) =>
  e.eventId ??
  e.moment?.id ??
  (e.control
    ? `control-${e.at}`
    : e.highlight
      ? highlightId(e.highlight)
      : e.shift !== undefined
        ? `shift-${e.shift}`
        : e.goal
          ? `goal-${atEvent(e)}`
          : e.at);

export function inWindow(e: Jump, w?: Window) {
  if (!w) return true;
  return e.control
    ? e.at < w.end && (e.end ?? e.at) > w.start
    : atEvent(e) >= w.start && atEvent(e) < w.end;
}

type Sample = ControlWindow & { shirt?: number };
// An interval may be cited in several findings. One row owns each span of
// game time. A team citation can agree with a personal one, but cannot
// identify the carrier. Never count any gap between reviewed pictures.
function combine(samples: Sample[]) {
  const current = new Set<Sample>();
  const out: Sample[] = [];
  const edges = samples
    .flatMap((s) => [
      { t: s.start, s, open: true },
      { t: s.end, s, open: false },
    ])
    .sort((a, b) => a.t - b.t);
  for (const [i, edge] of edges.entries()) {
    if (edge.open) current.add(edge.s);
    else current.delete(edge.s);
    const start = edge.t,
      end = edges[i + 1]?.t;
    if (end === undefined || end <= start || !current.size) continue;
    const active = Array.from(current);
    const best = active.find((w) => w.control === "player") ?? active[0];
    if (
      !best ||
      active.some(
        (w) =>
          w.control !== best.control &&
          !(best.control === "player" && w.control === "ours"),
      )
    )
      continue;
    const same = active
      .filter((w) => w.control === "player")
      .every((w) => w.shirt === best.shirt);
    const shirt = same ? best.shirt : undefined;
    const prior = out.at(-1);
    if (
      prior &&
      prior.end === start &&
      prior.shirt === shirt &&
      prior.control === best.control
    )
      prior.end = end;
    else out.push({ start, end, control: best.control, shirt });
  }
  return out;
}

function possession(jumps: Jump[], spans: Window[]) {
  const samples: Sample[] = [];
  for (const { moment: m } of jumps) {
    if (!m?.control) continue;
    for (const { start, end, control } of m.control) {
      if (
        !Object.hasOwn(controlLabels, control) ||
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < m.start ||
        start >= end ||
        end > m.end ||
        !spans.some((s) => s.start <= start && end <= s.end)
      )
        continue;
      if (control === "player" && (!m.print || m.scope !== "You")) continue;
      const shirt =
        control === "player" && m.print && validColor(m.print.color)
          ? printKey(m.print.number, m.print.color)
          : undefined;
      samples.push({ start, end, control, shirt });
    }
  }
  return combine(samples);
}
/** Seconds between a goal of the score sheet and the same one seen on the film. */
const near = 15;
/** A goal found from the score sheet and the one seen on the film are one row, which plays the clip of the one seen. */
function together(jumps: Jump[], highlights: ReplayHighlight[]) {
  const left = new Set(highlights);
  // One set by hand has its own id, and stays as it was set.
  const found = jumps.filter((jump) => jump.goal && !jump.eventId);
  const far = (h: ReplayHighlight, jump: Jump) =>
    Math.abs(h.at - atEvent(jump));
  const entries = jumps.map((jump) => {
    if (!found.includes(jump)) return jump;
    const [seen] = [...left]
      .filter(
        (h) =>
          h.kind === "goal" &&
          far(h, jump) <= near &&
          // One that is nearer to another goal is that goal.
          found.every((other) => far(h, other) >= far(h, jump)),
      )
      .sort((a, b) => far(a, jump) - far(b, jump));
    if (!seen) return jump;
    left.delete(seen);
    return { ...jump, at: seen.at, stamp: seen.at, highlight: seen };
  });
  return { entries, left: [...left] };
}
export type Log = ReturnType<typeof gameLog>;
export function gameLog(
  groups: ReturnType<typeof events>,
  spans: Window[],
  highlights: ReplayHighlight[] = [],
) {
  const { entries: jumps, left } = together(
    groups.flatMap((g) => g.items),
    highlights,
  );
  const controls = possession(jumps, spans);
  const shifts = jumps.filter((j) => j.shift !== undefined);
  const goals = jumps.filter((j) => j.goal);
  const entries: Jump[] = [
    ...jumps,
    ...controls.map(({ start: at, end, control, shirt }) => ({
      at,
      end,
      control,
      shirt,
      name: controlLabels[control],
      detail: `${stamp(at, 1)}–${stamp(end, 1)}`,
    })),
    ...left.map((h) => ({
      at: h.at,
      name: highlightNames[h.kind],
      highlight: h,
    })),
  ];
  entries.sort((a, b) => atEvent(a) - atEvent(b));
  return { entries, shifts, controls, goals };
}
export function within(log: Log, selection?: Window) {
  if (!selection) return log.entries;
  const items: Jump[] = [];
  for (const e of log.entries) {
    if (!inWindow(e, selection)) continue;
    if (e.control && e.end !== undefined) {
      const at = Math.max(e.at, selection.start);
      const end = Math.min(e.end, selection.end);
      items.push({ ...e, at, end, detail: `${stamp(at, 1)}–${stamp(end, 1)}` });
    } else items.push(e);
  }
  return items;
}

export function shiftWindow(shift: Jump | undefined, limit: number) {
  if (
    shift?.shift === undefined ||
    !shift.end ||
    shift.at < 0 ||
    shift.at >= limit ||
    shift.end <= shift.at
  )
    return;
  return { start: shift.at, end: Math.min(limit, shift.end) };
}
// A run through all shifts is an explicit playback choice. Skip the offer
// if the report is out of order or a shift would play over missing film.
export function shiftSeries(shifts: Jump[], spans: Window[]) {
  if (shifts.length < 2) return;
  let end = 0;
  const windows: Window[] = [];
  for (const [i, j] of shifts.entries()) {
    const w = shiftWindow(j, Infinity);
    if (
      !w ||
      j.shift !== i ||
      w.start < end ||
      !spans.some((s) => s.start <= w.start && w.end <= s.end)
    )
      return;
    windows.push(w);
    end = w.end;
  }
  return windows;
}

// Shift times are ordered by the report. Merge overlapping or touching
// windows before cutting the incoming and outgoing links at every gap.
export function shiftSpans(shifts: Jump[]) {
  const spans: Window[] = [];
  for (const shift of shifts) {
    const w = shiftWindow(shift, Infinity);
    if (!w) continue;
    const last = spans.at(-1);
    if (last && w.start <= last.end) last.end = Math.max(last.end, w.end);
    else spans.push(w);
  }
  return spans;
}

// Use the report's shift windows, including its estimated edges. A sighting
// on the bench or a second shirt with the same number can't extend a shift.
export function duringShifts(log: Log) {
  return shiftSpans(log.shifts).flatMap((w) =>
    within(log, w).filter((j) => j.shift === undefined),
  );
}

/** Goals while on the ice, in words: "4 goals for, 2 against". */
export function goalWords(scored: number, allowed: number) {
  const goals = (n: number) => (n === 1 ? "1 goal" : `${n} goals`);
  if (scored && allowed) return `${goals(scored)} for, ${allowed} against`;
  if (scored) return `${goals(scored)} for`;
  return allowed > 0 && `${goals(allowed)} against`;
}

export function shiftDetail(log: Log, shift: Jump) {
  const w = shiftWindow(shift, Infinity);
  if (!w) return shift.detail;
  let scored = 0,
    allowed = 0,
    moments = 0;
  for (const j of log.entries) {
    if (!inWindow(j, w)) continue;
    if (j.goal && j.forTeam === true) scored++;
    if (j.goal && j.forTeam === false) allowed++;
    if (j.play || j.moment || j.highlight) moments++;
  }
  return [
    shift.detail,
    goalWords(scored, allowed),
    moments > 0 && (moments === 1 ? "1 moment" : `${moments} moments`),
  ]
    .filter(Boolean)
    .join(", ");
}

export function activeControl(controls: Sample[], t: number) {
  let a = 0,
    b = controls.length;
  while (a < b) {
    const i = (a + b) >>> 1;
    if ((controls[i]?.start ?? Infinity) <= t) a = i + 1;
    else b = i;
  }
  const w = controls[a - 1];
  return w && t < w.end ? w : undefined;
}
