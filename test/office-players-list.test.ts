import { describe, expect, it } from "vitest";
import type { PlayerRow } from "../src/team/players";
import {
  type Batch,
  batchChanged,
  batchOf,
  conflicted,
  countOf,
  found,
  leagueWords,
  matchVerb,
  ordered,
  paneStep,
  playerRef,
  reasons,
  statusWord,
} from "../web/apps/office/players-list";

const suggestion = (more = {}) =>
  ({
    ref: "one:two:3",
    name: "Sam",
    number: "7",
    teamId: "a",
    leagueTeam: null,
    url: null,
    evidence: ["name", "number"],
    holder: null,
    others: [],
    claim: false,
    ...more,
  }) as unknown as PlayerRow["suggestions"][number];
const player = (key: string, more: Partial<PlayerRow> = {}) =>
  ({
    key,
    personId: key,
    name: key,
    number: "",
    discord: null,
    links: [],
    suggestions: [],
    teams: ["a"],
    leagueTeams: [],
    positions: "",
    status: null,
    suspended: false,
    likely: false,
    candidates: [],
    ...more,
  }) as unknown as PlayerRow;

describe("the player list", () => {
  it("says why a league player is suggested", () => {
    expect(reasons(["name"])).toBe("Same name");
    expect(reasons(["name", "number", "role", "last-season"])).toBe(
      "Same name, number and role. Played last season",
    );
    expect(reasons([])).toBe("");
  });

  it("gives the league's spelling only where it differs", () => {
    const row = { name: "Sam", number: "7" };
    expect(leagueWords(row, row)).toBe("");
    expect(leagueWords(row, { name: "Samuel", number: "9" })).toBe(
      "Samuel 9 in the league",
    );
  });

  it("says what a conflict is with", () => {
    const word = (...suggestions: PlayerRow["suggestions"]) =>
      statusWord(player("p", { status: "conflict", suggestions }))?.word;
    const kim = { personId: "k", name: "Kim" };
    expect(word(suggestion({ holder: kim }))).toBe("Linked to Kim");
    expect(word(suggestion({ others: [kim] }))).toBe("Also matches Kim");
    expect(word(suggestion(), suggestion())).toBe("2 possible matches");
    expect(word()).toBe("Conflict");
    const league = (...candidates: PlayerRow["candidates"]) =>
      statusWord(player("p", { status: "conflict", candidates }))?.word;
    expect(league(kim)).toBe("Suggested for Kim");
    expect(league(kim, { personId: "m", name: "Mo" })).toBe(
      "Suggested for 2 players",
    );
  });

  it("puts a word only beside an exception", () => {
    expect(statusWord(player("p"))).toBeNull();
    expect(statusWord(player("p", { status: "league-only" }))?.quiet).toBe(
      true,
    );
    expect(
      statusWord(player("p", { status: "review", suspended: true }))?.word,
    ).toBe("Suspended");
    expect(
      statusWord(
        player("p", {
          status: "review",
          suggestions: [suggestion({ claim: true })],
        }),
      )?.word,
    ).toBe("Waiting");
  });

  it("puts decisions first and sorts by a pressed heading", () => {
    const rows = [
      player("b", { number: "10" }),
      player("c", { number: "" }),
      player("a", { number: "9", status: "conflict" }),
    ];
    const keys = (by: Parameters<typeof ordered>[1]) =>
      ordered(rows, by).map((row) => row.key);
    expect(keys(null)).toEqual(["a", "b", "c"]);
    expect(keys({ column: "number", direction: "ascending" })).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(keys({ column: "name", direction: "descending" })).toEqual([
      "c",
      "b",
      "a",
    ]);
  });

  it("finds by name, number and the league's name", () => {
    const rows = [
      player("Kim", { number: "9" }),
      player("Lee", { suggestions: [suggestion({ name: "Leopold" })] }),
    ];
    expect(found(rows, " #9 ").map((row) => row.key)).toEqual(["Kim"]);
    expect(found(rows, "leop").map((row) => row.key)).toEqual(["Lee"]);
  });

  it("counts what a chip would show, never the ignored", () => {
    const rows = [
      player("p", { suspended: true }),
      player("q", { teams: [], leagueTeams: ["b"] }),
      player("r", { teams: [] }),
    ];
    expect(countOf(rows, { team: "b" })).toBe(1);
    expect(countOf(rows, { team: "none" })).toBe(1);
    expect(countOf(rows, { team: "a", status: "suspended" })).toBe(1);
    expect(countOf(rows, { status: "ignored" })).toBeUndefined();
  });

  it("keeps a league player's name out of the address", () => {
    expect(playerRef(player("Sam Name", { personId: null }))).not.toContain(
      "Sam",
    );
  });
});

describe("a decision about many players", () => {
  const clean = player("p", { status: "review", suggestions: [suggestion()] });
  const held = player("q", {
    status: "conflict",
    suggestions: [suggestion({ holder: { name: "Kim" } })],
  });

  it("leaves conflicts out of an acceptance and names what it saw", () => {
    expect([conflicted(clean), conflicted(held)]).toEqual([false, true]);
    const batch: Batch = { kind: "player-link", rows: [clean, held] };
    expect(batchOf(batch, false)).toMatchObject({
      count: 1,
      out: [held],
      over: false,
      payload: {
        action: "player-link",
        items: [{ personId: "p", expectedSuggestions: ["one:two:3"] }],
      },
    });
  });

  it("dismisses conflicts too, and ignores or restores by person", () => {
    expect(
      batchOf({ kind: "player-dismiss", rows: [clean, held] }, false).count,
    ).toBe(2);
    expect(
      batchOf({ kind: "player-ignore", rows: [clean] }, true).payload,
    ).toEqual({
      action: "player-ignore",
      subjects: ["person:p"],
      clear: true,
    });
  });

  it("stops above two hundred matches", () => {
    const rows = Array.from({ length: 201 }, (_, i) =>
      player(`p${i}`, { suggestions: [suggestion()] }),
    );
    expect(batchOf({ kind: "player-link", rows }, false).over).toBe(true);
    expect(batchOf({ kind: "player-ignore", rows }, false).over).toBe(false);
  });

  it("notices that what it shows has changed", () => {
    const batch: Batch = { kind: "player-link", rows: [clean] };
    expect(batchChanged(batch, undefined, [clean, held])).toBe(false);
    expect(
      batchChanged(batch, undefined, [{ ...clean, number: "8" }, held]),
    ).toBe(true);
    const review = { matches: [], revision: "one" };
    expect(
      batchChanged({ kind: "all", review }, { ...review, revision: "two" }, []),
    ).toBe(true);
  });
});

describe("A press for another pane", () => {
  it("does nothing while a batch is being sent", () => {
    const sending = { kind: "player-ignore", rows: [] };
    expect(paneStep(sending, undefined, true)).toBe("stay");
    expect(paneStep(sending, "add", true)).toBe("stay");
    expect(paneStep(sending, undefined, false)).toBe("go");
  });

  it("asks the add form first", () => {
    expect(paneStep("add", undefined, false)).toBe("ask");
    expect(paneStep("add", "import", false)).toBe("ask");
    expect(paneStep("add", "add", false)).toBe("go");
  });

  it("accepts only what every player asked for", () => {
    expect(matchVerb([true, true])).toBe("Accept");
    expect(matchVerb([true, false])).toBe("Confirm");
  });
});
