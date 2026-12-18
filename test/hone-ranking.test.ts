import { describe, expect, it } from "vitest";
import {
  buildSmartLineup,
  type DraftInput,
} from "../src/team/smartmatch/build";
import type {
  DraftProjection,
  Production,
  Signals,
} from "../src/team/smartmatch/projection";
import {
  compareDraft,
  improveDraft,
  type Seat,
  validShape,
} from "../src/team/smartmatch/ranking";
import { buildSkaterLines } from "../src/team/smartmatch/skater-lines";
import {
  compileSources,
  InvalidSource,
  type SourceSpec,
} from "../src/team/smartmatch/sources";

function projection(extra: Partial<DraftProjection> = {}): DraftProjection {
  return {
    gameId: "next",
    positional: true,
    production: [],
    availability: [],
    signals: null,
    ...extra,
  };
}

function bench(): Seat[] {
  return [
    { slot: "L1C", position: "C", personId: "a" },
    { slot: "L1W1", position: "W", personId: "b" },
    { slot: "L1W2", position: "W", personId: "c" },
    { slot: "L2C", position: "C", personId: "d" },
    { slot: "L2W1", position: "W", personId: "e" },
    { slot: "L2W2", position: "W", personId: "f" },
    { slot: "P1L", position: "D", personId: "g" },
    { slot: "P1R", position: "D", personId: null, locked: true },
    { slot: "G1", position: "G", personId: "h" },
  ];
}
function signals(extra: Partial<Signals> = {}): Signals {
  const skills = {
    support: extra.support ?? ["d"],
    retrieval: extra.retrieval ?? ["b"],
    finish: extra.finish ?? ["f"],
  };
  return {
    pressure: "two",
    attempts: 13,
    games: 3,
    ...skills,
    roles: { F: skills },
    ...extra,
  };
}
function record(goals: string, assists: string): Production[] {
  return [1, 2, 3, 4].flatMap((i) =>
    Array.from("abcdef", (id) => ({
      id,
      game: `g${i}`,
      role: "F" as const,
      age: i * 7,
      goals: Number(goals.includes(id)),
      assists: Number(assists.includes(id)),
    })),
  );
}
const source = (id: SourceSpec["id"], points = 2): SourceSpec => ({
  id,
  version: 1,
  points,
});

describe("bounded lineup sources", () => {
  it("rejects unsupported adapters, versions, repeated inputs and out-of-range points", () => {
    for (const spec of [
      [source("production", 4.01)],
      [source("skillCover", 5.1)],
      [source("chemistry", 3.01)],
      [source("equalTime", -1)],
      [source("video", NaN)],
      [source("matchup", 3)],
      [source("video"), source("video")],
      [{ ...source("equalTime"), version: 2 }],
      [source("privatePractice" as SourceSpec["id"])],
    ])
      expect(() => compileSources(spec)).toThrow(InvalidSource);
    expect(compileSources([])([], "two")).toEqual({ score: 0, trace: {} });
  });
  it("scores official production separately from repeat scoring and assist coverage", () => {
    const slots = bench(),
      p = projection({ production: record("ab", "de") });
    const before = structuredClone(slots);
    const { alternative } = compareDraft(slots, p, {}, {}, [
      source("skillCover", 5),
    ]);
    expect(slots).toEqual(before);
    expect(alternative?.gain).toBeGreaterThan(0);
    expect(alternative?.after.units.every((u) => u.mix > 0)).toBe(true);
    expect(alternative?.after.trace).toEqual({ skillCover: 5 });
    expect(
      compareDraft(slots, p, {}, {}, [source("production", 4)]).alternative,
    ).toBeNull();
    const scoring = compareDraft(
      slots,
      projection({ production: record("ab", "") }),
      {},
      {},
      [source("production", 4)],
    );
    expect(scoring.alternative?.after.trace.production).toBe(4);
    expect(scoring.alternative?.gain).toBeGreaterThan(0.25);
    expect(compareDraft(slots, p, {}, {}, []).alternative).toBeNull();
  });
  it("uses the same prior for missing skaters, never inventing a scoring profile from another role", () => {
    const rows = record("ab", "de");
    for (const production of [
      rows.slice(0, 12),
      rows.filter((r) => r.id === "a"),
      rows.map((r) => ({ ...r, role: "D" as const })),
    ]) {
      const result = compareDraft(bench(), projection({ production }), {}, {});
      expect(result.alternative).toBeNull();
      expect(result.current[0]?.trace).toEqual({});
    }
    const same = compareDraft(
      bench(),
      projection({ production: record("a", "a") }),
      {},
      {},
    );
    expect(same.current[0]?.units.every((u) => u.mix === 0)).toBe(true);
  });
  it("uses existing shared experience to break equivalent trades", () => {
    const s = bench();
    const p = projection({
      availability: [
        { id: "a", timing: "late" },
        { id: "b", timing: "late" },
      ],
    });
    const history = { "F:a|c": 0.7, "F:d|f": 0.65 };
    const result = compareDraft(s, p, {}, history);
    expect(result.alternative?.from).toBe("L1W1");
    expect(result.alternative?.to).toBe("L2W1");
    expect(result.alternative?.after.trace.familiarity).toBe(
      result.alternative?.before.trace.familiarity,
    );
    expect(compareDraft([...s].reverse(), p, {}, history)).toEqual(result);
  });
  it("keeps shared experience separate from productive chemistry, including confirmed numbered lines without positions", () => {
    const pairs = { "F:b|d": 0.7 };
    const result = compareDraft(bench(), projection(), {}, pairs);
    expect(result.alternative?.after.trace).not.toHaveProperty("chemistry");
    expect(result.alternative?.gain).toBeCloseTo(0.35);
    expect(
      compareDraft(bench(), projection({ disabled: ["chemistry"] }), {}, pairs)
        .alternative,
    ).toBeNull();
    const seats: Seat[] = bench()
      .slice(0, 6)
      .map((s, i) => ({
        position: "X",
        personId: s.personId,
        slot: `L${i < 3 ? 1 : 2}S${1 + (i % 3)}`,
      }));
    const production = record("", "").map((r) => ({
      ...r,
      role: null,
      numberedLine: "bcd".includes(r.id) ? 1 : 2,
    }));
    const data = projection({ positional: false, production });
    const choice = compareDraft(seats, data, {}, {});
    expect(choice.alternative?.gain).toBeGreaterThan(0.25);
    expect(choice.alternative?.after.trace.familiarity).toBeGreaterThan(0);
    expect(
      compareDraft(
        seats,
        { ...data, production: production.slice(0, 6) },
        {},
        {},
      ).alternative,
    ).toBeNull();
    expect(
      compareDraft(seats, { ...data, disabled: ["chemistry"] }, {}, {})
        .alternative,
    ).toBeNull();
  });
  it("handles staggered arrival windows only when the timing is known", () => {
    const availability = ["a", "b", "d", "e"].map((id, i) => ({
      id,
      timing: "late" as const,
      lateMinutes: i < 2 ? 5 : 20,
    }));
    const result = compareDraft(bench(), projection({ availability }), {}, {});
    expect(result.alternative?.before.units.map((u) => u.arrivals)).toEqual([
      [3],
      [1],
    ]);
    expect(result.alternative?.after.units.map((u) => u.arrivals)).toEqual([
      [2],
      [2],
    ]);
    expect(result.alternative?.gain).toBeCloseTo(0.625);
    const unknown = availability.map((r) => ({ ...r, lateMinutes: null }));
    expect(
      compareDraft(bench(), projection({ availability: unknown }), {}, {})
        .alternative,
    ).toBeNull();
    expect(
      compareDraft(
        bench(),
        projection({ availability, disabled: ["equalTime"] }),
        {},
        {},
      ).alternative,
    ).toBeNull();
  });
  it("scores own reviewed plays separately from opponent matchups", () => {
    const own = signals({
      pressure: null,
      support: ["a", "b"],
      retrieval: ["c"],
      finish: ["e"],
    });
    const compare = (p: Partial<DraftProjection>) =>
      compareDraft(bench(), projection(p), {}, {}).alternative;
    expect(compare({ signals: own })?.gain).toBeCloseTo(0.4);
    expect(compare({ signals: own, disabled: ["video"] })).toBeNull();
    const opposition = compare({ signals: signals(), disabled: ["video"] });
    expect(opposition?.after.trace).toEqual({ matchup: 0.5 });
    expect(compare({ signals: signals(), disabled: ["matchup"] })).toBeNull();
  });
  it("exposes the cost of an optional matchup without promoting a net loss", () => {
    const seats = bench().map((s) => ({ ...s, locked: s.position === "W" }));
    const original = structuredClone(seats);
    const history = { "F:a|b": 0.9, "F:a|c": 0.9, "F:d|e": 0.9, "F:d|f": 0.9 };
    const p = projection({ signals: signals() });
    const choice = compareDraft(seats, p, {}, history).alternative;
    expect(choice?.gain).toBeLessThan(0);
    expect(choice?.after.trace.matchup).toBeGreaterThan(0);
    expect(choice?.before.trace.familiarity).toBeGreaterThan(0);
    expect(choice?.after.trace.familiarity).toBeUndefined();
    improveDraft(seats, p, {}, history);
    expect(seats).toEqual(original);
    // Single pressure rewards spreading support. Double pressure can
    // justify bringing an outlet and a retriever together.
    expect(
      compareDraft(
        seats,
        projection({
          signals: signals({ pressure: "one" }),
          disabled: ["video"],
        }),
        {},
        {},
      ).alternative,
    ).toBeNull();
    expect(
      compareDraft(
        seats,
        projection({ signals: signals(), disabled: ["video"] }),
        {},
        {},
      ).alternative?.gain,
    ).toBeGreaterThan(0);
  });
  it("withholds a gain that becomes a material loss under the opposite pressure", () => {
    const slots = bench().map((s) => ({ ...s, locked: s.position === "W" }));
    const original = structuredClone(slots);
    const p = projection({ signals: signals(), disabled: ["video"] });
    const history = { "F:a|b": 0.3 };
    const swap = compareDraft(slots, p, {}, history).alternative;
    expect(swap?.gain).toBeCloseTo(0.35);
    expect(swap?.sensitive).toBe(true);
    improveDraft(slots, p, {}, history);
    expect(slots).toEqual(original);
  });
  it("does not trade away a full opening or closing rotation for a matchup", () => {
    const slots = bench().map((s) => ({ ...s, locked: s.position === "W" }));
    const p = projection({
      signals: signals(),
      availability: [
        { id: "a", timing: "late_early" },
        { id: "e", timing: "late_early" },
      ],
    });
    expect(compareDraft(slots, p, {}, {}).alternative).toBeNull();
    const exposed = projection({ signals: signals({ finish: [] }) });
    expect(compareDraft(slots, exposed, {}, {}).alternative).toBeNull();
    const match = compareDraft(
      slots,
      projection({ signals: signals() }),
      {},
      {},
    );
    expect(match.alternative).toMatchObject({ from: "L1C", to: "L2C" });
    expect(match.alternative?.after.trace.matchup).toBeGreaterThan(0);
    expect(match.alternative?.after.trace.video).toBeGreaterThan(0);
    expect(match.alternative?.gain).toBeLessThanOrEqual(4);
  });
  it("requires overlap for a recovery, pass, scoring mix or shared experience", () => {
    const seats = bench().map((s) => ({ ...s, locked: s.position === "W" }));
    for (const lateMinutes of [null, 5, 30]) {
      const p = projection({
        signals: signals({ finish: [] }),
        availability: [
          { id: "b", timing: "early" },
          { id: "d", timing: "late", lateMinutes },
        ],
        disabled: ["video", "equalTime"],
      });
      const choice = compareDraft(seats, p, {}, {});
      expect(choice.current[0]?.trace.matchup).toBeUndefined();
      expect(choice.alternative).toBeNull();
      const after = structuredClone(seats);
      improveDraft(after, p, {}, {});
      expect(after).toEqual(seats);
      const together = projection({
        availability: p.availability,
        signals: signals({ support: ["d"], finish: ["b"] }),
        production: record("b", "d"),
      });
      const proposed = seats.map((s) => ({
        ...s,
        personId:
          s.personId === "a" ? "d" : s.personId === "d" ? "a" : s.personId,
      }));
      const first = compareDraft(proposed, together, {}, { "F:b|d": 0.6 })
        .current[0]?.units[0];
      expect(first).toMatchObject({
        mix: 0,
        shared: 0,
        outlet: false,
        attack: false,
      });
    }
  });
  it("counts only players who can still be there when a late skater arrives", () => {
    const p = projection({
      availability: [
        { id: "a", timing: "early" },
        { id: "b", timing: "late", lateMinutes: 5 },
        { id: "d", timing: "late", lateMinutes: 30 },
        { id: "e", timing: "late_early", lateMinutes: 5 },
      ],
    });
    expect(
      compareDraft(bench(), p, {}, {}).current[0]?.units.map((u) => u.arrivals),
    ).toEqual([[2], [1]]);
  });
  it("does not empty a unit when the total number of vacancies would stay the same", () => {
    const slots: Seat[] = Array.from({ length: 12 }, (_, i) => ({
      slot: `L${1 + Math.floor(i / 3)}S${1 + (i % 3)}`,
      position: "X",
      personId: String(i),
      locked: i !== 6 && i !== 10,
    }));
    const p = projection({
      positional: false,
      availability: ["7", "8", "10", "11"].map((id) => ({
        id,
        timing: "late",
      })),
    });
    const pairs = { "F:6|9": 0.8 };
    expect(
      compareDraft(slots, { ...p, availability: [] }, {}, pairs).alternative,
    ).not.toBeNull();
    expect(compareDraft(slots, p, {}, pairs).alternative).toBeNull();
    expect(
      compareDraft(slots, { ...p, disabled: ["equalTime"] }, {}, pairs)
        .alternative,
    ).toBeNull();
  });
  it("keeps matchup weight out without enough games, attempts and distinct verified partners", () => {
    for (const video of [
      signals({ games: 2 }),
      signals({ attempts: 11 }),
      signals({ pressure: null }),
      signals({ retrieval: ["d"] }),
      signals({ support: ["h"] }),
    ]) {
      const result = compareDraft(
        bench(),
        projection({ signals: video }),
        {},
        {},
      );
      expect(result.current.every((c) => c.trace.matchup === undefined)).toBe(
        true,
      );
      expect(result.alternative?.after.trace.matchup).toBeUndefined();
    }
  });
  it("abstains for missing, mismatched and position-free video roles", () => {
    const wrong = signals({ roles: { D: signals().roles?.F } });
    for (const video of [wrong, signals({ roles: undefined })]) {
      const result = compareDraft(
        bench(),
        projection({ signals: video }),
        {},
        {},
      );
      expect(result.alternative).toBeNull();
      expect(result.current.map((c) => c.trace)).toEqual([{}, {}]);
    }
    const slots = bench()
      .slice(0, 6)
      .map((s, i) => ({
        ...s,
        position: "X" as const,
        slot: `L${i < 3 ? 1 : 2}S${1 + (i % 3)}`,
      }));
    const result = compareDraft(
      slots,
      projection({ positional: false, signals: signals() }),
      {},
      {},
    );
    expect(result.alternative).toBeNull();
    expect(result.current[0]?.trace).toEqual({});
  });
  it("preserves the weakest unit, production balance and the base engine's balance", () => {
    const slots = bench().map((s) => ({ ...s, locked: s.position === "W" }));
    const p = projection({ signals: signals() });
    const levels = {
      a: { F: { band: 2 as const, u: 0 } },
      b: { F: { band: -2 as const, u: 0 } },
    };
    expect(compareDraft(slots, p, levels, {}).alternative).toBeNull();
    expect(
      compareDraft(slots, { ...p, production: record("ae", "") }, {}, {})
        .alternative,
    ).toBeNull();
    expect(
      compareDraft(slots, { ...p, production: record("ae", "bd") }, {}, {})
        .alternative,
    ).toBeNull();
  });
});

describe("private draft validation", () => {
  it("keeps holes, goalie assignments, roles and locks, including when all choices are blocked", () => {
    const slots = bench();
    const locked = slots.map((s) => ({ ...s, locked: true }));
    const p = projection({ signals: signals() });
    expect(compareDraft(locked, p, {}, {}).evaluated).toBe(0);
    improveDraft(slots, p, {}, {});
    expect(slots.slice(6)).toEqual(bench().slice(6));
    expect(
      slots
        .filter((s) => s.position === "C")
        .map((s) => s.personId)
        .sort(),
    ).toEqual(["a", "d"]);
    const original = structuredClone(slots);
    improveDraft(slots, p, {}, {});
    expect(slots).toEqual(original);
    for (const patch of [
      { personId: "b" },
      { slot: "L2C" },
      { slot: "L5C" },
      { slot: "L1W1" },
      { position: "G" as const },
    ]) {
      const malformed = bench();
      Object.assign(malformed[0] as Seat, patch);
      expect(validShape(malformed, true)).toBe(false);
      expect(compareDraft(malformed, p, {}, {}).evaluated).toBe(0);
    }
  });
  it("bounds the full position-free search, ignores all skating preferences and leaves goalies and spares alone", () => {
    const input: DraftInput = {
      gameId: "next",
      method: "smartmatch",
      levels: {},
      locked: [],
      template: { lines: 4, pairs: 2, goalies: 1 },
      players: Array.from({ length: 22 }, (_, i) => ({
        personId: String(i),
        answeredAt: i,
        debt: 0,
        ranks: i === 21 ? { G: 1 } : { W: 1 },
      })),
      pairs: {},
    };
    const base = buildSkaterLines(input);
    const ids = base.slots
      .filter((s) => s.slot.startsWith("L1"))
      .map((s) => s.personId as string);
    const p = projection({
      positional: false,
      availability: ids.slice(0, 4).map((id) => ({ id, timing: "early" })),
    });
    expect(compareDraft(base.slots, p, {}, {}).evaluated).toBe(150);
    input.pairs = () => ({ pairs: null, projection: p });
    const balanced = buildSkaterLines(input);
    expect(balanced.spares).toEqual(["20"]);
    expect(balanced.slots.at(-1)).toMatchObject({ slot: "G1", personId: "21" });
    expect(
      new Set(
        balanced.slots
          .filter((s) => s.personId && ids.slice(0, 4).includes(s.personId))
          .map((s) => s.slot.slice(0, 2)),
      ).size,
    ).toBe(4);
    for (const player of input.players)
      if (!player.ranks.G) player.ranks = { D: 1, W: null };
    expect(buildSkaterLines(input)).toEqual(balanced);
    input.locked = base.slots.filter((s) => s.slot.startsWith("L1"));
    const kept = buildSkaterLines(input);
    expect(kept.slots.filter((s) => s.slot.startsWith("L1"))).toEqual(
      input.locked,
    );
  });
  it("does not use another game's inputs, another format or a Traditional projection", () => {
    const input: DraftInput = {
      gameId: "next",
      method: "smartmatch",
      levels: {},
      locked: [],
      template: { lines: 2, pairs: 2, goalies: 1 },
      players: Array.from({ length: 10 }, (_, i) => ({
        personId: String(i),
        answeredAt: i,
        debt: 0,
        ranks: { C: 1, W: 2, D: 3 },
      })),
      pairs: () => ({ pairs: null, projection: null }),
    };
    const original = buildSmartLineup(input);
    const availability = original.slots
      .filter((s) => s.slot.startsWith("L1"))
      .map((s) => ({ id: s.personId as string, timing: "late" as const }));
    const p = projection({ availability });
    const ranked = (
      p: DraftProjection,
      method: DraftInput["method"] = "smartmatch",
    ) =>
      buildSmartLineup({
        ...input,
        method,
        pairs: () => ({ pairs: null, projection: p }),
      });
    expect(ranked(p)).not.toEqual(original);
    expect(ranked({ ...p, gameId: "other" })).toEqual(original);
    expect(ranked({ ...p, positional: false })).toEqual(original);
    expect(ranked(p, "traditional")).toEqual(original);
    input.locked = [{ slot: "P1L", personId: "held-outside-pool" }];
    const held = buildSmartLineup(input);
    expect(ranked(p)).toEqual(held);
    expect(held.slots.find((s) => s.slot === "P1L")).toMatchObject({
      personId: "held-outside-pool",
      locked: true,
    });
  });
});
