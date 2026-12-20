import { printKey, validColor } from "./replay-print";

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const jersey = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 99;
const micros = (seconds: number) => Math.round(seconds * 1e6);

type Shift = [start: number, end: number];

function shifts(row: Record<string, unknown>, duration: number): Shift[] {
  const { shiftStarts: starts, shiftSeconds: lengths } = row;
  if (
    row.role !== "skater" ||
    !Array.isArray(starts) ||
    !Array.isArray(lengths) ||
    starts.length !== lengths.length ||
    starts.length > 1000 ||
    (row.shifts !== undefined && row.shifts !== starts.length)
  )
    return [];
  const spans: Shift[] = [];
  let last = 0;
  for (const [i, start] of starts.entries()) {
    const length = lengths[i];
    if (!Number.isFinite(start) || start < 0 || !Number.isFinite(length))
      return [];
    const from = micros(start);
    const to = micros(start + length);
    if (from < last || to <= from || to > duration) return [];
    spans.push([from, to]);
    last = to;
  }
  return spans;
}

// Only for an own-team chart and its matching replay edition. A midpoint is
// the longest connected run's example, not the center of all measured time.
export function chartColors(
  report: unknown,
  motion: unknown,
): Map<number, number> {
  const result = new Map<number, number>();
  if (
    !record(report) ||
    typeof report.date !== "string" ||
    !/^\d{4}-\d\d-\d\d$/.test(report.date) ||
    !Number.isFinite(Date.parse(report.date)) ||
    new Date(report.date).toISOString().slice(0, 10) !== report.date ||
    typeof report.startsAt !== "number" ||
    typeof report.endsAt !== "number" ||
    !Number.isSafeInteger(report.startsAt) ||
    !Number.isSafeInteger(report.endsAt) ||
    !Array.isArray(report.skaters) ||
    report.skaters.length > 50 ||
    !record(motion) ||
    !Array.isArray(motion.jerseys) ||
    motion.jerseys.length > 160
  )
    return result;
  const seconds = report.endsAt - report.startsAt;
  if (seconds <= 0 || seconds > 14400) return result;
  const chart = new Map<number, Shift[]>();
  for (const row of report.skaters) {
    if (!record(row) || !jersey(row.number)) continue;
    chart.set(
      row.number,
      chart.has(row.number) ? [] : shifts(row, micros(seconds)),
    );
  }

  // A duplicate or off-shift print can never support a match. Keep it
  // as a possible rival so poor timing cannot manufacture a team lead.
  const colors = new Map<number, Map<number, number | null>>();
  const seen = new Set<number>();
  for (const row of motion.jerseys) {
    if (!record(row)) continue;
    const { number, color, seconds: connected, at } = row;
    if (!jersey(number) || !validColor(color)) continue;
    const windows = chart.get(number);
    if (!windows?.length) continue;
    // Uniqueness applies before time checks, even if one copy is malformed.
    const key = printKey(number, color);
    const duplicate = seen.has(key);
    seen.add(key);
    const votes = colors.get(color) ?? new Map<number, number | null>();
    if (duplicate && votes.has(number)) {
      votes.set(number, null);
      continue;
    }
    if (
      typeof connected !== "number" ||
      !(connected >= 1 && connected <= seconds) ||
      typeof at !== "number" ||
      !(at >= 0.5 && at <= seconds - 0.5)
    )
      continue;
    const tick = micros(at);
    const eligible =
      !duplicate && windows.some(([a, b]) => a <= tick && tick < b);
    votes.set(number, eligible ? Math.floor(at) : null);
    colors.set(color, votes);
  }

  const [first, second] = [...colors].sort((a, b) => b[1].size - a[1].size);
  if (!first) return result;
  const [color, votes] = first;
  const times = new Set<number>();
  for (const [number, time] of votes) {
    if (time === null) continue;
    times.add(time);
    result.set(number, color);
  }
  // Cover 75% of the chart across three different seconds. Even removing
  // one wearer, require three others and a lead of at least two and 50%
  // over the entire runner-up, including any shared jersey numbers.
  const others = result.size - 1;
  const rival = second?.[1].size ?? 0;
  if (
    result.size * 4 < chart.size * 3 ||
    times.size < 3 ||
    others < 3 ||
    others < rival + 2 ||
    others * 2 < rival * 3
  )
    result.clear();
  return result;
}
