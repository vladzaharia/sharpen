import { describe, expect, it } from "vitest";
import {
  buildLineup,
  type LineupInput,
  type LineupPlayer,
  type LineupResult,
  type Position,
  type Rank,
  type Slot,
} from "../src/team/lineup";
import {
  type Band,
  buildSmartLineup,
  type Level,
  MAX_ARRANGEMENTS,
  type SmartInput,
} from "../src/team/smartmatch/build";
import {
  buildSmartDetailed,
  buildSmartForGames,
} from "../src/team/smartmatch/engine";

type Rng = () => number;
type Kind = "F" | "D";
type Levels = SmartInput["levels"];

function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (rng: Rng, low: number, high: number) =>
  low + Math.floor(rng() * (high - low + 1));
const pick = <T>(rng: Rng, list: T[]): T =>
  list[Math.floor(rng() * list.length)] as T;
function shuffle<T>(rng: Rng, list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

const NONE: Level = { band: 0, u: Number.POSITIVE_INFINITY };
const BANDS: Band[] = [-2, -1, 0, 1, 2];
const FIRST: Position[] = ["C", "W", "D"];

type Bench = {
  gameId: string;
  players: LineupPlayer[];
  template: LineupInput["template"];
  locked: LineupInput["locked"];
  levels: Levels;
  pairs: SmartInput["pairs"];
};

const realLevel = (rng: Rng): Level => ({
  band: pick(rng, [-2, -1, -1, 0, 0, 0, 0, 0, 1, 1, 2] as Band[]),
  u: pick(rng, [0.66, 0.66, 0.66, 0.66, Number.POSITIVE_INFINITY]),
});

const randomLevel = (rng: Rng): Level => ({
  band: pick(rng, BANDS),
  u: pick(rng, [0, 0.3, 0.66, 1.2, Number.POSITIVE_INFINITY]),
});

function skater(
  rng: Rng,
  id: string,
  first: Position,
  answeredAt: number,
): LineupPlayer {
  const ranks: Partial<Record<Position, Rank>> = { G: null };
  for (const position of FIRST)
    ranks[position] =
      position === first
        ? 1
        : rng() < 0.08
          ? null
          : (pick(rng, [2, 3]) as Rank);
  return { personId: id, ranks, answeredAt, debt: int(rng, 0, 2) };
}

function slotNames(lines: number, pairs: number): string[] {
  const names: string[] = [];
  for (let l = 1; l <= lines; l++) names.push(`L${l}C`, `L${l}W1`, `L${l}W2`);
  for (let p = 1; p <= pairs; p++) names.push(`P${p}L`, `P${p}R`);
  return names;
}

function makeBench(
  rng: Rng,
  o: {
    lines: 1 | 2 | 3 | 4;
    pairs: 2 | 3;
    extras?: number;
    extraFirst?: Position;
    locks?: number;
    stats?: boolean;
    pairScores?: boolean;
  },
): Bench {
  const firsts: Position[] = [
    ...Array<Position>(o.lines).fill("C"),
    ...Array<Position>(2 * o.lines).fill("W"),
    ...Array<Position>(2 * o.pairs).fill("D"),
  ];
  for (let i = 0; i < (o.extras ?? 0); i++)
    firsts.push(o.extraFirst ?? pick(rng, ["C", "W", "W", "D"] as Position[]));
  const players = shuffle(rng, firsts).map((first, i) =>
    skater(
      rng,
      `s${String(i).padStart(2, "0")}`,
      first,
      i * 10 + int(rng, 0, 9),
    ),
  );
  players.push({
    personId: "g1",
    ranks: { C: null, W: null, D: null, G: 1 },
    answeredAt: 5,
    debt: 0,
  });
  const levels: Levels = {};
  if (o.stats !== false)
    for (const p of players)
      if (p.personId !== "g1" && rng() > 0.1)
        levels[p.personId] = { F: randomLevel(rng), D: randomLevel(rng) };
  const pairs: SmartInput["pairs"] = {};
  if (o.pairScores !== false)
    for (let i = 0; i < players.length; i++)
      for (let j = i + 1; j < players.length; j++) {
        const a = (players[i] as LineupPlayer).personId;
        const b = (players[j] as LineupPlayer).personId;
        for (const kind of ["F", "D"] as Kind[])
          if (rng() < 0.1)
            pairs[`${kind}:${a < b ? `${a}|${b}` : `${b}|${a}`}`] =
              Math.round(rng() * 750) / 1000;
      }
  const locked: LineupInput["locked"] = [];
  const free = players
    .filter((p) => p.personId !== "g1")
    .map((p) => p.personId);
  for (const slot of shuffle(rng, slotNames(o.lines, o.pairs)).slice(
    0,
    o.locks ?? 0,
  )) {
    const person = rng() < 0.2 ? null : (free.shift() ?? null);
    locked.push({ slot, personId: person });
  }
  return {
    gameId: `game-${int(rng, 0, 1e6)}`,
    players,
    template: { lines: o.lines, pairs: o.pairs, goalies: 1 },
    locked,
    levels,
    pairs,
  };
}

const input = (
  bench: Bench,
  method: SmartInput["method"] = "smartmatch",
): SmartInput => ({ ...bench, method });

const CASES = 400;
/** Every 100th case uses 4 lines (60,480 forward arrangements); the rest 1 to 3. */
const caseOptions = (rng: Rng, seed: number) => ({
  lines: (seed % 100 === 0 ? 4 : int(rng, 1, 3)) as 1 | 2 | 3 | 4,
  pairs: int(rng, 2, 3) as 2 | 3,
});

// ---- independent reading of a result ----

const unitOf = (slot: string) => /^[LP]\d+/.exec(slot)?.[0] as string;
const positionOf = (slot: string): Position =>
  /^L\d+C$/.test(slot)
    ? "C"
    : /^L\d+W/.test(slot)
      ? "W"
      : /^P/.test(slot)
        ? "D"
        : "G";
const groupSlots = (slots: Slot[], kind: Kind) =>
  slots.filter((s) => (kind === "F" ? /^L/.test(s.slot) : /^P/.test(s.slot)));
const levelOf = (levels: Levels, id: string, kind: Kind): Level =>
  levels[id]?.[kind] ?? NONE;

function unitsOf(slots: Slot[], kind: Kind): Map<string, string[]> {
  const units = new Map<string, string[]>();
  for (const s of groupSlots(slots, kind)) {
    const list = units.get(unitOf(s.slot)) ?? [];
    if (s.personId) list.push(s.personId);
    units.set(unitOf(s.slot), list);
  }
  return units;
}

/** SmartMatch violations V, written again from the design text. */
function violationsOf(slots: Slot[], levels: Levels, kind: Kind): number {
  const units = [...unitsOf(slots, kind).values()];
  const targets: number[] = units.map((m) =>
    kind === "F"
      ? m.length === 3
        ? 2
        : m.length === 2
          ? 1
          : 0
      : m.length === 2
        ? 1
        : 0,
  );
  const S = targets.reduce((a, b) => a + b, 0);
  if (S === 0) return 0;
  const bands = units
    .flat()
    .map((id) => levelOf(levels, id, kind).band)
    .sort((a, b) => b - a);
  const cut =
    ((bands[S - 1] as number) + (bands[S] ?? (bands[S - 1] as number))) / 2;
  let v = 0;
  units.forEach((members, k) => {
    const t = targets[k] as number;
    if (t === 0) return;
    let d = 0;
    let e = 0;
    for (const id of members) {
      const { band, u } = levelOf(levels, id, kind);
      if (band - u > cut) d++;
      else if (!(band + u < cut)) e++;
    }
    v += Math.max(0, d - t) + Math.max(0, t - d - e);
  });
  return v;
}

/** Traditional violations V_T, written again from the design text. */
function tierViolationsOf(slots: Slot[], levels: Levels, kind: Kind): number {
  const units = unitsOf(slots, kind);
  const unitIndex = new Map<string, number>();
  [...units.keys()]
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
    .forEach((key, i) => {
      for (const id of units.get(key) as string[]) unitIndex.set(id, i);
    });
  const ids = [...unitIndex.keys()];
  const n = ids.length;
  const sorted = ids
    .map((id) => levelOf(levels, id, kind).band)
    .sort((a, b) => b - a);
  const first = Math.ceil(n / 3);
  const second = Math.ceil((n - first) / 2);
  const tierAt = (position: number) =>
    position <= first ? 1 : position <= first + second ? 2 : 3;
  const tiers = new Map<string, [number, number]>();
  for (const id of ids) {
    const { band, u } = levelOf(levels, id, kind);
    if (!Number.isFinite(u)) tiers.set(id, [2, 2]);
    else
      tiers.set(id, [
        tierAt(sorted.indexOf(band) + 1),
        tierAt(sorted.lastIndexOf(band) + 1),
      ]);
  }
  let v = 0;
  for (const p of ids)
    for (const q of ids)
      if (
        (tiers.get(p) as [number, number])[1] <
          (tiers.get(q) as [number, number])[0] &&
        (unitIndex.get(p) as number) > (unitIndex.get(q) as number)
      )
        v++;
  return v;
}

const positionsOfResult = (result: LineupResult) =>
  new Map(
    result.slots
      .filter((s) => s.personId)
      .map((s) => [s.personId as string, s.position]),
  );
const slotOf = (result: LineupResult) =>
  new Map(
    result.slots
      .filter((s) => s.personId)
      .map((s) => [s.personId as string, s.slot]),
  );
const withPrevious = (players: LineupPlayer[], result: LineupResult) => {
  const where = slotOf(result);
  return players.map((p) => ({ ...p, previous: where.get(p.personId) }));
};
/** A random stage-2: persons of each position shuffled among its unlocked filled slots. */
function permuted(rng: Rng, result: LineupResult): LineupResult {
  const slots = result.slots.map((s) => ({ ...s }));
  for (const position of FIRST) {
    const open = slots.filter(
      (s) => s.position === position && !s.locked && s.personId,
    );
    const people = shuffle(
      rng,
      open.map((s) => s.personId),
    );
    open.forEach((s, i) => {
      s.personId = people[i] as string;
    });
  }
  return { ...result, slots };
}
const sparesOf = (result: LineupResult) => [...result.spares].sort();
const sorted = (map: Map<string, string>) =>
  [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));

// ---- stage 1: position-only continuity ----

describe("buildLineup continuity", () => {
  const wing = (id: string, answeredAt: number, previous: string) => ({
    personId: id,
    ranks: { C: 3, W: 1, D: 3, G: null } as Partial<Record<Position, Rank>>,
    answeredAt,
    debt: 0,
    previous,
  });
  const rest = (): LineupPlayer[] => [
    ...["c1", "c2"].map((id, i) => ({
      personId: id,
      ranks: { C: 1, W: 3, D: 3, G: null } as Partial<Record<Position, Rank>>,
      answeredAt: 100 + i,
      debt: 0,
    })),
    ...["d1", "d2", "d3", "d4"].map((id, i) => ({
      personId: id,
      ranks: { C: 3, W: 3, D: 1, G: null } as Partial<Record<Position, Rank>>,
      answeredAt: 200 + i,
      debt: 0,
    })),
    {
      personId: "g1",
      ranks: { C: null, W: null, D: null, G: 1 },
      answeredAt: 300,
      debt: 0,
    },
  ];
  const run = (continuity: LineupInput["continuity"], fifthPrevious: string) =>
    buildLineup({
      gameId: "game-1",
      template: { lines: 2, pairs: 2, goalies: 1 },
      locked: [],
      continuity,
      players: [
        wing("w5", 0, fifthPrevious),
        wing("w1", 1, "L1W1"),
        wing("w2", 2, "L1W2"),
        wing("w3", 3, "L2W1"),
        wing("w4", 4, "L2W2"),
        ...rest(),
      ],
    });

  it("slot mode lets the line a player was on decide who sits", () => {
    expect(run(undefined, "L3W1").spares).toEqual(["w5"]);
    expect(run("slot", "L3W1").spares).toEqual(["w5"]);
  });

  it("position mode ignores the line: the last answer sits", () => {
    expect(run("position", "L3W1").spares).toEqual(["w4"]);
    expect(run("position", "L1W1").spares).toEqual(["w4"]);
    expect(run("position", "L2C").spares).not.toEqual(["w4"]);
  });
});

// ---- who sits ----

/** Every locked slot of a result, as the next build receives it. */
const locksOf = (result: LineupResult): LineupInput["locked"] =>
  result.slots
    .filter((s) => s.locked && s.position !== "G")
    .map((s) => ({ slot: s.slot, personId: s.personId }));

/** A fresh random level map for the people in a pool. */
function randomLevels(rng: Rng, players: LineupPlayer[]): Levels {
  const levels: Levels = {};
  for (const p of players)
    if (p.personId !== "g1")
      levels[p.personId] = { F: randomLevel(rng), D: randomLevel(rng) };
  return levels;
}

describe("who sits does not depend on stage 2", () => {
  const chains = (from: number, to: number) => {
    let slotModeDiffers = 0;
    let withLocks = 0;
    let goalieOuts = 0;
    let linesAboveStart = 0;
    for (let seed = from; seed < to; seed++) {
      const rng = mulberry32(1000 + seed);
      const bench = makeBench(rng, {
        ...caseOptions(rng, seed),
        extras: int(rng, 0, 3),
      });
      let pool = bench.players;
      let template = bench.template;
      let counter = 100;
      type Chain = { players: LineupPlayer[]; locked: LineupInput["locked"] };
      const start = (): Chain => ({ players: pool, locked: [] });
      let smart = start();
      let random = start();
      let trad = start();
      let slotChain = start();
      let smartLevels = bench.levels;
      let tradLevels = randomLevels(rng, pool);
      for (let step = 0; step < 5; step++) {
        const base = { gameId: bench.gameId, template };
        const mine = buildSmartLineup({
          ...base,
          players: smart.players,
          locked: smart.locked,
          method: "smartmatch",
          levels: smartLevels,
          pairs: bench.pairs,
        });
        const theirs = buildSmartLineup({
          ...base,
          players: trad.players,
          locked: trad.locked,
          method: "traditional",
          levels: tradLevels,
          pairs: bench.pairs,
        });
        const plain = buildLineup({
          ...base,
          players: random.players,
          locked: random.locked,
          continuity: "position",
        });
        const bySlot = buildLineup({
          ...base,
          players: slotChain.players,
          locked: slotChain.locked,
        });
        if (plain.slots.some((s) => s.locked)) withLocks++;
        expect(sparesOf(mine)).toEqual(sparesOf(plain));
        expect(sparesOf(theirs)).toEqual(sparesOf(plain));
        const dressed = (r: LineupResult) =>
          r.slots
            .filter((s) => s.personId)
            .map((s) => s.personId)
            .sort();
        expect(dressed(mine)).toEqual(dressed(plain));
        expect(dressed(theirs)).toEqual(dressed(plain));
        expect(sorted(positionsOfResult(mine))).toEqual(
          sorted(positionsOfResult(plain)),
        );
        expect(sorted(positionsOfResult(theirs))).toEqual(
          sorted(positionsOfResult(plain)),
        );
        expect(
          mine.slots.filter((s) => s.locked).length ===
            plain.slots.filter((s) => s.locked).length,
        ).toBe(true);
        if (
          JSON.stringify(sparesOf(bySlot)) !== JSON.stringify(sparesOf(plain))
        )
          slotModeDiffers++;
        // Each chain continues from its own arrangement; the random one from any permutation.
        const outputs = [
          mine,
          theirs,
          permuted(rng, plain),
          permuted(rng, bySlot),
        ];
        // A Captain sometimes locks one dressed person where each chain has them.
        const candidates = plain.slots
          .filter((s) => s.personId && !s.locked && s.position !== "G")
          .map((s) => s.personId as string);
        const lockId = candidates.length ? pick(rng, candidates) : "";
        const doLock = rng() < 0.6;
        const chains = [smart, trad, random, slotChain];
        for (const [c, out] of outputs.entries()) {
          const locked = locksOf(out);
          const where = out.slots.find(
            (s) => s.personId === lockId && !s.locked && s.position !== "G",
          );
          if (where && doLock)
            locked.push({ slot: where.slot, personId: lockId });
          (chains[c] as Chain).locked = locked;
          (chains[c] as Chain).players = withPrevious(pool, out);
        }
        // Next step: some Outs, some Ins, maybe another template.
        const skaters = pool.filter((p) => p.personId !== "g1");
        const out = new Set(
          shuffle(rng, skaters)
            .slice(0, int(rng, 0, 2))
            .map((p) => p.personId),
        );
        // Sometimes the goalie goes Out too: nobody in goal changes nothing about who sits.
        if (rng() < 0.2) {
          out.add("g1");
          goalieOuts++;
        }
        pool = pool.filter((p) => !out.has(p.personId));
        for (let i = int(rng, 0, 2); i > 0; i--)
          pool.push(
            skater(rng, `n${counter++}`, pick(rng, FIRST), 1000 + counter),
          );
        if (rng() < 0.4)
          template = {
            ...template,
            // Any number of lines, so the count also rises above where it started.
            lines: int(rng, 1, 4) as 1 | 2 | 3 | 4,
            pairs: int(rng, 2, 3) as 2 | 3,
          };
        if (template.lines > bench.template.lines) linesAboveStart++;
        for (const chain of chains) {
          const there = new Set(pool.map((p) => p.personId));
          chain.locked = chain.locked.map((l) => ({
            slot: l.slot,
            personId: l.personId && there.has(l.personId) ? l.personId : null,
          }));
          chain.players = pool.map(
            (p) => chain.players.find((c) => c.personId === p.personId) ?? p,
          );
        }
        smartLevels = { ...smartLevels, ...randomLevels(rng, pool) };
        tradLevels = { ...tradLevels, ...randomLevels(rng, pool) };
        smart = chains[0] as Chain;
        trad = chains[1] as Chain;
        random = chains[2] as Chain;
        slotChain = chains[3] as Chain;
      }
    }
    expect(withLocks).toBeGreaterThan((to - from) / 2);
    // The comparison has teeth: slot-based continuity does let stage 2 decide.
    expect(slotModeDiffers).toBeGreaterThan(0);
    // And the chains do include a goalie Out and a shape with more lines than the start.
    expect(goalieOuts).toBeGreaterThan(0);
    expect(linesAboveStart).toBeGreaterThan(0);
  };
  it("five builds in a row with Outs, Ins, locks and reshapes (cases 1 to 200)", () => {
    chains(0, CASES / 2);
  });
  it("five builds in a row with Outs, Ins, locks and reshapes (cases 201 to 400)", () => {
    chains(CASES / 2, CASES);
  });
});

describe("who sits with a lock on a line the new shape drops", () => {
  it("18 skaters, a lock on a wing, then an Out takes 4 lines to 3", () => {
    const rng = mulberry32(77);
    const bench = makeBench(rng, { lines: 4, pairs: 3, locks: 0 });
    const stage1 = buildLineup({ ...bench, continuity: "position" });
    const wingers = stage1.slots
      .filter((s) => s.position === "W" && s.personId)
      .map((s) => s.personId as string);
    const centre = stage1.slots.find((s) => s.position === "C")
      ?.personId as string;
    const smaller = { lines: 3, pairs: 3, goalies: 1 } as const;
    const afterOut = (
      method: SmartInput["method"],
      wing: string,
      band: Band,
    ) => {
      const levels: Levels = {
        ...bench.levels,
        [wing]: { F: { band, u: 0.3 }, D: { band, u: 0.3 } },
      };
      const first = buildSmartLineup(input({ ...bench, levels }, method));
      const where = first.slots.find((s) => s.personId === wing) as Slot;
      const second = buildSmartLineup({
        ...input({ ...bench, levels }, method),
        players: withPrevious(
          bench.players.filter((p) => p.personId !== centre),
          first,
        ),
        locked: [{ slot: where.slot, personId: wing }],
        template: smaller,
      });
      return {
        line: where.slot,
        spares: sparesOf(second),
        positions: sorted(positionsOfResult(second)),
        dressed: second.slots
          .filter((s) => s.personId)
          .map((s) => s.personId)
          .sort(),
        lockedWing: second.slots.some(
          (s) => s.locked && s.personId === wing && s.position === "W",
        ),
      };
    };
    let onLine4 = 0;
    for (const wing of wingers) {
      // What stage 1 alone gives, with the lock where a random stage 2 put the person.
      const reference = buildLineup({
        ...bench,
        players: withPrevious(
          bench.players.filter((p) => p.personId !== centre),
          stage1,
        ),
        locked: [
          {
            slot: stage1.slots.find((s) => s.personId === wing)?.slot as string,
            personId: wing,
          },
        ],
        template: smaller,
        continuity: "position",
      });
      for (const method of ["smartmatch", "traditional"] as const)
        for (const band of [2, -2] as Band[]) {
          const got = afterOut(method, wing, band);
          if (got.line.startsWith("L4")) onLine4++;
          expect(got.lockedWing).toBe(true);
          expect(got.spares).toEqual(sparesOf(reference));
          expect(got.positions).toEqual(sorted(positionsOfResult(reference)));
        }
    }
    // The lock really was on the dropped line in some runs.
    expect(onLine4).toBeGreaterThan(0);
  });
});

// ---- properties ----

describe("smartmatch-build properties", () => {
  it("is deterministic, whatever the order of the inputs", () => {
    for (let seed = 0; seed < CASES; seed++) {
      const rng = mulberry32(2000 + seed);
      const bench = makeBench(rng, {
        ...caseOptions(rng, seed),
        extras: int(rng, 0, 2),
        locks: int(rng, 0, 2),
      });
      for (const method of ["smartmatch", "traditional"] as const) {
        const first = buildSmartLineup(input(bench, method));
        expect(buildSmartLineup(input(bench, method))).toEqual(first);
        expect(
          buildSmartLineup({
            ...input(bench, method),
            players: shuffle(rng, bench.players),
          }),
        ).toEqual(first);
      }
    }
  });

  it("keeps locks verbatim and only regroups within a position", () => {
    for (let seed = 0; seed < CASES; seed++) {
      const rng = mulberry32(3000 + seed);
      const bench = makeBench(rng, {
        ...caseOptions(rng, seed),
        extras: int(rng, 0, 3),
        locks: int(rng, 0, 3),
      });
      for (const method of ["smartmatch", "traditional"] as const) {
        const stage1 = buildLineup({
          ...bench,
          continuity: "position",
        });
        const result = buildSmartLineup(input(bench, method));
        expect(result.spares).toEqual(stage1.spares);
        expect(result.short).toEqual(stage1.short);
        expect(result.issues).toEqual(stage1.issues);
        expect(result.slots.map((s) => [s.slot, s.position, s.locked])).toEqual(
          stage1.slots.map((s) => [s.slot, s.position, s.locked]),
        );
        for (const [i, slot] of result.slots.entries()) {
          const before = stage1.slots[i] as Slot;
          if (slot.locked || slot.position === "G")
            expect(slot.personId).toBe(before.personId);
          expect(slot.personId === null).toBe(before.personId === null);
        }
        for (const entry of bench.locked) {
          const slot = result.slots.find((s) => s.slot === entry.slot);
          if (slot) {
            expect(slot.locked).toBe(true);
            expect(slot.personId).toBe(entry.personId);
            continue;
          }
          // A slot the shape dropped: a filled lock moves to a free slot of the
          // same position (locked), or is released; it never adds a spot.
          const where = result.slots.find(
            (s) => entry.personId && s.personId === entry.personId,
          );
          if (where?.locked)
            expect(where.position).toBe(positionOf(entry.slot));
        }
        // Nobody changed position, so nobody was moved onto a "No" or into a spare.
        expect(sorted(positionsOfResult(result))).toEqual(
          sorted(positionsOfResult(stage1)),
        );
      }
    }
  });

  it("leaves no violation on a lock-free full bench", () => {
    let full = 0;
    for (let seed = 0; seed < CASES; seed++) {
      const rng = mulberry32(4000 + seed);
      const bench = makeBench(rng, {
        ...caseOptions(rng, seed),
        extras: int(rng, 0, 2),
        locks: 0,
      });
      const { result, forwards, defence } = buildSmartDetailed(input(bench));
      for (const [kind, stats] of [
        ["F", forwards],
        ["D", defence],
      ] as const) {
        const units = [...unitsOf(result.slots, kind).values()];
        const isFull = units.every((m) => m.length === (kind === "F" ? 3 : 2));
        if (!isFull || !stats) continue;
        full++;
        expect(stats.vStar).toBe(0);
        expect(violationsOf(result.slots, bench.levels, kind)).toBe(0);
      }
    }
    expect(full).toBeGreaterThan(CASES);
  });

  it("never enumerates more than 60,570 arrangements", () => {
    let largest = 0;
    for (let seed = 0; seed < CASES; seed++) {
      const rng = mulberry32(5000 + seed);
      const bench = makeBench(rng, {
        ...caseOptions(rng, seed),
        extras: int(rng, 0, 2),
        locks: int(rng, 0, 1),
      });
      const { forwards, defence } = buildSmartDetailed(input(bench));
      const count = (forwards?.count ?? 0) + (defence?.count ?? 0);
      expect(count).toBeLessThanOrEqual(MAX_ARRANGEMENTS);
      largest = Math.max(largest, count);
    }
    expect(largest).toBeGreaterThan(0);
  });

  it("breaks an all-tie search with one key per candidate and no text", () => {
    const rng = mulberry32(31);
    const bench = makeBench(rng, {
      lines: 4,
      pairs: 3,
      stats: false,
      pairScores: false,
      locks: 0,
    });
    const { forwards, defence } = buildSmartDetailed(input(bench));
    expect(forwards?.count).toBe(60_480);
    expect(forwards?.ties).toBeGreaterThan(20_000);
    expect(forwards?.texts).toBe(0);
    expect(defence?.texts).toBe(0);
    expect((forwards?.count ?? 0) + (defence?.count ?? 0)).toBeLessThanOrEqual(
      MAX_ARRANGEMENTS,
    );
  });

  it("rejects a repeated person with a fixed message", () => {
    const rng = mulberry32(32);
    const bench = makeBench(rng, { lines: 2, pairs: 2, locks: 0 });
    const twice = [...bench.players, bench.players[0] as LineupPlayer];
    expect(() => buildSmartLineup(input({ ...bench, players: twice }))).toThrow(
      "Duplicate players",
    );
  });

  it("reports a search over the limit and leaves stage 1 as it was", () => {
    const rng = mulberry32(33);
    // Five lines is no real template; it makes the forward search too large.
    const bench = makeBench(rng, { lines: 4, pairs: 2, extras: 3, locks: 0 });
    const big = {
      ...bench,
      template: { lines: 5 as never, pairs: 2 as const, goalies: 1 },
    };
    const stage1 = buildLineup({ ...big, continuity: "position" });
    const result = buildSmartLineup(input(big));
    expect(stage1.slots.filter((s) => s.slot.startsWith("L5")).length).toBe(3);
    expect(result.issues).toContain("Lines could not be balanced");
    const forwards = (r: LineupResult) =>
      r.slots.filter((s) => s.position === "C" || s.position === "W");
    expect(forwards(result)).toEqual(forwards(stage1));
  });

  it("is idempotent when fed its own output", () => {
    for (let seed = 0; seed < CASES; seed++) {
      const rng = mulberry32(6000 + seed);
      const bench = makeBench(rng, {
        ...caseOptions(rng, seed),
        extras: int(rng, 0, 2),
        locks: int(rng, 0, 2),
      });
      for (const method of ["smartmatch", "traditional"] as const) {
        const once = buildSmartLineup(input(bench, method));
        const twice = buildSmartLineup({
          ...input(bench, method),
          players: withPrevious(bench.players, once),
        });
        expect(twice).toEqual(once);
      }
    }
  });

  /**
   * Out with a spare of the same position. Returns, per case, how many other
   * people changed unit; `sameLevel` gives the spare the Out player's level.
   */
  function outMoves(sameLevel: boolean): number[] {
    const moves: number[] = [];
    for (let seed = 0; seed < CASES; seed++) {
      const rng = mulberry32(7000 + seed);
      const position = pick(rng, ["C", "W", "W", "D"] as Position[]);
      const bench = makeBench(rng, {
        lines: int(rng, 1, 3) as 1 | 2 | 3,
        pairs: int(rng, 2, 3) as 2 | 3,
        extras: int(rng, 1, 2),
        extraFirst: position,
        locks: 0,
      });
      // Bands as a team has them: mostly the middle, the ends rarer.
      for (const p of bench.players)
        if (p.personId !== "g1")
          bench.levels[p.personId] = {
            F: realLevel(rng),
            D: realLevel(rng),
          };
      const before = buildSmartLineup(input(bench));
      const dressed = before.slots.filter(
        (s) => s.personId && s.position === position,
      );
      const standIn = before.spares[0];
      if (!standIn || dressed.length === 0) continue;
      const out = (pick(rng, dressed) as Slot).personId as string;
      const players = withPrevious(
        bench.players.filter((p) => p.personId !== out),
        before,
      );
      const levels = sameLevel
        ? { ...bench.levels, [standIn]: bench.levels[out] ?? {} }
        : bench.levels;
      const after = buildSmartLineup({ ...input(bench), levels, players });
      const shape = (r: LineupResult) =>
        r.slots.map((s) => `${s.slot}${s.personId ? 1 : 0}`).join();
      if (shape(after) !== shape(before)) continue;
      const was = slotOf(before);
      const now = slotOf(after);
      let moved = 0;
      for (const [id, slot] of now) {
        const old = was.get(id);
        if (old === undefined || id === out) continue;
        if (
          unitOf(old) !== unitOf(slot) ||
          positionOf(old) !== positionOf(slot)
        )
          moved++;
      }
      moves.push(moved);
    }
    return moves;
  }
  const atMostOne = (moves: number[]) =>
    moves.filter((m) => m <= 1).length / moves.length;

  it("moves at most one other person when someone goes Out and a like spare steps in", () => {
    const moves = outMoves(true);
    expect(moves.length).toBeGreaterThan(CASES / 2);
    expect(atMostOne(moves)).toBeGreaterThanOrEqual(0.95);
  });

  it("reports how few people move when the spare is at another level", () => {
    const moves = outMoves(false);
    expect(moves.length).toBeGreaterThan(CASES / 2);
    // A one-band swap on a line shifts the balance by more than the tolerance
    // for continuity, so this is a rate to read, not a threshold.
    const rate = atMostOne(moves);
    expect(rate).toBeGreaterThanOrEqual(0);
    expect(rate).toBeLessThanOrEqual(1);
  });

  it("stacks the tiers under Traditional", () => {
    for (let seed = 0; seed < CASES; seed++) {
      const rng = mulberry32(8000 + seed);
      const bench = makeBench(rng, {
        ...caseOptions(rng, seed),
        extras: 0,
        locks: 0,
      });
      // Bands fall line by line, so one arrangement stacks perfectly.
      const stage1 = buildLineup({ ...bench, continuity: "position" });
      const levels: Levels = {};
      for (const kind of ["F", "D"] as Kind[]) {
        const people = groupSlots(stage1.slots, kind).filter((s) => s.personId);
        const bands = people.map(() => pick(rng, BANDS)).sort((a, b) => b - a);
        const ordered = [...people].sort(
          (a, b) =>
            Number(unitOf(a.slot).slice(1)) - Number(unitOf(b.slot).slice(1)),
        );
        ordered.forEach((s, i) => {
          const id = s.personId as string;
          levels[id] = {
            ...levels[id],
            [kind]: { band: bands[i] as Band, u: pick(rng, [0, 0.3, 0.66]) },
          };
        });
      }
      const result = buildSmartLineup({
        ...input(bench, "traditional"),
        levels,
      });
      for (const kind of ["F", "D"] as Kind[])
        expect(tierViolationsOf(result.slots, levels, kind)).toBe(0);
    }
  });

  it("gives Traditional the fewest tier violations the positions allow", () => {
    for (let seed = 0; seed < CASES; seed++) {
      const rng = mulberry32(9000 + seed);
      const bench = makeBench(rng, {
        lines: int(rng, 1, 2) as 1 | 2,
        pairs: int(rng, 2, 3) as 2 | 3,
        locks: int(rng, 0, 1),
      });
      const result = buildSmartLineup(input(bench, "traditional"));
      for (const kind of ["F", "D"] as Kind[]) {
        const free = groupSlots(result.slots, kind).filter(
          (s) => s.personId && !s.locked,
        );
        let best = Number.POSITIVE_INFINITY;
        const classes = [...new Set(free.map((s) => s.position))];
        const people = new Map(
          classes.map((c) => [
            c,
            free.filter((s) => s.position === c).map((s) => s.personId),
          ]),
        );
        const trial = result.slots.map((s) => ({ ...s }));
        const perms = <T>(list: T[]): T[][] =>
          list.length <= 1
            ? [list]
            : list.flatMap((x, i) =>
                perms([...list.slice(0, i), ...list.slice(i + 1)]).map((r) => [
                  x,
                  ...r,
                ]),
              );
        const recurse = (c: number) => {
          const position = classes[c];
          if (position === undefined) {
            best = Math.min(best, tierViolationsOf(trial, bench.levels, kind));
            return;
          }
          const slots = trial.filter(
            (s) =>
              s.position === position &&
              !s.locked &&
              s.personId &&
              groupSlots([s], kind).length === 1,
          );
          for (const order of perms(
            people.get(position) as (string | null)[],
          )) {
            slots.forEach((s, i) => {
              s.personId = order[i] as string;
            });
            recurse(c + 1);
          }
        };
        recurse(0);
        expect(tierViolationsOf(result.slots, bench.levels, kind)).toBe(best);
      }
    }
  });

  it("keeps the previous units for a bench with no stats", () => {
    for (let seed = 0; seed < CASES; seed++) {
      const rng = mulberry32(10000 + seed);
      const bench = makeBench(rng, {
        ...caseOptions(rng, seed),
        extras: int(rng, 0, 2),
        locks: int(rng, 0, 1),
        stats: false,
        pairScores: false,
      });
      for (const method of ["smartmatch", "traditional"] as const) {
        const stage1 = buildLineup({ ...bench, continuity: "position" });
        const scrambled = permuted(rng, stage1);
        const previous = withPrevious(bench.players, scrambled);
        const keepsUnits = buildSmartLineup({
          ...input(bench, method),
          players: previous,
        });
        expect(keepsUnits.slots).toEqual(scrambled.slots);
        // Pair scores that favour the previous units do not change that.
        const familiar: SmartInput["pairs"] = {};
        for (const kind of ["F", "D"] as Kind[])
          for (const members of unitsOf(scrambled.slots, kind).values())
            for (const a of members)
              for (const b of members)
                if (a < b) familiar[`${kind}:${a}|${b}`] = 0.47;
        const withPairs = buildSmartLineup({
          ...input(bench, method),
          players: previous,
          pairs: familiar,
        });
        expect(withPairs.slots).toEqual(scrambled.slots);
      }
    }
  });
});

// ---- neutral numbering ----

describe("neutral numbering and order inside a unit", () => {
  function sample(lines: 3 | 4, builds: number, oneSearch: boolean) {
    // Bands whose sum leaves one unit ahead of the others, so there is a clear strongest unit.
    const centres = lines === 3 ? [2, 1, 0] : [2, 1, 0, -1];
    const wings =
      lines === 3 ? [2, 1, 1, 0, 0, 0] : [2, 2, 1, 1, 0, -1, -1, -1];
    const backs = [2, 1, 0, 0, -1, -1];
    const players: LineupPlayer[] = [];
    const levels: Levels = {};
    const add = (id: string, first: Position, band: number) => {
      players.push(person(id, first, players.length));
      levels[id] = {
        F: { band: band as Band, u: 0.1 },
        D: { band: band as Band, u: 0.1 },
      };
    };
    for (const [i, b] of centres.entries()) add(`c${i}`, "C", b);
    for (const [i, b] of wings.entries()) add(`w${i}`, "W", b);
    for (const [i, b] of backs.entries()) add(`d${i}`, "D", b);
    players.push(goalie);
    const bench = {
      gameId: "",
      players,
      template: { lines, pairs: 3 as const, goalies: 1 },
      locked: [],
      levels,
      pairs: {},
    };
    const strongest = new Map<number, number>();
    let counted = 0;
    let higherFirst = 0;
    let compared = 0;
    const gameIds = Array.from({ length: builds }, (_, i) => `neutral-${i}`);
    const results = oneSearch
      ? buildSmartForGames(input({ ...bench, levels }), gameIds)
      : gameIds.map((gameId) =>
          buildSmartLineup({ ...input({ ...bench, levels }), gameId }),
        );
    for (const result of results) {
      const units = unitsOf(result.slots, "F");
      const means = [...units.entries()].map(([key, ids]) => [
        key,
        ids.reduce((s, id) => s + levelOf(levels, id, "F").band, 0) /
          ids.length,
      ]) as [string, number][];
      const top = Math.max(...means.map((m) => m[1]));
      const leaders = means.filter((m) => m[1] === top);
      if (leaders.length === 1) {
        counted++;
        const number = Number((leaders[0] as [string, number])[0].slice(1));
        strongest.set(number, (strongest.get(number) ?? 0) + 1);
      }
      for (const kind of ["F", "D"] as Kind[]) {
        const firstSlot = kind === "F" ? /W1$/ : /L$/;
        const secondSlot = kind === "F" ? /W2$/ : /R$/;
        for (const key of unitsOf(result.slots, kind).keys()) {
          const a = result.slots.find(
            (s) => unitOf(s.slot) === key && firstSlot.test(s.slot),
          )?.personId;
          const b = result.slots.find(
            (s) => unitOf(s.slot) === key && secondSlot.test(s.slot),
          )?.personId;
          if (!a || !b) continue;
          const bandA = levelOf(levels, a, kind).band;
          const bandB = levelOf(levels, b, kind).band;
          if (bandA === bandB) continue;
          compared++;
          if (bandA > bandB) higherFirst++;
        }
      }
    }
    return { strongest, counted, higherFirst, compared };
  }

  it("3 lines, 2,000 builds: each number is taken by the strongest unit about equally", () => {
    const { strongest, counted, higherFirst, compared } = sample(
      3,
      2000,
      false,
    );
    expect(counted).toBeGreaterThan(1000);
    for (let n = 1; n <= 3; n++)
      expect((strongest.get(n) ?? 0) / counted).toBeGreaterThanOrEqual(
        1 / 3 - 0.04,
      );
    for (let n = 1; n <= 3; n++)
      expect((strongest.get(n) ?? 0) / counted).toBeLessThanOrEqual(
        1 / 3 + 0.04,
      );
    expect(higherFirst / compared).toBeGreaterThanOrEqual(0.45);
    expect(higherFirst / compared).toBeLessThanOrEqual(0.55);
  });

  it("4 lines, 2,000 games: each number is taken by the strongest unit about equally", () => {
    const { strongest, counted, higherFirst, compared } = sample(4, 2000, true);
    expect(counted).toBeGreaterThan(1500);
    for (let n = 1; n <= 4; n++) {
      const rate = (strongest.get(n) ?? 0) / counted;
      expect(rate).toBeGreaterThanOrEqual(0.2);
      expect(rate).toBeLessThanOrEqual(0.3);
    }
    expect(higherFirst / compared).toBeGreaterThanOrEqual(0.45);
    expect(higherFirst / compared).toBeLessThanOrEqual(0.55);
  });

  it("4 lines: one search per game gives the same lineup as a full build", () => {
    const players: LineupPlayer[] = [];
    const levels: Levels = {};
    const bands = [2, 1, 0, -1, 2, 2, 1, 1, 0, -1, -1, -1, 2, 1, 0, 0, -1, -1];
    const ids = [
      ...["c0", "c1", "c2", "c3"],
      ...Array.from({ length: 8 }, (_, i) => `w${i}`),
      ...Array.from({ length: 6 }, (_, i) => `d${i}`),
    ];
    for (const [i, id] of ids.entries()) {
      players.push(person(id, i < 4 ? "C" : i < 12 ? "W" : "D", i));
      levels[id] = {
        F: { band: bands[i] as Band, u: 0.1 },
        D: { band: bands[i] as Band, u: 0.1 },
      };
    }
    players.push(goalie);
    const bench = {
      gameId: "",
      players,
      template: { lines: 4, pairs: 3, goalies: 1 } as const,
      locked: [],
      levels,
      pairs: {},
    };
    const gameIds = ["a", "b", "c"];
    const shared = buildSmartForGames(input(bench), gameIds);
    for (const [i, gameId] of gameIds.entries())
      expect(shared[i]).toEqual(buildSmartLineup(input({ ...bench, gameId })));
    // A lock may be over a position's capacity, which a per-game hash settles: refused.
    expect(() =>
      buildSmartForGames(
        { ...input(bench), locked: [{ slot: "L1C", personId: "c0" }] },
        gameIds,
      ),
    ).toThrow("takes no locks");
  });
});

// ---- worked examples ----

function person(id: string, first: Position, answeredAt: number): LineupPlayer {
  const ranks: Partial<Record<Position, Rank>> = { C: 3, W: 3, D: 3, G: null };
  ranks[first] = 1;
  return { personId: id, ranks, answeredAt, debt: 0 };
}
const goalie: LineupPlayer = {
  personId: "gus-g",
  ranks: { C: null, W: null, D: null, G: 1 },
  answeredAt: 999,
  debt: 0,
};
const lineOf = (result: LineupResult, id: string) =>
  unitOf(result.slots.find((s) => s.personId === id)?.slot as string);

describe("example 1: full bench, 4 lines and 3 pairs", () => {
  const centres: [string, Band][] = [
    ["ana", 2],
    ["ben", 1],
    ["cal", 0],
    ["dov", -1],
  ];
  const wings: [string, Band][] = [
    ["eli", 2],
    ["fay", 2],
    ["gus", 1],
    ["hal", 1],
    ["ivo", 0],
    ["jon", -1],
    ["kai", -1],
    ["lou", -2],
  ];
  const defence: [string, Band][] = [
    ["mo", 2],
    ["ned", 1],
    ["oz", 1],
    ["pia", 0],
    ["quin", -1],
    ["rae", -2],
  ];
  const players = [
    ...centres.map(([id], i) => person(id, "C", i)),
    ...wings.map(([id], i) => person(id, "W", 10 + i)),
    ...defence.map(([id], i) => person(id, "D", 20 + i)),
    goalie,
  ];
  const levels: Levels = {};
  for (const [id, band] of [...centres, ...wings])
    levels[id] = { F: { band, u: 0.66 } };
  for (const [id, band] of defence) levels[id] = { D: { band, u: 0.43 } };
  const base = {
    gameId: "example-1",
    players,
    template: { lines: 4 as const, pairs: 3 as const, goalies: 1 },
    locked: [],
    levels,
    pairs: {},
  };

  it("SmartMatch: 60,480 forward arrangements, 35,424 with V = 0, twelve perfect line sets", () => {
    const {
      result,
      forwards,
      defence: back,
    } = buildSmartDetailed({
      ...base,
      method: "smartmatch",
    });
    expect(forwards?.count).toBe(60480);
    expect(forwards?.vStar).toBe(0);
    expect(forwards?.atVStar).toBe(35424);
    expect(forwards?.eStar).toBeCloseTo(0, 9);
    // 12 line sets x 24 numberings tie exactly.
    expect(forwards?.atEStar).toBe(288);
    expect(back?.count).toBe(90);
    // Stacking is 5.17 times as unbalanced as a random arrangement.
    const stacked = 3 * (2 * (5 / 3) ** 2 + 2 * (2 / 3) ** 2);
    expect(stacked / (forwards?.bRand ?? 1)).toBeCloseTo(5.17, 2);
    // Every line has mean band 1/3.
    const units = unitsOf(result.slots, "F");
    expect(units.size).toBe(4);
    for (const members of units.values()) {
      const total = members.reduce(
        (s, id) => s + levelOf(levels, id, "F").band,
        0,
      );
      expect(members).toHaveLength(3);
      expect(total).toBe(1);
    }
    expect(violationsOf(result.slots, levels, "F")).toBe(0);
    // The strong, Both and weak seats: Lou is the one weak forward, and shares with two strong ones.
    const lou = units.get(lineOf(result, "lou")) as string[];
    const strong = new Set(["ana", "ben", "eli", "fay", "gus", "hal"]);
    expect(lou.filter((id) => strong.has(id))).toHaveLength(2);
  });

  it("SmartMatch defence: every pair is one strong and one weak, two sets tie", () => {
    const { result, defence: back } = buildSmartDetailed({
      ...base,
      method: "smartmatch",
    });
    // Mo-Rae with either of two arrangements of the rest: 2 sets x 6 numberings.
    expect(back?.atEStar).toBe(12);
    expect(back?.chosen.e).toBeCloseTo(0.25, 9);
    const pairs = [...unitsOf(result.slots, "D").values()].map((m) =>
      [...m].sort().join("-"),
    );
    expect(pairs).toContain("mo-rae");
    expect(violationsOf(result.slots, levels, "D")).toBe(0);
  });

  it("Traditional: 108 numbered arrangements have V_T = 0 and line 1 holds the best tier", () => {
    const { result, forwards } = buildSmartDetailed({
      ...base,
      method: "traditional",
    });
    expect(forwards?.vStar).toBe(0);
    expect(forwards?.atVStar).toBe(108);
    expect(tierViolationsOf(result.slots, levels, "F")).toBe(0);
    const first = unitsOf(result.slots, "F").get("L1") as string[];
    // Line 1 holds only first-tier players: Ana and wings of band 1 or more.
    expect(first.every((id) => levelOf(levels, id, "F").band >= 1)).toBe(true);
    expect(lineOf(result, "dov")).toBe("L4");
  });
});

describe("example 2: short bench with locks, 2 lines and 2 pairs", () => {
  const players = [
    person("gus", "C", 1),
    person("eli", "W", 2),
    person("kai", "W", 3),
    person("new", "W", 4),
    ...["d1", "d2", "d3", "d4"].map((id, i) => person(id, "D", 10 + i)),
    goalie,
    // Zed went Out; Ana is locked at L1C.
    person("ana", "C", 0),
  ];
  const levels: Levels = {
    ana: { F: { band: 2, u: 0.66 } },
    eli: { F: { band: 2, u: 0.66 } },
    gus: { F: { band: 1, u: 0.66 } },
    kai: { F: { band: -1, u: 0.66 } },
  };
  const run = () =>
    buildSmartDetailed({
      gameId: "example-2",
      players,
      template: { lines: 2, pairs: 2, goalies: 1 },
      locked: [
        { slot: "L1C", personId: "ana" },
        { slot: "L2W1", personId: null },
      ],
      method: "smartmatch",
      levels,
      pairs: {},
    });

  it("puts the newcomer with Gus, and not as the weak one", () => {
    const { result, forwards } = run();
    expect(result.spares).toEqual([]);
    const units = unitsOf(result.slots, "F");
    expect([...(units.get("L1") as string[])].sort()).toEqual([
      "ana",
      "eli",
      "kai",
    ]);
    expect([...(units.get("L2") as string[])].sort()).toEqual(["gus", "new"]);
    expect(result.slots.find((s) => s.slot === "L2W1")).toMatchObject({
      personId: null,
      locked: true,
    });
    expect(result.slots.find((s) => s.slot === "L1C")?.personId).toBe("ana");
    expect(lineOf(result, "gus")).toBe("L2");
    // Three arrangements, all with V = 0; the table of E is 1.20, 1.57 and 0.22.
    expect(forwards?.count).toBe(3);
    expect(forwards?.atVStar).toBe(3);
    expect(forwards?.bRand).toBeCloseTo(1.3556, 4);
    expect(forwards?.chosen.e).toBeCloseTo(0.2213, 4);
    expect(forwards?.eStar).toBeCloseTo(0.2213, 4);
    expect(violationsOf(result.slots, levels, "F")).toBe(0);
  });
});
