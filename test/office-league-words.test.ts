import { describe, expect, it } from "vitest";
import { moment } from "../src/core/game-clock";
import type { Attempt, SyncSource } from "../src/sync-history";
import {
  changeOf,
  decidedOf,
  type Held,
} from "../web/apps/office/league-changes";
import {
  feedState,
  leagueState,
  sourceParts,
  taskWord,
  traceWords,
  worst,
} from "../web/apps/office/sync-words";

const zone = "America/Los_Angeles";
const at = (value: string) => Date.parse(value) / 1000;
const game = at("2026-12-23T21:00:00-08:00");

const held = (row: Partial<Held>) =>
  ({
    id: "1",
    kind: "field",
    team: "Ice Owls",
    field: "locker_room",
    source: "league",
    yours: null,
    league: null,
    opponent: "Fog Hawks",
    startsAt: game,
    player: null,
    seenAt: 1,
    candidates: [],
    ...row,
  }) as unknown as Held;
const words = (row: Partial<Held>) => changeOf(held(row), zone);

describe("a held change in words", () => {
  it("puts both values in the two buttons", () => {
    expect(words({ yours: "3", league: "7" })).toMatchObject({
      title: "New room for Fog Hawks",
      was: "3",
      now: "7",
      apply: "Use 7",
      keep: "Keep 3",
    });
  });

  it("never offers to keep or use a value there is none of", () => {
    const row = words({ yours: undefined, league: "7" });
    expect(row.apply).toBe("Use 7");
    expect(row.keep).not.toContain("None");
  });

  it("names the choice when a value is too long for a button", () => {
    const row = words({
      field: "rink",
      source: "rink",
      yours: "Kent Valley Ice",
      league: "Olympic View",
    });
    expect(row.title).toBe("Rink moved Fog Hawks");
    expect(row.apply).toBe("Use rink schedule");
    expect(row.keep).not.toContain("Kent");
  });

  it.each([
    [{ kind: "missing" }, "Cancel Fog Hawks?"],
    [
      { field: "status", yours: "scheduled", league: "cancelled" },
      "Cancel Fog Hawks?",
    ],
    [{ kind: "roster_removed", player: "Sam" }, "Remove Sam from Ice Owls?"],
  ])("asks before it takes something away: %o", (row, title) => {
    expect(words(row as Partial<Held>).asks?.title).toBe(title);
  });

  it("does not ask before a postponement", () => {
    const row = words({
      field: "status",
      yours: "scheduled",
      league: "postponed",
    });
    expect(row.asks).toBeUndefined();
    expect(row.apply).toBe("Postpone");
  });

  it("says how many of our games it could be", () => {
    const one = { id: "a", opponent: "Fog Hawks", startsAt: game };
    const title = (count: number) =>
      words({
        kind: "adopt",
        candidates: Array.from({ length: count }, () => one),
      } as Partial<Held>).title;
    expect(title(0)).toBe("Fog Hawks has no match");
    expect(title(1)).toBe("Fog Hawks is there twice");
    expect(title(2)).toBe("Fog Hawks could be any of 2");
  });
});

describe("a sync in words", () => {
  const attempt = (outcome: Attempt["outcome"], more = {}) =>
    ({ id: outcome, outcome, at: game * 1000, ...more }) as Attempt;
  const source = (...attempts: Attempt[]) =>
    ({
      id: "x",
      name: "Ice Owls",
      task: "Work",
      attempts,
    }) as unknown as SyncSource;
  const fine = { problem: null, lastSync: null };
  const time = () => "9:18 PM";

  it("reads the team and the kind from a source", () => {
    expect(sourceParts('["t1","results"]')).toEqual({
      team: "t1",
      kind: "results",
    });
    expect(sourceParts('["seattle","olympicview","schedule"]').kind).toBe(
      "rink",
    );
    expect(sourceParts("members")).toEqual({ team: null, kind: "members" });
    expect(taskWord({ id: '["t1","game-sheet"]', task: "Work" })).toBe(
      "Game sheets",
    );
    expect(taskWord({ id: "members", task: "Work" })).toBe("Work");
  });

  it("says in a team list what is wrong, else when it was last read", () => {
    // No confirmed link, or not the reader's to see: nothing was sent.
    expect(leagueState(undefined, time)).toBeNull();
    expect(leagueState(fine, time)).toBeNull();
    expect(leagueState({ problem: null, lastSync: game }, time)).toEqual({
      words: "Updated 9:18 PM",
    });
    expect(
      leagueState({ problem: { kind: "failed" }, lastSync: game }, time),
    ).toEqual({ words: "Failed", tone: "danger" });
    expect(
      leagueState({ problem: { kind: "stale" }, lastSync: game }, time),
    ).toEqual({ words: "Stale", tone: "warning" });
  });

  it("gives a plain update no word", () => {
    expect(
      feedState(fine, "results", source(attempt("Updated")), time),
    ).toEqual({ at: game });
    expect(feedState(fine, "results", undefined, time)).toEqual({});
  });

  it("says when a retry comes and why it failed", () => {
    expect(
      feedState(
        fine,
        "results",
        source(attempt("Retrying", { retryAt: 1, reason: "No answer" })),
        time,
      ),
    ).toEqual({
      word: "Retrying 9:18 PM",
      tone: "warning",
      reason: "No answer",
    });
    // A day named inside the sentence is in small letters.
    expect(
      feedState(
        fine,
        "results",
        source(attempt("Retrying", { retryAt: 1 })),
        () => "Tomorrow 12:11 AM",
      ).word,
    ).toBe("Retrying tomorrow 12:11 AM");
    expect(
      feedState(fine, "results", source(attempt("Failed")), time).tone,
    ).toBe("danger");
  });

  it("puts the failure of a team first", () => {
    const states = [
      { word: "Schedule", state: { word: "Stale", tone: "warning" as const } },
      { word: "Roster", state: { word: "Failed", tone: "danger" as const } },
    ];
    expect(worst(states)?.word).toBe("Roster");
    expect(worst([])).toBeUndefined();
  });

  it("speaks the bars", () => {
    expect(
      traceWords([attempt("Updated"), attempt("Failed"), attempt("Skipped")]),
    ).toBe("3 attempts, 1 failed, 1 skipped");
    expect(traceWords([attempt("Updated")])).toBe("1 attempt");
  });

  it("shortens a time as far as it stays clear", () => {
    // The clock puts a space that does not break before AM and PM.
    const said = (...args: Parameters<typeof moment>) =>
      moment(...args).replaceAll(/\s/g, " ");
    const now = at("2026-12-23T22:00:00-08:00");
    expect(said(game, now, zone)).toBe("Today 9:00 PM");
    expect(said(game - 2 * 86400, now, zone)).toBe("Mon 9:00 PM");
    expect(said(game - 14 * 86400, now, zone)).toBe("Dec 9, 9:00 PM");
  });
});

describe("a decision already taken in words", () => {
  it("says what was done", () => {
    const row = {
      id: "a",
      kind: "result",
      field: "",
      team: null,
      opponent: "Wolves",
      player: null,
      rink: false,
      decision: "keep" as const,
      startsAt: null,
      value: "4–2",
      by: "Robin",
      at: 1,
    };
    expect(decidedOf(row, "America/Los_Angeles")).toEqual({
      title: "Wolves, 4–2",
      outcome: "Ours kept",
    });
  });
});
