import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { spellingsOf } from "../src/people/facts";
import { peopleList } from "../src/people/read";
import { Profiles } from "../src/profiles";
import { teamNumbers } from "../src/team/coaching/team-numbers";
import {
  hiddenText,
  hideLeaguePlayer,
  isHiddenPlayer,
  leaguePrint,
} from "../src/team/league/hidden";
import { currentRoster } from "../src/team/league/matching";
import { leagueView } from "../src/team/league/page";
import { penaltyView } from "../src/team/penalty-view";
import { playersView } from "../src/team/players";
import { playerLines } from "../src/team/players-card";
import { storedSheet } from "../src/team/result";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { gameStats, leaders } from "../src/team/stats";
import { namespace } from "./helpers";

const NAME = "Zelda Quimby";
const KEY = { provider: "khl", league: "L1", player: "9" };

describe("a league record left out", () => {
  it("shows Player and no number to every reader, and keeps the totals", () =>
    runInDurableObject(
      namespace().getByName("league-hidden"),
      async (_, state) => {
        runMigrations(state.storage, CORE_MIGRATIONS);
        runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
        const sql = state.storage.sql;
        const profiles = new Profiles(sql);
        const blue = profiles.saveTeam({ name: "Blue Team" });
        sql.exec(
          "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl', 'L1', 'S1', 0, 1)",
        );
        sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', 'L1', 'S1', 'ours', 't', 1)",
          blue,
        );
        sql.exec(
          "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', 'L1', '9', ?, 0)",
          NAME,
        );
        sql.exec(
          "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', 'L1', 'S1', 'ours', '9', '47', 0, 0)",
        );
        sql.exec(
          "INSERT INTO people (id, name, number, origin) VALUES ('p', '', '', 'league')",
        );
        sql.exec(
          "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('p', 'khl', 'L1', '9', 't', 1)",
        );
        sql.exec(
          `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
           VALUES ('g', ?, 'khl', 'L1', 'S1', 'g', 1000, 4600, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'league', 'final', 0, 0)`,
          blue,
        );
        sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, sheet_number, goals, assists, pim, source, sheet_hash, fetched_at)
           VALUES ('khl', 'L1', 'g', '9', 'ours', ?, '47', 2, 1, 2, 'league', 'h', 0)`,
          NAME,
        );
        sql.exec(
          "INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, scorer_ref, source) VALUES ('khl', 'L1', 'g', 1, 'ours', '1', '9', 'league')",
        );
        sql.exec(
          `INSERT INTO penalties (id, game_id, team_id, seq, player_ref, sheet_name, period, clock, infraction, seconds, class, source, entered_by, created_at)
           VALUES ('x', 'g', ?, 1, '9', ?, '1', '', 'Hooking', 120, 'minor', 'league', 't', 0)`,
          blue,
          NAME,
        );
        sql.exec(
          `INSERT INTO league_review (id, game_id, team_id, kind, subject, field, player_ref, detail, created_at, updated_at)
           VALUES ('d', 'g', ?, 'roster_removed', 'g:zelda', '', '9', ?, 0, 0),
                  ('s', 'g', ?, 'suspension', 'k', 'person', '9', ?, 0, 0)`,
          blue,
          JSON.stringify({ league: `Sheet: ${NAME} #47`, yours: null }),
          blue,
          JSON.stringify({ league: null, yours: null, key: "k" }),
        );

        const core = {
          storage: state.storage,
          league: undefined,
        } as unknown as Parameters<typeof leagueView>[0];
        const read = () => {
          const sheet = storedSheet(sql, {
            id: "g",
            team_id: blue,
            provider: "khl",
            league_ref: "L1",
            season_ref: "S1",
            game_ref: "g",
          } as Parameters<typeof storedSheet>[1]);
          const roster = currentRoster(sql);
          return {
            totals: {
              stats: gameStats(sql, "g").skaters.map((s) => [s.g, s.a, s.p]),
              leaders: leaders(sql, blue, "").points.map((s) => s.points),
              goals: sheet?.goals.length,
              roster: roster.length,
            },
            shown: JSON.stringify([
              roster,
              roster.map((row) => playerLines(sql, row)),
              gameStats(sql, "g"),
              leaders(sql, blue, ""),
              [...(sheet?.players.values() ?? [])],
              penaltyView(sql, "g"),
              leagueView(core, null, true, 2000),
              playersView(sql, {
                userId: "admin",
                access: { manager: true },
              } as unknown as Parameters<typeof playersView>[1]),
              [...spellingsOf(sql, ["p"])],
              teamNumbers(sql, blue)("p", null),
              sql.exec("SELECT number FROM hone_roster_numbers").toArray(),
            ]),
          };
        };

        const today = read();
        expect(today.shown).toContain(NAME);
        // Older steps and a wake read the rosters before the step has run.
        const table = sql
          .exec<{ sql: string }>(
            "SELECT sql FROM sqlite_schema WHERE name = 'hidden_league_players'",
          )
          .one().sql;
        sql.exec("DROP TABLE hidden_league_players");
        expect(leaguePrint(sql)("khl", "L1", "9", NAME, "47").name).toBe(NAME);
        expect(isHiddenPlayer(sql, KEY)).toBe(false);
        expect(currentRoster(sql)[0]?.name).toBe(NAME);
        sql.exec(table);
        expect(today.shown).toContain("47");
        // Step 1's row hides only the division tables.
        sql.exec(
          "INSERT INTO forgotten_league_players (provider, league_ref, player_ref) VALUES ('khl', 'L1', '9')",
        );
        expect(read()).toEqual(today);

        hideLeaguePlayer(sql, {
          provider: "khl",
          leagueRef: "L1",
          playerRef: "9",
        });
        // Hidden at once, in the object that answered a moment ago without the table.
        expect(isHiddenPlayer(sql, KEY)).toBe(true);
        const after = read();
        expect(after.totals).toEqual(today.totals);
        expect(after.shown.toLowerCase()).not.toContain("zelda");
        expect(after.shown).not.toMatch(/"#?47"|#47|:n47:|"number":47/);
        expect(after.shown).toContain("Sheet: Player");
        expect(leaguePrint(sql)("khl", "L1", "9", NAME, "47")).toEqual({
          name: "Player",
          number: "",
        });
        expect(leaguePrint(sql)("khl", "L1", "8", NAME, "47").name).toBe(NAME);
        expect(
          hiddenText(sql)(["zelda quimby 1 G", "Zelda Quimbyson"]),
        ).toEqual(["Player 1 G", "Zelda Quimbyson"]);
      },
    ));

  it("gives its number and team only to the lists where a Captain or a manager picks", () =>
    runInDurableObject(
      namespace().getByName("league-hidden-pick"),
      async (_, state) => {
        runMigrations(state.storage, CORE_MIGRATIONS);
        runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
        const sql = state.storage.sql;
        const blue = new Profiles(sql).saveTeam({ name: "Blue Team" });
        sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', 'L1', 'S1', 'ours', 't', 1)",
          blue,
        );
        sql.exec(
          "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', 'L1', 'S1', 'ours', 'Ice Owls', 0)",
        );
        sql.exec(
          "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', 'L1', '9', ?, 0)",
          NAME,
        );
        sql.exec(
          "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', 'L1', 'S1', 'ours', '9', '19', 0, 0)",
        );
        hideLeaguePlayer(sql, {
          provider: "khl",
          leagueRef: "L1",
          playerRef: "9",
        });
        const view = (manager: boolean, rank?: "captain" | "alternate") =>
          playersView(sql, {
            userId: "u",
            access: { manager },
            rank: () => rank,
          } as unknown as Parameters<typeof playersView>[1]);
        const people = (manager: boolean) =>
          peopleList(
            {
              sql,
              viewer: { manager, sharpener: !manager },
              settings: {} as Parameters<typeof peopleList>[0]["settings"],
              now: 2000,
              today: "2030-01-01",
            },
            {},
          );

        for (const picks of [
          view(true),
          view(false, "captain"),
          view(false, "alternate"),
        ]) {
          expect(picks?.players).toMatchObject([
            {
              name: "Player",
              number: "19",
              team: "Ice Owls",
              leagueTeams: [blue],
              links: [{ name: "Player", number: "19", leagueTeam: "Ice Owls" }],
            },
          ]);
          expect(JSON.stringify(picks)).not.toContain("Zelda");
        }
        const office = people(true);
        expect(office.people).toMatchObject([{ name: "Player", number: "19" }]);
        expect(office.teams).toMatchObject([{ name: "Blue Team", count: 1 }]);
        expect(JSON.stringify(office)).not.toContain("Zelda");

        // A player opens no such list, and every other reader has no number.
        expect(view(false)).toBeNull();
        expect(people(false).people).toEqual([]);
        const roster = currentRoster(sql);
        expect(roster).toMatchObject([
          { name: "Player", roster_number: "", league_team: "Ice Owls" },
        ]);
        expect(
          JSON.stringify(roster.map((row) => playerLines(sql, row))),
        ).not.toMatch(/Zelda|19/);
      },
    ));
});
