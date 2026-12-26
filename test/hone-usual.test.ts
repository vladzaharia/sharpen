import { describe, expect, it } from "vitest";
import {
  between,
  countLuck,
  estimate,
  type Game,
  pull,
  shareLuck,
  spread,
} from "../src/team/coaching/record/usual";

// A small seeded generator, so the same seasons are made every time.
function random(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () =>
    Math.sqrt(-2 * Math.log(next() || 1e-12)) * Math.cos(2 * Math.PI * next());
  const whole = (a: number, b: number) => a + Math.floor(next() * (b - a + 1));
  return { next, normal, whole };
}
type Random = ReturnType<typeof random>;

// Moments of one game alike by 5 of 100 (an urn: exactly the spread the formula assumes).
function share(r: Random, p: number, n: number) {
  const alike = 0.05;
  let a = (p * (1 - alike)) / alike;
  let b = ((1 - p) * (1 - alike)) / alike;
  let hits = 0;
  for (let i = 0; i < n; i++) {
    if (r.next() * (a + b) < a) {
      a++;
      hits++;
    } else b++;
  }
  return hits / n;
}

// Bursts of one or two: the variance of the count is 1.4 times its middle.
function count(r: Random, mean: number) {
  const limit = Math.exp(-mean / 1.25);
  let sum = 0;
  for (let product = r.next(); product > limit; product *= r.next())
    sum += r.next() < 0.25 ? 2 : 1;
  return sum;
}

type Kind = "share" | "count" | "middle";

/** Teams of 15 over 15 to 20 games; the usual and the spread come from the team itself, as at reading. */
function holds(kind: Kind, seasons: number) {
  const r = random(kind.length * 1009);
  let inside = 0;
  let level = 0;
  let made = 0;
  while (made < seasons) {
    const games = r.whole(15, 20);
    const team = Array.from({ length: 15 }, () => {
      const truth =
        kind === "share"
          ? Math.min(0.95, Math.max(0.05, 0.4 + 0.12 * r.normal()))
          : kind === "count"
            ? Math.max(0.3, 4 * (1 + 0.3 * r.normal()))
            : 45 + 4 * r.normal();
      const seen = Array.from({ length: games }, () => {
        const n = kind === "count" ? r.whole(10, 25) / 10 : r.whole(20, 200);
        const x =
          kind === "share"
            ? share(r, truth, n)
            : kind === "count"
              ? count(r, truth * n) / n
              : truth + 8 * r.normal();
        return { x, n };
      });
      return { truth, seen };
    });
    const all = team.flatMap((p) => p.seen);
    const exposure = all.reduce((a, g) => a + g.n, 0);
    const usual =
      kind === "middle"
        ? all.reduce((a, g) => a + g.x, 0) / all.length
        : all.reduce((a, g) => a + g.x * g.n, 0) / exposure;
    const within = between(team.map((p) => p.seen.map((g) => g.x))) as number;
    const luck = (n: number) =>
      kind === "share"
        ? shareLuck(usual, n)
        : kind === "count"
          ? countLuck(usual, n)
          : within;
    const players: Game[][] = team.map((p) =>
      p.seen.map((g) => ({ x: g.x, v: luck(g.n) })),
    );
    const start = kind === "share" ? 0.12 : kind === "count" ? 0.3 * usual : 4;
    const t = spread(start, players);
    for (const [i, p] of team.entries()) {
      if (made === seasons) break;
      made++;
      const out = pull(players[i] as Game[], usual, t);
      if (out.low <= p.truth && p.truth <= out.high) inside++;
      if (out.own >= 0.5) level++;
    }
  }
  return { inside: (100 * inside) / made, level: (100 * level) / made };
}

describe("few games", () => {
  it("counts from half-seen play as the catalogue's table says", () => {
    const row = (seen: number, found: number) => {
      const out = estimate(seen, found, 0.08);
      return [out.value, out.low, out.high].map(Math.round);
    };
    expect(row(3, 0.3)).toEqual([10, 3, 17]);
    expect(row(8, 0.3)).toEqual([27, 13, 40]);
    expect(row(20, 0.5)).toEqual([40, 28, 52]);
    expect(row(60, 0.5)).toEqual([120, 92, 148]);
  });

  it("pulls toward the usual by the luck of each game", () => {
    // One game of luck equal to how much players differ: half his, half the usual.
    const one = pull([{ x: 0.6, v: 0.01 }], 0.4, 0.1);
    expect(one.value).toBeCloseTo(0.5);
    expect(one.own).toBeCloseTo(0.5);
    expect(one.high - one.value).toBeCloseTo(1.2816 * Math.sqrt(0.005));
    // With nothing to pull toward, the games alone.
    const plain = pull(
      [
        { x: 1, v: 1 },
        { x: 4, v: 0.5 },
      ],
      100,
      Infinity,
    );
    expect(plain.value).toBeCloseTo(3);
    expect(plain.own).toBe(1);
  });

  it("gives the team's own estimate of how much players differ a third of the weight", () => {
    const far = [0, 1, 2].map((x) => [{ x, v: 0.1 }]);
    expect(spread(0.5, far.slice(0, 2))).toBe(0.5);
    expect(spread(0.5, far) ** 2).toBeCloseTo((2 * 0.25 + (1 - 0.1)) / 3);
  });

  it.each(["share", "count", "middle"] as const)(
    "%s: ranges hold 75 to 85 of 100 on 2,000 made-up seasons",
    (kind) => {
      const out = holds(kind, 2000);
      expect(out.inside).toBeGreaterThanOrEqual(75);
      expect(out.inside).toBeLessThanOrEqual(85);
    },
    60_000,
  );
});
