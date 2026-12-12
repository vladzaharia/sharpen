import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import { disciplineView } from "../src/team/discipline";
import type { Who } from "../src/team/games";
import { KHL_LEAGUE_REF } from "../src/team/league/sources/khl/refs";
import { planJobs } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { applyPlayerAction } from "../src/team/players";
import { boundSets, ruleValue, seedRules } from "../src/team/rules/store";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const NOW = Date.UTC(2026, 11, 9, 20) / 1000;
const URL = "https://krakenhockeyleague.com/team/11260?season=2143";
const manager: Who = {
  access: { manager: true },
  actorId: "100000000000000300",
  rank: () => null,
};

let sequence = 0;
function inServer<T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
): Promise<T> {
  return runInDurableObject(
    namespace().getByName(`league-ref-${sequence++}`),
    (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      seedRules(state.storage);
      return run(state.storage.sql, state.storage);
    },
  );
}
const link = (sql: SqlStorage, teamId: string) =>
  applyPlayerAction(
    { sql, who: manager, now: NOW },
    { action: "season-link", teamId, url: URL },
  );
const appeal = (sql: SqlStorage, season: string) => {
  const sets = boundSets(sql, season);
  return {
    minimum: ruleValue<{ games: number }>(sql, sets, "appeal_minimum_games")
      ?.games,
    days: ruleValue<{ days: number }>(sql, sets, "appeal_days")?.days,
  };
};
const stored = (sql: SqlStorage) =>
  sql
    .exec<{ league_ref: string }>("SELECT league_ref FROM team_league_links")
    .toArray();

describe("the league reference of a linked team", () => {
  it("reads the seeded appeal rules for a team linked the way the product links it", () =>
    inServer((sql) => {
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      const { targetRef } = link(sql, team) as { targetRef: string };
      expect(stored(sql)).toHaveLength(1);
      expect(appeal(sql, targetRef.split(":").slice(0, 3).join(":"))).toEqual({
        minimum: 3,
        days: 7,
      });
    }));

  it("moves a link stored before the fix to the seeded league, so its suspensions use the rules", () =>
    inServer((sql) => {
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      const old = "khl";
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, '2143', '11260', 'test', 0)",
        team,
        old,
      );
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', ?, '2143', 0)",
        old,
      );
      sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Skater 1')");
      for (const [key, games] of [
        ["k2", 2],
        ["k3", 3],
      ] as const) {
        sql.exec(
          "INSERT INTO suspensions (id, person_id, provider, league_ref, team_id, source, league_key, state, on_date, games, entered_by, created_at) VALUES (?, 'p1', 'khl', ?, ?, 'league', ?, 'active', '2026-12-08', ?, 'test', 0)",
          `s${key}`,
          old,
          team,
          key,
          games,
        );
        sql.exec(
          "INSERT INTO league_suspension_rows (provider, league_ref, league_key, player_ref, league_team_ref, season_ref, on_date, games, first_seen, last_seen) VALUES ('khl', ?, ?, '1', '11260', '2143', '2026-12-08', ?, 0, 0)",
          old,
          key,
          games,
        );
      }
      const deadlines = () =>
        Object.fromEntries(
          (disciplineView(sql, manager, team)?.suspensions ?? []).map((row) => [
            row.games,
            row.appealDeadline,
          ]),
        );
      // Before: the rules are looked up under the wrong league, so both read as appealable with no deadline.
      expect(deadlines()).toEqual({ 2: null, 3: null });
      const migration = TEAM_SCHEMA_MIGRATIONS.find(
        (m) => m.name === "team-0017-league-ref",
      );
      migration?.run(sql);
      migration?.run(sql);
      expect(deadlines()).toEqual({ 2: null, 3: null });
      chooseBook(sql, team);
      expect(deadlines()).toEqual({ 2: null, 3: "2026-12-15" });
      expect(stored(sql)).toEqual([{ league_ref: KHL_LEAGUE_REF }]);
      expect(appeal(sql, `khl:${KHL_LEAGUE_REF}:2143`)).toEqual({
        minimum: 3,
        days: 7,
      });
    }));

  it("keeps the job ids and request keys of a linked team across the change", () =>
    inServer((sql, storage) => {
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', 'khl', '2143', '11260', 'test', 100)",
        team,
      );
      sql.exec(
        "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, logo_file, seen_at) VALUES ('khl', 'khl', '2143', '11260', 'Blue', 'blue.png', 1)",
      );
      const core = {
        storage: {
          sql,
          kv: storage.kv,
          transactionSync: storage.transactionSync.bind(storage),
        },
      } as never;
      const ids = () =>
        sql
          .exec<{ id: string; state: string; request_key: string | null }>(
            "SELECT id, state, request_key FROM league_jobs ORDER BY id",
          )
          .toArray()
          // The rules file is planned once the link's league matches the seeded rules: a new job, not a renamed one.
          .filter((row) => !row.id.startsWith("rules-file:"));
      planJobs(core, NOW, { scope: "full", disallowed: [] });
      expect(ids().map((row) => row.id)).toContain(
        "logo:khl:khl:11260:blue.png",
      );
      // The logo has been asked for and is done; a roster job is waiting on the feed.
      sql.exec(
        "UPDATE league_jobs SET state = 'done' WHERE id = 'logo:khl:khl:11260:blue.png'",
      );
      sql.exec(
        "UPDATE league_jobs SET state = 'waiting', request_key = 'khl:roster:11260:2143' WHERE id LIKE 'roster:%:100'",
      );
      const before = ids().map((row) => ({
        ...row,
        id: row.id.replace("logo:khl:khl:", "logo:khl:9941:"),
      }));
      TEAM_SCHEMA_MIGRATIONS.find(
        (m) => m.name === "team-0017-league-ref",
      )?.run(sql);
      planJobs(core, NOW, { scope: "full", disallowed: [] });
      expect(ids().sort((a, b) => a.id.localeCompare(b.id))).toEqual(
        before.sort((a, b) => a.id.localeCompare(b.id)),
      );
      const payloads = sql
        .exec<{ payload: string }>("SELECT payload FROM league_jobs")
        .toArray()
        .map((row) => JSON.parse(row.payload).leagueRef);
      expect(new Set(payloads)).toEqual(new Set([KHL_LEAGUE_REF]));
    }));
});
