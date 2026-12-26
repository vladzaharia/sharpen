import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import {
  PEOPLE_SHOWS,
  type PeopleViewer,
  peopleEntries,
  peopleQuery,
  peopleRow,
  searchPeople,
  withPositions,
} from "../src/people/index";
import { leagueRowRef } from "../src/people/ref";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";
import { useTeamModule } from "./team-stub";

// Invented people and synthetic league ids only.
const LEAGUE = "990001";
const SEASON = "990100";
const ROLE = "200000000000000001";
const CAPTAIN_ROLE = "200000000000000010";
const manager: PeopleViewer = { manager: true, sharpener: false };
const sharpener: PeopleViewer = { manager: false, sharpener: true };

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

type Sql = SqlStorage;
let sequence = 0;
const inServer = <T>(run: (sql: Sql) => T) =>
  runInDurableObject(
    namespace().getByName(`people-index-${sequence++}`),
    (_instance, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      return run(state.storage.sql);
    },
  );

function base(sql: Sql) {
  sql.exec(
    "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl', ?, ?, 0, 1)",
    LEAGUE,
    SEASON,
  );
  sql.exec("INSERT INTO teams (id, name) VALUES ('blue', 'Blue Team')");
  sql.exec(
    "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('blue', ?, 'test', 0)",
    ROLE,
  );
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('blue', 'khl', ?, ?, '920001', 'test', 1)",
    LEAGUE,
    SEASON,
  );
  sql.exec(
    "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', ?, ?, '920001', 'Kraken Blue', 1)",
    LEAGUE,
    SEASON,
  );
}
function rostered(sql: Sql, player: string, name: string, number: string) {
  sql.exec(
    "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', ?, ?, ?, 1)",
    LEAGUE,
    player,
    name,
  );
  sql.exec(
    "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', ?, ?, '920001', ?, ?, 1, 1)",
    LEAGUE,
    SEASON,
    player,
    number,
  );
}
function person(
  sql: Sql,
  id: string,
  name: string,
  {
    number = "",
    account,
    roles = [],
    registered = true,
    gone = false,
  }: {
    number?: string;
    account?: string;
    roles?: string[];
    registered?: boolean;
    gone?: boolean;
  } = {},
) {
  sql.exec(
    "INSERT INTO people (id, name, number, origin) VALUES (?, ?, ?, 'manual')",
    id,
    name,
    number,
  );
  if (!account) return;
  sql.exec(
    "INSERT INTO members (id, name, avatar, gone_at) VALUES (?, ?, NULL, ?)",
    account,
    `${name} on Discord`,
    gone ? 1 : null,
  );
  sql.exec(
    "INSERT INTO profiles (discord_id, person_id, roles, registered_at) VALUES (?, ?, ?, ?)",
    account,
    id,
    JSON.stringify(roles),
    registered ? 1 : null,
  );
}
const link = (sql: Sql, id: string, player: string) =>
  sql.exec(
    "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, ?, 'test', 1)",
    id,
    LEAGUE,
    player,
  );
const suggest = (sql: Sql, id: string, player: string, source = "system") =>
  sql.exec(
    "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('player-league', ?, ?, 0.9, '[]', ?, 1)",
    id,
    `khl:${LEAGUE}:${player}`,
    source,
  );
const account = (n: number) => `1000000000000${String(n).padStart(5, "0")}`;

const context = (sql: Sql, viewer: PeopleViewer) => ({
  sql,
  viewer,
  settings: { captainRoleId: CAPTAIN_ROLE, alternateRoleId: "" },
  now: 1_800_000_000_000,
  today: "2027-01-15",
});
const ask = (sql: Sql, asked: Record<string, string> = {}, viewer = manager) =>
  searchPeople(peopleEntries(context(sql, viewer)), peopleQuery(asked, viewer));
const states = (page: ReturnType<typeof ask>["page"]) =>
  Object.fromEntries(page.map((row) => [row.name, row.state]));

/** One of everyone the list has to tell apart. */
function cast(sql: Sql) {
  base(sql);
  person(sql, "member", "Alex Member", { account: account(1) });
  person(sql, "unlinked", "Bo Unlinked", {
    account: account(2),
    roles: [ROLE, CAPTAIN_ROLE],
  });
  person(sql, "linked", "Cy Linked", { account: account(3), roles: [ROLE] });
  rostered(sql, "1", "C. Linked", "7");
  link(sql, "linked", "1");
  person(sql, "asked", "Di Waiting", { account: account(4), roles: [ROLE] });
  rostered(sql, "2", "D. Waiting", "12");
  suggest(sql, "asked", "2", "claim");
  person(sql, "review", "Ed Review", { account: account(5) });
  rostered(sql, "3", "E. Review", "30");
  suggest(sql, "review", "3");
  person(sql, "left", "Fi Left", { account: account(6), gone: true });
  rostered(sql, "4", "F. Left", "4");
  link(sql, "left", "4");
  person(sql, "forgotten", "Gus Forgotten", {
    account: account(7),
    gone: true,
    registered: false,
  });
  person(sql, "old", "Hal Old", { account: account(8) });
  link(sql, "old", "99");
  person(sql, "merged", "Ira Merged");
  sql.exec("UPDATE people SET merged_into = 'member' WHERE id = 'merged'");
  rostered(sql, "5", "Jo Unheld", "55");
  person(sql, "nobody", "Kim Nobody");
}

describe("the people index", () => {
  it("has one row for each human", () =>
    inServer((sql) => {
      cast(sql);
      const found = ask(sql);
      expect(found.page.map((row) => row.name).sort()).toEqual(
        [
          "Alex Member",
          "Bo Unlinked",
          "Cy Linked",
          "Di Waiting",
          "Ed Review",
          "Fi Left",
          "Hal Old",
          "Jo Unheld",
        ].sort(),
      );
      expect(found.total).toBe(8);
      expect(found.page.at(-1)?.name).toBeDefined();
      expect(found.page.find((r) => r.name === "Jo Unheld")?.ref).toBe(
        leagueRowRef(`league:khl:${LEAGUE}:5`),
      );
      // A member who left with nothing here is found by name only.
      expect(ask(sql, { q: "gus" }).page.map((r) => r.ref)).toEqual([
        "forgotten",
      ]);
    }));

  it("gives each row one state, what there is to decide first", () =>
    inServer((sql) => {
      cast(sql);
      const found = ask(sql);
      expect(states(found.page)).toEqual({
        "Alex Member": null,
        "Bo Unlinked": "unlinked",
        "Cy Linked": null,
        "Di Waiting": "waiting",
        "Ed Review": "review",
        "Fi Left": "left",
        "Hal Old": "not-on-league",
        "Jo Unheld": "unlinked",
      });
      expect(found.page.slice(0, 2).map((r) => r.name)).toEqual([
        "Di Waiting",
        "Ed Review",
      ]);
    }));

  it("counts what each filter then lists", () =>
    inServer((sql) => {
      cast(sql);
      sql.exec(
        "INSERT INTO review_flags (subject, flag, set_by, set_at) VALUES ('person:unlinked', 'ignore', 'test', 1)",
      );
      const { counts } = ask(sql);
      for (const show of PEOPLE_SHOWS)
        expect([show, ask(sql, { show }).total]).toEqual([show, counts[show]]);
      expect(counts.hidden).toBe(1);
      expect(counts.decide).toBe(2);
      expect(ask(sql).page.map((r) => r.ref)).not.toContain("unlinked");
    }));

  it("searches every name, the number and the team, and sorts by number", () =>
    inServer((sql) => {
      cast(sql);
      const refs = (asked: Record<string, string>) =>
        ask(sql, asked).page.map((row) => row.name);
      expect(refs({ q: "c. linked" })).toEqual(["Cy Linked"]);
      expect(refs({ q: "#07" })).toEqual(["Cy Linked"]);
      expect(refs({ q: "kraken", known: "league-only" })).toEqual([
        "Jo Unheld",
      ]);
      expect(refs({ sort: "number" }).slice(0, 3)).toEqual([
        "Fi Left",
        "Cy Linked",
        "Jo Unheld",
      ]);
      expect(refs({ sort: "number", dir: "desc" })[0]).toBe("Jo Unheld");
      expect(refs({ team: "none" })).toEqual([
        "Ed Review",
        "Alex Member",
        "Hal Old",
      ]);
      expect(refs({ show: "nonsense" })).toHaveLength(8);
    }));

  it("sorts by what a season counts, for a manager only, and keeps those without a count last", () =>
    inServer((sql) => {
      cast(sql);
      const entries = peopleEntries(context(sql, manager)).map((entry) => {
        const goals = { "Cy Linked": 2, "Ed Review": 9, "Alex Member": 0 }[
          entry.name
        ];
        return goals === undefined
          ? { ...entry, stats: undefined }
          : { ...entry, stats: { games: 5, goals, assists: 1 } };
      });
      const refs = (dir: string) =>
        searchPeople(
          entries,
          peopleQuery({ sort: "goals", dir }, manager),
        ).page.map((row) => row.name);
      const most = refs("desc");
      expect(most.slice(0, 3)).toEqual([
        "Ed Review",
        "Cy Linked",
        "Alex Member",
      ]);
      expect(refs("asc")).toEqual([
        "Alex Member",
        "Cy Linked",
        "Ed Review",
        ...most.slice(3),
      ]);
      expect(peopleQuery({ sort: "goals" }, sharpener).sort).toBeUndefined();
    }));

  it("shows a sharpener the Discord half only, and reads no team table", () =>
    inServer((sql) => {
      cast(sql);
      const read: string[] = [];
      const watched = {
        exec: ((query: string, ...values: unknown[]) => {
          read.push(query);
          return sql.exec(query, ...values);
        }) as Sql["exec"],
      } as Sql;
      const entries = peopleEntries(context(watched, sharpener));
      expect(read.join("\n")).not.toMatch(
        /(FROM|JOIN)\s+(team_|league|available_|player_|link_|review_|suspensions|games|discipline)/,
      );
      const found = searchPeople(
        entries,
        peopleQuery({ show: "suspended", known: "league" }, sharpener),
      );
      expect(found.total).toBe(7);
      expect(
        searchPeople(entries, peopleQuery({ q: "kraken" }, sharpener)).total,
      ).toBe(0);
      expect(
        searchPeople(entries, peopleQuery({ q: "c. linked" }, sharpener)).total,
      ).toBe(0);
      expect(
        searchPeople(entries, peopleQuery({ team: "blue" }, sharpener)).total,
      ).toBe(0);
      const row = found.page.find((r) => r.ref === "linked");
      expect(row).toMatchObject({ number: "", teams: [], state: null });
      expect(row?.letters).toBeUndefined();
    }));

  it("costs the same statements for 100 people and 2,800", async () => {
    const cost = (size: number) =>
      inServer((sql) => {
        base(sql);
        for (let i = 0; i < size; i++) {
          person(sql, `p${i}`, `Player ${i}`, {
            account: account(1000 + i),
            roles: i % 2 ? [ROLE] : [],
          });
          if (i % 7 === 0) {
            rostered(sql, `${i}`, `P. ${i}`, `${i % 99}`);
            link(sql, `p${i}`, `${i}`);
          }
        }
        let statements = 0;
        const cursors: { rowsRead: number }[] = [];
        const watched = {
          exec: ((query: string, ...values: unknown[]) => {
            statements++;
            const cursor = sql.exec(query, ...values);
            cursors.push(cursor);
            return cursor;
          }) as Sql["exec"],
        } as Sql;
        const found = searchPeople(
          peopleEntries(context(watched, manager)),
          peopleQuery({}, manager),
        );
        withPositions(watched, found.page.map(peopleRow));
        return {
          statements,
          rowsRead: cursors.reduce((sum, c) => sum + c.rowsRead, 0),
          total: found.total,
        };
      });
    const small = await cost(100);
    const large = await cost(2800);
    expect(large.total).toBe(2800);
    expect(large.statements).toBe(small.statements);
    // Six of them ask whether the mark for a hidden league player is there yet: a no may not be remembered.
    expect(large.statements).toBeLessThanOrEqual(46);
    expect(large.rowsRead).toBeLessThan(120_000);
  }, 60_000);
});
