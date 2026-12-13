export type Samples = readonly (number | null)[];
export type Measure = { label: string; values: Samples };
export type ChartSeries = Measure &
  (
    | { kind?: "line" | "area" }
    | { kind: "bar"; stack?: string }
    | { kind: "dot"; size?: Measure }
  );

export type Format = (value: number) => string;
export const recorded = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

const regular = new Intl.NumberFormat("en-US", {
  maximumSignificantDigits: 15,
});
const scientific = new Intl.NumberFormat("en-US", {
  notation: "scientific",
  maximumSignificantDigits: 15,
});

export function amount(value: number | null | undefined, format?: Format) {
  if (!recorded(value)) return "No data";
  if (format) return format(value);
  const magnitude = Math.abs(value);
  if (magnitude >= 1e15 || (magnitude > 0 && magnitude < 1e-6))
    return scientific.format(value);
  return regular.format(value || 0);
}

export function extent(values: Samples, includeZero = true) {
  let min = includeZero ? 0 : Infinity;
  let max = includeZero ? 0 : -Infinity;
  let any = false;
  for (const n of values) {
    if (!recorded(n)) continue;
    min = Math.min(n, min);
    max = Math.max(n, max);
    any = true;
  }
  if (!any) return { any, min: 0, max: 1 };
  return { any, min, max: max === 0 && min === 0 && includeZero ? 1 : max };
}

export function fraction(value: number, min: number, max: number) {
  if (max === min) return 0.5;
  if (value <= min) return 0;
  if (value >= max) return 1;
  // Halve the inputs if their span would overflow the number range.
  if (!Number.isFinite(max - min)) return fraction(value / 2, min / 2, max / 2);
  return (value - min) / (max - min);
}

export const round = (value: number) => Math.round(value * 1000) / 1000;
export const percent = (value: number) => `${round(value)}%`;

export type Point = { x: number; y: number };

// Nulls split a path, rather than inventing a measurement between two dates.
export function paths(points: readonly (Point | null)[], baseline?: number) {
  const commands: string[] = [];
  let start: Point | null = null;
  let last: Point | null = null;
  for (const point of [...points, null]) {
    if (point) {
      commands.push(`${start ? "L" : "M"}${round(point.x)} ${round(point.y)}`);
      start ??= point;
      last = point;
    } else if (start && last) {
      if (baseline !== undefined)
        commands.push(`V${round(baseline)}H${round(start.x)}Z`);
      start = last = null;
    }
  }
  return commands.join("");
}

function xAxis(labels: readonly (string | number)[]) {
  const n = labels.length;
  if (n < 2) return { xs: [50], gap: 100 };
  const first = Number(labels[0]);
  const last = Number(labels[n - 1]);
  const numeric = labels.every(
    (x, i) =>
      typeof x === "number" && recorded(x) && (!i || x > Number(labels[i - 1])),
  );
  const half = 50 / n;
  const xs = labels.map((x, i) =>
    numeric
      ? half + fraction(Number(x), first, last) * (100 - 2 * half)
      : half + (i * 100) / n,
  );
  const gap = xs.reduce(
    (min, x, i) => (i ? Math.min(min, x - (xs[i - 1] ?? x)) : min),
    100 / n,
  );
  return { xs, gap };
}

export function plot(
  labels: readonly (string | number)[],
  series: readonly ChartSeries[],
) {
  const { xs, gap } = xAxis(labels);
  const columns = new Map<string | number, number>();
  const above = new Map<string, number[]>();
  const below = new Map<string, number[]>();
  const bounds: number[] = [];
  const lines = series.map((item, index) => {
    const stack = item.kind === "bar" ? item.stack : undefined;
    const key = stack ?? index;
    if (item.kind === "bar" && !columns.has(key))
      columns.set(key, columns.size);
    const slot = columns.get(key) ?? 0;
    const points = labels.map((_, i) => {
      const raw = item.values[i];
      if (!recorded(raw)) return null;
      let base = 0;
      if (stack !== undefined) {
        const groups = raw < 0 ? below : above;
        const sums = groups.get(stack) ?? [];
        base = sums[i] ?? 0;
        sums[i] = base + raw;
        groups.set(stack, sums);
      }
      const total = base + raw;
      if (!recorded(total)) return null;
      bounds.push(total);
      return { x: xs[i] ?? 0, base, total };
    });
    return { item, index, points, slot };
  });
  const domain = extent(bounds);
  const y = (n: number) => 100 - 100 * fraction(n, domain.min, domain.max);
  const width = (gap * 0.75) / Math.max(columns.size, 1);
  return { ...domain, xs, lines, width, y, slots: columns.size };
}
