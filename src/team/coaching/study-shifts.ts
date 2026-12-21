import { printNumber } from "./replay-print";
import { shiftWindow } from "./study-skating";

type Span = [number, number];
type Shifts = Map<number, Span[]>;
export type PairCoverage = (
  a: number,
  b: number,
  start: number,
  end: number,
  add: (start: number, end: number) => void,
) => void;
type Chart = {
  number: number;
  shiftStarts?: number[];
  shiftSeconds?: number[];
};

const ticks = (seconds: number) => Math.round(seconds * 1e6);

// A chart can rule out shared ice, but can never create it. Keep the raw
// jersey observations for the color picker. Only intersect *measured*
// overlap, respecting half-open endpoints and ignoring zero-length touches.
export function shiftCoverage(chart: Chart[]): PairCoverage | undefined {
  const shifts: Shifts = new Map();
  for (const { number, shiftStarts, shiftSeconds } of chart) {
    if (!Array.isArray(shiftStarts) || !shiftStarts.length) continue;
    const times: Span[] = [];
    if (
      Array.isArray(shiftSeconds) &&
      shiftStarts.length === shiftSeconds.length
    )
      for (const [i, at] of shiftStarts.entries()) {
        const duration = shiftSeconds[i];
        if (
          duration === undefined ||
          !Number.isFinite(at) ||
          at < 0 ||
          !Number.isFinite(duration) ||
          duration <= 0
        )
          continue;
        times.push([ticks(at), ticks(at + duration)]);
      }
    times.sort((a, b) => a[0] - b[0]);
    shifts.set(number, shifts.has(number) ? [] : times);
  }
  if (!shifts.size) return;
  const always: Span[] = [[0, Number.MAX_SAFE_INTEGER]];
  return (a, b, start, end, add) => {
    const left = shifts.get(printNumber(a)) ?? always;
    const right = shifts.get(printNumber(b)) ?? always;
    let i = 0,
      j = 0;
    for (
      let x = left[i], y = right[j];
      x && y && start < end;
      x = left[i], y = right[j]
    ) {
      const from = Math.max(x[0], y[0], start),
        to = Math.min(x[1], y[1], end);
      if (from >= end) break;
      if (to > from) {
        if (to - from >= 1e6) add(from, to);
        start = to;
      }
      if (x[1] <= y[1]) i++;
      if (y[1] <= x[1]) j++;
    }
  };
}

export function chartCoverage(
  sql: Pick<SqlStorage, "exec">,
  team: string,
  source: string,
) {
  if (!source.startsWith("scrimmage-")) return;
  const charts = sql
    .exec<{ report: string }>(
      "SELECT report FROM hone_scrimmages WHERE team_id=? AND local_date=?",
      team,
      source.slice("scrimmage-".length),
    )
    .toArray()[0];
  if (!charts) return;
  const skaters = JSON.parse(charts.report).skaters as Chart[];
  return Array.isArray(skaters)
    ? { pairs: shiftCoverage(skaters), window: shiftWindow(skaters) }
    : undefined;
}

// Also validate a stored example against today's report at draft time.
// Legacy films with only shift lengths have no common clock to compare.
export function shiftAt(alias: "l" | "r") {
  const starts = `${alias}.report->'$.shiftStarts'`;
  const durations = `${alias}.report->'$.shiftSeconds'`;
  return `(COALESCE(json_array_length(${starts}),0)=0 OR EXISTS (
    SELECT 1 FROM json_each(${starts}) a JOIN json_each(${durations}) b USING(key)
    WHERE a.type IN ('integer','real') AND b.type IN ('integer','real')
      AND round(p.moment * 1000000)>=round(a.value * 1000000)
      AND round(p.moment * 1000000)<round((a.value+b.value) * 1000000)
  ))`;
}
