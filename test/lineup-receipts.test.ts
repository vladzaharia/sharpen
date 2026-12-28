import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Core } from "../src/core/module";
import { runGameMerged } from "../src/team/league/game-merged";
import { teamModule } from "../src/team/module";
import { ensureRoster, publishRoster } from "../src/team/roster";
import { saveGameSettings } from "../src/team/settings";
import {
  forgetTeamReceipts,
  noteOffered,
  noteProposed,
  noteTaken,
} from "../src/team/smartmatch/receipts";
import {
  forget,
  markDirty,
  modelWake,
  onMerged,
  refreshModels,
} from "../src/team/smartmatch/store";
import { workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
/** 12:00 in Los Angeles on a January day. */
const NOW = Date.UTC(2030, 0, 15, 20);
const SEC = NOW / 1000;
const PEOPLE = ["a", "b", "c", "d"];

const inServer = <T>(run: (core: Core, sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

function team(sql: SqlStorage) {
  sql.exec("INSERT INTO teams (id, name) VALUES ('t', 'Blue')");
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t', 'p', 'l', 's', 'mine', 'x', 0)",
  );
  for (const who of PEOPLE) {
    sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", who, who);
    sql.exec(
      "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t', ?, 'x', 0)",
      who,
    );
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'p', 'l', ?, 'x', 0)",
      who,
      `ref-${who}`,
    );
  }
}

function game(
  sql: SqlStorage,
  id: string,
  startsAt: number,
  status: "scheduled" | "final",
) {
  sql.exec(
    "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, provider, league_ref, game_ref, created_at, updated_at) VALUES (?, 't', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', ?, 'p', 'l', ?, 0, 0)",
    id,
    startsAt,
    startsAt + 3600,
    status,
    id,
  );
}

/** The official sheet: goals per skater, in the order of PEOPLE. */
function sheet(sql: SqlStorage, gameId: string, goals: number[]) {
  for (const [i, who] of PEOPLE.entries())
    sql.exec(
      "INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, sheet_number, goalie, goals, assists, pim, source, sheet_hash, fetched_at) VALUES ('p', 'l', ?, ?, 'mine', ?, '7', 0, ?, 0, 0, 'league', 'h', 0)",
      gameId,
      `ref-${who}`,
      who,
      goals[i] ?? 0,
    );
}

function history(sql: SqlStorage) {
  team(sql);
  for (const [n, id] of ["g1", "g2"].entries()) {
    game(sql, id, SEC - (14 - 7 * n) * DAY, "final");
    sheet(sql, id, [2, 1, 0, 0]);
  }
}

/** The run's line: how much better than the average, live and walked apart. */
function summary(run: () => void) {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  run();
  const lines = log.mock.calls
    .map(([line]) => JSON.parse(line as string))
    .filter((line) => line.event === "lineup_checked");
  log.mockRestore();
  return lines;
}

const count = (sql: SqlStorage, from: string) =>
  sql.exec<{ n: number }>(`SELECT count(*) AS n FROM ${from}`).one().n;

describe("the lineup's self-check", () => {
  it("walks finished games in order, once each, and skips one with nothing earlier", () =>
    inServer((core, sql) => {
      history(sql);
      const run = () => {
        markDirty(sql, "t", SEC);
        refreshModels(core, NOW);
      };
      const [line, ...more] = summary(run);
      expect(more).toEqual([]);
      expect(
        sql
          .exec(
            "SELECT game_id, skaters, source FROM lineup_checks ORDER BY starts_at",
          )
          .toArray(),
      ).toEqual([
        { game_id: "g1", skaters: 0, source: "walk" },
        { game_id: "g2", skaters: 4, source: "walk" },
      ]);
      expect(line).toMatchObject({
        team: "t",
        live: { games: 0, better: null },
        walk: { games: 1 },
      });
      // The same two scored again: the ratings saw it coming better than the average did.
      expect(line.walk.better).toBeGreaterThan(0);
      // Counted once: the next run has nothing to say.
      expect(summary(run)).toEqual([]);
    }));

  it("forecasts before a league game and counts that forecast from the sheet", () =>
    inServer((core, sql) => {
      history(sql);
      // Tonight's walk is over, so only the forecast asks for the alarm.
      core.storage.kv.put("lineup-model:night", {
        date: "2030-01-15",
        after: null,
      });
      const startsAt = SEC + 3600;
      game(sql, "g3", startsAt, "scheduled");
      for (const who of PEOPLE)
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('g3', ?, 'in', 'card', 'x', 0, 0)",
          who,
        );
      expect(modelWake(core, NOW - 3 * 3600_000)).toContain(
        (startsAt - 7200) * 1000,
      );
      expect(modelWake(core, NOW)).toEqual([NOW]);
      refreshModels(core, NOW);
      const forecasts = () =>
        count(sql, "lineup_forecasts WHERE game_id = 'g3'");
      expect(forecasts()).toBe(4);
      // Three goals a game among four skaters, shared out by who scored them.
      const values = sql
        .exec<{ mean: number; rated: number }>(
          "SELECT mean, rated FROM lineup_forecasts ORDER BY person_id",
        )
        .toArray();
      expect(values.map((v) => v.mean)).toEqual([0.75, 0.75, 0.75, 0.75]);
      const [a, b, c, d] = values.map((v) => v.rated) as [
        number,
        number,
        number,
        number,
      ];
      expect(a).toBeGreaterThan(b);
      expect(b).toBeGreaterThan(c);
      expect(c).toBeCloseTo(d);
      expect(a + b + c + d).toBeCloseTo(3);
      expect(modelWake(core, NOW)).not.toEqual([NOW]);

      // A removed or merged person leaves no forecast of their own behind.
      onMerged(sql, "d", "c", SEC);
      expect(forecasts()).toBe(3);
      forget(sql, "c", SEC);
      expect(forecasts()).toBe(2);

      sql.exec("UPDATE games SET status = 'final' WHERE id = 'g3'");
      sheet(sql, "g3", [1, 0, 0, 0]);
      markDirty(sql, "t", SEC);
      const [line] = summary(() => refreshModels(core, NOW + 3 * 3600_000));
      expect(
        sql
          .exec(
            "SELECT skaters, source FROM lineup_checks WHERE game_id = 'g3'",
          )
          .one(),
      ).toEqual({ skaters: 2, source: "live" });
      // One forecast made before its game, one walked over afterwards: never summed together.
      expect(line).toMatchObject({ live: { games: 1 }, walk: { games: 1 } });
      expect(forecasts()).toBe(0);
    }));
});

describe("lineup receipts", () => {
  const rows = (sql: SqlStorage) =>
    sql
      .exec<{ kind: string; body: string }>(
        "SELECT kind, body FROM lineup_receipts ORDER BY id",
      )
      .toArray();

  function draft(sql: SqlStorage) {
    team(sql);
    game(sql, "g", SEC + DAY, "scheduled");
    sql.exec(
      "INSERT INTO rosters (game_id, state, updated_at) VALUES ('g', 'draft', 1)",
    );
    for (const [slot, who, position] of [
      ["L1C", "a", "C"],
      ["L2C", "b", "C"],
    ])
      sql.exec(
        "INSERT INTO roster_slots (game_id, slot, person_id, position, line, source, locked) VALUES ('g', ?, ?, ?, 1, 'auto', 0)",
        slot,
        who,
        position,
      );
  }
  const exchange = (sql: SqlStorage) => {
    for (const [slot, who] of [
      ["L1C", null],
      ["L2C", "a"],
      ["L1C", "b"],
    ])
      sql.exec(
        "UPDATE roster_slots SET person_id = ?, source = 'ca' WHERE slot = ?",
        who,
        slot,
      );
  };
  const swap = { from: "L1C", to: "L2C", reasons: ["production", "-video"] };
  const publish = (sql: SqlStorage) => publishRoster(sql, "g", "cap", 0, SEC);

  it("writes a proposal once and passes over an offer published without it", () =>
    inServer((_, sql) => {
      draft(sql);
      noteProposed(sql, "g", SEC, "smartmatch-1");
      noteProposed(sql, "g", SEC, "smartmatch-1");
      noteOffered(sql, "g", swap, SEC);
      noteOffered(sql, "g", swap, SEC);
      publish(sql);
      const offer = "L1C:1>L2C:2|production,-video";
      expect(rows(sql)).toEqual([
        { kind: "proposed", body: "L1C:1 L2C:2" },
        { kind: "offered", body: offer },
        { kind: "published", body: "L1C:1 L2C:2" },
        { kind: "passed", body: offer },
      ]);
      // Removal takes the dictionary row, and the number is never given out again.
      sql.exec("DELETE FROM lineup_receipt_people WHERE person_id = 'b'");
      sql.exec(
        "INSERT INTO lineup_receipt_people (team_id, person_id, at) VALUES ('t', 'c', 0)",
      );
      expect(
        sql
          .exec("SELECT n FROM lineup_receipt_people WHERE person_id = 'c'")
          .one().n,
      ).toBe(3);
      forgetTeamReceipts(sql, "t");
      expect(rows(sql)).toEqual([]);
    }));

  it("counts a swap made by hand as taken", () =>
    inServer((_, sql) => {
      draft(sql);
      noteOffered(sql, "g", swap, SEC);
      exchange(sql);
      publish(sql);
      expect(rows(sql).map((r) => [r.kind, r.body])).toEqual([
        ["offered", "L1C:1>L2C:2|production,-video"],
        ["published", "L1C:2* L2C:1*"],
        ["taken", "L1C:1>L2C:2|production,-video"],
      ]);
    }));

  it("records a swap taken from the advice once", () =>
    inServer((_, sql) => {
      draft(sql);
      noteOffered(sql, "g", swap, SEC);
      exchange(sql);
      noteTaken(sql, "g", swap, SEC);
      publish(sql);
      expect(rows(sql).map((r) => [r.kind, r.body])).toEqual([
        ["offered", "L1C:1>L2C:2|production,-video"],
        ["taken", "L1C:1>L2C:2|production,-video"],
        ["published", "L1C:2* L2C:1*"],
      ]);
    }));

  it("passes over a swap seen again after it was taken and undone", () =>
    inServer((_, sql) => {
      draft(sql);
      noteOffered(sql, "g", swap, SEC);
      exchange(sql);
      noteTaken(sql, "g", swap, SEC);
      for (const [slot, who] of [
        ["L1C", null],
        ["L2C", "b"],
        ["L1C", "a"],
      ])
        sql.exec(
          "UPDATE roster_slots SET person_id = ? WHERE slot = ?",
          who,
          slot,
        );
      noteOffered(sql, "g", swap, SEC);
      publish(sql);
      expect(rows(sql).map((r) => r.kind)).toEqual([
        "offered",
        "taken",
        "offered",
        "published",
        "passed",
      ]);
    }));

  it("writes an offer again after another one, and follows a merged game", () =>
    inServer((_, sql) => {
      draft(sql);
      for (const reason of ["a", "a", "b", "a"])
        noteOffered(sql, "g", { ...swap, reasons: [reason] }, SEC);
      expect(rows(sql).map((r) => r.body.split("|")[1])).toEqual([
        "a",
        "b",
        "a",
      ]);
      game(sql, "kept", SEC + DAY, "scheduled");
      runGameMerged(sql, "g", "kept", SEC);
      expect(count(sql, "lineup_receipts WHERE game_id = 'kept'")).toBe(3);
      expect(count(sql, "lineup_receipts WHERE game_id = 'g'")).toBe(0);
    }));

  it("keeps the latest publish, drops old numbers and skips a removed person", () =>
    inServer((_, sql) => {
      draft(sql);
      publish(sql);
      for (let i = 0; i < 8; i++)
        noteOffered(sql, "g", { ...swap, reasons: [`r${i}`] }, SEC);
      expect(rows(sql).filter((r) => r.kind === "published")).toHaveLength(1);
      forget(sql, "b", SEC);
      expect(count(sql, "lineup_receipt_people WHERE person_id = 'b'")).toBe(0);
      noteProposed(sql, "g", SEC, "traditional-1");
      expect(rows(sql).at(-1)).toEqual({ kind: "proposed", body: "L1C:1" });
      noteOffered(sql, "g", swap, SEC);
      expect(rows(sql).at(-1)?.kind).toBe("proposed");
      sql.exec("UPDATE roster_slots SET person_id = 'c' WHERE slot = 'L1C'");
      noteProposed(sql, "g", SEC + 401 * DAY, "traditional-1");
      expect(
        sql.exec("SELECT person_id FROM lineup_receipt_people").toArray(),
      ).toEqual([{ person_id: "c" }]);
    }));

  it("is written when the lineup is first proposed, and keeps a game small", () =>
    inServer((_, sql) => {
      team(sql);
      saveGameSettings(sql, "t", { max_lines: 1, max_pairs: 2, goalies: 1 });
      game(sql, "g", SEC + DAY, "scheduled");
      for (const who of PEOPLE)
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('g', ?, 'in', 'card', 'x', 0, 0)",
          who,
        );
      ensureRoster(sql, "g", "cap", SEC);
      expect(rows(sql).map((r) => r.kind)).toEqual(["proposed"]);
      const first = rows(sql)[0];
      for (let i = 0; i < 20; i++)
        noteOffered(sql, "g", { ...swap, reasons: [`r${i}`] }, SEC);
      expect(rows(sql)).toHaveLength(6);
      expect(rows(sql)[0]).toEqual(first);
    }));
});
