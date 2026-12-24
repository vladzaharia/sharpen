import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import { addGame, gamesView, type Who } from "../src/team/games";
import { personFacts, teamFacts } from "../src/team/list-people";
import { overviewGames } from "../src/team/overview-games";
import type { Rank } from "../src/team/ranks";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { playerFacts } from "../web/apps/office/player-facts";
import { lacksGoalie } from "../web/apps/office/short";
import { bookingsLost, teamDeleteWords } from "../web/apps/office/takes";
import { namespace } from "./helpers";

const ZONE = "America/Los_Angeles";
const NOW = Date.UTC(2026, 11, 9, 12) / 1000;
const manager: Who = {
  access: { manager: true },
  actorId: "m",
  rank: () => null,
};
const captainOf = (teamId: string): Who => ({
  access: { manager: false },
  actorId: "c",
  rank: (id): Rank | null => (id === teamId ? "captain" : null),
});
let sequence = 0;

async function inServer<T>(
  run: (ctx: {
    storage: DurableObjectStorage;
    sql: SqlStorage;
    blue: string;
    red: string;
    add: (team: string, date?: string) => string;
  }) => T,
): Promise<T> {
  const stub = namespace().getByName(`office-facts-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    const profiles = new Profiles(sql);
    const blue = profiles.saveTeam({ name: "Blue Team" });
    const red = profiles.saveTeam({ name: "Red Team" });
    const add = (team: string, date = "2027-01-12") => {
      addGame(sql, manager, ZONE, NOW, {
        teamId: team,
        date,
        time: "20:30",
        opponent: "Wolves",
        rink: "R",
      });
      return sql
        .exec<{ id: string }>(
          "SELECT id FROM games WHERE team_id = ? AND local_date = ?",
          team,
          date,
        )
        .one().id;
    };
    return run({ storage: state.storage, sql, blue, red, add });
  });
}
const person = (sql: SqlStorage, id: string, name: string, number: string) =>
  sql.exec(
    "INSERT INTO people (id, name, number, origin) VALUES (?, ?, ?, 'manual')",
    id,
    name,
    number,
  );
const answer = (sql: SqlStorage, game: string, id: string, status = "in") =>
  sql.exec(
    "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at, guest, reconfirm) VALUES (?, ?, ?, 'web', ?, 1, 1, 0, 0)",
    game,
    id,
    status,
    id,
  );

describe("who is coming, on the lists of games", () => {
  it("counts skaters, names goalies and marks a game with none", () =>
    inServer(({ storage, sql, blue, add }) => {
      const full = add(blue);
      const short = add(blue, "2027-01-13");
      const unasked = add(blue, "2027-01-14");
      person(sql, "g", "Hal", "46");
      person(sql, "s", "Moe", "");
      sql.exec(
        "INSERT INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES ('g', '', 'goalie', 'self', 'm', 1)",
      );
      answer(sql, full, "g");
      answer(sql, full, "s");
      answer(sql, short, "s");
      answer(sql, short, "g", "out");
      const seats = new Map(
        gamesView({ storage }, manager, NOW, {}).games.map((game) => [
          game.id,
          game.seats,
        ]),
      );
      expect(seats.get(full)).toMatchObject({
        skaters: 1,
        goalies: ["Hal 46"],
      });
      expect(seats.get(short)).toMatchObject({ skaters: 1, goalies: [] });
      expect(seats.get(unasked)).toMatchObject({ skaters: null, goalies: [] });
      expect(
        Object.fromEntries(
          overviewGames(sql, manager, NOW, ZONE).games.map((game) => [
            game.id,
            game.seats,
          ]),
        ),
      ).toEqual({
        [full]: { skaters: 1, goalies: ["Hal 46"] },
        [short]: { skaters: 1, goalies: [] },
        [unasked]: { skaters: null, goalies: [] },
      });
    }));

  it("says nothing about a team the caller does not read", () =>
    inServer(({ storage, sql, blue, red, add }) => {
      add(blue);
      const theirs = add(red);
      person(sql, "g", "Hal", "46");
      answer(sql, theirs, "g");
      const view = gamesView({ storage }, captainOf(blue), NOW, {});
      expect(view.games.map((game) => game.team_id)).toEqual([blue]);
      expect(JSON.stringify(view)).not.toContain("Hal");
    }));
});

describe("what the lists of people show", () => {
  const settings = { captainRoleId: "cap", alternateRoleId: "alt" };

  it("gives the letter, the next game and the reply, and nothing while there is nothing", () =>
    inServer(({ sql, blue, red, add }) => {
      const game = add(blue);
      person(sql, "g", "Hal", "46");
      person(sql, "s", "Moe", "");
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, 'team', 'm', 1)",
        blue,
      );
      sql.exec(
        `INSERT INTO profiles (discord_id, person_id, roles) VALUES ('1', 'g', '["team","cap"]')`,
      );
      answer(sql, game, "g");
      const [hal, moe, other] = personFacts(sql, settings, NOW, [
        { personId: "g", teams: [blue] },
        { personId: "s", teams: [blue] },
        { personId: "s", teams: [red] },
      ]);
      expect(hal).toMatchObject({
        letters: { [blue]: "C" },
        next: { opponent: "Wolves", answer: "in", asked: true },
        stats: null,
      });
      expect(moe).toMatchObject({
        letters: {},
        next: { answer: null, asked: true },
      });
      expect(other?.next).toBeNull();
    }));
});

describe("what the team list adds", () => {
  it("gives a manager the record, only an administrator Hone+, and others nothing", () =>
    inServer(({ sql, blue, red, add }) => {
      const game = add(blue);
      sql.exec("UPDATE games SET result = 'W' WHERE id = ?", game);
      sql.exec(
        "INSERT INTO team_hone (team_id, plus_enabled, plus_granted) VALUES (?, 1, 1)",
        blue,
      );
      const ids = [blue, red];
      expect(
        teamFacts(sql, { manager: true, administrator: false }, ids),
      ).toEqual({
        records: { [blue]: "1–0–0" },
        honePlus: {},
        games: { [blue]: 1 },
      });
      expect(
        teamFacts(sql, { manager: true, administrator: true }, ids).honePlus,
      ).toEqual({ [blue]: true });
      expect(
        teamFacts(sql, { manager: false, administrator: false }, ids),
      ).toEqual({ records: {}, honePlus: {}, games: {} });
    }));
});

describe("what a delete takes with it", () => {
  const player = (...teams: string[]) => ({ teams });

  it("counts a team's games and the players it leaves without one", () => {
    const players = [player("blue"), player("blue", "red"), player("blue")];
    expect(teamDeleteWords("blue", 3, players)).toBe(
      "This deletes 3 games, with their results and attendance. 2 players are left without a team.",
    );
    expect(teamDeleteWords("red", 1, players)).toBe(
      "This deletes 1 game, with its results and attendance.",
    );
    expect(teamDeleteWords("gold", 0, players)).toBe("");
    // Not read, or not the reader's to see: no number is made up.
    expect(teamDeleteWords("blue", undefined, undefined)).toBe(
      "This deletes the team’s games.",
    );
  });

  it("counts the bookings a cancelled session or series loses", () => {
    const session = (
      id: string,
      startsAt: number,
      booked: number,
      seriesId?: string,
    ) => ({
      id,
      startsAt,
      seriesId,
      reservations: Array.from({ length: booked }, () => ({})),
    });
    const all = [
      session("past", 1, 4, "s"),
      session("one", 2, 2, "s"),
      session("two", 3, 1, "s"),
      session("other", 4, 5),
    ];
    const one = all[1] as (typeof all)[number];
    expect(bookingsLost(all, one, false)).toBe(2);
    expect(bookingsLost(all, one, true)).toBe(3);
    expect(bookingsLost(all, session("none", 9, 0), false)).toBe(0);
  });

  it("counts the games with nobody in net, and only from seats it was given", () => {
    const seats = (skaters: number | null, goalies: string[]) => ({
      seats: { skaters, goalies },
    });
    const games = [
      seats(9, []),
      seats(12, ["g"]),
      seats(null, []),
      seats(0, []),
    ];
    expect(games.filter(lacksGoalie)).toHaveLength(2);
    expect([seats(9, ["g"])].filter(lacksGoalie)).toHaveLength(0);
    expect([{}, { seats: null }].filter(lacksGoalie)).toHaveLength(0);
  });

  it("says a player's next game, what they answered and this season's lines", () => {
    const startsAt = Date.UTC(2026, 11, 18, 4) / 1000;
    const next = { startsAt, opponent: "Wolves", answer: null, asked: true };
    const stats = { games: 3, goals: 1, assists: 0 };
    expect(playerFacts({ next, stats }, ZONE)).toEqual([
      ["Next game", "Wolves, Thu Dec 17, 2026 · No reply"],
      ["Games this season", "3"],
      ["Goals", "1"],
      ["Assists", "0"],
    ]);
    expect(
      playerFacts({ next: { ...next, asked: false }, stats: null }, ZONE),
    ).toEqual([["Next game", "Wolves, Thu Dec 17, 2026 · Not asked"]]);
    // No game, no records, or a row read without them: nothing is made up.
    expect(playerFacts({ next: null, stats: null }, ZONE)).toEqual([]);
    expect(playerFacts({}, ZONE)).toEqual([]);
  });
});

describe("likely suspensions on This week", () => {
  it("lists each open warning for a manager, and none for a captain", () =>
    inServer(({ sql, blue, add }) => {
      const game = add(blue);
      person(sql, "max", "Max", "9");
      sql.exec(
        "INSERT INTO penalties (id, game_id, team_id, person_id, period, clock, infraction, class, source, entered_by, created_at) VALUES ('p1', ?, ?, 'max', '2', '10:00', 'Match penalty', 'match', 'ca', 'm', 1)",
        game,
        blue,
      );
      sql.exec(
        "INSERT INTO discipline_events (id, person_id, team_id, game_id, kind, local_date, ordinal, minimum, basis, warning) VALUES ('w1', 'max', ?, ?, 'major', '2026-12-05', 1, 2, ?, 'open')",
        blue,
        game,
        JSON.stringify({ penalties: ["p1"] }),
      );
      const read = (who: Who) => overviewGames(sql, who, NOW, ZONE).likely;
      expect(read(manager)).toEqual([
        {
          id: "w1",
          personId: "max",
          teamId: blue,
          name: "Max",
          offence: "Match penalty",
          date: "2026-12-05",
        },
      ]);
      expect(read(captainOf(blue))).toEqual([]);
    }));
});
