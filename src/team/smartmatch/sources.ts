import type { Timing } from "../availability";
import type { DraftProjection } from "./projection";
import { pairKey, pairScore, type Role } from "./rating";

export type Group = Role | "X";
type Member = {
  id: string;
  production: number | null;
  scoring: number;
  assists: number;
  timing: Timing;
  lateMinutes: number | null;
  together: Set<string>;
  retrieval: boolean;
  support: boolean;
  finish: boolean;
};
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => sum(xs) / Math.max(xs.length, 1);
const range = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** Replies guarantee only the opening and closing rotations. No departure
 * minute is recorded, and "30+" is not a promise to arrive at minute 30. */
const starts = (timing: Timing) => timing === "on_time" || timing === "early";
const ends = (timing: Timing) => timing === "on_time" || timing === "late";
export const overlap = (a: Timing, b: Timing) =>
  a === "on_time" ||
  b === "on_time" ||
  (starts(a) && starts(b)) ||
  (ends(a) && ends(b));

/** Six neutral prior games. Only compare the same published role. Repeated
 * credits describe the scoring mix, never a player's unobserved abilities. */
export function membersFor(
  group: Group,
  ids: string[],
  projection: DraftProjection,
) {
  const totals = new Map<
    string,
    {
      games: number;
      weight: number;
      points: number;
      scoring: number;
      assists: number;
      together: Set<string>;
    }
  >();
  for (const row of projection.production) {
    if (group !== "X" && row.role !== group) continue;
    const t = totals.get(row.id) ?? {
      games: 0,
      weight: 0,
      points: 0,
      scoring: 0,
      assists: 0,
      together: new Set<string>(),
    };
    // Numbered lines have no historical F/D pair key. Two confirmed sheet
    // appearances in the same published group supply familiarity only.
    if (group === "X" && row.numberedLine)
      t.together.add(JSON.stringify([row.game, row.numberedLine]));
    const weight = 2 ** (-row.age / 45);
    t.games++;
    t.weight += weight;
    t.points += weight * (row.goals + row.assists);
    if (row.goals > 0) t.scoring++;
    if (row.assists > 0) t.assists++;
    totals.set(row.id, t);
  }
  const peers = [...totals.values()].filter((t) => t.games >= 3);
  const reference = peers.length
    ? sum(peers.map((p) => p.points)) / sum(peers.map((p) => p.weight))
    : 0;
  // Only a verified role can carry its own observed strengths forward.
  // Interchangeable places don't predict the role in the upcoming game.
  const video = group === "X" ? undefined : projection.signals?.roles?.[group];
  const members = new Map<string, Member>();
  for (const id of ids) {
    const t = totals.get(id);
    const observed = t && t.games >= 3 && peers.length > 1 ? t : null;
    const rate =
      observed && reference > 0
        ? (observed.points + 6 * reference) / (observed.weight + 6)
        : null;
    const reply = projection.availability.find((p) => p.id === id);
    members.set(id, {
      id,
      production: rate === null ? null : clamp(rate / (2 * reference)),
      scoring:
        observed && observed.scoring >= 2
          ? observed.scoring / observed.games
          : 0,
      assists:
        observed && observed.assists >= 2
          ? observed.assists / observed.games
          : 0,
      timing: reply?.timing ?? "on_time",
      lateMinutes:
        (reply?.timing === "late" || reply?.timing === "late_early") &&
        reply.lateMinutes &&
        reply.lateMinutes > 0
          ? reply.lateMinutes
          : null,
      together: t?.together ?? new Set(),
      retrieval: video?.retrieval.includes(id) ?? false,
      support: video?.support.includes(id) ?? false,
      finish: video?.finish.includes(id) ?? false,
    });
  }
  return members;
}

export function unitFacts(
  group: Group,
  members: Member[],
  pairs: Record<string, number>,
  arrivals: number[],
) {
  let mix = 0,
    outlet = false,
    attack = false;
  let shared = 0;
  for (const a of members) {
    for (const b of members) {
      if (a === b || !overlap(a.timing, b.timing)) continue;
      mix = Math.max(mix, Math.min(a.assists, b.scoring));
      outlet ||= a.retrieval && b.support;
      attack ||= a.support && b.finish;
      if (a.id > b.id) continue;
      // As in the builders, interchangeable skaters use both sets of history.
      for (const role of group === "X" ? (["F", "D"] as const) : [group])
        shared += pairs[pairKey(role, a.id, b.id)] ?? 0;
      if (group === "X" && a.together.size && b.together.size) {
        let n = 0;
        for (const key of a.together) if (b.together.has(key)) n++;
        if (n >= 2) shared += pairScore(n, n, 0);
      }
    }
  }
  const support = members.some((p) => p.support);
  const retrieval = members.some((p) => p.retrieval);
  const finish = members.some((p) => p.finish);
  const scoring = members.some((p) => p.scoring > 0);
  const assists = members.some((p) => p.assists > 0);
  return {
    size: members.length,
    starts: members.filter((p) => starts(p.timing)).length,
    ends: members.filter((p) => ends(p.timing)).length,
    arrivals: arrivals.map(
      (minute) =>
        members.filter(
          (p) =>
            p.timing === "on_time" ||
            (p.timing === "late" &&
              p.lateMinutes !== null &&
              p.lateMinutes <= minute),
        ).length,
    ),
    shared,
    mix,
    outlet,
    attack,
    support,
    retrieval,
    finish,
    observed: members.filter((p) => p.production !== null).length,
    production: mean(members.map((p) => p.production ?? 0.5)),
    coverage: (Number(scoring) + Number(assists) + Number(mix > 0)) / 3,
    video:
      (Number(support) +
        Number(retrieval) +
        Number(finish) +
        Number(outlet) +
        Number(attack)) /
      5,
  };
}
export type UnitFacts = ReturnType<typeof unitFacts>;

/** Equal turns for comparable units mean the same share of the rotation.
 * Count vacancies at the start and end separately. Ice booking length is
 * not playable time, and an early departure has no known minute. */
export function rotation(counts: number[]) {
  const total = sum(counts);
  if (!total) return 0;
  // The nearest feasible equal rotation has floor or ceil skaters per
  // unit. Each exchange removes at most one shortage and one excess.
  const target = total / counts.length;
  const shortages = sum(counts.map((n) => Math.max(0, Math.floor(target) - n)));
  const excess = sum(counts.map((n) => Math.max(0, n - Math.ceil(target))));
  return 1 - Math.max(shortages, excess) / total;
}
export function rotationScores(units: UnitFacts[]) {
  const active = (["starts", "ends"] as const).filter((k) =>
    units.some((u) => u[k] !== u.size),
  );
  const assess = (counts: number[]) => ({
    balance: rotation(counts),
    minimum: Math.min(...counts),
    empty: counts.filter((n) => n === 0).length,
  });
  const scores = active.map((k) => assess(units.map((u) => u[k])));
  for (const i of units[0]?.arrivals.keys() ?? [])
    scores.push(assess(units.map((u) => u.arrivals[i] ?? u.starts)));
  return scores;
}

type Read = (
  units: UnitFacts[],
  pressure: "one" | "two" | null,
) => number | null;
type Source = { cap: number; version: number; read: Read };
const registry = {
  production: {
    cap: 4,
    version: 1,
    read: (units) =>
      units.some((u) => u.observed)
        ? 1 - range(units.map((u) => u.production))
        : null,
  },
  skillCover: {
    cap: 5,
    version: 1,
    read: (units) =>
      units.some((u) => u.coverage)
        ? mean(units.map((u) => (u.coverage + u.mix) / 2))
        : null,
  },
  // The persisted "Time together" switch controls familiarity only. A
  // shared line or co-credit gives no measured joint chance share. We have
  // no such feed with 3 games, 30 verified minutes and a 90-minute prior.
  chemistry: {
    cap: 3,
    version: 1,
    read: (units) => {
      const shared = sum(units.map((u) => u.shared));
      const links = sum(units.map((u) => (u.size * (u.size - 1)) / 2));
      return links && shared > 0 ? clamp(shared / links) : null;
    },
  },
  equalTime: {
    cap: 5,
    version: 1,
    read: (units) => {
      const scores = rotationScores(units);
      return scores.length ? mean(scores.map((s) => s.balance)) : null;
    },
  },
  video: {
    cap: 2,
    version: 1,
    read: (units) =>
      units.some((u) => u.video) ? mean(units.map((u) => u.video)) : null,
  },
  matchup: {
    cap: 2,
    version: 1,
    read: (units, pressure) => {
      if (
        !pressure ||
        !units.some((u) => u.retrieval) ||
        !units.some((u) => u.support)
      )
        return null;
      const fit = units.map((u) =>
        pressure === "two"
          ? Number(u.outlet)
          : (Number(u.support) + Number(u.retrieval) + Number(u.outlet)) / 3,
      );
      return (mean(fit) + Math.min(...fit)) / 2;
    },
  },
} satisfies Record<string, Source>;

export type Factor = keyof typeof registry;
export type Contribution = Exclude<Factor, "chemistry"> | "familiarity";
export type SourceSpec = { id: Factor; version: number; points: number };
export class InvalidSource extends Error {
  readonly code: "duplicate" | "unsupported" | "limit" | "value";
  constructor(code: InvalidSource["code"]) {
    super("Invalid lineup evidence");
    this.code = code;
    this.name = "InvalidSource";
  }
}
const defaults = (Object.keys(registry) as Factor[]).map((id) => ({
  id,
  version: registry[id].version,
  points: registry[id].cap,
}));

// Changing an adapter version or cap invalidates draft caches, never the training rows.
export const sourceVersion = JSON.stringify([2, defaults]);

/** Trusted, build-time adapters only. The policy can lower or omit a source
 * without replacing the hard constraints. Never accept executable plugins. */
export function compileSources(
  specs: readonly SourceSpec[] = defaults,
  disabled: readonly Factor[] = [],
) {
  const seen = new Set<Factor>();
  const active = specs
    .map(({ id, version, points }) => {
      if (!Object.hasOwn(registry, id) || registry[id].version !== version)
        throw new InvalidSource("unsupported");
      if (seen.has(id)) throw new InvalidSource("duplicate");
      seen.add(id);
      const { read, cap }: Source = registry[id];
      if (!Number.isFinite(points) || points < 0 || points > cap)
        throw new InvalidSource("limit");
      return { id, points, read };
    })
    .filter(({ id }) => !disabled.includes(id));
  return (units: UnitFacts[], pressure: "one" | "two" | null) => {
    const trace: Partial<Record<Contribution, number>> = {};
    let score = 0;
    for (const { id, points, read } of active) {
      if (!points) continue;
      const x = read(units, pressure);
      if (x === null) continue;
      if (!Number.isFinite(x) || x < 0 || x > 1)
        throw new InvalidSource("value");
      trace[id === "chemistry" ? "familiarity" : id] = x * points;
      score += x * points;
    }
    return { score, trace };
  };
}
