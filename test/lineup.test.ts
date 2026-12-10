import { describe, expect, it } from "vitest";
import {
  buildLineup,
  type LineupInput,
  type LineupPlayer,
  type Position,
  type Rank,
} from "../src/team/lineup";

type Pref = Partial<Record<Position, Rank>>;

const first = (position: Position): Pref => {
  const ranks: Pref = { C: 2, W: 2, D: 2, G: null };
  ranks[position] = 1;
  if (position === "G") return { C: null, W: null, D: null, G: 1 };
  return ranks;
};

function player(
  id: string,
  ranks: Pref,
  extra: Partial<LineupPlayer> = {},
): LineupPlayer {
  return { personId: id, ranks, answeredAt: 1000, debt: 0, ...extra };
}

/** Balanced crowd: c centres, w wings, d defence (first choice), g goalies. */
function crowd(c: number, w: number, d: number, g: number): LineupPlayer[] {
  const out: LineupPlayer[] = [];
  const add = (prefix: string, count: number, position: Position) => {
    for (let i = 1; i <= count; i++) {
      out.push(
        player(`${prefix}${i}`, first(position), { answeredAt: out.length }),
      );
    }
  };
  add("c", c, "C");
  add("w", w, "W");
  add("d", d, "D");
  add("g", g, "G");
  return out;
}

const template2 = { lines: 2 as const, pairs: 2 as const, goalies: 1 };
const template3 = { lines: 3 as const, pairs: 3 as const, goalies: 1 };

function run(
  players: LineupPlayer[],
  template: LineupInput["template"] = template2,
  locked: LineupInput["locked"] = [],
  gameId = "game-1",
) {
  return buildLineup({ gameId, players, template, locked });
}

const shape = (result: ReturnType<typeof run>) => ({
  lines: result.slots.filter((s) => s.position === "C").length,
  pairs: result.slots.filter((s) => s.position === "D").length / 2,
  spares: result.spares.length,
});

const at = (result: ReturnType<typeof run>, slot: string) =>
  result.slots.find((s) => s.slot === slot)?.personId;

describe("buildLineup shape table", () => {
  const cases: {
    name: string;
    players: LineupPlayer[];
    template: LineupInput["template"];
    expected: { lines: number; pairs: number; spares: number };
  }[] = [
    {
      name: "8 + 1",
      players: crowd(3, 3, 2, 1),
      template: template2,
      expected: { lines: 1, pairs: 2, spares: 1 },
    },
    {
      name: "10 + 1",
      players: crowd(3, 4, 3, 1),
      template: template2,
      expected: { lines: 2, pairs: 2, spares: 0 },
    },
    {
      name: "12 + 1",
      players: crowd(4, 5, 3, 1),
      template: template2,
      expected: { lines: 2, pairs: 2, spares: 2 },
    },
    {
      name: "13 + 1",
      players: crowd(4, 5, 4, 1),
      template: { lines: 2, pairs: 3, goalies: 1 },
      expected: { lines: 2, pairs: 3, spares: 1 },
    },
    {
      name: "15 + 1 (3F3D)",
      players: crowd(5, 6, 4, 1),
      template: template3,
      expected: { lines: 3, pairs: 3, spares: 0 },
    },
    {
      name: "18 + 1 (3F3D)",
      players: crowd(6, 7, 5, 1),
      template: template3,
      expected: { lines: 3, pairs: 3, spares: 3 },
    },
  ];
  for (const row of cases) {
    it(row.name, () => {
      const result = run(row.players, row.template);
      expect(shape(result)).toEqual(row.expected);
      expect(result.spares).toHaveLength(row.expected.spares);
      expect(at(result, "G1")).toBe("g1");
      expect(result.issues).toEqual([]);
      expect(result.short).toEqual([]);
      const placed = result.slots.flatMap((s) =>
        s.personId ? [{ slot: s, id: s.personId }] : [],
      );
      expect(placed.length).toBe(result.slots.length);
      expect(new Set(placed.map((p) => p.id)).size).toBe(placed.length);
      // Wings and centres are not swapped for defence when D is available first choice.
      const dSlots = placed.filter((p) => p.slot.position === "D");
      const dFirst = row.players.filter((p) => p.ranks.D === 1).length;
      expect(dSlots.filter((p) => p.id.startsWith("d")).length).toBe(
        Math.min(dSlots.length, dFirst),
      );
      expect(
        new Set([...placed.map((p) => p.id), ...result.spares.map(String)])
          .size,
      ).toBe(row.players.length);
    });
  }

  it("a fully ranked skater with G 4 is a skater, not a goalie", () => {
    const skaters = Array.from({ length: 10 }, (_, i) =>
      player(`s${i}`, { C: 1, W: 2, D: 3, G: 4 }, { answeredAt: i }),
    );
    const goalie = player(
      "real-g",
      { C: null, W: null, D: null, G: 1 },
      { answeredAt: 99, startedLastGame: true },
    );
    const result = run([...skaters, goalie], template2);
    expect(at(result, "G1")).toBe("real-g");
    expect(result.spares).toHaveLength(0);
    expect(result.slots.filter((s) => s.personId).length).toBe(11);
  });

  it("8 + 1: the second pair goes to the lowest-cost non-D players", () => {
    // 3 C, 3 W, 2 D first choice; skaters rank D second to fourth in different degrees.
    const players = [
      player("c1", { C: 1, W: 2, D: 4, G: null }, { answeredAt: 1 }),
      player("c2", { C: 1, W: 2, D: 3, G: null }, { answeredAt: 2 }),
      player("c3", { C: 1, W: 3, D: 2, G: null }, { answeredAt: 3 }),
      player("w1", { C: 2, W: 1, D: 4, G: null }, { answeredAt: 4 }),
      player("w2", { C: 2, W: 1, D: 3, G: null }, { answeredAt: 5 }),
      player("w3", { C: 3, W: 1, D: 2, G: null }, { answeredAt: 6 }),
      player("d1", { C: 3, W: 3, D: 1, G: null }, { answeredAt: 7 }),
      player("d2", { C: 3, W: 3, D: 1, G: null }, { answeredAt: 8 }),
      player("g1", first("G"), { answeredAt: 9 }),
    ];
    const result = run(players);
    const dSlots = result.slots
      .filter((s) => s.position === "D")
      .map((s) => s.personId);
    expect(dSlots).toContain("d1");
    expect(dSlots).toContain("d2");
    expect(dSlots).toHaveLength(4);
    const others = dSlots.filter((id) => id !== "d1" && id !== "d2");
    expect(others.sort()).toEqual(["c3", "w3"]);
  });
});

describe("buildLineup goalies", () => {
  it("15 + 0: no goalie is an issue and G1 stays open", () => {
    const result = run(crowd(5, 6, 4, 0), template3);
    expect(result.issues).toContain("No goalie");
    expect(at(result, "G1")).toBeNull();
    expect(result.short).toContain("G");
  });

  it("15 + 2: the goalie who started last game is G2", () => {
    const players = crowd(5, 6, 4, 2).map((p) =>
      p.personId === "g1" ? { ...p, startedLastGame: true } : p,
    );
    const result = run(players, { lines: 3, pairs: 3, goalies: 2 });
    expect(at(result, "G1")).toBe("g2");
    expect(at(result, "G2")).toBe("g1");
  });

  it("better G rank then lower debt choose the starter", () => {
    const players = [
      player("ga", { G: 2 }, { answeredAt: 1 }),
      player("gb", { G: 1 }, { answeredAt: 2 }),
      ...crowd(5, 5, 4, 0),
    ];
    expect(at(run(players), "G1")).toBe("gb");
    const equal = [
      player("ga", { G: 1 }, { answeredAt: 1, debt: 3 }),
      player("gb", { G: 1 }, { answeredAt: 2, debt: 1 }),
      ...crowd(5, 5, 4, 0),
    ];
    expect(at(run(equal), "G1")).toBe("gb");
  });

  it("a second goalie beyond the template is a spare", () => {
    const result = run(crowd(5, 6, 4, 2), template3);
    expect(at(result, "G1")).toBe("g1");
    expect(result.spares).toContain("g2");
  });

  it("goalies are never placed as skaters", () => {
    const result = run(crowd(5, 6, 4, 2), { lines: 3, pairs: 3, goalies: 2 });
    const skaterIds = result.slots
      .filter((s) => s.position !== "G")
      .map((s) => s.personId);
    expect(skaterIds).not.toContain("g1");
    expect(skaterIds).not.toContain("g2");
  });
});

describe("buildLineup preferences", () => {
  it("12, all D first: 2 pairs at rank 1, forwards worse, short lists C or W", () => {
    const players = [
      ...Array.from({ length: 12 }, (_, i) =>
        player(`p${i}`, { C: 2, W: 3, D: 1, G: null }, { answeredAt: i }),
      ),
      player("g1", first("G"), { answeredAt: 99 }),
    ];
    const result = run(players);
    const defence = result.slots.filter((s) => s.position === "D");
    expect(defence.every((s) => s.personId)).toBe(true);
    expect(result.short).toEqual(expect.arrayContaining(["W"]));
    expect(result.short).not.toContain("D");
    expect(
      result.slots.filter((s) => s.position === "C").every((s) => s.personId),
    ).toBe(true);
  });

  it("everyone preferring one position fills the others and is short there", () => {
    const players = [
      ...Array.from({ length: 10 }, (_, i) =>
        player(`p${i}`, { C: 1, W: 3, D: 4 }, { answeredAt: i }),
      ),
      player("g1", first("G")),
    ];
    const result = run(players);
    expect(result.short).toEqual(expect.arrayContaining(["W", "D"]));
    expect(
      result.slots.filter((s) => s.personId && s.position !== "G"),
    ).toHaveLength(10);
  });

  it("one No for D: that player is never placed at D while another fit exists", () => {
    const players = crowd(3, 4, 3, 1).map((p) =>
      p.personId === "d1"
        ? { ...p, ranks: { C: 2 as const, W: 2 as const, D: null, G: null } }
        : p,
    );
    const result = run(players);
    const slotOfD1 = result.slots.find((s) => s.personId === "d1");
    expect(slotOfD1?.position).not.toBe("D");
    expect(result.issues).toEqual([]);
  });

  it("a No is used only when nothing else fits, and is flagged", () => {
    const players = [
      ...Array.from({ length: 4 }, (_, i) =>
        player(`d${i}`, { C: null, W: null, D: 1 }, { answeredAt: i }),
      ),
      player("g1", first("G")),
    ];
    const result = run(players);
    expect(result.issues.some((i) => i.includes("marked No"))).toBe(true);
    expect(result.short).toEqual(expect.arrayContaining(["C", "W"]));
  });

  it("fewer skaters than one line leaves slots open", () => {
    const result = run([
      player("c1", first("C")),
      player("w1", first("W")),
      player("g1", first("G")),
    ]);
    expect(result.slots.filter((s) => s.position !== "G")).toHaveLength(5);
    expect(result.slots.filter((s) => s.personId).length).toBe(3);
    expect(result.short).toEqual(expect.arrayContaining(["W", "D"]));
  });

  it("more than the maximum: extras are spares, ordered by answer time", () => {
    const players = [
      ...Array.from({ length: 20 }, (_, i) =>
        player(`p${i}`, { C: 1, W: 1, D: 1 }, { answeredAt: 100 - i }),
      ),
      player("g1", first("G")),
    ];
    const result = run(players, template2);
    expect(result.spares).toHaveLength(20 - 10);
    const placed = result.slots
      .filter((s) => s.position !== "G")
      .map((s) => s.personId);
    expect(new Set([...placed, ...result.spares]).size).toBe(20);
  });

  it("debt favours the owed player at a tied rank 1", () => {
    const players = [
      player("a", { C: 1, W: 4, D: 4 }, { answeredAt: 1 }),
      player("b", { C: 1, W: 4, D: 4 }, { answeredAt: 2, debt: 3 }),
      player("g1", first("G")),
    ];
    // Only one C slot matters when two compete for it with 2 skaters in a 1-line shape.
    const result = run(players);
    expect(at(result, "L1C")).toBe("b");
  });

  it("lower cost fills line 1 first", () => {
    const players = [
      player("c1", { C: 3, W: 4, D: 4 }, { answeredAt: 1 }),
      player("c2", { C: 1, W: 4, D: 4 }, { answeredAt: 2 }),
      ...Array.from({ length: 8 }, (_, i) =>
        player(`o${i}`, { C: 4, W: 1, D: 1 }, { answeredAt: 10 + i }),
      ),
      player("g1", first("G")),
    ];
    const result = run(players);
    expect(at(result, "L1C")).toBe("c2");
    expect(at(result, "L2C")).toBe("c1");
  });
});

describe("buildLineup determinism and ties", () => {
  it("is deterministic and independent of input order", () => {
    const players = crowd(5, 6, 4, 1);
    const a = run(players, template3);
    const b = run(structuredClone(players), template3);
    const c = run([...players].reverse(), template3);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });

  it("ties go to the earlier answer", () => {
    const players = [
      player("late", { C: 1, W: 4, D: 4 }, { answeredAt: 50 }),
      player("early", { C: 1, W: 4, D: 4 }, { answeredAt: 5 }),
      player("g1", first("G")),
    ];
    expect(at(run(players), "L1C")).toBe("early");
  });

  it("equal answer times fall back to a hash of game and person", () => {
    const players = [
      player("x", { C: 1, W: 4, D: 4 }),
      player("y", { C: 1, W: 4, D: 4 }),
      player("g1", first("G")),
    ];
    const a = at(run(players, template2, [], "alpha"), "L1C");
    const b = at(run(players, template2, [], "alpha"), "L1C");
    expect(a).toBe(b);
    const winners = new Set(
      ["g-1", "g-2", "g-3", "g-4", "g-5", "g-6"].map((g) =>
        at(run(players, template2, [], g), "L1C"),
      ),
    );
    expect(winners.size).toBe(2);
  });
});

describe("buildLineup locked slots", () => {
  it("keeps L1C locked across availability churn", () => {
    const base = crowd(4, 5, 3, 1);
    const locked = [{ slot: "L1C", personId: "w1" }];
    const withAll = run(base, template2, locked);
    const without = run(
      base.filter((p) => p.personId !== "c1" && p.personId !== "d2"),
      template2,
      locked,
    );
    expect(at(withAll, "L1C")).toBe("w1");
    expect(at(without, "L1C")).toBe("w1");
    expect(withAll.slots.find((s) => s.slot === "L1C")?.locked).toBe(true);
    for (const result of [withAll, without]) {
      const ids = result.slots.map((s) => s.personId).filter(Boolean);
      expect(ids.filter((id) => id === "w1")).toHaveLength(1);
      expect(result.spares).not.toContain("w1");
    }
  });

  it("a locked open slot stays open", () => {
    const result = run(crowd(4, 5, 3, 1), template2, [
      { slot: "L1C", personId: null },
    ]);
    expect(at(result, "L1C")).toBeNull();
    expect(result.short).toContain("C");
  });

  it("a locked open slot still counts toward the shape, so the spares fill a second line", () => {
    // Nine skaters would make one line; the open locked slot makes ten, which is two.
    const result = run(crowd(3, 3, 3, 1), template2, [
      { slot: "L1C", personId: null },
    ]);
    expect(at(result, "L1C")).toBeNull();
    expect(result.slots.some((s) => s.slot === "L2C")).toBe(true);
  });

  it("in position mode, locks past a position's seats are chosen the same whatever order they arrive in, open ones last", () => {
    const players = crowd(4, 5, 3, 1);
    // Two seats for centres; three held and three open locks are asked for there.
    const locked = [
      { slot: "L1C", personId: null },
      { slot: "L2C", personId: "c1" },
      { slot: "L3C", personId: null },
      { slot: "L4C", personId: "c2" },
      { slot: "L5C", personId: null },
      { slot: "L6C", personId: "c3" },
    ];
    const attempt = (order: typeof locked) =>
      buildLineup({
        gameId: "game-1",
        players,
        template: template2,
        locked: order,
        continuity: "position",
      });
    const reference = attempt(locked);
    for (const order of [
      [...locked].reverse(),
      [locked[3], locked[0], locked[5], locked[2], locked[1], locked[4]],
    ] as (typeof locked)[]) {
      expect(attempt(order)).toEqual(reference);
    }
    // The held people keep the seats before any open lock does.
    const held = reference.slots.filter((s) => s.locked && s.personId);
    expect(held).toHaveLength(2);
    expect(reference.slots.filter((s) => s.locked && !s.personId)).toEqual([]);
    for (const id of ["c1", "c2", "c3"]) {
      const places =
        reference.slots.filter((s) => s.personId === id).length +
        reference.spares.filter((x) => x === id).length;
      expect(places).toBe(1);
    }
  });

  it("a locked goalie keeps G1", () => {
    const result = run(crowd(4, 5, 3, 1), template2, [
      { slot: "G1", personId: "d1" },
    ]);
    expect(at(result, "G1")).toBe("d1");
    expect(result.issues).not.toContain("No goalie");
    expect(result.spares).toContain("g1");
  });
});

describe("buildLineup stability", () => {
  it("rebuild after one Out fills the vacated slot and moves at most one other person", () => {
    const players = crowd(6, 7, 5, 1);
    const first1 = run(players, template3);
    const slotOf = new Map(first1.slots.map((s) => [s.personId, s.slot]));
    const out = "w3";
    const vacated = slotOf.get(out) as string;
    expect(vacated).toBeDefined();
    const withPrevious = players.map((p) => ({
      ...p,
      previous: slotOf.get(p.personId) as string | undefined,
    }));
    const rebuilt = run(
      withPrevious.filter((p) => p.personId !== out),
      template3,
    );
    expect(shape(rebuilt)).toMatchObject({ lines: 3, pairs: 3 });
    const now = new Map(rebuilt.slots.map((s) => [s.personId, s.slot]));
    const changed = [...now].filter(
      ([id, slot]) => id && slot !== vacated && slotOf.get(id) !== slot,
    );
    expect(changed.length).toBeLessThanOrEqual(1);
    expect(now.has(out)).toBe(false);
    expect(
      rebuilt.slots.find((s) => s.slot === vacated)?.personId,
    ).toBeTruthy();
  });

  it("a rebuild with unchanged answers changes nothing", () => {
    const players = crowd(5, 6, 4, 1);
    const first1 = run(players, template3);
    const slotOf = new Map(first1.slots.map((s) => [s.personId, s.slot]));
    const again = run(
      players.map((p) => ({
        ...p,
        previous: slotOf.get(p.personId) as string | undefined,
      })),
      template3,
    );
    expect(again.slots).toEqual(first1.slots);
  });

  it("stability when one answer changes: others stay in their slots", () => {
    const players = crowd(5, 6, 4, 1);
    const first1 = run(players, template3);
    const slotOf = new Map(first1.slots.map((s) => [s.personId, s.slot]));
    const changed = players.map((p) => ({
      ...p,
      previous: slotOf.get(p.personId) as string | undefined,
      ranks:
        p.personId === "c2"
          ? { C: 1 as const, W: 1 as const, D: 4 as const, G: null }
          : p.ranks,
    }));
    const again = run(changed, template3);
    const moved = again.slots.filter(
      (s) =>
        s.personId !== first1.slots.find((b) => b.slot === s.slot)?.personId,
    );
    expect(moved.length).toBeLessThanOrEqual(2);
  });
});

const costOf = (p: LineupPlayer, position: Position) => {
  const rank = p.ranks[position];
  if (rank === undefined) return 45;
  if (rank === null) return 1000;
  const base = [0, 0, 10, 30, 60][rank] ?? 0;
  return rank <= 2 ? base - 2 * Math.min(p.debt, 5) : base;
};

describe("buildLineup properties over generated inputs", () => {
  // Small deterministic generator (test-only, seeded).
  function rng(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 0x100000000;
    };
  }
  function genRanks(next: () => number): Pref {
    const ranks: Pref = {};
    const order = (["C", "W", "D", "G"] as Position[]).sort(() => next() - 0.5);
    const values: Rank[] = [1, 2, 3, 4];
    order.forEach((position, i) => {
      ranks[position] = next() < 0.15 ? null : values[i];
    });
    if (next() < 0.8) ranks.G = null;
    return ranks;
  }

  for (let seed = 1; seed <= 40; seed++) {
    it(`seed ${seed}`, () => {
      const next = rng(seed);
      const count = 3 + Math.floor(next() * 20);
      const players = Array.from({ length: count }, (_, i) =>
        player(`p${i}`, genRanks(next), {
          answeredAt: Math.floor(next() * 5),
          debt: Math.floor(next() * 7),
        }),
      );
      const locked = next() < 0.5 ? [{ slot: "L1C", personId: "p0" }] : [];
      const result = run(players, template3, locked, `g${seed}`);

      // Each player at most once.
      const ids = [
        ...result.slots.flatMap((s) => (s.personId ? [s.personId] : [])),
        ...result.spares,
      ];
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids)
        expect(players.some((p) => p.personId === id)).toBe(true);
      // Locked unchanged.
      for (const l of locked) expect(at(result, l.slot)).toBe(l.personId);
      // Same input, same output.
      expect(run(players, template3, locked, `g${seed}`)).toEqual(result);
      // No better single swap of two unlocked skaters.
      const unlocked = result.slots.filter(
        (s) => s.position !== "G" && !s.locked && s.personId,
      );
      const byId = new Map(players.map((p) => [p.personId, p]));
      for (const a of unlocked) {
        for (const b of unlocked) {
          if (a.slot >= b.slot) continue;
          const pa = byId.get(a.personId as string) as LineupPlayer;
          const pb = byId.get(b.personId as string) as LineupPlayer;
          const now = costOf(pa, a.position) + costOf(pb, b.position);
          const swapped = costOf(pa, b.position) + costOf(pb, a.position);
          expect(swapped).toBeGreaterThanOrEqual(now);
        }
      }
      // Swapping a placed skater with a spare never lowers total cost.
      for (const a of unlocked) {
        const pa = byId.get(a.personId as string) as LineupPlayer;
        for (const spareId of result.spares) {
          const spare = byId.get(spareId) as LineupPlayer;
          // Players ranking G first or second are goalies, never skaters.
          if (spare.ranks.G === 1 || spare.ranks.G === 2) continue;
          expect(costOf(spare, a.position)).toBeGreaterThanOrEqual(
            costOf(pa, a.position),
          );
        }
      }
      // Nobody on No while a non-No slot or a spare spot was available is covered by the swap check; a No is always flagged.
      for (const s of result.slots) {
        if (!s.personId || s.locked) continue;
        const p = byId.get(s.personId) as LineupPlayer;
        if (p.ranks[s.position] === null) {
          expect(
            result.issues.some((i) => i.startsWith(`${s.personId} placed`)),
          ).toBe(true);
        }
      }
    });
  }
});

describe("buildLineup large inputs", () => {
  it("a cost gap of 1 is never overridden by the tie-break, at any size", () => {
    // One centre slot is open (the other is locked). Every skater ranks only
    // centre second and moves from another slot everywhere (3 on top), so all
    // costs are equal except at L1C: the first skater would cost 5 there, the last
    // (previously L1C, less debt) costs 4. The gap is 1, and the tie-break would
    // prefer the first, who answered earliest.
    const filler = (i: number) =>
      player(
        `p${String(i).padStart(3, "0")}`,
        { C: 2 },
        {
          answeredAt: i,
          debt: 4,
          previous: "L9C",
        },
      );
    const players = Array.from({ length: 500 }, (_, i) => filler(i));
    const cheap = players[499] as LineupPlayer;
    players[499] = { ...cheap, debt: 3, previous: "L1C" };
    const result = run(players, { lines: 2, pairs: 2, goalies: 0 }, [
      { slot: "L2C", personId: "locked" },
    ]);
    expect(at(result, "L1C")).toBe("p499");
  });
});

describe("buildLineup four forward lines (T16b)", () => {
  const cases: {
    name: string;
    players: LineupPlayer[];
    template: LineupInput["template"];
    expected: { lines: number; pairs: number; spares: number };
  }[] = [
    {
      name: "18 + 1, lines 4",
      players: crowd(4, 8, 6, 1),
      template: { lines: 4, pairs: 3, goalies: 1 },
      expected: { lines: 4, pairs: 3, spares: 0 },
    },
    {
      name: "21 + 1, lines 4",
      players: crowd(5, 10, 6, 1),
      template: { lines: 4, pairs: 3, goalies: 1 },
      expected: { lines: 4, pairs: 3, spares: 3 },
    },
    {
      name: "12 + 1, lines 1 pairs 2",
      players: crowd(3, 5, 4, 1),
      template: { lines: 1, pairs: 2, goalies: 1 },
      expected: { lines: 1, pairs: 2, spares: 5 },
    },
    {
      name: "6 + 1, lines 4 pairs 2: the cap never adds a line",
      players: crowd(2, 2, 2, 1),
      template: { lines: 4, pairs: 2, goalies: 1 },
      expected: { lines: 1, pairs: 1, spares: 1 },
    },
    {
      name: "18 + 1, lines 3 keeps three spares",
      players: crowd(4, 8, 6, 1),
      template: { lines: 3, pairs: 3, goalies: 1 },
      expected: { lines: 3, pairs: 3, spares: 3 },
    },
  ];
  for (const row of cases) {
    it(row.name, () => {
      const result = run(row.players, row.template);
      expect(shape(result)).toEqual(row.expected);
      expect(result.spares).toHaveLength(row.expected.spares);
      expect(result.issues).toEqual([]);
      expect(result.slots.some((s) => s.slot === "L4C")).toBe(
        row.expected.lines === 4,
      );
    });
  }
});

describe("buildLineup properties over lines 1 to 4", () => {
  // Deterministic mulberry32 generator.
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ranksFor = (next: () => number): Pref => {
    const pick = (): Rank => {
      const r = next();
      return r < 0.2 ? 1 : r < 0.45 ? 2 : r < 0.65 ? 3 : r < 0.8 ? 4 : null;
    };
    return { C: pick(), W: pick(), D: pick(), G: next() < 0.1 ? 1 : null };
  };
  const linesOptions = [1, 2, 3, 4] as const;
  const pairsOptions = [2, 3] as const;

  it("holds for 400 generated inputs", () => {
    const next = rng(20260101);
    for (let iteration = 0; iteration < 400; iteration++) {
      const lines = linesOptions[Math.floor(next() * 4)] as 1 | 2 | 3 | 4;
      const pairs = pairsOptions[Math.floor(next() * 2)] as 2 | 3;
      const count = Math.floor(next() * 30);
      const players = Array.from({ length: count }, (_, i) =>
        player(`p${i}`, ranksFor(next), {
          answeredAt: Math.floor(next() * 5),
          debt: Math.floor(next() * 4),
        }),
      );
      const template = { lines, pairs, goalies: 1 };
      const result = run(players, template);

      const centres = result.slots.filter((s) => s.position === "C").length;
      expect(centres).toBeGreaterThanOrEqual(1);
      expect(centres).toBeLessThanOrEqual(lines);
      const defence = result.slots.filter((s) => s.position === "D").length;
      expect(defence / 2).toBeLessThanOrEqual(pairs);
      expect(result.slots.filter((s) => s.position === "W")).toHaveLength(
        centres * 2,
      );

      // Everyone appears exactly once, in a slot or as a spare.
      const placed = result.slots.flatMap((s) =>
        s.personId ? [s.personId] : [],
      );
      const everyone = [...placed, ...result.spares];
      expect(new Set(everyone).size).toBe(everyone.length);
      expect(everyone.sort()).toEqual(players.map((p) => p.personId).sort());

      // No spare while a skater slot stays open, and no extra line the skaters cannot fill.
      const skaterSlots = result.slots.filter((s) => s.position !== "G");
      const skaterCount = players.filter((p) => p.ranks.G !== 1).length;
      if (skaterCount >= skaterSlots.length) {
        expect(skaterSlots.every((s) => s.personId)).toBe(true);
      }
      if (lines < 4 && skaterCount >= 2 * pairs + 3 * (lines + 1)) {
        expect(centres).toBe(lines);
      }

      // Pure and deterministic.
      expect(run(players, template)).toEqual(result);
    }
  });

  it("a larger line cap only adds slots, never removes any", () => {
    const next = rng(77);
    for (let iteration = 0; iteration < 100; iteration++) {
      const players = Array.from(
        { length: 6 + Math.floor(next() * 24) },
        (_, i) => player(`p${i}`, ranksFor(next), { answeredAt: i }),
      );
      let previous = 0;
      for (const lines of linesOptions) {
        const result = run(players, { lines, pairs: 3, goalies: 1 });
        const centres = result.slots.filter((s) => s.position === "C").length;
        expect(centres).toBeGreaterThanOrEqual(previous);
        previous = centres;
      }
    }
  });
});

describe("buildLineup one lock per person", () => {
  const people = () => crowd(2, 4, 4, 1);
  const where = (result: ReturnType<typeof run>, id: string) =>
    result.slots.filter((s) => s.personId === id).map((s) => s.slot);

  it("a person locked into two slots dresses in the first only, and the second slot is filled like any other", () => {
    const result = run(people(), template2, [
      { slot: "L1C", personId: "c1" },
      { slot: "L2C", personId: "c1" },
    ]);
    expect(where(result, "c1")).toEqual(["L1C"]);
    expect(at(result, "L2C")).toBe("c2");
    expect(result.slots.find((s) => s.slot === "L2C")?.locked).toBe(false);
    expect(result.issues).toContain("c1 locked twice, kept at L1C");
  });

  it("a person locked into two slots dresses once when only the position counts", () => {
    const result = buildLineup({
      gameId: "game-1",
      players: people(),
      template: template2,
      locked: [
        { slot: "L2C", personId: "c1" },
        { slot: "L1C", personId: "c1" },
      ],
      continuity: "position",
    });
    expect(where(result, "c1")).toEqual(["L2C"]);
    expect(result.slots.filter((s) => s.locked)).toHaveLength(1);
  });

  it("two locks for different people are both kept", () => {
    const result = run(people(), template2, [
      { slot: "L1C", personId: "c1" },
      { slot: "L2C", personId: "c2" },
    ]);
    expect(at(result, "L1C")).toBe("c1");
    expect(at(result, "L2C")).toBe("c2");
    expect(result.issues).toEqual([]);
  });

  it("two open locked slots are not duplicates of each other", () => {
    const result = run(people(), template2, [
      { slot: "L1C", personId: null },
      { slot: "L2C", personId: null },
    ]);
    expect(result.issues).toEqual([]);
  });
});

describe("buildLineup a number that is not finite", () => {
  const nan = Number.NaN;
  const forwards = (debts: number[]) => [
    ...debts.map((debt, i) =>
      player(
        `f${i + 1}`,
        { C: 1, W: 1, D: 2, G: null },
        { debt, answeredAt: 10 + i },
      ),
    ),
    ...crowd(0, 0, 4, 1),
  ];
  const goalies = (debts: number[]) => [
    ...crowd(2, 4, 4, 0),
    ...debts.map((debt, i) =>
      player(`g${i + 1}`, first("G"), { debt, answeredAt: 50 + i }),
    ),
  ];

  it("a debt that is not a number counts as no debt, and the build ends", () => {
    expect(run(forwards([0, 0, 0, 0, 0, nan]))).toEqual(
      run(forwards([0, 0, 0, 0, 0, 0])),
    );
  });

  it("an infinite debt counts as no debt too", () => {
    expect(run(forwards([0, 0, 0, 0, 0, Number.POSITIVE_INFINITY]))).toEqual(
      run(forwards([0, 0, 0, 0, 0, 0])),
    );
  });

  it("a goalie whose debt is not a number is ordered as one with no debt", () => {
    const withNan = run(goalies([nan, 3]), { ...template2, goalies: 1 });
    const withZero = run(goalies([0, 3]), { ...template2, goalies: 1 });
    expect(withNan).toEqual(withZero);
  });

  it("an answer time that is not a number is the earliest", () => {
    const early = run(
      forwards([0, 0, 0, 0, 0, 0]).map((p) =>
        p.personId === "f6"
          ? { ...p, answeredAt: Number.NEGATIVE_INFINITY }
          : p,
      ),
    );
    const unknown = run(
      forwards([0, 0, 0, 0, 0, 0]).map((p) =>
        p.personId === "f6" ? { ...p, answeredAt: nan } : p,
      ),
    );
    expect(unknown).toEqual(early);
  });
});
