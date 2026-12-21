import type { ReplayIndex } from "../../../../src/team/coaching/replay-format";

// Both films are sampled at five pictures per second. Compare changes in
// activity, not pixel locations, because the two cameras face different ways.
export const hz = 5;
const minimum = 8 * hz,
  radius = 15 * hz;
export type Trace = { first: number; samples: number[][] };

export function sampleWindow(
  index: ReplayIndex,
  offset: number,
  duration: number,
) {
  const center = Math.round(offset * hz);
  const length = Math.floor((duration - 0.05) * hz);
  let best:
    | {
        part: ReplayIndex["parts"][number];
        first: number;
        end: number;
        from: number;
        to: number;
      }
    | undefined;
  let longest = minimum - 1;
  for (const part of index.parts) {
    const first = Math.ceil(part.start * hz);
    const end = Math.min(
      first + 20 * hz,
      Math.floor((part.start + part.seconds - 0.05) * hz),
    );
    if (first > Math.max(0, center) + 60 * hz) break;
    const overlap = Math.min(end, center + length) - Math.max(first, center);
    if (overlap <= longest) continue;
    longest = overlap;
    best = {
      part,
      first,
      end,
      from: Math.max(0, first - center - radius),
      to: Math.min(length, end - center + radius),
    };
  }
  return best;
}

// Normalize contrast per camera. A repeated whistle, one cut or a still
// background must not be enough to move a clip on the session clock.
function correlation(
  a: number[],
  b: number[],
  i: number,
  j: number,
  n: number,
) {
  let x = 0,
    y = 0,
    xx = 0,
    yy = 0,
    xy = 0;
  for (let t = 0; t < n; t++) {
    const u = a[i + t] ?? 0,
      v = b[j + t] ?? 0;
    x += u;
    y += v;
    xx += u * u;
    yy += v * v;
    xy += u * v;
  }
  const u = xx - (x * x) / n,
    v = yy - (y * y) / n;
  if (u / n < 0.000001 || v / n < 0.000001) return 0;
  return (xy - (x * y) / n) / Math.sqrt(u * v);
}

export function matchMotion(local: Trace, rink: Trace, estimate: number) {
  const source = local.samples[0];
  if (!source) return;
  const center = Math.round(estimate * hz);
  const matches = [];
  for (let tick = center - radius; tick <= center + radius; tick++) {
    const d = local.first + tick - rink.first;
    const a = Math.max(0, -d),
      b = Math.max(0, d);
    const n = Math.min(source.length - a, (rink.samples[0]?.length ?? 0) - b);
    if (n < minimum) continue;
    let score = 0;
    for (const track of rink.samples) {
      const r = correlation(source, track, a, b, n);
      if (r <= score) continue;
      const half = Math.floor(n / 2);
      if (
        correlation(source, track, a, b, half) < 0.46 ||
        correlation(source, track, a + half, b + half, n - half) < 0.46
      )
        continue;
      score = r;
    }
    matches.push({ tick, score });
  }
  matches.sort((a, b) => b.score - a.score);
  const first = matches[0];
  if (!first || first.score < 0.78 || Math.abs(first.tick - center) === radius)
    return;
  const runner = matches.find((m) => Math.abs(m.tick - first.tick) >= hz);
  if (!runner || first.score - runner.score < 0.12) return;
  return first.tick / hz;
}

export const width = 96,
  height = 54;
// A single full-rink signal plus both ends. Suppress camera noise, score
// graphics along the edges and flashes that affect most of the picture.
export function activity(
  previous: Uint8ClampedArray,
  current: Uint8ClampedArray,
) {
  const total = [0, 0, 0];
  const sizes = [0, 0, 0];
  for (let y = 5; y < height - 5; y++)
    for (let x = 2; x < width - 2; x++) {
      const k = 4 * (x + y * width) + 1;
      const magnitude = Math.abs((current[k] ?? 0) - (previous[k] ?? 0));
      const moving = Math.min(1, Math.max(0, magnitude - 12) / 36);
      const end = x < width / 2 ? 1 : 2;
      total[0] = (total[0] ?? 0) + moving;
      sizes[0] = (sizes[0] ?? 0) + 1;
      total[end] = (total[end] ?? 0) + moving;
      sizes[end] = (sizes[end] ?? 0) + 1;
    }
  return total.map((value, i) =>
    Math.sqrt(Math.min(0.25, value / (sizes[i] || 1))),
  );
}
