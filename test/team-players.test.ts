import { runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { joiningSeason, type PlayerCtx } from "../src/player/games";
import type { Actor } from "../src/settings";
import { detectAlerts, dispatchAlerts, resolveAlert } from "../src/team/alerts";
import { disciplineView } from "../src/team/discipline";
import type { TeamContext } from "../src/team/discord";
import { DM_ID } from "../src/team/dm";
import { gamedayHome } from "../src/team/gameday-home";
import type { Who } from "../src/team/games";
import {
  isStrongMatch,
  NAME_EVIDENCE,
  nameScore,
  refreshPlayerSuggestions,
  scoreCandidate,
  teamMembership,
} from "../src/team/league/matching";
import { teamModule } from "../src/team/module";
import { forgetKeptFor, prunePicks } from "../src/team/nudges";
import {
  applyPlayerAction,
  claimPlayer,
  dismissClaim,
  playersView,
} from "../src/team/players";
import { linkSection } from "../src/team/players-card";
import { matchTick, meAskAccess } from "../src/team/players-discord";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import {
  admin,
  failure,
  guildId,
  interaction,
  namespace,
  teamsOff,
  userId,
  workshop,
} from "./helpers";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

// Invented people and synthetic league ids only.
const LEAGUE = "990001";
const SEASON = "990100";
const KRAKEN_BLUE = "920001";
const KRAKEN_RED = "920002";
const BLUE_ROLE = "200000000000000001";
const RED_ROLE = "200000000000000002";
const CAPTAIN_ROLE = "200000000000000010";
const MANAGER_ROLE = "200000000000000011";
const USER_B = "100000000000000402";
const CAPTAIN = "100000000000000403";
const MANAGER = "100000000000000404";
const USER_E = "100000000000000405";
const target = (player: string) => `khl:${LEAGUE}:${player}`;
const text = (value: unknown) => JSON.stringify(value);

type Sql = SqlStorage;
function base(sql: Sql, started = true) {
  sql.exec(
    "INSERT OR IGNORE INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl', ?, ?, 0, ?)",
    LEAGUE,
    SEASON,
    started ? 1 : null,
  );
  for (const [id, name, role, ref, leagueTeam] of [
    ["blue", "Blue Team", BLUE_ROLE, KRAKEN_BLUE, "Kraken Blue"],
    ["red", "Red Team", RED_ROLE, KRAKEN_RED, "Kraken Red"],
  ] as const) {
    sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, name);
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
      id,
      role,
    );
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, ?, ?, 'test', 1)",
      id,
      LEAGUE,
      SEASON,
      ref,
    );
    sql.exec(
      "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', ?, ?, ?, ?, 1)",
      LEAGUE,
      SEASON,
      ref,
      leagueTeam,
    );
  }
}
function rostered(
  sql: Sql,
  leagueTeam: string,
  player: string,
  name: string,
  number: string,
) {
  sql.exec(
    "INSERT OR IGNORE INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', ?, ?, ?, 1)",
    LEAGUE,
    player,
    name,
  );
  sql.exec(
    "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', ?, ?, ?, ?, ?, 1, 1)",
    LEAGUE,
    SEASON,
    leagueTeam,
    player,
    number,
  );
}
function person(
  sql: Sql,
  id: string,
  name: string,
  number = "",
  discordId?: string,
  roles: string[] = [],
) {
  sql.exec(
    "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
    id,
    name,
    number,
  );
  if (discordId)
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
      discordId,
      id,
      JSON.stringify(roles),
    );
}
const manager: Who = {
  access: { manager: true },
  actorId: MANAGER,
  rank: () => null,
};
const captainOf = (teamId: string): Who => ({
  access: { manager: false },
  actorId: CAPTAIN,
  rank: (id) => (id === teamId ? "captain" : null),
});
const playerOnly: Who = {
  access: { manager: false },
  actorId: USER_B,
  rank: () => "player",
};
const act = (sql: Sql, who: Who, payload: Record<string, unknown>) =>
  applyPlayerAction({ sql, who, now: 1_800_000_000 }, payload);
const links = (sql: Sql) =>
  sql
    .exec<{ person_id: string; player_ref: string }>(
      "SELECT person_id, player_ref FROM player_league_links ORDER BY person_id",
    )
    .toArray()
    .map((row) => `${row.person_id}=${row.player_ref}`);
const rowOf = (sql: Sql, who: Who, personId: string) =>
  playersView(sql, who)?.players.find((row) => row.personId === personId);

let sequence = 0;
function inServer<T>(run: (sql: Sql) => T): Promise<T> {
  return runInDurableObject(
    namespace().getByName(`team-players-${sequence++}`),
    (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      base(state.storage.sql);
      return run(state.storage.sql);
    },
  );
}

describe("the season a newcomer joins", () => {
  const joining = (sql: Sql, teamIds = ["blue"]) =>
    joiningSeason({ sql, now: 1_800_000_000 } as PlayerCtx, teamIds);
  const winter = (sql: Sql) =>
    sql.exec("UPDATE league_seasons SET name = 'Winter'");

  it("is the linked league season", () =>
    inServer((sql) => {
      winter(sql);
      expect(joining(sql)).toBe("Winter");
    }));
  it("is none once the league has removed it", () =>
    inServer((sql) => {
      winter(sql);
      sql.exec("UPDATE league_seasons SET removed_at = 1");
      expect(joining(sql)).toBeUndefined();
    }));
  it("is the one still running beside a newer one that is over", () =>
    inServer((sql) => {
      winter(sql);
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, name, discovered_at, started_at, first_game_at, last_game_at) VALUES ('khl', ?, 'cup', 'Holiday cup', 0, 1, 1790000000, 1799999999)",
        LEAGUE,
      );
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('red', 'khl', ?, 'cup', ?, 'test', 1)",
        LEAGUE,
        KRAKEN_RED,
      );
      expect(joining(sql, ["blue", "red"])).toBe("Winter");
      expect(joining(sql, ["red"])).toBe("Winter");
      sql.exec("UPDATE league_seasons SET last_game_at = 1799999999");
      expect(joining(sql, ["blue", "red"])).toBeUndefined();
    }));
  it("is none once it is archived", () =>
    inServer((sql) => {
      winter(sql);
      sql.exec("UPDATE league_seasons SET state = 'archived'");
      expect(joining(sql)).toBeUndefined();
    }));
});

describe("the strong-match rule", () => {
  it("needs the name and one of number or role, or last season alone", () => {
    expect(isStrongMatch([])).toBe(false);
    for (const one of ["name", "number", "role"])
      expect(isStrongMatch([one])).toBe(false);
    expect(isStrongMatch(["name", "number"])).toBe(true);
    expect(isStrongMatch(["name", "role"])).toBe(true);
    expect(isStrongMatch(["number", "role"])).toBe(false);
    expect(isStrongMatch(["name", "number", "role"])).toBe(true);
    expect(isStrongMatch(["last-season"])).toBe(true);
  });

  it("counts a name as evidence from 0.8 on, and on either side of it exactly", () => {
    const pairs: [string, string][] = [
      ["Jane Doe", "Jane Doe"],
      ["J. Doe", "Jane Doe"],
      ["Theodore Brandt", "Theo Brandt"],
      ["Mike Rowan", "Michael Rowan"],
      ["Jose Núñez Jr.", "Jose Nunez"],
      ["Jane Dole", "Jane Doe"],
      ["Janet Dorne", "Jane Doe"],
      ["Sam Ilves", "Jane Doe"],
    ];
    const scores = pairs.map(([a, b]) => nameScore(a, b));
    expect(scores.slice(0, 5)).toEqual([1, 0.75, 0.7, 1, 1]);
    expect(NAME_EVIDENCE).toBe(0.8);
    expect(scores.some((s) => s < NAME_EVIDENCE)).toBe(true);
    expect(scores.some((s) => s >= NAME_EVIDENCE)).toBe(true);
    for (const [index, [a, b]] of pairs.entries()) {
      const scored = scoreCandidate(
        { id: "p", names: [a], number: "", role: true },
        { name: b, number: "" },
        false,
      );
      expect(scored?.evidence.includes("name") ?? false).toBe(
        (scores[index] ?? 0) >= NAME_EVIDENCE,
      );
    }
  });

  it("never lets a number decide, and caps a common name without the role", () => {
    const player = { name: "Jane Doe", number: "17" };
    const far = { id: "p", names: ["Sam Ilves"], number: "17", role: false };
    expect(scoreCandidate(far, player, false)).toBeNull();
    // Role and number with a faint name is a candidate, never strong.
    const faint = scoreCandidate(
      { id: "p", names: ["Jan Dorsey"], number: "017", role: true },
      player,
      false,
    );
    expect(faint?.evidence).toEqual(["number", "role"]);
    expect(isStrongMatch(faint?.evidence ?? [])).toBe(false);
    const nameOnly = { id: "p", names: ["Jane Doe"], number: "", role: false };
    expect(scoreCandidate(nameOnly, player, false)).toEqual({
      confidence: 1,
      evidence: ["name"],
    });
    expect(scoreCandidate(nameOnly, player, true)?.confidence).toBe(0.6);
    expect(isStrongMatch(["name"])).toBe(false);
  });
});

describe("suggestions", () => {
  it("names the players to review to those who may see the players page", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      const review = (who: Who) =>
        playersView(sql, who, { status: "review" })?.players.map(
          (row) => row.name,
        );
      expect(review(manager)).toEqual([]);
      refreshPlayerSuggestions(sql);
      expect(review(manager)).toEqual(["Jane Doe"]);
      expect(review(playerOnly)).toBeUndefined();
    }));

  it("suggests, links nothing on its own, and puts only strong ones in Confirm N", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_BLUE, "900002", "Theo Brandt", "4");
      rostered(sql, KRAKEN_BLUE, "900003", "Sam Ilves", "9");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pb", "Theodore Brandt", "", USER_B, []);
      const added = refreshPlayerSuggestions(sql);
      expect(
        added.map(({ personId, targetRef }) => ({ personId, targetRef })),
      ).toEqual([
        { personId: "pa", targetRef: target("900001") },
        { personId: "pb", targetRef: target("900002") },
      ]);
      expect(links(sql)).toEqual([]);
      // A second pass finds nothing new and changes nothing.
      expect(refreshPlayerSuggestions(sql)).toEqual([]);
      const view = playersView(sql, manager);
      expect(view?.strong).toEqual({
        count: 1,
        teams: [{ id: "blue", name: "Blue Team", count: 1 }],
      });
      const jane = rowOf(sql, manager, "pa");
      expect(jane?.status).toBe("review");
      // In a mixed server, a person of a team whose source reads no roster has no league status.
      const statusFor = (teams: string[]) =>
        playersView(sql, manager, {}, undefined, new Set(teams))?.players.find(
          (row) => row.personId === "pa",
        )?.status;
      expect(statusFor(["blue"])).toBe("review");
      expect(statusFor(["red"])).toBeNull();
      expect(jane?.suggestions[0]).toMatchObject({
        ref: target("900001"),
        evidence: ["name", "number", "role"],
        strong: true,
        url: `https://krakenhockeyleague.com/player/900001/home/?team=${KRAKEN_BLUE}&season=${SEASON}`,
      });
      expect(rowOf(sql, manager, "pb")?.suggestions[0]?.strong).toBe(false);
      const sam = view?.players.find(
        (row) => row.key === `league:${target("900003")}`,
      );
      expect(sam?.status).toBe("league-only");
      expect(
        act(sql, manager, { action: "player-confirm-strong" }),
      ).toMatchObject({
        confirmed: 1,
      });
      expect(links(sql)).toEqual(["pa=900001"]);
      expect(rowOf(sql, manager, "pb")?.status).toBe("review");
    }));

  it("keeps a dismissed suggestion dismissed on the next pass", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900002", "Theo Brandt", "4");
      person(sql, "pb", "Theodore Brandt", "", USER_B, []);
      refreshPlayerSuggestions(sql);
      dismissClaim(sql, "pb", target("900002"), USER_B);
      expect(refreshPlayerSuggestions(sql)).toEqual([]);
      expect(rowOf(sql, manager, "pb")).toBeUndefined();
    }));
});

describe("conflicts", () => {
  it("shows two people for one league player and never settles it in bulk", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
      person(sql, "pd", "Mika Rowan", "22", USER_B, [RED_ROLE]);
      person(sql, "pe", "Mika Rowan", "", USER_E, []);
      refreshPlayerSuggestions(sql);
      for (const [id, other] of [
        ["pd", "pe"],
        ["pe", "pd"],
      ] as const) {
        const row = rowOf(sql, manager, id);
        expect(row?.status).toBe("conflict");
        expect(row?.suggestions[0]?.others.map((o) => o.personId)).toEqual([
          other,
        ]);
      }
      expect(playersView(sql, manager)?.strong.count).toBe(0);
      expect(
        act(sql, manager, { action: "player-confirm-strong" }),
      ).toMatchObject({
        confirmed: 0,
      });
      expect(
        act(sql, manager, {
          action: "player-link",
          items: [{ personId: "pd" }, { personId: "pe" }],
        }),
      ).toMatchObject({
        confirmed: 0,
        conflicts: 2,
        message: "0 confirmed. 2 have a conflict.",
      });
      expect(links(sql)).toEqual([]);
      // A person picks one by name.
      act(sql, manager, {
        action: "player-link",
        items: [{ personId: "pd", targetRef: target("900011") }],
      });
      expect(links(sql)).toEqual(["pd=900011"]);
    }));

  it("shows one person for two league players, to a Captain who sees only one of them too", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900004", "Alex Fenn", "5");
      rostered(sql, KRAKEN_RED, "900012", "Alexander Fenn", "8");
      person(sql, "pf", "Alex Fenn", "5", USER_B, [BLUE_ROLE]);
      person(sql, "pc", "Cara Lind", "", CAPTAIN, [BLUE_ROLE, CAPTAIN_ROLE]);
      refreshPlayerSuggestions(sql);
      expect(rowOf(sql, manager, "pf")?.suggestions).toHaveLength(2);
      expect(rowOf(sql, manager, "pf")?.status).toBe("conflict");
      const blue = captainOf("blue");
      const seen = rowOf(sql, blue, "pf");
      expect(seen?.suggestions.map((s) => s.ref)).toEqual([target("900004")]);
      expect(seen?.status).toBe("conflict");
      expect(playersView(sql, blue)?.strong.count).toBe(0);
      act(sql, blue, { action: "player-confirm-strong" });
      expect(links(sql)).toEqual([]);
    }));

  it("verifies the selected suggestions before confirming or dismissing any of them", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pd", "Mika Rowan", "22", CAPTAIN, [RED_ROLE]);
      refreshPlayerSuggestions(sql);
      const items = [
        { personId: "pa", expectedSuggestions: [target("900001")] },
        { personId: "pd", expectedSuggestions: [target("900099")] },
      ];
      for (const action of ["player-link", "player-dismiss"]) {
        expect(() => act(sql, manager, { action, items })).toThrow(
          "These matches changed.",
        );
        expect(links(sql)).toEqual([]);
        expect(rowOf(sql, manager, "pa")?.suggestions).toHaveLength(1);
      }
      const revision = playersView(
        sql,
        manager,
        {},
        undefined,
        new Set(["blue"]),
      )?.matchReview?.revision;
      expect(() =>
        applyPlayerAction(
          {
            sql,
            who: manager,
            now: 1_800_000_000,
            rosterTeams: new Set(["red"]),
          },
          { action: "player-confirm-strong", expectedMatches: revision },
        ),
      ).toThrow("These matches changed.");
      expect(links(sql)).toEqual([]);
      act(sql, manager, { action: "player-link", items: [items[0]] });
      expect(links(sql)).toEqual(["pa=900001"]);
    }));

  it("moves only the reviewed holder, account and previous link, including same-name replacements", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_BLUE, "900005", "Jane Doe", "18");
      rostered(sql, KRAKEN_RED, "900011", "Jane Doe", "00");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pg", "Jane Doe", "18", USER_B, [BLUE_ROLE]);
      person(sql, "pd", "Jane Doe", "00", CAPTAIN, [RED_ROLE]);
      linkRow(sql, "pa", "900001");
      linkRow(sql, "pg", "900005");
      const items = [{ personId: "pg", targetRef: target("900001") }];
      const expected = {
        holderId: "pa",
        previous: target("900005"),
        accountId: USER_B,
      };
      const move = (expectedLink: unknown) =>
        act(sql, manager, {
          action: "player-link",
          move: true,
          items,
          expectedLink,
        });
      for (const invalid of [
        null,
        {},
        false,
        { ...expected, accountId: userId },
        { ...expected, previous: null },
        { ...expected, holderId: null },
      ]) {
        expect(() => move(invalid)).toThrow("These matches changed.");
      }
      const account = playersView(sql, manager)?.accounts.find(
        (a) => a.personId === "pg",
      );
      expect(Object.values(account?.leagueLinkRefs ?? {})).toEqual([
        target("900005"),
      ]);
      expect(playersView(sql, captainOf("blue"))?.accounts).toEqual([]);
      sql.exec(
        "UPDATE player_league_links SET person_id='pd' WHERE person_id='pa'",
      );
      expect(() => move(expected)).toThrow("These matches changed.");
      expect(links(sql)).toEqual(["pd=900001", "pg=900005"]);
      sql.exec(
        "UPDATE player_league_links SET player_ref='900011' WHERE person_id='pg'",
      );
      expect(() => move({ ...expected, holderId: "pd" })).toThrow(
        "These matches changed.",
      );
      expect(links(sql)).toEqual(["pd=900001", "pg=900011"]);
      move({ ...expected, holderId: "pd", previous: target("900011") });
      expect(links(sql)).toEqual(["pg=900001"]);
    }));

  it("refuses to move a link silently, from either side", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_BLUE, "900005", "Jane Dorne", "18");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pg", "Jane Doe", "", USER_B, []);
      const link = (personId: string, player: string, move = false) =>
        act(sql, manager, {
          action: "player-link",
          items: [{ personId, targetRef: target(player) }],
          move,
        });
      link("pa", "900001");
      expect(() => link("pg", "900001")).toThrow("Linked to Jane Doe.");
      expect(() => link("pa", "900005")).toThrow(
        "Jane Doe is linked to another league player.",
      );
      expect(links(sql)).toEqual(["pa=900001"]);
      link("pg", "900001", true);
      expect(links(sql)).toEqual(["pg=900001"]);
      link("pg", "900005", true);
      expect(links(sql)).toEqual(["pg=900005"]);
      expect(
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM team_audit WHERE subject = 'link:player-league'",
          )
          .one().n,
      ).toBe(4);
    }));
});

describe("D17 membership", () => {
  it("flags the role, the league roster and the manual roster apart", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pa", "Jane Doe", "17", userId, []);
      person(sql, "pb", "Theo Brandt", "", USER_B, [BLUE_ROLE]);
      person(sql, "pm", "Rae Holm");
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('pa', 'khl', ?, '900001', 'test', 1)",
        LEAGUE,
      );
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('blue', 'pm', 'test', 1)",
      );
      const flags = Object.fromEntries(
        teamMembership(sql, "blue").map((m) => [m.personId, m]),
      );
      expect(flags.pa).toMatchObject({
        discord: false,
        league: true,
        manual: false,
      });
      expect(flags.pb).toMatchObject({
        discord: true,
        league: false,
        manual: false,
      });
      expect(flags.pm).toMatchObject({
        discord: false,
        league: false,
        manual: true,
      });
      expect(teamMembership(sql, "red")).toEqual([]);
      const section = linkSection(
        { storage: { sql } } as unknown as Core,
        "pa",
      );
      expect(section.lines.join("\n")).toContain(
        "Blue Team · No Discord team role",
      );
      expect(section.buttons).toEqual([
        expect.objectContaining({
          label: "Request Discord role",
          custom_id: "tm:me:blue:ask-access",
        }),
      ]);
      expect(
        linkSection({ storage: { sql } } as unknown as Core, "pb").buttons,
      ).toEqual([]);
    }));
});

describe("claims", () => {
  it("links at once only with the role, a 0.6 name and no competing claim", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_BLUE, "900002", "Theo Brandt", "4");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pb", "Theodore Brandt", "", USER_B, []);
      refreshPlayerSuggestions(sql);
      expect(
        claimPlayer(sql, "pb", target("900002"), { id: USER_B, roles: [] }, 1),
      ).toBe("claimed");
      expect(rowOf(sql, manager, "pb")?.suggestions[0]?.claim).toBe(true);
      // Never for a league player the member was not suggested for.
      expect(() =>
        claimPlayer(
          sql,
          "pb",
          target("900001"),
          { id: USER_B, roles: [BLUE_ROLE] },
          1,
        ),
      ).toThrow("This control is no longer available.");
      expect(
        claimPlayer(
          sql,
          "pa",
          target("900001"),
          { id: userId, roles: [BLUE_ROLE] },
          1,
        ),
      ).toBe("linked");
      expect(links(sql)).toEqual(["pa=900001"]);
    }));

  it("needs the role of every team that rosters the player to link at once", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_RED, "900001", "Jane Doe", "17");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      refreshPlayerSuggestions(sql);
      expect(
        claimPlayer(
          sql,
          "pa",
          target("900001"),
          { id: userId, roles: [BLUE_ROLE] },
          1,
        ),
      ).toBe("claimed");
      expect(links(sql)).toEqual([]);
      expect(
        claimPlayer(
          sql,
          "pa",
          target("900001"),
          { id: userId, roles: [BLUE_ROLE, RED_ROLE] },
          1,
        ),
      ).toBe("linked");
    }));

  it("leaves a claim on a player two people may match to a manager", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
      person(sql, "pd", "Mika Rowan", "22", USER_B, []);
      person(sql, "pe", "Mika Rowan", "", USER_E, [RED_ROLE]);
      refreshPlayerSuggestions(sql);
      expect(
        claimPlayer(sql, "pd", target("900011"), { id: USER_B, roles: [] }, 1),
      ).toBe("contested");
      // Role and name, but someone else may match too.
      expect(
        claimPlayer(
          sql,
          "pe",
          target("900011"),
          { id: USER_E, roles: [RED_ROLE] },
          1,
        ),
      ).toBe("contested");
      expect(links(sql)).toEqual([]);
      expect(rowOf(sql, manager, "pe")?.status).toBe("conflict");
    }));
});

describe("access on the Players page", () => {
  it("shows a Captain their own teams and a manager every team", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pd", "Mika Rowan", "22", USER_B, [RED_ROLE]);
      refreshPlayerSuggestions(sql);
      expect(playersView(sql, playerOnly)).toBeNull();
      const blue = playersView(sql, captainOf("blue"));
      expect(blue?.teams.map((t) => t.id)).toEqual(["blue"]);
      expect(blue?.players.map((row) => row.personId)).toEqual(["pa"]);
      expect(
        playersView(sql, manager)
          ?.players.map((row) => row.personId)
          .sort(),
      ).toEqual(["pa", "pd"]);
    }));

  it("checks every action per tier and team", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_BLUE, "900003", "Sam Ilves", "9");
      rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pd", "Mika Rowan", "22", USER_B, [RED_ROLE]);
      refreshPlayerSuggestions(sql);
      const blue = captainOf("blue");
      const item = (personId: string, player: string) => ({
        items: [{ personId, targetRef: target(player) }],
      });
      for (const [who, payload, message] of [
        [
          blue,
          { action: "player-link", ...item("pd", "900011") },
          "Only a Captain",
        ],
        [
          blue,
          { action: "player-dismiss", ...item("pd", "900011") },
          "Only a Captain",
        ],
        [
          blue,
          { action: "player-add", targetRef: target("900011") },
          "Only a Captain",
        ],
        [
          blue,
          {
            action: "player-unlink",
            personId: "pa",
            targetRef: target("900001"),
          },
          "Only a manager",
        ],
        [
          blue,
          { action: "player-ignore", subjects: ["person:pa"] },
          "Only a manager",
        ],
        [
          blue,
          {
            action: "season-link",
            teamId: "blue",
            seasonRef: "1",
            leagueTeamRef: "2",
          },
          "Only a manager",
        ],
        [
          playerOnly,
          { action: "player-link", ...item("pa", "900001") },
          "Only a Captain",
        ],
        [playerOnly, { action: "player-confirm-strong" }, ""],
      ] as const) {
        if (message) expect(() => act(sql, who, payload)).toThrow(message);
        else act(sql, who, payload);
      }
      expect(links(sql)).toEqual([]);
      act(sql, blue, { action: "player-link", ...item("pa", "900001") });
      const added = act(sql, blue, {
        action: "player-add",
        targetRef: target("900003"),
      });
      expect(links(sql)).toEqual(
        [`${added.personId}=900003`, "pa=900001"].sort(),
      );
      act(sql, manager, {
        action: "player-unlink",
        personId: "pa",
        targetRef: target("900001"),
      });
      act(sql, manager, { action: "player-ignore", subjects: ["person:pd"] });
      expect(rowOf(sql, manager, "pd")).toBeUndefined();
      expect(
        playersView(sql, manager, { status: "ignored" })?.players.map(
          (r) => r.personId,
        ),
      ).toEqual(["pd"]);
    }));
});

/** The real server: teams on, seeded, with Discord answering only the member lookups. */
async function liveServer() {
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    base(sql);
    rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
    rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
    person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
    person(sql, "pb", "Theo Brandt", "", USER_B, []);
    person(sql, "pd", "Mika Rowan", "22", CAPTAIN, [RED_ROLE]);
    person(sql, "pe", "Mika Rowan", "", USER_E, [RED_ROLE]);
    person(sql, "pm", "Rae Holm", "", MANAGER, [MANAGER_ROLE]);
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("settings", {
      ...(state.storage.kv.get<object>("settings") ?? {}),
      captainRoleId: CAPTAIN_ROLE,
      managerRoleIds: [MANAGER_ROLE],
    });
  });
  vi.setSystemTime(Date.now() + 61_000);
  const roles: Record<string, string[]> = {
    [userId]: [BLUE_ROLE],
    [USER_B]: [],
    [CAPTAIN]: [RED_ROLE, CAPTAIN_ROLE],
    [USER_E]: [RED_ROLE],
    [MANAGER]: [MANAGER_ROLE],
  };
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    const member = url.match(/\/members\/(\d+)$/)?.[1];
    if (member)
      return Response.json({
        roles: roles[member] ?? [],
        user: { id: member, username: "Skater" },
      });
    if (url.endsWith("/roles"))
      return Response.json(
        [BLUE_ROLE, RED_ROLE, CAPTAIN_ROLE, MANAGER_ROLE].map((id) => ({
          id,
          name: "r",
          permissions: "0",
        })),
      );
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request in test");
  });
  return roles;
}
async function teamsOn() {
  for (const on of [true])
    expect(
      await failure((w) =>
        w.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "module-state",
          module: "team",
          on,
        }),
      ),
    ).toBe("");
}
const tick = () =>
  runInDurableObject(workshop(), (_, state) =>
    matchTick({ storage: state.storage } as unknown as Core),
  );
const dispatch = () =>
  runInDurableObject(workshop(), (_, state) =>
    dispatchAlerts(
      { storage: state.storage } as unknown as Core,
      Math.floor(Date.now() / 1000),
    ),
  );
const notices = () =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql
      .exec<{ id: string; user_id: string; message: string }>(
        "SELECT id, user_id, message FROM notices WHERE module = 'team' ORDER BY id",
      )
      .toArray(),
  );
const storedLinks = () =>
  runInDurableObject(workshop(), (_, state) => links(state.storage.sql));
const dmPress = (customId: string, user: string, id?: string) => {
  const {
    guild_id: _g,
    member: _m,
    ...rest
  } = interaction({
    type: 3,
    data: { custom_id: customId },
    message: { id: "100000000000000060", flags: 0 } as never,
    ...(id ? { id } : {}),
  });
  return { ...rest, user: { id: user, username: "Skater" } };
};
const customIds = (message: string) =>
  [...message.matchAll(/"custom_id":"([^"]+)"/g)].map((m) => m[1] as string);

describe("Is this you?", () => {
  it("asks nobody until the team's season has started", async () => {
    await liveServer();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("UPDATE league_seasons SET started_at = NULL"),
    );
    await teamsOn();
    await tick();
    expect(await notices()).toEqual([]);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("UPDATE league_seasons SET started_at = 1"),
    );
    await tick();
    expect((await notices()).length).toBeGreaterThan(0);
  });

  it("asks each member once, with ids that fit the DM grammar, and again never after a restart", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    const sent = await notices();
    expect(sent.map((n) => n.user_id).sort()).toEqual(
      [CAPTAIN, USER_E, userId].sort(),
    );
    const jane = sent.find((n) => n.user_id === userId);
    const ids = customIds(jane?.message ?? "");
    expect(ids).toEqual([
      `tm:dm:${guildId}:${target("900001")}:claim`,
      `tm:dm:${guildId}:${target("900001")}:not-me`,
    ]);
    for (const id of ids) {
      expect(id).toMatch(DM_ID);
      expect(id.length).toBeLessThanOrEqual(100);
    }
    expect(jane?.message).toContain("is this you?");
    expect(jane?.message).toContain("Jane Doe, number 17, on their roster");
    expect(jane?.message).toContain("Kraken Hockey League");
    expect(jane?.message).toContain(
      `https://krakenhockeyleague.com/player/900001/home/?team=${KRAKEN_BLUE}&season=${SEASON}`,
    );
    expect(jane?.message).not.toContain("/hlm/");
    // A later wake, in a fresh call on the same storage, sends nothing again.
    await tick();
    expect(await notices()).toHaveLength(3);
  });

  it("asks a person once, with every suggestion for them in that one message, and never again for a later one", async () => {
    await liveServer();
    await runInDurableObject(workshop(), (_, state) =>
      rostered(state.storage.sql, KRAKEN_RED, "900002", "Jane Doe", "18"),
    );
    await teamsOn();
    await tick();
    const jane = (await notices()).filter((n) => n.user_id === userId);
    expect(jane).toHaveLength(1);
    expect(customIds(jane[0]?.message ?? "").sort()).toEqual(
      [
        `tm:dm:${guildId}:${target("900001")}:claim`,
        `tm:dm:${guildId}:${target("900001")}:not-me`,
        `tm:dm:${guildId}:${target("900002")}:claim`,
        `tm:dm:${guildId}:${target("900002")}:not-me`,
      ].sort(),
    );
    const total = (await notices()).length;
    await tick();
    expect(await notices()).toHaveLength(total);
    // A third Jane Doe turns up later: she was asked already, so she is not asked again.
    await runInDurableObject(workshop(), (_, state) =>
      rostered(state.storage.sql, KRAKEN_RED, "900003", "Jane Doe", "19"),
    );
    await tick();
    expect(await notices()).toHaveLength(total);
  });

  it("refuses a forwarded or guessed claim and links only the member it was sent to, once", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    const claim = `tm:dm:${guildId}:${target("900001")}:claim`;
    // Theo forwards nothing he was asked about: refused, nothing linked.
    const forged = await workshop().handleDm(dmPress(claim, USER_B));
    expect(text(forged)).toContain("no longer available");
    expect(await storedLinks()).toEqual([]);
    const id = "100000000000009001";
    const first = await workshop().handleDm(dmPress(claim, userId, id));
    expect(text(first)).toContain("you are Jane Doe, number 17");
    const again = await workshop().handleDm(dmPress(claim, userId, id));
    expect(again).toBeDefined();
    expect(await storedLinks()).toEqual(["pa=900001"]);
    const audits = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM team_audit WHERE subject = 'link:player-league'",
          )
          .one().n,
    );
    expect(audits).toBe(1);
  });

  it("links neither of two members who claim the same player at once", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    const claim = `tm:dm:${guildId}:${target("900011")}:claim`;
    const replies = await Promise.all([
      workshop().handleDm(dmPress(claim, CAPTAIN)),
      workshop().handleDm(dmPress(claim, USER_E)),
    ]);
    expect(await storedLinks()).toEqual([]);
    for (const reply of replies.map(text)) {
      expect(reply).toContain("Someone else may match");
      expect(reply).toContain("A Captain or manager will sort it out");
      expect(reply).not.toContain("no longer available");
    }
    // Nothing was deleted: both suggestions stay for the Players page.
    const open = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM link_suggestions WHERE target_ref = ? AND dismissed_at IS NULL",
            target("900011"),
          )
          .one().n,
    );
    expect(open).toBe(2);
  });

  it("tells the member a player is linked to that Not me changes nothing", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    const subject = target("900001");
    await workshop().handleDm(
      dmPress(`tm:dm:${guildId}:${subject}:claim`, userId),
    );
    expect(await storedLinks()).toEqual(["pa=900001"]);
    const reply = await workshop().handleDm(
      dmPress(`tm:dm:${guildId}:${subject}:not-me`, userId),
    );
    expect(text(reply)).toContain("Already linked to you");
    expect(text(reply)).not.toContain("Not linked");
    expect(await storedLinks()).toEqual(["pa=900001"]);
  });

  it("dismisses on Not me and stays quiet after", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    const reply = await workshop().handleDm(
      dmPress(`tm:dm:${guildId}:${target("900001")}:not-me`, userId),
    );
    expect(text(reply)).toContain("Not linked");
    // The reader still sees what they declined.
    expect(text(reply)).toContain("Jane Doe");
    expect(text(reply)).toContain("League profile");
    await tick();
    expect(await storedLinks()).toEqual([]);
    expect(await notices()).toHaveLength(3);
    const open = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec(
            "SELECT 1 FROM link_suggestions WHERE subject_id = 'pa' AND dismissed_at IS NULL",
          )
          .toArray().length,
    );
    expect(open).toBe(0);
  });
  it("names no file in the profile redrawn after Not me in the server", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    // A team and a number: the profile draws this player's sweater.
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "UPDATE people SET team_id = (SELECT id FROM teams LIMIT 1) WHERE id = 'pa'",
      ),
    );
    const reply = text(
      await workshop().handle(
        interaction({
          type: 3,
          message: { id: "100000000000000050", flags: 64 },
          member: {
            user: { id: userId, username: "Skater" },
            roles: [BLUE_ROLE],
            permissions: "0",
          },
          data: {
            custom_id: `tm:me:${target("900001").replaceAll(":", ".")}:not-me`,
          },
        }),
      ),
    );
    expect(reply).toContain("You wear number");
    expect(reply).not.toContain("attachment://");
  });
});

describe("Is this you? limits", () => {
  const surnames = [
    "Aldous",
    "Bexley",
    "Corbin",
    "Dunmore",
    "Ellery",
    "Fenwick",
    "Garrick",
    "Hollis",
    "Ingram",
    "Jessup",
    "Kendrick",
    "Lowell",
  ];
  const crowd = () =>
    runInDurableObject(workshop(), (_, state) => {
      surnames.forEach((surname, n) => {
        const name = `Pat ${surname}`;
        rostered(state.storage.sql, KRAKEN_BLUE, `91${n}`, name, "");
        person(
          state.storage.sql,
          `x${n}`,
          name,
          "",
          `1000000000000005${String(n).padStart(2, "0")}`,
          [BLUE_ROLE],
        );
      });
    });

  it("asks at most 10 people per tick and the rest on the next", async () => {
    await liveServer();
    await crowd();
    await teamsOn();
    await tick();
    expect(await notices()).toHaveLength(10);
    await tick();
    expect(await notices()).toHaveLength(15);
    await tick();
    expect(await notices()).toHaveLength(15);
  });

  it("never asks a person who declined again, for the same player or a new one", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    await workshop().handleDm(
      dmPress(`tm:dm:${guildId}:${target("900001")}:not-me`, userId),
    );
    const total = (await notices()).length;
    await runInDurableObject(workshop(), (_, state) =>
      rostered(state.storage.sql, KRAKEN_RED, "900002", "Jane Doe", "18"),
    );
    await tick();
    await tick();
    expect(await notices()).toHaveLength(total);
  });
});

describe("/api/team/players and the team action route", () => {
  const actor = (id: string, roles: string[]): Actor => ({
    id,
    name: "Skater",
    roles,
    permissions: "0",
  });

  it("is behind the Teams gate and refused to a member", async () => {
    expectLogs("request_failed:input");
    await liveServer();
    await teamsOff();
    const session = await signedIn({ id: USER_B, name: "Skater" });
    const get = () =>
      SELF.fetch(`https://sharpen.example/api/team/players?guild=${guildId}`, {
        headers: { Cookie: session.cookie },
      });
    const off = await get();
    expect(off.status).toBeGreaterThanOrEqual(400);
    expect(text(await off.json())).toContain("Teams are off.");
    await teamsOn();
    expect((await get()).status).toBe(403);
  });

  it("checks the whole manager review inside the action even from a filtered page", async () => {
    const roles = await liveServer();
    await teamsOn();
    await tick();
    const boss = actor(MANAGER, roles[MANAGER] ?? []);
    const captain = actor(CAPTAIN, roles[CAPTAIN] ?? []);
    const read = () => workshop().teamPlayers(boss, { team: "red" });
    const first = await read();
    expect(first?.players.some((row) => row.personId === "pa")).toBe(false);
    expect(first?.matchReview?.matches).toMatchObject([
      {
        name: "Jane Doe",
        number: "17",
        targetName: "Jane Doe",
        teamName: "Blue Team",
        evidence: ["name", "number", "role"],
      },
    ]);
    expect(await workshop().teamPlayers(captain, {})).not.toHaveProperty(
      "matchReview",
    );
    const payload = (expectedMatches: unknown) => ({
      action: "player-confirm-strong",
      requestId: crypto.randomUUID(),
      expectedMatches,
    });
    const revision = first?.matchReview?.revision;
    expect(typeof revision).toBe("string");
    expect(await workshop().submitTeam(captain, payload(revision))).toEqual({
      error: "Only a manager can do this.",
    });
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      rostered(sql, KRAKEN_BLUE, "900007", "Jane Doe", "17");
      sql.exec(
        "UPDATE link_suggestions SET target_ref=? WHERE subject_id='pa'",
        target("900007"),
      );
    });
    const current = await read();
    expect(current?.strong.count).toBe(first?.strong.count);
    expect(current?.matchReview?.revision).not.toBe(revision);
    for (const stale of [revision, null, {}, false, ""]) {
      expect(await workshop().submitTeam(boss, payload(stale))).toMatchObject({
        field: "matches",
      });
    }
    expect(await storedLinks()).toEqual([]);
    const accepted = payload(current?.matchReview?.revision);
    const saved = await workshop().submitTeam(boss, accepted);
    expect(saved).toMatchObject({ result: { confirmed: 1 } });
    expect(await workshop().submitTeam(boss, accepted)).toEqual(saved);
    expect(await storedLinks()).toEqual(["pa=900007"]);
  });

  it("reads per team and writes idempotently on the team action route", async () => {
    const roles = await liveServer();
    await teamsOn();
    await tick();
    const captain = actor(CAPTAIN, roles[CAPTAIN] ?? []);
    const boss = actor(MANAGER, roles[MANAGER] ?? []);
    expect(await workshop().teamPlayers(actor(USER_B, []), {})).toBeNull();
    const red = await workshop().teamPlayers(captain, {});
    expect(red?.timeZone).toBe("America/Los_Angeles");
    expect(red?.teams.map((t) => t.id)).toEqual(["red"]);
    expect(
      red?.players.every((row) =>
        [
          ...row.teams,
          ...row.leagueTeams,
          ...row.suggestions.map((s) => s.teamId),
        ].includes("red"),
      ),
    ).toBe(true);
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("settings", {
        ...state.storage.kv.get<object>("settings"),
        timeZone: "America/Toronto",
      });
    });
    const all = await workshop().teamPlayers(boss, {});
    expect(all?.timeZone).toBe("America/Toronto");
    expect(all?.teams).toHaveLength(2);
    // The dashboard route is for managers: a Captain works in Discord.
    const refused = await workshop().submitTeam(captain, {
      requestId: crypto.randomUUID(),
      action: "player-link",
      items: [{ personId: "pa", targetRef: target("900001") }],
    });
    expect(refused).toEqual({ error: "Only a manager can do this." });
    const payload = {
      requestId: crypto.randomUUID(),
      action: "player-link",
      items: [{ personId: "pd", targetRef: target("900011") }],
    };
    const first = await workshop().submitTeam(boss, payload);
    const replay = await workshop().submitTeam(boss, payload);
    expect(replay).toEqual(first);
    expect(await storedLinks()).toEqual(["pd=900011"]);
    expect(
      await workshop().submitTeam(captain, {
        requestId: crypto.randomUUID(),
        action: "player-unlink",
        personId: "pd",
        targetRef: target("900011"),
      }),
    ).toEqual({ error: "Only a manager can do this." });
  });
});

// Review fixes for PR 39.
const suspension = (
  sql: Sql,
  id: string,
  personId: string,
  teamId: string | null,
) =>
  sql.exec(
    `INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at)
     VALUES (?, ?, ?, 'entered', 'active', '2030-01-01', 2, 'test', 1)`,
    id,
    personId,
    teamId,
  );
const linkRow = (sql: Sql, personId: string, player: string) =>
  sql.exec(
    "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, ?, 'test', 1)",
    personId,
    LEAGUE,
    player,
  );

describe("a Captain's links stay on their team (review high 1)", () => {
  function setup(sql: Sql) {
    rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
    rostered(sql, KRAKEN_BLUE, "900003", "Sam Ilves", "9");
    rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
    person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
    person(sql, "pz", "Zed Outsider");
    person(sql, "pr", "Mika Rowan", "22", USER_B, [RED_ROLE]);
    linkRow(sql, "pr", "900011");
  }
  const link = (
    sql: Sql,
    who: Who,
    personId: string,
    player: string,
    move = false,
  ) =>
    act(sql, who, {
      action: "player-link",
      items: [{ personId, targetRef: target(player) }],
      move,
    });

  it("refuses a person who is not on the team", () =>
    inServer((sql) => {
      setup(sql);
      expect(() => link(sql, captainOf("blue"), "pz", "900001")).toThrow(
        "Only a Captain",
      );
      expect(links(sql)).toEqual(["pr=900011"]);
      expect(() =>
        act(sql, captainOf("blue"), {
          action: "player-dismiss",
          items: [{ personId: "pz", targetRef: target("900001") }],
        }),
      ).toThrow("Only a Captain");
    }));

  it("audits a declined claim: who, whose claim, which league player, when", () =>
    inServer((sql) => {
      setup(sql);
      sql.exec(
        "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('player-league', 'pa', ?, 1, '[\"name\"]', 'claim', 1)",
        target("900001"),
      );
      const who = captainOf("blue");
      act(sql, who, {
        action: "player-dismiss",
        items: [{ personId: "pa", targetRef: target("900001") }],
      });
      expect(
        sql
          .exec<{
            person_id: string;
            before: string;
            after: string | null;
            actor_id: string;
            at: number;
          }>(
            "SELECT person_id, before, after, actor_id, at FROM team_audit WHERE subject = 'declined:player-league'",
          )
          .toArray(),
      ).toEqual([
        {
          person_id: "pa",
          before: target("900001"),
          after: null,
          actor_id: who.actorId,
          at: expect.any(Number),
        },
      ]);
    }));

  it("leaves moving a link, and anyone else's link, to a manager", () =>
    inServer((sql) => {
      setup(sql);
      expect(() => link(sql, captainOf("blue"), "pr", "900001", true)).toThrow(
        "Only a manager can move a link.",
      );
      expect(() => link(sql, captainOf("blue"), "pa", "900011")).toThrow(
        "Only a Captain",
      );
      expect(links(sql)).toEqual(["pr=900011"]);
      link(sql, captainOf("blue"), "pa", "900001");
      expect(links(sql)).toEqual(["pa=900001", "pr=900011"]);
      // Replacing the person's own link is a move too.
      expect(() => link(sql, captainOf("blue"), "pa", "900003", true)).toThrow(
        "Only a manager can move a link.",
      );
      expect(() => link(sql, captainOf("blue"), "pa", "900003")).toThrow(
        "linked to another league player",
      );
      expect(links(sql)).toEqual(["pa=900001", "pr=900011"]);
      expect(
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM team_audit WHERE subject = 'link:player-league' AND after IS NULL",
          )
          .one().n,
      ).toBe(0);
    }));

  it("never replaces a link from a claim", () =>
    inServer((sql) => {
      setup(sql);
      linkRow(sql, "pa", "900003");
      sql.exec(
        "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('player-league', 'pa', ?, 1, '[\"name\",\"number\",\"role\"]', 'system', 1)",
        target("900001"),
      );
      expect(
        claimPlayer(
          sql,
          "pa",
          target("900001"),
          { id: userId, roles: [BLUE_ROLE] },
          1,
        ),
      ).toBe("claimed");
      expect(links(sql)).toEqual(["pa=900003", "pr=900011"]);
    }));

  it("lets a Captain add a player of their own team and a manager link anyone", () =>
    inServer((sql) => {
      setup(sql);
      link(sql, manager, "pz", "900001");
      expect(links(sql)).toEqual(["pr=900011", "pz=900001"]);
    }));
});

describe("a conflict is never settled by a claim (review high 2)", () => {
  it("answers 'contested', links nobody and deletes no suggestion", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pg", "Jane Doe", "", USER_B, [BLUE_ROLE]);
      refreshPlayerSuggestions(sql);
      const open = () =>
        sql
          .exec<{ subject_id: string }>(
            "SELECT subject_id FROM link_suggestions WHERE dismissed_at IS NULL ORDER BY subject_id",
          )
          .toArray()
          .map((r) => r.subject_id);
      expect(open()).toEqual(["pa", "pg"]);
      expect(
        claimPlayer(
          sql,
          "pg",
          target("900001"),
          { id: USER_B, roles: [BLUE_ROLE] },
          1,
        ),
      ).toBe("contested");
      expect(links(sql)).toEqual([]);
      expect(open()).toEqual(["pa", "pg"]);
      for (const id of ["pa", "pg"]) {
        const row = rowOf(sql, manager, id);
        expect(row?.status).toBe("conflict");
        expect(row?.suggestions).toHaveLength(1);
      }
      // Only a person with the authority settles it, by name.
      act(sql, manager, {
        action: "player-link",
        items: [{ personId: "pa", targetRef: target("900001") }],
      });
      expect(links(sql)).toEqual(["pa=900001"]);
    }));
});

describe("what a Captain receives (review medium 1, 18.12)", () => {
  it("holds nothing of another team", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE, RED_ROLE]);
      person(sql, "pq", "Jane Dow", "5", USER_B, [RED_ROLE]);
      person(sql, "pl", "Rae Holm", "", USER_E, []);
      linkRow(sql, "pl", "900001");
      suspension(sql, "s-red", "pq", "red");
      suspension(sql, "s-red-pa", "pa", "red");
      refreshPlayerSuggestions(sql);
      const blue = captainOf("blue");
      const view = playersView(sql, blue);
      expect(view?.players.map((r) => r.personId).sort()).toEqual(["pa", "pl"]);
      const pa = rowOf(sql, blue, "pa");
      // A suspension of a person on the team is the team's to see, whatever its origin (18.12).
      expect(pa?.suspended).toBe(true);
      expect(pa?.teams).toEqual(["blue"]);
      expect(pa?.discord?.id).toBe(userId);
      expect(rowOf(sql, blue, "pl")?.discord).toBeNull();
      const everything = text(view);
      expect(everything).not.toContain('"red"');
      expect(everything).not.toContain(USER_B);
      expect(everything).not.toContain("Jane Dow");
      expect(rowOf(sql, blue, "pl")?.suspended).toBe(false);
      suspension(sql, "s-blue", "pa", "blue");
      expect(rowOf(sql, blue, "pa")?.suspended).toBe(true);
      expect(rowOf(sql, manager, "pq")?.suspended).toBe(true);
      expect(rowOf(sql, manager, "pa")?.teams.sort()).toEqual(["blue", "red"]);
    }));
});

describe("the strong match is exact (review medium 2)", () => {
  const near: [string, string][] = [
    ["Chris Smith", "Christine Smith"],
    ["Dan Smith", "Danielle Smith"],
    ["Jon Smith", "Jan Smith"],
    ["Alex Kim", "Alexis Kim"],
    ["Ann Lee", "Anna Lee"],
    ["Sam Ilves", "Samantha Ilves"],
    ["Tom Lee", "Tim Lee"],
    ["Pat Quill", "Paul Quinn"],
    ["Anna Smith-Jones", "Anna Jones"],
    ["Anna Smith-Jones", "Anna Smith"],
    ["Kim Smith", "J Smith"],
    ["Jane Dole", "Jane Doe"],
    ["Theodore Brandt", "Theo Brandt"],
    // An initial with the same surname may be a relative: a suggestion only.
    ["J. Doe", "Jane Doe"],
    ["J Smith", "John Smith"],
    ["J. Smith", "Jane Smith"],
    ["J Smith", "James Smith"],
    ["J R", "Jo R"],
    // A nickname matches only its own formal name.
    ["Liam Kerr", "Will Kerr"],
    ["Jamie Fox", "Jim Fox"],
    ["Al Grant", "Alex Grant"],
    ["Ted Moss", "Ed Moss"],
    ["Mike Rowan", "Mikey Rowan"],
    ["Kate Ford", "Katie Ford"],
    // Generational suffixes are compared.
    ["John Smith Jr", "John Smith Sr"],
    ["John Smith Jr", "John Smith II"],
    ["John Smith II", "John Smith III"],
  ];
  it("gives name evidence only to an equal name, a nickname of it, or folded punctuation and accents", () => {
    for (const [a, b] of near) {
      for (const [x, y] of [
        [a, b],
        [b, a],
      ] as const) {
        expect(nameScore(x, y), `${x} / ${y}`).toBeLessThan(NAME_EVIDENCE);
        const scored = scoreCandidate(
          { id: "p", names: [x], number: "17", role: true },
          { name: y, number: "17" },
          false,
        );
        expect(isStrongMatch(scored?.evidence ?? []), `${x} / ${y}`).toBe(
          false,
        );
      }
    }
    for (const [a, b] of [
      ["Jane Doe", "Jane Doe"],
      ["Mike Rowan", "Michael Rowan"],
      ["Jose Núñez Jr.", "Jose Nunez"],
      ["Chris Lowe", "Christopher Lowe"],
      ["Pat Quill", "Patrick Quill"],
      ["Steve Marsh", "Stephen Marsh"],
      ["Liam Kerr", "William Kerr"],
      ["Anna Smith-Jones", "Anna Smith Jones"],
      ["John Smith II", "John Smith"],
      ["Søren Ødegaard", "Soren Odegaard"],
      ["Jürgen Groß", "Jurgen Gross"],
      ["Łukasz Wójcik", "Lukasz Wojcik"],
      ["王伟", "王伟"],
    ] as const)
      expect(nameScore(a, b), `${a} / ${b}`).toBeGreaterThanOrEqual(
        NAME_EVIDENCE,
      );
    expect(nameScore("王伟", "李伟")).toBeLessThan(NAME_EVIDENCE);
    expect(nameScore("王伟", "")).toBe(0);
  });

  it("keeps a near miss a suggestion, and never links it", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Christine Smith", "9");
      rostered(sql, KRAKEN_BLUE, "900002", "Tim Lee", "12");
      person(sql, "pc", "Chris Smith", "9", userId, [BLUE_ROLE]);
      person(sql, "pt", "Tom Lee", "12", USER_B, [BLUE_ROLE]);
      refreshPlayerSuggestions(sql);
      for (const id of ["pc", "pt"]) {
        expect(rowOf(sql, manager, id)?.suggestions[0]?.strong).toBe(false);
        expect(rowOf(sql, manager, id)?.status).toBe("review");
      }
      expect(playersView(sql, captainOf("blue"))?.strong.count).toBe(0);
      expect(
        act(sql, captainOf("blue"), { action: "player-confirm-strong" }),
      ).toMatchObject({ confirmed: 0 });
      expect(links(sql)).toEqual([]);
    }));

  it("counts a name once, and a name nobody shares is not common", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Kit Marsh", "3");
      person(sql, "pk", "Kit Marsh", "", USER_B, []);
      refreshPlayerSuggestions(sql);
      expect(rowOf(sql, manager, "pk")?.suggestions[0]?.confidence).toBe(1);
      rostered(sql, KRAKEN_RED, "900011", "Kit Marsh", "4");
      refreshPlayerSuggestions(sql);
      expect(rowOf(sql, manager, "pk")?.suggestions[0]?.confidence).toBe(0.6);
    }));
});

describe("suspensions follow the league player (review medium 4)", () => {
  it("leaves the person it was unlinked from and lands on the next link", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pg", "Jane Doe", "", USER_B, [BLUE_ROLE]);
      sql.exec(
        `INSERT INTO league_suspension_rows (provider, league_ref, league_key, player_ref, league_team_ref, season_ref, on_date, division, games, first_seen, last_seen)
         VALUES ('khl', ?, 'k1', '900001', ?, ?, '2030-01-01', 'A', 2, 1, 1)`,
        LEAGUE,
        KRAKEN_BLUE,
        SEASON,
      );
      const owner = () =>
        sql
          .exec<{ person_id: string; state: string }>(
            "SELECT person_id, state FROM suspensions WHERE source = 'league'",
          )
          .toArray()
          .map((r) => `${r.person_id}:${r.state}`);
      act(sql, manager, {
        action: "player-link",
        items: [{ personId: "pa", targetRef: target("900001") }],
      });
      expect(owner()).toEqual(["pa:active"]);
      act(sql, manager, {
        action: "player-unlink",
        personId: "pa",
        targetRef: target("900001"),
      });
      expect(owner()).not.toContain("pa:active");
      act(sql, manager, {
        action: "player-link",
        items: [{ personId: "pg", targetRef: target("900001") }],
      });
      expect(owner()).toEqual(["pg:active"]);
      act(sql, manager, {
        action: "player-link",
        items: [{ personId: "pa", targetRef: target("900001") }],
        move: true,
      });
      expect(owner()).toEqual(["pa:active"]);
      expect(rowOf(sql, manager, "pg")?.suspended).toBe(false);
      expect(rowOf(sql, manager, "pa")?.suspended).toBe(true);
    }));
});

describe("review lows", () => {
  it("keeps a dismissed suggestion when another link is confirmed", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_BLUE, "900002", "Jane Dorne", "18");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      refreshPlayerSuggestions(sql);
      dismissClaim(sql, "pa", target("900002"), userId);
      act(sql, manager, {
        action: "player-link",
        items: [{ personId: "pa", targetRef: target("900001") }],
      });
      expect(
        sql
          .exec(
            "SELECT 1 FROM link_suggestions WHERE subject_id = 'pa' AND target_ref = ? AND dismissed_at IS NOT NULL",
            target("900002"),
          )
          .toArray(),
      ).toHaveLength(1);
    }));

  it("gives no profile buttons for a league player the DM grammar cannot carry", () =>
    inServer((sql) => {
      sql.exec(
        "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', ?, 'AB_9', 'Jane Doe', 1)",
        LEAGUE,
      );
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', ?, ?, ?, 'AB_9', '17', 1, 1)",
        LEAGUE,
        SEASON,
        KRAKEN_BLUE,
      );
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      sql.exec(
        "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('player-league', 'pa', ?, 1, '[\"name\"]', 'system', 1)",
        target("AB_9"),
      );
      const section = linkSection(
        { storage: { sql } } as unknown as Core,
        "pa",
      );
      expect(section.buttons).toEqual([]);
    }));
});

describe("the direct messages keep quiet hours (review medium 3)", () => {
  // 02:00 in Los Angeles; quiet hours 22:00-08:00 end at 16:00 UTC.
  const NIGHT = new Date("2030-01-15T10:00:00Z");
  const MORNING = Date.parse("2030-01-15T16:00:00Z");
  const due = () =>
    runInDurableObject(workshop(), (_, state) =>
      state.storage.sql
        .exec<{ id: string; next_attempt: number }>(
          "SELECT id, next_attempt FROM notices WHERE module = 'team' ORDER BY id",
        )
        .toArray(),
    );

  it("holds Is this you? until the quiet hours end", async () => {
    await liveServer();
    await teamsOn();
    vi.setSystemTime(NIGHT);
    await tick();
    const rows = await due();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.next_attempt).toBe(MORNING);
  });

  it("holds the access request until the quiet hours end", async () => {
    await liveServer();
    await teamsOn();
    await runInDurableObject(workshop(), (_, state) => {
      linkRow(state.storage.sql, "pb", "900011");
      state.storage.sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'pd'",
        JSON.stringify([RED_ROLE, CAPTAIN_ROLE]),
      );
    });
    vi.setSystemTime(NIGHT);
    await runInDurableObject(workshop(), (_, state) =>
      meAskAccess({
        core: { storage: state.storage },
        actor: { id: USER_B, name: "Theo" },
        target: { subject: "red" },
      } as unknown as TeamContext),
    );
    await dispatch();
    const rows = (await due()).filter((r) => r.id.startsWith("ca:"));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.next_attempt).toBe(MORNING);
  });

  describe("the access-request alert", () => {
    const ask = () =>
      runInDurableObject(workshop(), (_, state) =>
        meAskAccess({
          core: { storage: state.storage },
          actor: { id: USER_B, name: "Theo" },
          target: { subject: "red" },
        } as unknown as TeamContext),
      );
    const open = () =>
      runInDurableObject(workshop(), (_, state) =>
        state.storage.sql
          .exec<{ id: string; resolved_at: number | null }>(
            "SELECT id, resolved_at FROM ca_alerts WHERE kind = 'access-request'",
          )
          .toArray(),
      );
    const seed = async () => {
      await liveServer();
      await teamsOn();
      await runInDurableObject(workshop(), (_, state) => {
        linkRow(state.storage.sql, "pb", "900011");
        state.storage.sql.exec(
          "UPDATE profiles SET roles = ? WHERE person_id = 'pd'",
          JSON.stringify([RED_ROLE, CAPTAIN_ROLE]),
        );
      });
    };

    it("is raised once on the ask, not again by a second ask or a redelivery, and a Captain sees it, a player does not", async () => {
      await seed();
      await ask();
      await ask();
      const rows = await open();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.resolved_at).toBeNull();
      const views = await runInDurableObject(workshop(), (_, state) => {
        const sql = state.storage.sql;
        const captain = gamedayHome(
          sql,
          { rank: () => "captain", manager: false },
          "red",
          Math.floor(Date.now() / 1000),
          "America/Los_Angeles",
        );
        let player = "";
        try {
          gamedayHome(
            sql,
            { rank: () => null, manager: false },
            "red",
            Math.floor(Date.now() / 1000),
            "America/Los_Angeles",
          );
        } catch (error) {
          player = String(error);
        }
        return { captain: captain.attention.map((a) => a.kind), player };
      });
      expect(views.captain).toEqual(["access-request"]);
      expect(views.player).not.toBe("");
    });

    it("reaches each Captain once, by the alert alone, and a second ask within 7 days adds nothing", async () => {
      await seed();
      await ask();
      await dispatch();
      await ask();
      await dispatch();
      const toCaptain = (await notices()).filter((n) => n.user_id === CAPTAIN);
      expect(toCaptain).toHaveLength(1);
      expect(toCaptain[0]?.id).toMatch(/^ca:access-request/);
      expect(text(toCaptain[0]?.message)).toContain("Open in Discord");
      expect(text(toCaptain[0]?.message)).toContain(
        `discord.com/users/${USER_B}`,
      );
      expect(text(toCaptain[0]?.message)).not.toContain("/dashboard");
      expect(
        (await notices()).filter((n) => n.id.startsWith("access:")),
      ).toHaveLength(0);
    });

    const setRoles = (roles: string[]) =>
      runInDurableObject(workshop(), (_, state) => {
        state.storage.sql.exec(
          "UPDATE profiles SET roles = ? WHERE person_id = 'pb'",
          JSON.stringify(roles),
        );
        detectAlerts(
          { storage: state.storage } as Core,
          Math.floor(Date.now() / 1000),
        );
      });
    const fromCaptain = async () =>
      (await notices()).filter((n) => n.user_id === CAPTAIN);

    it("ends as its cause going away, and a fresh ask after 7 days reopens it with one new message", async () => {
      await seed();
      await ask();
      await dispatch();
      const [first] = await open();
      expect(first?.resolved_at).toBeNull();
      expect(await fromCaptain()).toHaveLength(1);
      // Delivered: the row is gone.
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.sql.exec(
          "DELETE FROM notices WHERE user_id = ?",
          CAPTAIN,
        ),
      );
      await setRoles([RED_ROLE]);
      const [ended] = await open();
      expect(ended?.resolved_at).not.toBeNull();
      const detail = await runInDurableObject(workshop(), (_, state) =>
        JSON.parse(
          state.storage.sql
            .exec<{ detail: string }>(
              "SELECT detail FROM ca_alerts WHERE kind = 'access-request'",
            )
            .one().detail,
        ),
      );
      expect(detail.ended).toBeUndefined();
      expect(detail.done).toBeUndefined();
      await setRoles([]);
      vi.setSystemTime(Date.now() + 8 * 86_400_000);
      await ask();
      const rows = await open();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(first?.id);
      expect(rows[0]?.resolved_at).toBeNull();
      await dispatch();
      await dispatch();
      expect((await fromCaptain()).map((n) => n.user_id)).toEqual([CAPTAIN]);
      await dispatch();
      expect(await fromCaptain()).toHaveLength(1);
      expect(
        (await fromCaptain()).filter((n) => n.id.includes(first?.id ?? "")),
      ).toHaveLength((await fromCaptain()).length);
    });

    it("is not reopened by another ask once a person ended it", async () => {
      await seed();
      await ask();
      await runInDurableObject(workshop(), (_, state) => {
        const id = state.storage.sql
          .exec<{ id: string }>(
            "SELECT id FROM ca_alerts WHERE kind = 'access-request'",
          )
          .one().id;
        resolveAlert(
          { storage: state.storage } as Core,
          id,
          Math.floor(Date.now() / 1000),
          undefined,
          "person",
        );
      });
      vi.setSystemTime(Date.now() + 8 * 86_400_000);
      await ask();
      const rows = await open();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.resolved_at).not.toBeNull();
    });

    it("ends when the member gains access to the team", async () => {
      await seed();
      await ask();
      await runInDurableObject(workshop(), (_, state) => {
        state.storage.sql.exec(
          "UPDATE profiles SET roles = ? WHERE person_id = 'pb'",
          JSON.stringify([RED_ROLE]),
        );
        detectAlerts(
          { storage: state.storage } as Core,
          Math.floor(Date.now() / 1000),
        );
      });
      expect((await open())[0]?.resolved_at).not.toBeNull();
    });
  });

  it("sends at once in the day", async () => {
    await liveServer();
    await teamsOn();
    const noon = new Date("2030-01-15T20:00:00Z");
    vi.setSystemTime(noon);
    await tick();
    for (const row of await due())
      expect(row.next_attempt).toBe(noon.getTime());
  });

  it("asks about the best suggestion first and never for a faint name alone", async () => {
    await liveServer();
    await teamsOn();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      rostered(sql, KRAKEN_BLUE, "900002", "Jane Dore", "3");
    });
    await tick();
    const asked = (await notices()).filter((n) => n.user_id === userId);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.id).toBe(`link:${target("900001")}:${userId}`);
  });

  it("forgets the markers of a league player who left every roster", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    const markers = () =>
      runInDurableObject(
        workshop(),
        (_, state) =>
          [...state.storage.kv.list({ prefix: "link-asked:" })].length,
      );
    expect(await markers()).toBeGreaterThan(0);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("UPDATE league_roster SET removed_at = 1"),
    );
    await tick();
    expect(await markers()).toBe(0);
  });
});

describe("the replies to That's me", () => {
  it("waits for a Captain, not only one, when the claim is held for review", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    // Theo Brandt has no role in the team, so the claim is recorded for review.
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      rostered(sql, KRAKEN_BLUE, "900002", "Theo Brandt", "4");
    });
    await tick();
    const reply = await workshop().handleDm(
      dmPress(`tm:dm:${guildId}:${target("900002")}:claim`, USER_B),
    );
    expect(text(reply)).toContain("A Captain is asked whether you are");
    expect(text(reply)).toContain("League profile");
    expect(await storedLinks()).toEqual([]);
  });

  it("tells a member the player is linked to someone else, with the conflict emoji", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    await runInDurableObject(workshop(), (_, state) =>
      linkRow(state.storage.sql, "pe", "900011"),
    );
    const reply = await workshop().handleDm(
      dmPress(`tm:dm:${guildId}:${target("900011")}:claim`, CAPTAIN),
    );
    expect(text(reply)).toContain("Somebody else is already");
    expect(text(reply)).toContain("link_conflict");
    expect(text(reply)).toContain("League profile");
    expect(text(reply)).toContain("Open Sharpen");
  });
});

describe("second re-review of 88559d5", () => {
  const item = (personId: string, player: string) => ({
    items: [{ personId, targetRef: target(player) }],
  });
  const system = (sql: Sql, personId: string, player: string) =>
    sql.exec(
      "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('player-league', ?, ?, 0.9, '[\"name\"]', 'system', 1)",
      personId,
      target(player),
    );
  const passed = (sql: Sql) =>
    sql
      .exec<{
        person_id: string;
        before: string;
        after: string;
        actor_id: string;
      }>(
        "SELECT person_id, before, after, actor_id FROM team_audit WHERE subject = 'passed-over:player-league' ORDER BY id",
      )
      .toArray();

  it("lets a Captain of the roster team see and confirm a claim from a member with no role", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pz", "Jane Doe", "", USER_B, []);
      refreshPlayerSuggestions(sql);
      expect(
        claimPlayer(sql, "pz", target("900001"), { id: USER_B, roles: [] }, 1),
      ).toBe("claimed");
      const row = rowOf(sql, captainOf("blue"), "pz");
      expect(row?.suggestions[0]).toMatchObject({
        claim: true,
        teamId: "blue",
      });
      expect(rowOf(sql, captainOf("red"), "pz")).toBeUndefined();
      expect(() =>
        act(sql, captainOf("red"), {
          action: "player-link",
          ...item("pz", "900001"),
        }),
      ).toThrow("Only a Captain");
      const done = act(sql, captainOf("blue"), {
        action: "player-link",
        ...item("pz", "900001"),
      });
      expect(links(sql)).toEqual(["pz=900001"]);
      expect(done.claimOutcomes).toEqual([
        { personId: "pz", target: target("900001"), outcome: "linked" },
      ]);
    }));

  it("lets a Captain decline a claim, and does not let a plain suggestion be linked by one", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pz", "Jane Doe", "", USER_B, []);
      person(sql, "py", "Jane Dow", "", USER_E, []);
      refreshPlayerSuggestions(sql);
      claimPlayer(sql, "pz", target("900001"), { id: USER_B, roles: [] }, 1);
      expect(() =>
        act(sql, captainOf("blue"), {
          action: "player-link",
          ...item("py", "900001"),
        }),
      ).toThrow("Only a Captain");
      const declined = act(sql, captainOf("blue"), {
        action: "player-dismiss",
        ...item("pz", "900001"),
      });
      expect(declined.claimOutcomes).toEqual([
        { personId: "pz", target: target("900001"), outcome: "declined" },
      ]);
      expect(links(sql)).toEqual([]);
    }));

  it("rechecks every candidate before a manager adds or links, including an empty list or same-name replacement", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pq", "Jane Doe", "", USER_B, [RED_ROLE]);
      person(sql, "py", "Jane Doe", "00", USER_E, [RED_ROLE]);
      const add = (expectedCandidates: unknown) => ({
        action: "player-add",
        targetRef: target("900001"),
        expectedCandidates,
      });
      const link = (expectedCandidates: unknown) => ({
        action: "player-link",
        ...item("pa", "900001"),
        expectedCandidates,
      });
      system(sql, "pa", "900001");
      system(sql, "pq", "900001");
      sql.exec(
        "UPDATE link_suggestions SET source = 'claim' WHERE subject_id='pq'",
      );
      for (const make of [add, link]) {
        for (const invalid of [
          null,
          false,
          [],
          ["pa"],
          ["pq", "pq"],
          [{}, null],
        ]) {
          expect(() => act(sql, manager, make(invalid))).toThrow(
            "These matches changed.",
          );
        }
        expect(() => act(sql, captainOf("blue"), make(["pa", "pq"]))).toThrow();
      }
      sql.exec(
        "UPDATE link_suggestions SET subject_id='py' WHERE subject_id='pq'",
      );
      for (const make of [add, link])
        expect(() => act(sql, manager, make(["pa", "pq"]))).toThrow(
          "These matches changed.",
        );
      expect(links(sql)).toEqual([]);
      expect(passed(sql)).toEqual([]);
      const done = act(sql, manager, link(["py", "pa"]));
      expect(links(sql)).toEqual(["pa=900001"]);
      expect(done.claimOutcomes).toEqual([
        { personId: "py", target: target("900001"), outcome: "passed" },
      ]);
    }));

  it("records the precise candidates a manager passed over with Add as player", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pq", "Jane Dow", "", USER_B, [RED_ROLE]);
      system(sql, "pq", "900001");
      act(sql, manager, {
        action: "player-add",
        targetRef: target("900001"),
        expectedCandidates: ["pq"],
      });
      expect(passed(sql).map((row) => row.person_id)).toEqual(["pq"]);
      expect(links(sql)).toHaveLength(1);
    }));

  it("keeps Add as player from passing over a candidate: refused to a Captain, a manager's call with a record", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pq", "Jane Dow", "", USER_B, [RED_ROLE]);
      system(sql, "pa", "900001");
      system(sql, "pq", "900001");
      sql.exec(
        "UPDATE link_suggestions SET source = 'claim' WHERE subject_id = 'pq'",
      );
      expect(() =>
        act(sql, captainOf("blue"), {
          action: "player-add",
          targetRef: target("900001"),
        }),
      ).toThrow("A manager has to resolve this.");
      expect(links(sql)).toEqual([]);
      expect(passed(sql)).toEqual([]);
      act(sql, manager, { action: "player-add", targetRef: target("900001") });
      expect(
        passed(sql).map((r) => [r.person_id, r.before, r.actor_id]),
      ).toEqual([
        ["pa", target("900001"), MANAGER],
        ["pq", target("900001"), MANAGER],
      ]);
      const seen = rowOf(sql, manager, "pa");
      expect(seen?.passedOver).toHaveLength(1);
      expect(seen?.passedOver[0]).toMatchObject({ by: MANAGER });
      expect(rowOf(sql, captainOf("blue"), "pa")?.passedOver).toEqual([]);
    }));

  it("records who was passed over when a named link settles a conflict, even for a system suggestion", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pg", "Jane Doe", "", USER_B, [BLUE_ROLE]);
      refreshPlayerSuggestions(sql);
      act(sql, captainOf("blue"), {
        action: "player-link",
        ...item("pa", "900001"),
      });
      expect(passed(sql)).toMatchObject([
        { person_id: "pg", after: "pa", actor_id: CAPTAIN },
      ]);
      expect(rowOf(sql, manager, "pg")?.passedOver).toHaveLength(1);
    }));

  it("keeps a Blue league player suggested only to a Red person on Blue's page, unlinked and without the Red person", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pq", "Jane Dow", "", USER_B, [RED_ROLE]);
      system(sql, "pq", "900001");
      const blue = captainOf("blue");
      const view = playersView(sql, blue);
      const row = view?.players.find(
        (r) => r.key === `league:${target("900001")}`,
      );
      expect(row?.status).toBe("conflict");
      expect(row?.contested).toBe(true);
      expect(row?.candidates).toEqual([]);
      expect(text(view)).not.toContain("Jane Dow");
      expect(text(view)).not.toContain(USER_B);
      expect(() =>
        act(sql, blue, { action: "player-add", targetRef: target("900001") }),
      ).toThrow("A manager has to resolve this.");
    }));

  it("shows a Captain the same suspensions on the Players page and in the discipline view", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pb", "Ben Cole", "", USER_B, [BLUE_ROLE]);
      person(sql, "pr", "Rae Holm", "", USER_E, [RED_ROLE]);
      suspension(sql, "s-red-origin", "pa", "red");
      const blue = captainOf("blue");
      for (const id of ["pa", "pb"]) {
        const shown = (
          disciplineView(sql, blue, "blue")?.suspensions ?? []
        ).some((s) => s.personId === id && s.state === "active");
        expect(rowOf(sql, blue, id)?.suspended, id).toBe(shown);
      }
      expect(rowOf(sql, blue, "pa")?.suspended).toBe(true);
    }));

  it("unlinks nothing when the named player is not the one linked, and says so", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_BLUE, "900003", "Sam Ilves", "9");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      linkRow(sql, "pa", "900001");
      expect(() =>
        act(sql, manager, {
          action: "player-unlink",
          personId: "pa",
          targetRef: target("900003"),
        }),
      ).toThrow("is not linked to that league player");
      expect(links(sql)).toEqual(["pa=900001"]);
      act(sql, manager, {
        action: "player-unlink",
        personId: "pa",
        targetRef: target("900001"),
      });
      expect(links(sql)).toEqual([]);
    }));
});

describe("the claim outcome reaches the member", () => {
  it("tells the claimant when a Captain links or declines", async () => {
    const roles = await liveServer();
    await teamsOn();
    await runInDurableObject(workshop(), (_, state) => {
      rostered(state.storage.sql, KRAKEN_RED, "900012", "Theo Brandt", "4");
    });
    await tick();
    const reply = await workshop().handleDm(
      dmPress(`tm:dm:${guildId}:${target("900012")}:claim`, USER_B),
    );
    expect(text(reply)).toContain("A Captain is asked whether you are");
    const captain: Actor = {
      id: CAPTAIN,
      name: "Skater",
      roles: roles[CAPTAIN] ?? [],
      permissions: "0",
    };
    const view = await workshop().teamPlayers(captain, {});
    expect(view?.players.some((r) => r.personId === "pb")).toBe(true);
    // Navigation for a Captain who is not an operator derives from the same rules.
    expect(await workshop().teamOverview(captain)).toMatchObject({
      manager: false,
      players: true,
      games: true,
      teams: [{ rank: "captain" }],
    });
    const link = {
      action: "player-link",
      items: [{ personId: "pb", targetRef: target("900012") }],
    };
    // Linking from the dashboard is for managers.
    expect(
      await workshop().submitTeam(captain, {
        requestId: crypto.randomUUID(),
        ...link,
      }),
    ).toEqual({ error: "Only a manager can do this." });
    const done = await workshop().submitTeam(
      {
        id: MANAGER,
        name: "Skater",
        roles: roles[MANAGER] ?? [],
        permissions: "0",
      },
      { requestId: crypto.randomUUID(), ...link },
    );
    expect(done).toMatchObject({ result: { confirmed: 1 } });
    expect(text(done)).not.toContain("claimOutcomes");
    expect(await storedLinks()).toContain("pb=900012");
    const sent = (await notices()).filter(
      (n) => n.user_id === USER_B && n.id.startsWith("claim-outcome:"),
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]?.message).toContain("you are Theo Brandt");
  });
});

describe("Which one are you?", () => {
  /** A game of Jane's team, two days out. */
  const game = () =>
    runInDurableObject(workshop(), (_, state) => {
      const at = Math.floor(Date.now() / 1000) + 2 * 86400;
      state.storage.sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, rink, jersey, kind, source, status, created_at, updated_at) SELECT 'which', team_id, ?, ?, 'America/Los_Angeles', '2026-01-01', '21:30', 'Northshore', 'Rink 2', 'dark', 'game', 'manual', 'scheduled', 0, 0 FROM team_roles WHERE role_id = ? LIMIT 1",
        at,
        at + 4500,
        BLUE_ROLE,
      );
      // Its card, so that a press on it is a press on the ticket.
      state.storage.sql.exec(
        "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt) VALUES ('game:which:card', 'game', '100000000000000080', '100000000000000070', ?, 0, 0)",
        Date.now() + 86400_000,
      );
    });
  const press = (custom_id: string, flags: number, values?: string[]) =>
    workshop().handle(
      interaction({
        type: 3,
        message: { id: "100000000000000070", flags },
        member: {
          user: { id: userId, username: "Skater" },
          roles: [BLUE_ROLE],
          permissions: "0",
        },
        data: { custom_id, ...(values && { values }) },
      }),
    );
  const stored = () =>
    runInDurableObject(workshop(), (_, state) => ({
      answers: state.storage.sql
        .exec<{ status: string }>(
          "SELECT status FROM availability WHERE game_id = 'which'",
        )
        .toArray()
        .map((row) => row.status),
      open: state.storage.sql
        .exec(
          "SELECT 1 FROM link_suggestions WHERE subject_id = 'pa' AND dismissed_at IS NULL",
        )
        .toArray().length,
      replies: state.storage.sql
        .exec<{ response: string }>("SELECT response FROM replies")
        .toArray()
        .map((row) => row.response)
        .join(),
    }));
  const ready = async () => {
    await liveServer();
    await teamsOn();
    await game();
  };

  it("asks once after the first In, with their own suggestions and no one else", async () => {
    await ready();
    const first = text(await press("tm:game:which:in", 0));
    expect(first).toContain("Which one are you?");
    expect(first).toContain("Jane Doe");
    expect(first).not.toContain("Mika Rowan");
    expect((await stored()).answers).toEqual(["in"]);
    expect(text(await press("tm:game:which:in", 0))).not.toContain(
      "Which one are you?",
    );
  });

  it("looks for whom nobody was found again a day later, not at every In", async () => {
    await ready();
    const change = (statement: string) =>
      runInDurableObject(workshop(), (_, state) =>
        state.storage.sql.exec(statement).toArray(),
      );
    await change("DELETE FROM league_roster");
    const inAgain = async () => text(await press("tm:game:which:in", 0));
    expect(await inAgain()).not.toContain("Which one are you?");
    const marker = "which-asked:pa";
    const looked = () =>
      runInDurableObject(workshop(), (_, state) =>
        state.storage.kv.get<{ asked: boolean; at: number }>(marker),
      );
    const first = await looked();
    expect(first?.asked).toBe(false);
    await inAgain();
    expect(await looked()).toEqual(first);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put(marker, {
        asked: false,
        at: Date.now() - 25 * 60 * 60_000,
      }),
    );
    await inAgain();
    expect((await looked())?.at).toBeGreaterThanOrEqual(first?.at ?? 0);
    await runInDurableObject(workshop(), (_, state) => {
      const core = { storage: state.storage } as Core;
      state.storage.kv.put("which-asked:joined", { asked: true, at: 0 });
      prunePicks(core, Date.now());
      expect(state.storage.kv.get("which-asked:joined")).toBeUndefined();
      expect(state.storage.kv.get(marker)).toBeDefined();
      forgetKeptFor(core, "pa");
      expect(state.storage.kv.get(marker)).toBeUndefined();
    });
  });

  it("saves the In when the question fails", async () => {
    await ready();
    const failed = vi.spyOn(console, "error").mockImplementation(() => {});
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "CREATE TRIGGER no_suggestions BEFORE INSERT ON link_suggestions BEGIN SELECT RAISE(ABORT, 'no'); END",
      ),
    );
    const reply = text(await press("tm:game:which:in", 0));
    expect(reply).not.toContain("Which one are you?");
    expect((await stored()).answers).toEqual(["in"]);
    expect(failed).toHaveBeenCalled();
    failed.mockRestore();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("DROP TRIGGER no_suggestions"),
    );
  });

  it("links the player picked, and says who they are", async () => {
    await ready();
    await press("tm:game:which:in", 0);
    await press("tm:me:-:claim", 64, [target("900001")]);
    expect(await storedLinks()).toEqual(["pa=900001"]);
    expect((await stored()).replies).toContain("You are Jane Doe, number 17");
  });

  it("closes the question on I’m not on this list", async () => {
    await ready();
    await press("tm:game:which:in", 0);
    await press("tm:me:-:claim", 64, ["none"]);
    expect(await storedLinks()).toEqual([]);
    expect((await stored()).open).toBe(0);
    expect((await stored()).replies).toContain("Not on the list");
  });
});
