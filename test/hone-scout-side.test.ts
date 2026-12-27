import { describe, expect, it } from "vitest";
import type { NumberRow } from "../src/team/coaching/record/carry.ts";
import {
  scoutSheetNumbers,
  scoutSheetRequest,
} from "../src/team/coaching/scout-sheet.ts";
import { scoutSide, type TeamSheet } from "../src/team/coaching/scout-side.ts";
import scoresheet from "./fixtures/khl/g53470_game_53470_scoresheet_complete.html?raw";

const sides = { a: 1, b: 2 };
const sheet = (skaters: number[], goalies: number[] = []): TeamSheet => ({
  skaters,
  goalies,
});
const theirs = sheet([4, 8, 15, 16, 23, 42], [30]);
const other = sheet([3, 7, 11, 19, 27, 55], [31]);
const rows = (color: number, numbers: number[], sure = 90): NumberRow[] =>
  numbers.map((n, i) => [i + 1, n, color, 3, sure, 0, 10]);

describe("whose side", () => {
  it("answers with the side the opponent wears", () => {
    const read = [...rows(1, [4, 8, 15]), ...rows(2, [3, 7, 11])];
    expect(scoutSide(read, sides, theirs, other)).toBe("a");
    // Sheets handed over the other way round turn the answer: the caller
    // has to hand them over in order.
    expect(scoutSide(read, sides, other, theirs)).toBe("b");
  });
  it("needs one color only, and bears a misread", () => {
    const read = rows(2, [4, 8, 15, 16, 17]);
    expect(scoutSide(read, sides, theirs, other)).toBe("b");
  });
  it("is open without both sheets", () => {
    const read = rows(1, [4, 8, 15, 16]);
    expect(scoutSide(read, sides, undefined, other)).toBeNull();
    expect(scoutSide(read, sides, theirs, undefined)).toBeNull();
    expect(scoutSide(read, sides, theirs, sheet([]))).toBeNull();
  });
  it("is open without two colors", () => {
    const read = rows(1, [4, 8, 15, 16]);
    for (const colors of [
      { a: null, b: 2 },
      { a: 1, b: null },
      { a: 1, b: 1 },
    ])
      expect(scoutSide(read, colors, theirs, other)).toBeNull();
  });
  it("is open on too few readings", () => {
    expect(scoutSide([], sides, theirs, other)).toBeNull();
    expect(scoutSide(rows(1, [4, 8], 99), sides, theirs, other)).toBeNull();
  });
  it("counts a number once however often it was read", () => {
    const read = rows(1, [4, 4, 4, 4, 4, 4]);
    expect(scoutSide(read, sides, theirs, other)).toBeNull();
  });
  it("is open when both colors speak for the same team", () => {
    const read = [...rows(1, [4, 8, 15]), ...rows(2, [16, 23, 42])];
    expect(scoutSide(read, sides, theirs, other)).toBeNull();
  });
  it("takes nothing from goalies", () => {
    const goalies = sheet([4, 8, 15, 16, 23], [30, 33, 35]);
    const read = rows(1, [30, 33, 35]);
    expect(scoutSide(read, sides, goalies, other)).toBeNull();
  });
  it("takes nothing from a number worn twice", () => {
    const read = rows(1, [4, 8, 15, 16]);
    const both = sheet([4, 8, 15, 16, 23, 42]);
    expect(scoutSide(read, sides, theirs, both)).toBeNull();
    const doubled = sheet([4, 4, 8, 8, 15, 15, 16, 16, 42]);
    expect(scoutSide(read, sides, doubled, other)).toBeNull();
  });
  it("leaves out rows without a number or in a third color", () => {
    const read: NumberRow[] = [
      [0, null, null, 1, 0, 0, 10],
      [1, null, 1, 3, 90, 0, 10],
      ...rows(3, [4, 8, 15, 16]),
    ];
    expect(scoutSide(read, sides, theirs, other)).toBeNull();
  });

  it("is right and mostly answers on 1,000 made-up games", () => {
    let seed = 20261227;
    const random = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    const int = (from: number, to: number) =>
      from + Math.floor(random() * (to - from + 1));
    const draw = <T>(from: T[], n: number) =>
      Array.from(
        { length: n },
        () => from.splice(int(0, from.length - 1), 1)[0] as T,
      );
    // Half of the wrong readings are one digit off or short, half any number.
    const wrong = (n: number) => {
      if (random() < 0.5) return int(1, 98);
      const digits = [...`${n}`];
      if (digits.length > 1 && random() < 0.5) return Number(digits[int(0, 1)]);
      const at = int(0, digits.length - 1);
      digits[at] = `${(Number(digits[at]) + int(1, 9)) % 10}`;
      return Number(digits.join(""));
    };
    const all = { games: 0, answered: 0, right: 0 };
    const six = { games: 0, answered: 0, right: 0 };
    for (let game = 0; game < 1000; game++) {
      const sizes = [int(9, 18), int(9, 18)] as const;
      const shared = int(0, 8);
      const pool = Array.from({ length: 98 }, (_, i) => i + 1);
      const both = draw(pool, shared);
      const teams = sizes.map((size) => [
        ...both,
        ...draw(pool, size - shared),
      ]);
      const error = 0.05 + random() * 0.2;
      const counts = teams.map((team) => Math.min(int(4, 14), team.length));
      const truth = random() < 0.5 ? "a" : "b";
      const read = teams.flatMap((team, t) => {
        const color = (t === 0) === (truth === "a") ? 1 : 2;
        return draw([...team], counts[t] as number).flatMap((n) =>
          rows(color, [random() < error ? wrong(n) : n], int(60, 99)),
        );
      });
      const said = scoutSide(
        read,
        sides,
        sheet(teams[0] as number[]),
        sheet(teams[1] as number[]),
      );
      for (const sum of counts.every((n) => n >= 6) ? [all, six] : [all]) {
        sum.games++;
        if (said) sum.answered++;
        if (said === truth) sum.right++;
      }
    }
    console.log(JSON.stringify({ all, six }));
    expect(all.right / all.answered).toBeGreaterThanOrEqual(0.99);
    expect(six.right / six.answered).toBeGreaterThanOrEqual(0.99);
    expect(six.answered / six.games).toBeGreaterThanOrEqual(0.9);
  });
});

describe("the sheet's numbers", () => {
  const link = {
    teamId: "t",
    provider: "khl",
    leagueRef: "khl",
    seasonRef: "2143",
    leagueTeamRef: "24000",
  };
  const response = (body: string, status = 200) => ({
    key: "k",
    status,
    body,
    fetchedAt: 0,
    fromCache: false,
  });

  it("asks the source for the page that names who dressed", async () => {
    const ctx = { scope: "full" as const, guildId: "g" };
    const request = await scoutSheetRequest(link, "53470", ctx);
    expect(request?.page).toBe("scoresheet");
    expect(request?.url).toContain("53470");
    for (const scope of ["off", "schedule"] as const)
      expect(
        await scoutSheetRequest(link, "53470", { ...ctx, scope }),
      ).toBeNull();
    expect(
      await scoutSheetRequest({ ...link, provider: "ical" }, "53470", ctx),
    ).toBeNull();
  });

  it("holds numbers of both teams and no name", () => {
    const numbers = scoutSheetNumbers("khl", "53470", response(scoresheet));
    for (const side of ["home", "away"] as const) {
      expect(numbers?.[side].skaters.length).toBeGreaterThanOrEqual(5);
      expect(Object.keys(numbers?.[side] ?? {})).toEqual([
        "skaters",
        "goalies",
      ]);
      for (const n of [
        ...(numbers?.[side].skaters ?? []),
        ...(numbers?.[side].goalies ?? []),
      ])
        expect(Number.isInteger(n)).toBe(true);
    }
  });

  it("is nothing without a sheet", () => {
    expect(scoutSheetNumbers("khl", "1", response("", 404))).toBeNull();
    expect(scoutSheetNumbers("ical", "1", response(scoresheet))).toBeNull();
    const empty = scoutSheetNumbers("khl", "1", response("<html></html>"));
    expect(
      scoutSide(rows(1, [4, 8, 15, 16]), sides, empty?.home, empty?.away),
    ).toBeNull();
  });
});
