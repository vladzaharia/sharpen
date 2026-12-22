import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { originOf } from "../../../../src/hosts";
import { CANONICAL_ORIGIN } from "../../../../src/origin";
import type { PlayerMe } from "../api";
import { keptResults } from "../game-search";
import { Card } from "./card";
import { pagesOf } from "./cards";
import { factsOf } from "./facts";
import {
  beyond,
  datedWords,
  gameUrl,
  hasReport,
  headWords,
  numeralOf,
  sharedWords,
} from "./final";

const me = {
  personId: "p1",
  name: "Ari Spark",
  numeral: "9",
  teams: [{ id: "t", name: "Hogs", numeral: "19" }],
  registration: { number: "9", memberships: [] },
  accessAsks: [],
} as unknown as PlayerMe;

const data = (result: object | null, more: object = {}) =>
  ({
    game: {
      id: "g",
      teamId: "t",
      teamName: "Hogs",
      teamColor: "#123456",
      opponent: "Wolves",
      startsAt: 1_797_300_000,
      timeZone: "America/Los_Angeles",
      myLine: null,
      mark: null,
      result: result && {
        goalsFor: 2,
        goalsAgainst: 0,
        decidedIn: "REG",
        ...result,
      },
    },
    played: {
      skaters: [],
      goalies: [],
      goals: [],
      goalRows: [
        {
          scorer: "Kim",
          numeral: "77",
          mine: false,
          assists: [],
          period: 1,
          overtime: false,
          time: null,
        },
      ],
      against: [],
    },
    ...more,
  }) as never;

describe("a final", () => {
  it("counts only overtime and shootouts as beyond regulation", () => {
    expect(beyond("REG")).toBeUndefined();
    expect(beyond(null)).toBeUndefined();
    expect(beyond("SO")).toBe("SO");
  });
  it("does not replay an incomplete sheet of a regulation game", () => {
    expect(factsOf(data({}), me, true)?.steps).toEqual([]);
    expect(factsOf(data({ decidedIn: "OT" }), me, true)?.steps).toHaveLength(1);
  });
  it("says unofficial and how it ended on what is shared", () => {
    const facts = factsOf(
      data({ decidedIn: "OT", unofficial: true }),
      me,
      true,
    );
    if (!facts) throw new Error("no facts");
    expect(datedWords(facts)).toMatch(/^Unofficial, OT · /);
    expect(sharedWords("Beat Wolves 2–0", facts)).toBe(
      "Beat Wolves 2–0. Unofficial, OT",
    );
    expect(pagesOf(facts)[0]?.says).toBe("Beat Wolves, 2–0, Unofficial, OT");
    const plain = factsOf(data({}), me, true);
    if (!plain) throw new Error("no facts");
    expect(datedWords(plain)).toBe(plain.date);
    expect(sharedWords("Beat Wolves 2–0", plain)).toBe("Beat Wolves 2–0");
  });
  it("links with the server and nothing else", () => {
    const page = new URL("https://a.test/games/g?detail=share");
    expect(gameUrl(page, "123", false)).toBe(
      "https://a.test/games/g?guild=123",
    );
  });
  it("links to the public site from inside Discord", () => {
    const proxied = new URL(
      "https://1.discordsays.com/apps/player/games/g?frame_id=2",
    );
    expect(gameUrl(proxied, "123", true)).toBe(
      `${originOf(CANONICAL_ORIGIN, "player")}/apps/player/games/g?guild=123`,
    );
  });
  it("leaves teammates' numbers off the picture with their names", () => {
    const facts = factsOf(data({ decidedIn: "OT" }), me, true);
    if (!facts) throw new Error("no facts");
    // Only the width of a word is measured in the document.
    const node = () => ({
      style: {},
      appendChild() {},
      getComputedTextLength: () => 0,
      remove() {},
    });
    vi.stubGlobal("document", { createElementNS: node, body: node() });
    const drawn = (names: boolean) =>
      renderToStaticMarkup(
        createElement(Card, {
          kind: "steps",
          facts,
          pictures: new Map(),
          names,
        }),
      );
    // A sweater's digits are drawn, not typed: this is the outline of a 7.
    const seven = "M0 0H90V29L47 146H13";
    expect(drawn(true)).toContain(seven);
    expect(drawn(false)).not.toContain(seven);
    vi.unstubAllGlobals();
  });
  it("keeps a report without a score", () => {
    const forfeit = data({ forfeit: true }) as never;
    expect(hasReport(forfeit, true)).toBe(true);
    expect(hasReport(forfeit, false)).toBe(false);
    expect(hasReport(data(null, { played: null }), true)).toBe(false);
    expect(headWords({ forfeit: true, goalsFor: 0, goalsAgainst: 1 })).toEqual({
      word: "Forfeit",
      line: "Lost 0–1 by forfeit",
    });
    expect(headWords(null)).toEqual({
      word: "Final",
      line: "No score reported",
    });
  });
  it("finds my number without a stats row", () => {
    expect(numeralOf(null, me, "t")).toBe("19");
    expect(numeralOf(null, me, "other")).toBe("9");
    expect(factsOf(data({}), me, true)?.me.numeral).toBe("19");
  });
});

describe("the results while another list loads", () => {
  const old = { segment: "results" } as never;
  it("stand only while it is pending", () => {
    expect(keptResults(undefined, old, true)).toBe(old);
    expect(keptResults(undefined, old, false)).toBeNull();
  });
});
