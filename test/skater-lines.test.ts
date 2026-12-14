import { describe, expect, it } from "vitest";
import { isSkaterSlot, slotLine } from "../src/team/lineup-slots";
import type { SmartInput } from "../src/team/smartmatch/engine";
import { buildSkaterLines } from "../src/team/smartmatch/skater-lines";

function bench(n: number): SmartInput {
  return {
    method: "smartmatch",
    gameId: "game",
    players: Array.from({ length: n }, (_, i) => ({
      personId: String(i + 1),
      ranks: {},
      debt: 0,
      answeredAt: i + 1,
    })),
    template: { lines: 4, pairs: 2, goalies: 1 },
    levels: {},
    pairs: {},
    locked: [],
  };
}
const lines = (input: SmartInput) => {
  const { slots } = buildSkaterLines(input);
  const rows: string[][] = [];
  for (const { slot, personId } of slots) {
    if (isSkaterSlot(slot) && personId) {
      const index = slotLine(slot) - 1;
      rows[index] ??= [];
      rows[index].push(personId);
    }
  }
  return rows;
};
describe("lines without positions", () => {
  it("shares short units evenly, fills five places before opening another line and respects the team's maximum", () => {
    for (let total = 0; total <= 23; total++) {
      const input = bench(total);
      const { slots, spares } = buildSkaterLines(input);
      const units = lines(input);
      const sizes = units.map((ids) => ids.length);
      expect(units.length).toBe(Math.min(4, Math.ceil(total / 5)));
      expect(
        slots.filter((s) => isSkaterSlot(s.slot) && !s.personId),
      ).toHaveLength(Math.max(0, 5 - total));
      expect(slots.some((s) => s.slot === "G1" && !s.personId)).toBe(true);
      expect(units.flat()).toHaveLength(Math.min(total, 20));
      expect(spares).toEqual(input.players.slice(20).map((p) => p.personId));
      if (total)
        expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    }
    const input = bench(16);
    input.template.lines = 2;
    expect(lines(input).map((l) => l.length)).toEqual([5, 5]);
    expect(buildSkaterLines(input).spares).toEqual([
      "11",
      "12",
      "13",
      "14",
      "15",
      "16",
    ]);
  });
  it("ignores every skater preference, keeps goalies separate, and treats tied replies deterministically", () => {
    const input = bench(13);
    input.players.forEach((p) => {
      p.answeredAt = 0;
    });
    input.players.push({
      personId: "goalie",
      ranks: { G: 1 },
      debt: 0,
      answeredAt: 10,
    });
    const built = buildSkaterLines(input);
    expect(built.slots.find((s) => s.slot === "G1")?.personId).toBe("goalie");
    input.players.reverse();
    for (const [i, p] of input.players.entries())
      if (!p.ranks.G) p.ranks = i % 2 ? { C: 1, W: 2, D: null } : { D: 1 };
    expect(buildSkaterLines(input)).toEqual(built);
  });
  it("counts duplicate replies and locks once and rotates returning goalies", () => {
    const input = bench(5);
    input.players.push(
      { personId: "1", ranks: {}, debt: 0, answeredAt: 9 },
      {
        personId: "last",
        ranks: { G: 1 },
        debt: 0,
        answeredAt: 7,
        startedLastGame: true,
      },
      { personId: "next", ranks: { G: 1 }, debt: 0, answeredAt: 8 },
    );
    input.locked = [
      { slot: "L1S3", personId: "2" },
      { slot: "L1S4", personId: "2" },
    ];
    const { slots, spares } = buildSkaterLines(input);
    expect(slots.find((s) => s.slot === "G1")?.personId).toBe("next");
    expect(slots.map((s) => s.personId).sort()).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "next",
    ]);
    expect(spares).toEqual(["last"]);
  });

  it("uses team history for each method after deciding who dresses", () => {
    const input = bench(12);
    input.template.lines = 2;
    for (const [i, p] of input.players.entries()) {
      input.levels[p.personId] = {
        [i % 2 ? "D" : "F"]: { band: i < 5 ? -2 : 2, u: 0.5 },
      };
    }
    const stacked = { ...input, method: "traditional" as const };
    expect(
      lines(stacked).map((l) => l.sort((a, b) => Number(a) - Number(b))),
    ).toEqual([
      ["6", "7", "8", "9", "10"],
      ["1", "2", "3", "4", "5"],
    ]);
    const mixed = lines(input);
    expect(
      mixed.map((line) => line.filter((id) => Number(id) > 5).length).sort(),
    ).toEqual([2, 3]);
    expect(buildSkaterLines(input).spares).toEqual(["11", "12"]);
    expect(buildSkaterLines(stacked).spares).toEqual(["11", "12"]);
    const previous = new Map(
      buildSkaterLines(input).slots.map((s) => [s.personId, s.slot]),
    );
    for (const p of input.players) p.previous = previous.get(p.personId);
    expect(lines(input)).toEqual(mixed);
  });
  it("keeps the order of skaters within a line independent of strength", () => {
    const input = bench(5);
    const unranked = lines(input);
    for (const [i, p] of input.players.entries()) {
      input.levels[p.personId] = { F: { band: i < 3 ? -2 : 2, u: 0.5 } };
    }
    expect(lines(input)).toEqual(unranked);
    expect(lines({ ...input, method: "traditional" })).toEqual(unranked);
    const full = bench(15);
    full.levels["1"] = { F: { band: 2, u: 0.5 } };
    const observed = new Set(
      Array.from({ length: 60 }, (_, i) =>
        lines({ ...full, gameId: `neutral-${i}` }).findIndex((line) =>
          line.includes("1"),
        ),
      ),
    );
    expect(observed.size).toBe(3);
  });

  it("leaves a vacated lock open and preserves the captain's skater and goalie assignments", () => {
    const input = bench(9);
    input.players.push({
      personId: "goalie",
      ranks: { G: 1 },
      debt: 0,
      answeredAt: 11,
    });
    input.locked = [
      { slot: "L1S4", personId: null },
      { slot: "L2S2", personId: "1" },
      { slot: "G1", personId: "goalie" },
    ];
    const { slots, spares } = buildSkaterLines(input);
    for (const lock of input.locked)
      expect(slots).toContainEqual(expect.objectContaining(lock));
    expect(new Set(slots.map((s) => s.personId).filter(Boolean)).size).toBe(10);
    expect(spares).toEqual([]);
  });
});
