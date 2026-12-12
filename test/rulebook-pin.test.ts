import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Profiles } from "../src/profiles";
import { applyDisciplineAction, disciplineView } from "../src/team/discipline";
import type { Who } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { applyPlayerAction } from "../src/team/players";
import { rulesView } from "../src/team/rules/api";
import { groupRules } from "../src/team/rules/catalogue";
import { KHL_2026_09_15 as khl } from "../src/team/rules/seed/khl-2026-09-15";
import { USAH_2025_29 as usah } from "../src/team/rules/seed/usah-2025-29";
import {
  boundSets,
  ruleValue,
  ruleValues,
  seedRules,
} from "../src/team/rules/store";
import { admin, guildId, workshop } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const URL = "https://krakenhockeyleague.com/team/11260?season=2143";
const SEASON = "khl:9941:2143";
const manager: Who = {
  access: { manager: true },
  actorId: "100000000000000300",
  rank: () => null,
};
const root = { administrator: true, manager: true };

/** The 25 keys the app defines (values.ts), each as the KHL guidelines of 9/15/2026 give it; null is unset. */
const EXPECTED: Record<string, unknown> = {
  penalty_length: {
    early: { minor: 180, major: 420, misconduct: 600 },
    late: { minor: 120, major: 300, misconduct: 600 },
    carryoverReduction: { numerator: 1, denominator: 3 },
    overtimeExpands: false,
  },
  three_penalty_limit: {
    limit: 3,
    counts: {
      misconduct: 1,
      doubleMinor: 2,
      penaltyShot: 1,
      delayedWithGoal: 1,
      benchMinor: 0,
    },
  },
  three_penalty_ladder: {
    steps: [
      { occurrence: 3, games: 1 },
      { occurrence: 4, games: 2 },
      { occurrence: 5, games: 4 },
      { occurrence: 6, games: 8 },
    ],
    committeeFrom: 7,
  },
  major_minimum: { games: 2 },
  second_major_minimum: { games: 4 },
  third_major_minimum: { games: 20 },
  game_misconduct_games: { games: 1 },
  match_minimum: { games: 1, openEnded: true, ifSuspended: true },
  window_months: { months: 12, rolling: null },
  appeal_minimum_games: { games: 3 },
  appeal_days: { days: 7 },
  roster_skaters: { min: 9, max: 24 },
  roster_goalies: { min: 1, max: 1 },
  start_minimum: { players: 6 },
  forfeit_below: { players: 4 },
  playoff_minimum_games: { fallWinter: 8, summer: 4 },
  division_gap: { divisions: 2 },
  forfeit_playoff_risk: { forfeits: 3 },
  ineligible_ladder: {
    steps: [
      { occurrence: 1, effect: "forfeit", captainGamesMin: 2 },
      { occurrence: 2, effect: "playoff-ban", captainGamesMin: 10 },
      { occurrence: 3, effect: "season-forfeited", captainGamesMin: null },
    ],
  },
  reentry_total_games: { games: 20 },
  served_on_forfeit: null,
  served_across_teams: null,
  count_game_misconduct_with_major: null,
  count_match: null,
  reentry_window: null,
};

const setup = () =>
  workshop().mutate(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "module-state",
    module: "team",
    on: true,
  });
const linked = () =>
  runInDurableObject(workshop(), (_, state) => {
    seedRules(state.storage);
    const sql = state.storage.sql;
    const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
    chooseBook(sql, team);
    applyPlayerAction(
      { sql, who: manager, now: Date.now() / 1000 },
      { action: "season-link", teamId: team, url: URL },
    );
    return team;
  });
describe("what a team linked to the Kraken Hockey League reads from the rules", () => {
  it("resolves every rule key to the value the guidelines give, and leaves five unset", async () => {
    await setup();
    await linked();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const sets = boundSets(sql, SEASON);
      expect(sets.league?.id).toBe(khl.id);
      const resolved = Object.fromEntries(
        ruleValues(sql, sets.league?.id ?? "").map((v) => [
          v.key,
          ruleValue(sql, sets, v.key),
        ]),
      );
      expect(Object.keys(EXPECTED)).toHaveLength(25);
      expect(resolved).toEqual(EXPECTED);
    });
  });

  it("groups a linked team's reference by federation, book and topic, with links to the correct source pages", async () => {
    await setup();
    await linked();
    await runInDurableObject(workshop(), (_, state) => {
      const view = rulesView(state.storage.sql, root, { season: SEASON });
      const federation = groupRules(view.groups, view.entries);
      expect(federation.map((group) => group.federation)).toEqual([
        "USA Hockey",
      ]);
      expect(federation[0]?.books.map(({ book }) => book.id)).toEqual([
        khl.id,
        usah.id,
      ]);
      for (const book of [khl, usah]) {
        const rows = view.entries.filter((row) => row.rule_set_id === book.id);
        expect(rows.map((row) => row.key).sort()).toEqual(
          book.entries.map((row) => row.key).sort(),
        );
        for (const row of rows) {
          const source = book.entries.find(
            (entry) => entry.key === row.key,
          )?.source;
          expect(row.url).toBe(
            `${source?.url ?? book.sourceUrl}#page=${row.page + (source?.pageOffset ?? book.pageOffset)}`,
          );
        }
      }
      const member = { administrator: false, manager: false };
      const appeals = rulesView(state.storage.sql, member, {
        season: SEASON,
        topic: "appeals",
      });
      expect(appeals.entries.length).toBeGreaterThan(0);
      expect(appeals.entries.every((e) => e.topic === "appeals")).toBe(true);
      expect(appeals.values).toEqual([]);
      expect(
        rulesView(state.storage.sql, member, { q: "unfindable-zzz" }).entries,
      ).toEqual([]);
    });
  });

  it("allows an appeal of three games with seven days, and none of two games", async () => {
    await setup();
    await runInDurableObject(workshop(), (_, state) => {
      seedRules(state.storage);
      const sql = state.storage.sql;
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      chooseBook(sql, team);
      applyPlayerAction(
        { sql, who: manager, now: Date.now() / 1000 },
        { action: "season-link", teamId: team, url: URL },
      );
      sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Skater 1')");
      for (const [key, games] of [
        ["k2", 2],
        ["k3", 3],
      ] as const) {
        sql.exec(
          "INSERT INTO suspensions (id, person_id, provider, league_ref, team_id, source, league_key, state, on_date, games, entered_by, created_at) VALUES (?, 'p1', 'khl', '9941', ?, 'league', ?, 'active', '2026-12-08', ?, 'test', 0)",
          `s${key}`,
          team,
          key,
          games,
        );
        sql.exec(
          "INSERT INTO league_suspension_rows (provider, league_ref, league_key, player_ref, league_team_ref, season_ref, on_date, games, first_seen, last_seen) VALUES ('khl', '9941', ?, '1', '11260', '2143', '2026-12-08', ?, 0, 0)",
          key,
          games,
        );
      }
      const deadlines = Object.fromEntries(
        (disciplineView(sql, manager, team)?.suspensions ?? []).map((row) => [
          row.games,
          row.appealDeadline,
        ]),
      );
      expect(deadlines).toEqual({ 2: null, 3: "2026-12-15" });
      const appeal = (id: string) =>
        applyDisciplineAction(
          {
            sql,
            who: manager,
            personId: undefined,
            now: Date.now() / 1000,
            zone: "America/Los_Angeles",
          },
          { action: "susp-appeal", id, expectedVersion: 0 },
        );
      expect(() => appeal("sk2")).toThrow("too short");
      expect(() => appeal("sk3")).not.toThrow();
    });
  });

  it("applies the first team book to a suspension dated before the choice", async () => {
    await setup();
    await runInDurableObject(workshop(), (_, state) => {
      seedRules(state.storage);
      const sql = state.storage.sql;
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      chooseBook(sql, team);
      applyPlayerAction(
        { sql, who: manager, now: Date.now() / 1000 },
        { action: "season-link", teamId: team, url: URL },
      );
      sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Skater 1')");
      for (const games of [2, 3]) {
        sql.exec(
          "INSERT INTO suspensions (id, person_id, provider, league_ref, team_id, source, state, on_date, games, entered_by, created_at) VALUES (?, 'p1', 'khl', '9941', ?, 'entered', 'active', '2025-01-01', ?, 'test', 0)",
          `old${games}`,
          team,
          games,
        );
      }
      const deadlines = Object.fromEntries(
        (disciplineView(sql, manager, team)?.suspensions ?? []).map((row) => [
          row.games,
          row.appealDeadline,
        ]),
      );
      // Today's code: the 9/15/2026 values apply whatever the date; 3 games plus 7 days.
      expect(deadlines).toEqual({ 2: null, 3: "2025-01-08" });
    });
  });

  it("reads no league's rules for a team with no league link", async () => {
    await setup();
    await runInDurableObject(workshop(), (_, state) => {
      seedRules(state.storage);
      const sql = state.storage.sql;
      const team = new Profiles(sql).saveTeam({ name: "Red Team" });
      sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Skater 1')");
      sql.exec(
        "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at) VALUES ('u2', 'p1', ?, 'entered', 'active', '2026-12-08', 2, 'test', 0)",
        team,
      );
      const rows = disciplineView(sql, manager, team)?.suspensions ?? [];
      expect(rows.map((row) => row.appealDeadline)).toEqual([null]);
      expect(() =>
        applyDisciplineAction(
          {
            sql,
            who: manager,
            personId: undefined,
            now: Date.now() / 1000,
            zone: "America/Los_Angeles",
          },
          { action: "susp-appeal", id: "u2", expectedVersion: 0 },
        ),
      ).not.toThrow();
    });
  });

  it("leaves the forfeit counting flag unset and the forfeit threshold at four players", async () => {
    await setup();
    await linked();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const sets = boundSets(sql, SEASON);
      expect(ruleValue(sql, sets, "served_on_forfeit")).toBeNull();
      expect(ruleValue(sql, sets, "forfeit_below")).toEqual({ players: 4 });
    });
  });
});
