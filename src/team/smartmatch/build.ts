import {
  buildLineup,
  type LineupInput,
  type LineupResult,
  type Slot,
} from "../lineup";

/**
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
};

export type SmartDetail = {
  result: LineupResult;
  forwards: GroupStats | null;
  defence: GroupStats | null;
};

type Kind = "F" | "D";
type Strength = 0 | 1 | 2; // 0 strong, 1 both, 2 weak

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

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

function levelOf(input: SmartInput, id: string, kind: Kind): Level {
  const entry = Object.hasOwn(input.levels, id) ? input.levels[id] : undefined;
  return entry?.[kind] ?? NO_STATS;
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
): { placed: Map<string, string>; stats: GroupStats } | null {
  const traditional = input.method === "traditional";
  const gameId = input.gameId;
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
    const level = levelOf(input, p.id, kind);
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
  const levels = everyone.map((p) => levelOf(input, p.id, kind));

  // Targets and eligibility (SmartMatch) or tiers (Traditional).
  const target: number[] = size.map((n) =>
    kind === "F" ? (n === 3 ? 2 : n === 2 ? 1 : 0) : n === 2 ? 1 : 0,
  );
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
        const u = (levels[i] as Level).u;
        p.strength = p.band - u > cut ? 0 : p.band + u < cut ? 2 : 1;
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
  const ties: number[] = [];
  for (let i = 0; i < leaf; i++) {
    if (V[i] !== vStar || M[i] !== mMin) continue;
    if ((energy[i] as number) > eStar + EPSILON + TOLERANCE) continue;
    const rounded = Math.round((energy[i] as number) * 1e6);
    if (rounded < eMin) {
      eMin = rounded;
      ties.length = 0;
    }
    if (rounded === eMin) ties.push(i);
  }

  // Each candidate in canonical form: persons sorted by id fill the unit's
  // slots in name order. The key breaks the last tie.
  const arrangementOf = (index: number) => {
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
    return rows.sort((a, b) => byName(a.slot, b.slot));
  };
  let best = ties[0] as number;
  let bestHash = 0;
  let bestText = "";
  ties.forEach((index, i) => {
    const text = arrangementOf(index)
      .map((r) => `${r.slot}:${r.id}`)
      .join(",");
    const hash = fnv1a(`${gameId}|${text}`);
    if (i === 0 || hash < bestHash || (hash === bestHash && text < bestText)) {
      best = index;
      bestHash = hash;
      bestText = text;
    }
  });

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
    },
  };
}

/** The builder with the numbers the tests check. Callers use `buildSmartLineup`. */
export function buildSmartDetailed(input: SmartInput): SmartDetail {
  const stage1 = buildLineup({ ...input, continuity: "position" });
  const previous = new Map<string, string>();
  for (const player of input.players)
    if (player.previous !== undefined)
      previous.set(player.personId, player.previous);

  const slots = stage1.slots.map((slot) => ({ ...slot }));
  const run = (kind: Kind): GroupStats | null => {
    const group = slots.filter((slot) =>
      kind === "F"
        ? slot.position === "C" || slot.position === "W"
        : slot.position === "D",
    );
    const outcome = arrangeGroup(input, kind, group, previous);
    if (!outcome) return null;
    for (const slot of group)
      if (!slot.locked && slot.personId !== null)
        slot.personId = outcome.placed.get(slot.slot) ?? slot.personId;
    return outcome.stats;
  };
  const forwards = run("F");
  const defence = run("D");
  return {
    result: {
      slots,
      spares: stage1.spares,
      short: stage1.short,
      issues: stage1.issues,
    },
    forwards,
    defence,
  };
}

export function buildSmartLineup(input: SmartInput): LineupResult {
  return buildSmartDetailed(input).result;
}
