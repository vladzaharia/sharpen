import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { confirm } from "../src/core/links";
import type { Core } from "../src/core/module";
import { platformCredits } from "../src/credits/report";
import { benchSheets } from "../src/mobile/bench";
import { ownPlayerIdentity } from "../src/player/registration";
import type { Profiles } from "../src/profiles";
import { skatingOf } from "../src/stick-puck/times";
import { gameAnnouncements } from "../src/team/announcements";
import { blockList } from "../src/team/blocks";
import { markPerson } from "../src/team/card";
import { disciplineView } from "../src/team/discipline";
import { gameApprovals } from "../src/team/eligibility";
import { eventsWithAnswers } from "../src/team/event-answers";
import { gamedaySnapshot } from "../src/team/gameday";
import { subs } from "../src/team/gameday-bench";
import { gamedayDiscipline } from "../src/team/gameday-captain";
import { gamedayPlayers, gameRoster } from "../src/team/gameday-home";
import { addManualPlayer } from "../src/team/manual-player";
import { joinCandidates } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { teamPage } from "../src/team/page";
import { penaltyView } from "../src/team/penalty-view";
import { playersView } from "../src/team/players";
import { resultMessage, resultSummary } from "../src/team/result";
import { teamRoom } from "../src/team/rink/room";
import { changedBy, type readRoster } from "../src/team/roster";
import { gameStats, leaders } from "../src/team/stats";
import { finalTicket } from "../src/team/ticket/final";
import { nightTicket } from "../src/team/ticket/night";
import { people, playerName } from "../src/team/whos-in";
import { workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

// A fixed instant (2030-01-01 12:00 UTC).
const NOW = 1_893_499_200;
const ROLES = { captainRoleId: "", alternateRoleId: "" };
const ROLE = "200000000000000001";
const MANAGER = {
  actorId: "manager",
  id: "manager",
  manager: true,
  access: { manager: true },
  rank: () => null,
} as unknown as Parameters<typeof playersView>[1];

/** Never registered: one known only to Discord and the league, one with a name of their own. */
const PEOPLE = [
  {
    id: "fox",
    account: "300000000000000001",
    own: "",
    discord: "silver_fox",
    league: "Ray Barone",
  },
  {
    id: "owen",
    account: "300000000000000002",
    own: "Owen Own",
    discord: "owl",
    league: "Robert Barone",
  },
];

function seed(sql: SqlStorage) {
  sql.exec("INSERT INTO teams (id, name) VALUES ('tA', 'Alpha')");
  sql.exec(
    "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('tA', ?, 'test', 0)",
    ROLE,
  );
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('tA', 'khl', 'L', 'S', 'tA', 'test', 0)",
  );
  sql.exec(
    `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
     VALUES ('game', 'tA', ?, ?, 'America/Los_Angeles', '2030-01-02', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
    NOW + 86400,
    NOW + 90000,
  );
  sql.exec(
    "INSERT INTO sessions (id, config) VALUES ('session', ?)",
    JSON.stringify({
      id: "session",
      description: "Friday",
      startsAt: NOW + 86400,
      slotMinutes: 5,
      capacity: 4,
    }),
  );
  PEOPLE.forEach((who, at) => {
    sql.exec(
      "INSERT INTO people (id, name, number) VALUES (?, ?, '')",
      who.id,
      who.own,
    );
    sql.exec(
      "INSERT INTO members (id, name) VALUES (?, ?)",
      who.account,
      who.discord,
    );
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
      who.account,
      who.id,
      JSON.stringify([ROLE]),
    );
    sql.exec(
      "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', 'L', ?, ?, 0)",
      who.id,
      who.league,
    );
    sql.exec(
      "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', 'L', 'S', 'tA', ?, ?, 0, 0)",
      who.id,
      String(at + 1),
    );
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', 'L', ?, 'test', 0)",
      who.id,
      who.id,
    );
    sql.exec(
      "INSERT INTO reservations (session_id, slot, user_id, hollow_id) VALUES ('session', ?, ?, 'h')",
      at,
      who.account,
    );
    sql.exec(
      "INSERT INTO walkins (session_id, user_id, hollow_id, added_by, added_at) VALUES ('session', ?, 'h', 'test', 0)",
      who.account,
    );
    sql.exec("INSERT INTO requests VALUES (?, 'h', '', ?)", who.account, at);
  });
}

type Named = { user_id: string; name?: string; player_name?: string | null };

/** A played game whose sheet spells both of them as the league does, with a goal and the MVP for the first. */
function played(sql: SqlStorage) {
  sql.exec(
    "INSERT INTO league_seasons (provider, league_ref, season_ref, name, discovered_at, started_at) VALUES ('khl', 'L', 'S', 'Winter', 1, 1)",
  );
  sql.exec(
    `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at,
       provider, league_ref, season_ref, game_ref, goals_for, goals_against)
     VALUES ('played', 'tA', ?, ?, 'America/Los_Angeles', '2029-12-30', '12:00', 'Wolves', 'league', 'final', 0, 0, 'khl', 'L', 'S', 'G1', 1, 0)`,
    NOW - 172_800,
    NOW - 169_200,
  );
  for (const who of PEOPLE)
    sql.exec(
      `INSERT INTO game_player_stats (provider, league_ref, game_ref, league_team_ref, player_ref, sheet_name, sheet_number, goalie, goals, assists, source, sheet_hash, fetched_at)
       VALUES ('khl', 'L', 'G1', 'tA', ?, ?, '1', 0, 1, 0, 'league', 'h', 0)`,
      who.id,
      who.league,
    );
  sql.exec(
    "INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, clock, scorer_ref, source) VALUES ('khl', 'L', 'G1', 1, 'tA', '1', '10:00', 'fox', 'league')",
  );
  sql.exec(
    "INSERT INTO game_awards (game_id, person_id, award, set_by, set_at) VALUES ('played', 'fox', 'mvp', 'test', 0)",
  );
  sql.exec(
    `INSERT INTO penalties (id, game_id, team_id, seq, person_id, sheet_name, period, class, source, entered_by, created_at)
     VALUES ('penalty', 'played', 'tA', 1, 'fox', 'Ray Barone', '1', 'minor', 'upload', 'test', 0)`,
  );
}

/** The name each surface says for each person. */
async function said() {
  return runInDurableObject(workshop(), async (instance, state) => {
    const sql = state.storage.sql;
    seed(sql);
    const core = { storage: state.storage } as Core;
    const grind = instance as unknown as {
      profiles: Profiles;
      bookings(id: string): Named[];
      roster(id: string): { reservations: Named[]; walkIns: Named[] };
      requestRows(): Named[];
    };
    const card = markPerson(core, "tA");
    const caller = MANAGER as unknown as Parameters<typeof gamedayPlayers>[1];
    const rally = gamedayPlayers(sql, caller, "tA", ROLES).groups.flatMap(
      (group) => group.players,
    );
    const home = gameRoster(sql, ROLES, "game", "tA");
    const office = teamPage(
      sql,
      { manager: true } as Parameters<typeof teamPage>[1],
      ROLES,
      { id: "manager" } as Parameters<typeof teamPage>[3],
      "tA",
    );
    const players = playersView(sql, MANAGER)?.players ?? [];
    const skating = skatingOf(core, {
      going: new Map([["s", PEOPLE.map((who) => who.account)]]),
    } as unknown as Parameters<typeof skatingOf>[1]);
    const credits = platformCredits(sql, NOW, { teamId: "tA" }).report?.players;
    const session = grind.roster("session");
    const bookings = grind.bookings("session");
    const requests = grind.requestRows();
    const whosIn = people(sql);
    return PEOPLE.map((who) => {
      const mine = <T extends { user_id: string }>(rows: T[]) =>
        rows.find((row) => row.user_id === who.account);
      let taken = "";
      try {
        addManualPlayer(sql, MANAGER, NOW, {
          teamId: "tA",
          name: who.own || who.discord,
          kind: "skater",
        });
      } catch (error) {
        taken = (error as Error).message;
      }
      let linked = "";
      try {
        const other = PEOPLE[1 - PEOPLE.indexOf(who)] ?? who;
        confirm(sql, "player-league", other.id, `khl:L:${who.id}`, "test");
      } catch (error) {
        linked = (error as Error).message;
      }
      return {
        card: card(who.id)
          .replace(/^<:[^>]*> /, "")
          .replaceAll("\\", ""),
        whosIn: whosIn.get(who.id)?.name,
        sheet: playerName(sql, who.id),
        rally: rally.find((row) => row.personId === who.id)?.name,
        home: home.find((row) => row.personId === who.id)?.name,
        office: office?.members.find((row) => row.personId === who.id)?.name,
        players: players.find((row) => row.personId === who.id)?.name,
        profile: (
          grind.profiles.read(who.account) as unknown as { name?: string }
        ).name,
        taken,
        linked,
        skating: skating.people.get(who.account)?.name,
        credits: credits?.find((row) => row.userId === who.account)?.name,
        session: mine(session.reservations)?.name,
        walkIn: mine(session.walkIns)?.name,
        message: mine(bookings)?.player_name,
        request: mine(requests)?.name,
      };
    });
  });
}

describe("A linked player's name", () => {
  it("never shows the league's for a member who did not register", async () => {
    await runInDurableObject(workshop(), async (_instance, state) => {
      const sql = state.storage.sql;
      seed(sql);
      played(sql);
      const core = { storage: state.storage } as Core;
      const sheet = gameStats(sql, "played");
      expect(sheet.skaters.map((row) => row.name).sort()).toEqual([
        "Owen Own",
        "silver_fox",
      ]);
      const answers = JSON.stringify([
        sheet,
        leaders(sql, "tA", "khl:L:S"),
        resultMessage(core, "played"),
        finalTicket(core, { id: "played" } as Parameters<
          typeof finalTicket
        >[1]),
        resultSummary(sql, "played"),
        penaltyView(sql, "played"),
        gamedaySnapshot(sql, "played", "America/Los_Angeles", NOW),
        ownPlayerIdentity(
          sql,
          { id: PEOPLE[0]?.account ?? "", name: "x" },
          true,
          NOW,
        ),
      ]);
      expect(answers).toContain("silver_fox");
      expect(penaltyView(sql, "played").rows.map((row) => row.name)).toEqual([
        "silver_fox",
      ]);
      expect(
        gamedaySnapshot(sql, "game", "America/Los_Angeles", NOW)
          .people.map((row) => row.name)
          .sort(),
      ).toEqual(["Owen Own", "silver_fox"]);
      expect(answers).not.toContain("Barone");
    });
  });

  it("is the same on the discipline screens", async () => {
    await runInDurableObject(workshop(), async (_instance, state) => {
      const sql = state.storage.sql;
      seed(sql);
      played(sql);
      sql.exec(
        "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at) VALUES ('susp', 'fox', 'tA', 'entered', 'active', '2029-12-30', 1, 'test', 0)",
      );
      sql.exec(
        `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, basis, warning)
         VALUES ('open', 'major', 'fox', 'tA', 'played', '2029-12-30', 1, 1, '{}', 'open')`,
      );
      sql.exec(
        `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, basis, warning, decided_by, decided_at, dismiss_reason)
         VALUES ('gone', 'major', 'owen', 'tA', 'played', '2029-12-30', 1, 1, '{}', 'dismissed', ?, ?, 'other')`,
        PEOPLE[0]?.account,
        NOW,
      );
      sql.exec(
        "INSERT INTO league_approvals (team_id, person_id, season_ref, noted_by, noted_at) VALUES ('tA', 'owen', '', ?, 0)",
        PEOPLE[0]?.account,
      );
      const view = disciplineView(
        sql,
        MANAGER as unknown as Parameters<typeof disciplineView>[1],
        "tA",
        { now: NOW, zone: "America/Los_Angeles" },
      );
      expect(view?.suspensions.map((row) => row.name)).toEqual(["silver_fox"]);
      expect(view?.record.map((row) => row.name).sort()).toEqual([
        "Owen Own",
        "silver_fox",
      ]);
      expect(view?.dismissed.map((row) => [row.personId, row.by])).toEqual([
        ["owen", "silver_fox"],
      ]);
      const rally = gamedayDiscipline(
        {
          ...MANAGER,
          core: { storage: state.storage },
        } as unknown as Parameters<typeof gamedayDiscipline>[0],
        "tA",
        NOW,
      );
      expect(rally.open.map((row) => row.name)).toEqual(["silver_fox"]);
      expect(gameApprovals(sql, "game").map((row) => row.by)).toEqual([
        "silver_fox",
      ]);
    });
  });

  it("is the same on the ticket, the notices and the lineup", async () => {
    await runInDurableObject(workshop(), async (_instance, state) => {
      const sql = state.storage.sql;
      seed(sql);
      const core = { storage: state.storage } as Core;
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, timing, running_late_at, source, set_by, set_at, first_set_at) VALUES ('game', 'fox', 'in', 'late', 1, 'web', 'fox', 1, 1)",
      );
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('ask', 'game', 'skater', 'all', 'asking', 'fox', 1)",
      );
      sql.exec(
        "INSERT INTO team_events (id, team_id, title, starts_at, ends_at, created_by, created_at, updated_by, updated_at) VALUES ('party', 'tA', 'Party', ?, ?, 'test', 0, 'test', 0)",
        NOW + 86400,
        NOW + 90000,
      );
      sql.exec(
        "INSERT INTO event_answers (event_id, person_id, status, set_at) VALUES ('party', 'fox', 'in', 1)",
      );
      sql.exec(
        "INSERT INTO game_announcements (id, team_id, game_id, text, created_at, created_by, updated_at, updated_by, change_number) VALUES ('note', 'tA', 'game', 'Hi', 1, 'fox', 1, 'fox', 1)",
      );
      sql.exec("UPDATE games SET rink = 'Ice' WHERE id = 'game'");
      sql.exec(
        "INSERT OR REPLACE INTO game_room_reports (game_id, label, reported_by, reported_at, version) VALUES ('game', '2', 'fox', ?, 1)",
        NOW,
      );
      expect(
        eventsWithAnswers(sql, [{ id: "party" }])[0]?.answers.map(
          (row) => (row as { name?: string }).name,
        ),
      ).toEqual(["silver_fox"]);
      expect(gameAnnouncements(sql, "tA", "game").map((row) => row.by)).toEqual(
        ["silver_fox"],
      );
      expect(teamRoom(sql, "game", NOW)?.reportedBy).toBe("silver_fox");
      const blocks = blockList(
        sql,
        MANAGER as unknown as Parameters<typeof blockList>[1],
        ROLES as unknown as Parameters<typeof blockList>[2],
      );
      expect(JSON.stringify(blocks)).toContain("silver_fox");
      expect(
        changedBy(sql, { updatedBy: "fox" } as NonNullable<
          ReturnType<typeof readRoster>
        >),
      ).toBe("Lineup changed by silver_fox");
      const game = sql.exec("SELECT * FROM games WHERE id = 'game'").one();
      const ticket = JSON.stringify(
        nightTicket(
          core,
          game as unknown as Parameters<typeof nightTicket>[1],
          {
            room: "",
            skaters: { in: 1, max: null },
            goalies: { in: 0 },
            needs: { goalies: 1, players: 5 },
          } as unknown as Parameters<typeof nightTicket>[2],
          "hole",
          NOW,
        ),
      );
      expect(ticket).toContain("silver");
      // Nobody on the team's lists: the person to add as a sub is named too.
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = 'fox'");
      sql.exec("DELETE FROM player_league_links WHERE person_id = 'fox'");
      const addable = subs(
        sql,
        MANAGER as unknown as Parameters<typeof subs>[1],
        { team: "tA" },
        NOW,
      ).addable;
      expect(addable.map((row) => [row.personId, row.name])).toEqual([
        ["fox", "silver_fox"],
      ]);
    });
  });

  it("is what the list is searched and sorted by", async () => {
    await runInDurableObject(workshop(), async (instance, state) => {
      seed(state.storage.sql);
      const { profiles } = instance as unknown as { profiles: Profiles };
      const found = (query: string) =>
        profiles.list(query).profiles.map((row) => row.discord_id);
      const [fox, owen] = PEOPLE.map((who) => who.account);
      expect(found("")).toEqual([owen, fox]);
      expect(found("barone").sort()).toEqual([fox, owen]);
      expect(found("fox")).toEqual([fox]);
      // The number the row shows, not the one stored.
      expect(found("2")).toEqual([owen]);
      const holders = profiles.numbersTaken("new", ["tA"], () => [
        "fox",
        "owen",
      ]);
      expect([...holders.values()]).toEqual(["silver_fox", "Owen Own"]);
      expect(joinCandidates(state.storage.sql).map((row) => row.name)).toEqual([
        "Owen Own",
        "silver_fox",
      ]);
    });
  });

  it("is the league's for someone with no account", async () => {
    await runInDurableObject(workshop(), async (_instance, state) => {
      const sql = state.storage.sql;
      seed(sql);
      sql.exec("DELETE FROM profiles WHERE person_id = 'fox'");
      expect(people(sql).get("fox")?.name).toBe("Ray Barone");
      expect(playerName(sql, "fox")).toBe("Ray Barone");
    });
  });

  it("is the same on every surface", async () => {
    const all = (name: string) => ({
      card: name,
      whosIn: name,
      sheet: name,
      rally: name,
      home: name,
      office: name,
      players: name,
      profile: name,
      taken: `${name} is already on the team.`,
      linked: `Linked to ${name}.`,
      skating: name,
      credits: name,
      session: name,
      walkIn: name,
      message: name,
      request: name,
    });
    expect(await said()).toEqual([all("silver_fox"), all("Owen Own")]);
  });
});
