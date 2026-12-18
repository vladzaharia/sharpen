import {
  buildLineup,
  fnv1a,
  type LineupInput,
  type LineupResult,
  type Slot,
} from "../lineup";

/**
 * The engine behind `buildSmartLineup` (build.ts). Only tests inspect the
 * aggregate numbers derived from bands. Ranking reuses its balance rules.
 *
 * Stage 2 of automatic lineups: it regroups the people stage 1 placed in
 * unlocked skater slots, only among slots of the same position. It never
 * changes who is dressed, who is a spare, anyone's position, a locked slot, a
 * hole or a goalie, and it only ever sees coarse bands, never a rating.
 */

export type Band = -2 | -1 | 0 | 1 | 2;
/** `u` is the uncertainty in band units; Infinity means no usable stats. */
export type Level = { band: Band; u: number };
export type LineupMethod = "smartmatch" | "traditional";

export type SmartInput = LineupInput & {
  method: LineupMethod;
  /** A missing entry counts as `{ band: 0, u: Infinity }`. */
  levels: Record<string, { F?: Level; D?: Level }>;
  /** `${unit}:${a}|${b}` with a < b, unit "F" or "D"; a missing key counts as 0. */
  pairs: Record<string, number>;
};

export const SMARTMATCH_GENERATOR = "smartmatch-1";
export const TRADITIONAL_GENERATOR = "traditional-1";
/** Largest search for 4 lines and 3 pairs: 24 x 2,520 forwards plus 90 defence. */
export const MAX_ARRANGEMENTS = 60_570;

const LAMBDA_Q = 0.1;
const EPSILON = 0.05;
const TOLERANCE = 1e-9;
/** Energies closer than this count as equal, whatever order they were summed in. */
const ENERGY_GRAIN = 1e-6;
const SIZE_GUARD_ISSUE = "Lines could not be balanced";
const NO_STATS: Level = { band: 0, u: Number.POSITIVE_INFINITY };

export type GroupStats = {
  /** Arrangements enumerated. */
  count: number;
  /** Lowest violation count found (V for SmartMatch, V_T for Traditional). */
  vStar: number;
  /** Arrangements at that violation count. */
  atVStar: number;
  /** Mean imbalance over those arrangements (SmartMatch only). */
  bRand: number;
  eStar: number;
  /** Arrangements at the violation minimum whose E equals E*. */
  atEStar: number;
  /** The chosen arrangement. */
  chosen: { v: number; e: number; m: number };
  /** Candidates left for the key, and how many keys were computed (one each). */
  ties: number;
  /** Candidate texts built, which happens only for an exact key collision. */
  texts: number;
};

export type SmartDetail = {
  result: LineupResult;
  forwards: GroupStats | null;
  defence: GroupStats | null;
};

type ChosenGroup = { placed: Map<string, string>; stats: GroupStats };
type Kind = "F" | "D";
type Strength = 0 | 1 | 2; // 0 strong, 1 both, 2 weak

const unitNumber = (slot: string): number =>
  Number(/^[LP](\d+)/.exec(slot)?.[1] ?? 0);
const unitKey = (slot: string): string => /^[LP]\d+/.exec(slot)?.[0] ?? "";

function classOfSlot(slot: string): number {
  if (/^L\d+C$/.test(slot)) return 0;
  if (/^L\d+W\d+$/.test(slot)) return 1;
  if (/^P\d+[LR]$/.test(slot)) return 2;
  return -1;
}

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function levelFor(
  levels: SmartInput["levels"],
  id: string,
  kind: Kind | "X",
): Level {
  const entry = Object.hasOwn(levels, id) ? levels[id] : undefined;
  if (kind !== "X") return entry?.[kind] ?? NO_STATS;
  const { F, D } = entry ?? {};
  const level = F && D ? (F.u <= D.u ? F : D) : (F ?? D);
  return level && Number.isFinite(level.u) ? level : NO_STATS;
}

export function strengthOf(level: Level, cut: number): Strength {
  return level.band - level.u > cut ? 0 : level.band + level.u < cut ? 2 : 1;
}

export function strengthTarget(kind: Kind, n: number): number {
  return kind === "F" ? (n === 3 ? 2 : n === 2 ? 1 : 0) : n === 2 ? 1 : 0;
}

function pairScore(input: SmartInput, kind: Kind, a: string, b: string) {
  const key = a < b ? `${kind}:${a}|${b}` : `${kind}:${b}|${a}`;
  return Object.hasOwn(input.pairs, key) ? (input.pairs[key] ?? 0) : 0;
}

type Person = {
  id: string;
  cls: number;
  band: number;
  strength: Strength;
  tierLo: number;
  tierHi: number;
  /** Unit index for a person whose slot is locked, -1 for the rest. */
  fixedUnit: number;
  previousUnit: string | undefined;
  previousClass: number;
};

/** Tier boundaries for the thirds of a group: top ceil(n/3) first. */
function tierOfPosition(position: number, n: number): number {
  const first = Math.ceil(n / 3);
  const second = Math.ceil((n - first) / 2);
  if (position <= first) return 1;
  return position <= first + second ? 2 : 3;
}

function arrangeGroup(
  input: SmartInput,
  kind: Kind,
  groupSlots: Slot[],
  previous: Map<string, string>,
): { choose: (gameId: string) => ChosenGroup } | null {
  const traditional = input.method === "traditional";
  const numbers = [...new Set(groupSlots.map((s) => unitNumber(s.slot)))].sort(
    (a, b) => a - b,
  );
  const K = numbers.length;
  if (K === 0) return null;
  const kOf = new Map(numbers.map((no, k) => [no, k]));
  const unitNames = numbers.map((no) => (kind === "F" ? `L${no}` : `P${no}`));

  // Occupied slots per unit (locked included), and the free filled ones.
  const size = new Array<number>(K).fill(0);
  const capacity = [0, 1, 2].map(() => new Array<number>(K).fill(0));
  const freeSlots = [0, 1, 2].map(() =>
    Array.from({ length: K }, () => [] as string[]),
  );
  const fixed: { id: string; cls: number; k: number }[] = [];
  const free: { id: string; cls: number }[] = [];
  for (const slot of groupSlots) {
    if (slot.personId === null) continue;
    const k = kOf.get(unitNumber(slot.slot)) as number;
    const cls = classOfSlot(slot.slot);
    size[k] = (size[k] as number) + 1;
    if (slot.locked) {
      fixed.push({ id: slot.personId, cls, k });
    } else {
      const row = capacity[cls] as number[];
      row[k] = (row[k] as number) + 1;
      ((freeSlots[cls] as string[][])[k] as string[]).push(slot.slot);
      free.push({ id: slot.personId, cls });
    }
  }
  for (const perClass of freeSlots)
    for (const names of perClass) names.sort(byName);
  free.sort((a, b) => a.cls - b.cls || byName(a.id, b.id));

  // Search size, before anything is allocated.
  let total = 1;
  for (let cls = 0; cls < 3; cls++) {
    const people = free.filter((p) => p.cls === cls).length;
    let ways = 1;
    for (let i = 2; i <= people; i++) ways *= i;
    for (const c of capacity[cls] as number[])
      for (let i = 2; i <= c; i++) ways /= i;
    total *= ways;
  }
  total = Math.round(total);
  if (total > MAX_ARRANGEMENTS) return null;

  const everyone = [
    ...fixed.map((p) => ({ ...p, locked: true })),
    ...free.map((p) => ({ ...p, k: -1, locked: false })),
  ];
  const N = everyone.length;
  const people: Person[] = everyone.map((p) => {
    const level = levelFor(input.levels, p.id, kind);
    const prev = previous.get(p.id);
    return {
      id: p.id,
      cls: p.cls,
      band: level.band,
      strength: 1,
      tierLo: 2,
      tierHi: 2,
      fixedUnit: p.locked ? p.k : -1,
      previousUnit: prev === undefined ? undefined : unitKey(prev),
      previousClass: prev === undefined ? -1 : classOfSlot(prev),
    };
  });
  const levels = everyone.map((p) => levelFor(input.levels, p.id, kind));

  // Targets and eligibility (SmartMatch) or tiers (Traditional).
  const target = size.map((n) => strengthTarget(kind, n));
  const sortedBands = people.map((p) => p.band).sort((a, b) => b - a);
  if (traditional) {
    people.forEach((p, i) => {
      if (!Number.isFinite((levels[i] as Level).u)) return;
      const first = sortedBands.indexOf(p.band) + 1;
      const last = sortedBands.lastIndexOf(p.band) + 1;
      p.tierLo = tierOfPosition(first, N);
      p.tierHi = tierOfPosition(last, N);
    });
  } else {
    const S = target.reduce((a, b) => a + b, 0);
    if (S > 0) {
      const upper = sortedBands[S - 1] as number;
      const lower = sortedBands[S] ?? upper;
      const cut = (upper + lower) / 2;
      people.forEach((p, i) => {
        p.strength = strengthOf(levels[i] as Level, cut);
      });
    }
  }

  const pi = new Float64Array(N * N);
  for (let i = 0; i < N; i++)
    for (let j = i + 1; j < N; j++) {
      const score = pairScore(
        input,
        kind,
        (people[i] as Person).id,
        (people[j] as Person).id,
      );
      pi[i * N + j] = score;
      pi[j * N + i] = score;
    }

  const betterPairs: number[] = [];
  if (traditional)
    for (let p = 0; p < N; p++)
      for (let q = 0; q < N; q++)
        if (
          p !== q &&
          (people[p] as Person).tierHi < (people[q] as Person).tierLo
        )
          betterPairs.push(p, q);

  const groupMean = people.reduce((sum, p) => sum + p.band, 0) / Math.max(N, 1);

  // Running state of the enumeration.
  const sum = new Float64Array(K);
  const strong = new Int32Array(K);
  const both = new Int32Array(K);
  const members = new Int32Array(K * Math.max(N, 1));
  const count = new Int32Array(K);
  const unitOf = new Int32Array(N);
  const cap = capacity.map((row) => Int32Array.from(row));
  const add = (g: number, k: number) => {
    const p = people[g] as Person;
    sum[k] = (sum[k] as number) + p.band;
    if (p.strength === 0) strong[k] = (strong[k] as number) + 1;
    else if (p.strength === 1) both[k] = (both[k] as number) + 1;
    unitOf[g] = k;
    members[k * N + (count[k] as number)] = g;
    count[k] = (count[k] as number) + 1;
  };
  const gain = (g: number, k: number): number => {
    let q = 0;
    for (let m = 0; m < (count[k] as number); m++)
      q += pi[g * N + (members[k * N + m] as number)] as number;
    return q;
  };
  const moved = (g: number, k: number): number => {
    const p = people[g] as Person;
    if (p.previousUnit === undefined) return 0;
    return p.previousClass !== p.cls || p.previousUnit !== unitNames[k] ? 1 : 0;
  };
  let qFixed = 0;
  fixed.forEach((_, g) => {
    const k = (people[g] as Person).fixedUnit;
    qFixed += gain(g, k);
    add(g, k);
  });

  const V = new Int16Array(total);
  const B = new Float64Array(total);
  const Q = new Float64Array(total);
  const M = new Int16Array(total);
  const assign = new Uint8Array(total * Math.max(free.length, 1));
  let leaf = 0;
  const base = fixed.length;
  const place = (v: number, q: number, m: number) => {
    if (v === free.length) {
      let violations = 0;
      let imbalance = 0;
      if (traditional) {
        for (let i = 0; i < betterPairs.length; i += 2)
          if (
            (unitOf[betterPairs[i] as number] as number) >
            (unitOf[betterPairs[i + 1] as number] as number)
          )
            violations++;
      } else {
        for (let k = 0; k < K; k++) {
          const t = target[k] as number;
          if (t > 0) {
            const d = strong[k] as number;
            const e = both[k] as number;
            violations += Math.max(0, d - t) + Math.max(0, t - d - e);
          }
          const n = size[k] as number;
          if (n > 0) {
            const off = (sum[k] as number) - n * groupMean;
            imbalance += (off * off) / n;
          }
        }
      }
      V[leaf] = violations;
      B[leaf] = imbalance;
      Q[leaf] = q;
      M[leaf] = m;
      for (let i = 0; i < free.length; i++)
        assign[leaf * free.length + i] = unitOf[base + i] as number;
      leaf++;
      return;
    }
    const g = base + v;
    const p = people[g] as Person;
    const row = cap[p.cls] as Int32Array;
    for (let k = 0; k < K; k++) {
      if ((row[k] as number) === 0) continue;
      row[k] = (row[k] as number) - 1;
      const gained = gain(g, k);
      add(g, k);
      place(v + 1, q + gained, m + moved(g, k));
      // Undo.
      count[k] = (count[k] as number) - 1;
      sum[k] = (sum[k] as number) - p.band;
      if (p.strength === 0) strong[k] = (strong[k] as number) - 1;
      else if (p.strength === 1) both[k] = (both[k] as number) - 1;
      row[k] = (row[k] as number) + 1;
    }
  };
  place(0, qFixed, 0);

  // Selection.
  let vStar = Number.POSITIVE_INFINITY;
  for (let i = 0; i < leaf; i++) vStar = Math.min(vStar, V[i] as number);
  let atVStar = 0;
  let bTotal = 0;
  for (let i = 0; i < leaf; i++)
    if (V[i] === vStar) {
      atVStar++;
      bTotal += B[i] as number;
    }
  const bRand = bTotal / Math.max(atVStar, 1);
  const energy = new Float64Array(leaf);
  let eStar = Number.POSITIVE_INFINITY;
  for (let i = 0; i < leaf; i++) {
    if (V[i] !== vStar) continue;
    const balance =
      !traditional && bRand > TOLERANCE ? (B[i] as number) / bRand : 0;
    energy[i] = balance - LAMBDA_Q * (Q[i] as number);
    eStar = Math.min(eStar, energy[i] as number);
  }
  let atEStar = 0;
  let mMin = Number.POSITIVE_INFINITY;
  for (let i = 0; i < leaf; i++) {
    if (V[i] !== vStar) continue;
    if ((energy[i] as number) <= eStar + TOLERANCE) atEStar++;
    if ((energy[i] as number) <= eStar + EPSILON + TOLERANCE)
      mMin = Math.min(mMin, M[i] as number);
  }
  let eMin = Number.POSITIVE_INFINITY;
  for (let i = 0; i < leaf; i++) {
    if (V[i] !== vStar || M[i] !== mMin) continue;
    if ((energy[i] as number) > eStar + EPSILON + TOLERANCE) continue;
    eMin = Math.min(eMin, energy[i] as number);
  }
  const ties: number[] = [];
  for (let i = 0; i < leaf; i++) {
    if (V[i] !== vStar || M[i] !== mMin) continue;
    if ((energy[i] as number) > eMin + ENERGY_GRAIN) continue;
    ties.push(i);
  }

  // The key of a candidate is a hash over its canonical form: persons sorted
  // by id fill the unit's slots in name order, and the pairs are taken in slot
  // name order. It is computed from tokens, with no text, and the text is only
  // built to split an exact collision.
  const slotNames = freeSlots.flat(2).sort(byName);
  const slotRank = new Map(slotNames.map((name, r) => [name, r]));
  const slotToken = slotNames.map((name) => fnv1a(`slot:${name}`));
  const personToken = free.map((p) => fnv1a(`person:${p.id}`));
  const mix = (h: number, x: number): number => {
    let r = Math.imul(h ^ x, 0x85ebca6b);
    r ^= r >>> 13;
    r = Math.imul(r, 0xc2b2ae35);
    return (r ^ (r >>> 16)) >>> 0;
  };
  const fill = new Int32Array(K * 3);
  const personAt = new Int32Array(slotNames.length);
  // Rank of the slot that the n-th person of a (unit, class) takes.
  const rankOf = (freeSlots as string[][][]).map((perUnit) =>
    perUnit.map((names) =>
      Int32Array.from(names, (name) => slotRank.get(name) as number),
    ),
  );
  const freeClass = Int32Array.from(free, (p) => p.cls);
  const keyOf = (seed: number, index: number): number => {
    fill.fill(0);
    const row = index * free.length;
    for (let i = 0; i < free.length; i++) {
      const cls = freeClass[i] as number;
      const slot = (assign[row + i] as number) * 3 + cls;
      const n = fill[slot] as number;
      fill[slot] = n + 1;
      personAt[
        (
          (rankOf[cls] as Int32Array[])[assign[row + i] as number] as Int32Array
        )[n] as number
      ] = i;
    }
    let h = seed;
    for (let r = 0; r < slotNames.length; r++) {
      h = mix(h, slotToken[r] as number);
      h = mix(h, personToken[personAt[r] as number] as number);
    }
    return h;
  };
  // Candidate text for an exact key collision.
  const arrangementText = (index: number): string => {
    const rows: { slot: string; id: string }[] = [];
    for (let k = 0; k < K; k++)
      for (let cls = 0; cls < 3; cls++) {
        const slots = (freeSlots[cls] as string[][])[k] as string[];
        if (slots.length === 0) continue;
        const ids: string[] = [];
        for (let i = 0; i < free.length; i++)
          if (
            (free[i] as { cls: number }).cls === cls &&
            assign[index * free.length + i] === k
          )
            ids.push((free[i] as { id: string }).id);
        ids.sort(byName);
        for (const [i, slot] of slots.entries())
          rows.push({ slot, id: ids[i] as string });
      }
    return rows
      .sort((a, b) => byName(a.slot, b.slot))
      .map((r) => `${r.slot}:${r.id}`)
      .join(",");
  };
  // Everything above is independent of the game id; what follows is the key and the order inside units.
  const choose = (gameId: string): ChosenGroup => {
    let texts = 0;
    const seed = fnv1a(`${gameId}|`);
    let best = ties[0] as number;
    let bestHash = 0;
    for (const [i, index] of ties.entries()) {
      const hash = keyOf(seed, index);
      if (i === 0 || hash < bestHash) {
        best = index;
        bestHash = hash;
      } else if (hash === bestHash) {
        texts += 2;
        if (arrangementText(index) < arrangementText(best)) best = index;
      }
    }

    // Order inside each unit: a person keeps their previous slot when it lies in
    // the unit, the others follow the per-game hash. Never by band.
    const placed = new Map<string, string>();
    const hashOf = (id: string) => fnv1a(`${gameId}:${id}`);
    for (let k = 0; k < K; k++)
      for (let cls = 0; cls < 3; cls++) {
        const slots = (freeSlots[cls] as string[][])[k] as string[];
        if (slots.length === 0) continue;
        const ids: string[] = [];
        for (let i = 0; i < free.length; i++)
          if (
            (free[i] as { cls: number }).cls === cls &&
            assign[best * free.length + i] === k
          )
            ids.push((free[i] as { id: string }).id);
        ids.sort((a, b) => hashOf(a) - hashOf(b) || byName(a, b));
        const open = new Set(slots);
        const rest: string[] = [];
        for (const id of ids) {
          const prev = previous.get(id);
          if (prev !== undefined && open.has(prev)) {
            placed.set(prev, id);
            open.delete(prev);
          } else rest.push(id);
        }
        const remaining = slots.filter((slot) => open.has(slot));
        for (const [i, slot] of remaining.entries())
          placed.set(slot, rest[i] as string);
      }

    return {
      placed,
      stats: {
        count: leaf,
        vStar,
        atVStar,
        bRand,
        eStar,
        atEStar,
        chosen: {
          v: V[best] as number,
          e: energy[best] as number,
          m: M[best] as number,
        },
        ties: ties.length,
        texts,
      },
    };
  };
  return { choose };
}

/** Stage 1, then the search of each group; `finish` applies the choice for one game id. */
function prepare(input: SmartInput) {
  if (
    new Set(input.players.map((p) => p.personId)).size !== input.players.length
  )
    throw new Error("Duplicate players");
  const stage1 = buildLineup({ ...input, continuity: "position" });
  const previous = new Map<string, string>();
  for (const player of input.players)
    if (player.previous !== undefined)
      previous.set(player.personId, player.previous);

  const groups = (["F", "D"] as Kind[]).map((kind) => {
    const group = stage1.slots.filter((slot) =>
      kind === "F"
        ? slot.position === "C" || slot.position === "W"
        : slot.position === "D",
    );
    return {
      group,
      search: arrangeGroup(input, kind, group, previous),
      movable: group.some((slot) => !slot.locked && slot.personId !== null),
    };
  });
  const finish = (gameId: string): SmartDetail => {
    const issues = [...stage1.issues];
    const slots = stage1.slots.map((slot) => ({ ...slot }));
    const stats = groups.map(({ group, search, movable }) => {
      if (!search) {
        if (movable) issues.push(SIZE_GUARD_ISSUE);
        return null;
      }
      const outcome = search.choose(gameId);
      for (const slot of slots)
        if (
          group.some((entry) => entry.slot === slot.slot) &&
          !slot.locked &&
          slot.personId !== null
        )
          slot.personId = outcome.placed.get(slot.slot) ?? slot.personId;
      return outcome.stats;
    });
    return {
      result: {
        slots,
        spares: stage1.spares,
        short: stage1.short,
        issues,
      },
      forwards: stats[0] ?? null,
      defence: stats[1] ?? null,
    };
  };
  return finish;
}

/** The builder with the numbers the tests check. Callers use `buildSmartLineup`. */
export function buildSmartDetailed(input: SmartInput): SmartDetail {
  return prepare(input)(input.gameId);
}

/**
 * One search, many game ids: what the key and the order inside units do over
 * many games. Valid where stage 1 does not depend on the game id (distinct
 * answer times, no locks to settle): a lock over a position's capacity is
 * released by a per-game hash, so any lock is refused here.
 */
export function buildSmartForGames(
  input: SmartInput,
  gameIds: string[],
): LineupResult[] {
  if (input.locked.length > 0)
    throw new Error("buildSmartForGames takes no locks");
  const finish = prepare(input);
  return gameIds.map((gameId) => finish(gameId).result);
}
