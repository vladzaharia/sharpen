import { runInDurableObject } from "cloudflare:test";
import { Temporal } from "@js-temporal/polyfill";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { textEmoji } from "../src/emojis";
import {
  type Answer,
  type Answerer,
  answer,
  requestReconfirm,
} from "../src/team/availability";
import {
  assignDuties,
  cantDoIt,
  DUTIES,
  DUTY_RETRY,
  type Duty,
  dutiesOf,
  dutiesOn,
  dutyNoticeId,
  dutyOptIns,
  dutyTurns,
  dutyVersion,
  gameDuties,
  mayHold,
  nextUp,
  saveDefaultDuties,
  saveDutiesOn,
  saveDutyOptIns,
  seasonOf,
  setDuty,
  settleDuties,
  takeDuty,
} from "../src/team/duties";
import { duties as dutiesRead } from "../src/team/gameday-bench";
import { deleteGame, removeTeamGames, type Who } from "../src/team/games";
import { joinPlayers } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { noticeReady, planNotices } from "../src/team/nudges";
import type { Rank } from "../src/team/ranks";
import { saveGameSettings } from "../src/team/settings";
import { runTeamSweeps, teamWake } from "../src/team/sweeps";
import { guildId, workshop } from "./helpers";
import { expectLogs } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ZONE = "America/Los_Angeles";
/** 2026-12-09 04:00 in Los Angeles. */
const NOW = Date.UTC(2026, 11, 9, 12) / 1000;
const at = (date: string, time: string) =>
  Temporal.ZonedDateTime.from(`${date}T${time}[${ZONE}]`).epochMilliseconds /
  1000;
const GAME = at("2026-12-12", "20:00");
const roles = ["100000000000000031"];
const people = ["cap", "ann", "bob", "cy", "dee"];
const accounts = new Map(
  people.map((id, n) => [id, `1000000000000009${n + 10}`]),
);
const ranks: Record<string, Rank> = { cap: "captain" };
const as = (personId: string): Answerer => ({
  personId,
  rank: () => ranks[personId] ?? "player",
  onTeam: () => true,
});
const manager: Who = {
  access: { manager: true },
  actorId: "m",
  rank: () => null,
} as Who;
const fails = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
};

type Ctx = { sql: SqlStorage; storage: DurableObjectStorage; core: Core };
/** Runs inside the server, in one transaction, as a request does. */
const inServer = <T>(run: (ctx: Ctx) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() =>
      run({
        sql: state.storage.sql,
        storage: state.storage,
        core: { storage: state.storage } as Core,
      }),
    ),
  );

const addGame = (
  sql: SqlStorage,
  id: string,
  startsAt: number,
  status = "scheduled",
) =>
  sql.exec(
    `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
     VALUES (?, 'blue', ?, ?, ?, '2026-12-12', '20:00', 'Wolves', 'manual', ?, 0, 0)`,
    id,
    startsAt,
    startsAt + 3600,
    ZONE,
    status,
  );
/** An In straight into the table, as an answer given before duties were on. */
const putIn = (sql: SqlStorage, gameId: string, personId: string) =>
  sql.exec(
    "INSERT INTO availability (game_id, person_id, status, source, set_by, first_set_at, set_at) VALUES (?, ?, 'in', 'web', ?, ?, ?)",
    gameId,
    personId,
    personId,
    NOW,
    NOW,
  );

/** Blue Team with five people by role, one game on the 12th, and beer on with ann, bob and cy opted in. */
const seed = (duties: Duty[] = ["beer"]) =>
  inServer(({ sql, storage }) => {
    storage.kv.put("guild-id", guildId);
    storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    sql.exec("INSERT INTO teams (id, name) VALUES ('blue', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('blue', ?, 'test', 0)",
      ...roles,
    );
    for (const id of people) {
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
        id,
        id,
        String(people.indexOf(id) + 1),
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        accounts.get(id),
        id,
        JSON.stringify(roles),
      );
    }
    addGame(sql, "g1", GAME);
    saveDutiesOn(sql, "blue", duties);
    for (const id of ["ann", "bob", "cy"])
      saveDutyOptIns(sql, id, "blue", ["beer"], NOW);
  });

const say = (
  sql: SqlStorage,
  personId: string,
  status: Answer,
  now = NOW,
  gameId = "g1",
) => answer(sql, as(personId), now, { gameId, status });
const holder = (sql: SqlStorage, gameId = "g1") =>
  gameDuties(sql, gameId).find((row) => row.duty === "beer")?.personId ?? null;
const count = (sql: SqlStorage, gameId: string) =>
  sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM game_duties WHERE game_id = ?",
      gameId,
    )
    .one().n;
const notices = (sql: SqlStorage) =>
  sql
    .exec<{ id: string }>(
      "SELECT id FROM notices WHERE id LIKE '%:duty:%' ORDER BY id",
    )
    .toArray()
    .map((row) => row.id);
const noticeFor = (version: number, person: string) =>
  dutyNoticeId("g1", "beer", version, accounts.get(person) as string);
/** A past game on which the person held beer. */
const turn = (
  sql: SqlStorage,
  id: string,
  startsAt: number,
  personId: string,
  status = "final",
  counted = 1,
) => {
  addGame(sql, id, startsAt, status);
  sql.exec(
    "INSERT INTO game_duties (game_id, duty, person_id, counted, set_by, set_at, version) VALUES (?, 'beer', ?, ?, 'rotation', 0, 1)",
    id,
    personId,
    counted,
  );
};

describe("duties", () => {
  it("keeps the six duties in order and a team's choices", async () => {
    await seed(["scorekeeper", "beer"]);
    await inServer(({ sql }) => {
      expect(DUTIES).toEqual([
        "beer",
        "pucks",
        "water",
        "snacks",
        "laundry",
        "scorekeeper",
      ]);
      expect(dutiesOn(sql, "blue")).toEqual(["beer", "scorekeeper"]);
      expect(fails(() => saveDutiesOn(sql, "blue", ["music" as Duty]))).toBe(
        "Choose a duty.",
      );
      saveDutiesOn(sql, "blue", []);
      expect(dutiesOn(sql, "blue")).toEqual([]);
      saveDutyOptIns(sql, "dee", "blue", ["water", "beer"], NOW);
      expect(dutyOptIns(sql, "dee")).toEqual([
        { teamId: "blue", duties: ["beer", "water"] },
      ]);
      saveDutyOptIns(sql, "dee", "blue", [], NOW);
      expect(dutyOptIns(sql, "dee")).toEqual([]);
      expect(
        fails(() => saveDutyOptIns(sql, "dee", "red", ["beer"], NOW)),
      ).toBe("That player is not on this team.");
    });
  });

  it("turning a duty off drops the unsent handover DMs of a game with a long id", async () => {
    await seed(["beer"]);
    await inServer(({ sql }) => {
      const long = `league:${"season-2143-division-5033-".repeat(3)}game_100%`;
      addGame(sql, long, GAME);
      for (const id of [
        `game:${long}:duty:beer:u`,
        `game:${long}:duty:pucks:u`,
      ])
        sql.exec(
          "INSERT INTO notices (id, user_id, message, next_attempt) VALUES (?, 'u', '{}', 1)",
          id,
        );
      saveDutiesOn(sql, "blue", [], NOW);
      expect(
        sql.exec<{ id: string }>("SELECT id FROM notices").toArray(),
      ).toEqual([{ id: `game:${long}:duty:pucks:u` }]);
    });
  });

  it("a team with every duty off stays off when the default has duties", async () => {
    await seed(["beer"]);
    await inServer(({ sql }) => {
      saveDefaultDuties(sql, ["pucks", "water"]);
      saveDutiesOn(sql, "blue", []);
      expect(dutiesOn(sql, "blue")).toEqual([]);
      expect(dutiesOn(sql, "*")).toEqual(["pucks", "water"]);
    });
  });

  it("a deleted team leaves no duty setting for a team made again under its id", async () => {
    await seed(["beer"]);
    await inServer(({ sql }) => {
      saveDefaultDuties(sql, ["pucks"]);
      saveDutiesOn(sql, "blue", []);
      sql.exec("UPDATE games SET status = 'final' WHERE team_id = 'blue'");
      removeTeamGames(sql, "blue");
      sql.exec("DELETE FROM teams WHERE id = 'blue'");
      sql.exec("INSERT INTO teams (id, name) VALUES ('blue', 'Blue Team')");
      expect(dutiesOn(sql, "blue")).toEqual(["pucks"]);
      expect(
        sql.exec("SELECT 1 FROM duty_optins WHERE team_id = 'blue'").toArray(),
      ).toEqual([]);
    });
  });

  it("removing a team's last duty leaves it with none", async () => {
    await seed(["beer"]);
    await inServer(({ sql }) => {
      saveDefaultDuties(sql, ["pucks", "water"]);
      saveDutiesOn(sql, "blue", ["beer"]);
      saveDefaultDuties(sql, ["pucks", "water", "beer"]);
      saveDefaultDuties(sql, ["pucks", "water"]);
      expect(dutiesOn(sql, "blue")).toEqual([]);
    });
  });

  it("a team with no setting of its own follows the default", async () => {
    await seed(["beer"]);
    await inServer(({ sql }) => {
      sql.exec("DELETE FROM team_duties");
      sql.exec("DELETE FROM team_duty_own");
      saveDefaultDuties(sql, ["pucks"]);
      expect(dutiesOn(sql, "blue")).toEqual(["pucks"]);
      saveDefaultDuties(sql, ["pucks", "water"]);
      expect(dutiesOn(sql, "blue")).toEqual(["pucks", "water"]);
    });
  });

  it("rotation skips Out and waitlisted", async () => {
    await seed();
    await inServer(({ sql }) => {
      // bob and cy have held beer before, ann has not: ann is first, but she is Out.
      turn(sql, "h1", at("2026-11-01", "20:00"), "bob");
      turn(sql, "h2", at("2026-11-08", "20:00"), "cy");
      saveGameSettings(sql, "blue", { max_skaters: 1 });
      say(sql, "ann", "out");
      say(sql, "cy", "in");
      // cy is playing, bob waits for the one spot: cy is the only one who can hold it.
      say(sql, "bob", "in");
      expect(holder(sql)).toBe("cy");
      expect(
        sql
          .exec("SELECT wait_seq FROM availability WHERE person_id = 'bob'")
          .one().wait_seq,
      ).not.toBeNull();
      // cy leaves: bob moves up and takes it, ann is still Out.
      say(sql, "cy", "out", NOW + 60);
      expect(holder(sql)).toBe("bob");
      // ann comes back In and waits behind bob; she is not offered it while she waits.
      say(sql, "ann", "in", NOW + 120);
      expect(holder(sql)).toBe("bob");
      say(sql, "bob", "out", NOW + 180);
      expect(holder(sql)).toBe("ann");
    });
  });

  it("fewest turns first, then the oldest, then the name; cancelled games and passed turns do not count", async () => {
    await seed();
    await inServer(({ sql }) => {
      turn(sql, "h1", at("2026-11-01", "20:00"), "ann");
      turn(sql, "h2", at("2026-11-08", "20:00"), "ann");
      turn(sql, "h3", at("2026-11-15", "20:00"), "bob");
      turn(sql, "h4", at("2026-11-22", "20:00"), "cy");
      // Not counted: a cancelled game, a turn that was passed.
      turn(sql, "h5", at("2026-11-29", "20:00"), "bob", "cancelled");
      turn(sql, "h6", at("2026-12-01", "20:00"), "bob", "final", 0);
      for (const id of ["ann", "bob", "cy"]) putIn(sql, "g1", id);
      assignDuties(sql, "g1", NOW);
      expect(holder(sql)).toBe("bob");
      cantDoIt(sql, "bob", "g1", "beer", NOW + 60);
      expect(holder(sql)).toBe("cy");
    });
  });

  /** The turns a person has had this season, as the duties page shows them. */
  const shown = (sql: SqlStorage, gameId = "g1") =>
    dutiesRead(
      sql,
      { discordId: "m", rank: () => null, manager: true, personId: "" },
      { team: "blue", game: gameId },
      NOW,
    );
  const inSeason = (sql: SqlStorage, id: string, season: string) =>
    sql.exec(
      "UPDATE games SET provider = 'x', league_ref = 'l', season_ref = ?, game_ref = id WHERE id = ?",
      season,
      id,
    );

  it("shows each player's turns this season, without passed turns, called off games and the season before", async () => {
    await seed();
    await inServer(({ sql }) => {
      turn(sql, "s1", GAME - 200 * 86400, "ann");
      turn(sql, "s2", GAME - 20 * 86400, "ann");
      turn(sql, "s3", GAME - 15 * 86400, "bob");
      // Added by hand within the season.
      turn(sql, "s4", GAME - 10 * 86400, "bob");
      turn(sql, "s5", GAME - 9 * 86400, "cy", "final", 0);
      turn(sql, "s6", GAME - 8 * 86400, "cy", "cancelled");
      inSeason(sql, "s1", "old");
      for (const id of ["s2", "s3", "g1"]) inSeason(sql, id, "new");
      // Put away once played: still a turn, so the season still lists it.
      sql.exec("UPDATE games SET archived_at = ? WHERE id = 's2'", GAME);
      const { turns, season } = shown(sql);
      expect(
        turns
          .map(({ personId, turns, last }) => [personId, turns, last])
          .sort(),
      ).toEqual([
        ["ann", 1, GAME - 20 * 86400],
        ["bob", 2, GAME - 10 * 86400],
        ["cap", 0, null],
        ["cy", 0, null],
        ["dee", 0, null],
      ]);
      expect(season.map(({ id }) => id)).toEqual([
        "g1",
        "s5",
        "s4",
        "s3",
        "s2",
      ]);
      expect(season[2]?.held).toEqual({
        beer: { personId: "bob", name: "bob", number: "3" },
      });
      // A game of the old season is asked for: its own turns.
      expect(seasonOf(sql, "s1")).toEqual({
        from: GAME - 200 * 86400,
        until: GAME - 20 * 86400,
      });
      // The rotation counts every season, by the same rule.
      expect(
        Object.fromEntries(
          [...dutyTurns(sql, "blue", { duty: "beer" })].map(([id, row]) => [
            id,
            row.turns,
          ]),
        ),
      ).toEqual({ ann: 2, bob: 2 });
    });
  });

  it("the open duty names the person the rotation would choose", async () => {
    await seed();
    await inServer(({ sql }) => {
      turn(sql, "s2", GAME - 20 * 86400, "ann");
      turn(sql, "s3", GAME - 15 * 86400, "bob");
      for (const id of ["ann", "bob", "cap", "dee"]) putIn(sql, "g1", id);
      const next = nextUp(sql, "g1", "beer");
      expect(shown(sql).duties[0]).toMatchObject({ holder: null, next });
      assignDuties(sql, "g1", NOW);
      expect([next, holder(sql)]).toEqual(["ann", "ann"]);
      expect(shown(sql).duties[0]?.next).toBeNull();
      // Nobody offers: anybody who is in, first those who hold nothing.
      sql.exec("DELETE FROM duty_optins");
      saveDutiesOn(sql, "blue", ["beer", "pucks"]);
      expect(nextUp(sql, "g1", "pucks")).toBe("bob");
    });
  });

  it("a merged account brings its turns and a removed player leaves the list", async () => {
    await seed();
    await inServer(({ sql }) => {
      turn(sql, "s2", GAME - 20 * 86400, "ann");
      turn(sql, "s3", GAME - 15 * 86400, "bob");
      sql.exec("DELETE FROM profiles WHERE person_id = 'bob'");
      joinPlayers(sql, "ann", "bob", "m", NOW);
      sql.exec("DELETE FROM profiles WHERE person_id = 'cy'");
      const { turns, season } = shown(sql);
      expect(turns.find(({ personId }) => personId === "ann")?.turns).toBe(2);
      expect(turns.map(({ personId }) => personId)).not.toContain("bob");
      expect(turns.map(({ personId }) => personId)).not.toContain("cy");
      expect(season.find(({ id }) => id === "s3")?.held.beer?.name).toBe("ann");
    });
  });

  it("a turn on an archived game that was never played does not count", async () => {
    await seed();
    await inServer(({ sql }) => {
      turn(sql, "h1", at("2026-11-01", "20:00"), "bob");
      turn(sql, "h2", at("2026-11-08", "20:00"), "cy");
      turn(sql, "h3", at("2026-11-15", "20:00"), "ann", "scheduled");
      turn(sql, "h4", at("2026-11-22", "20:00"), "ann", "scheduled");
      sql.exec("UPDATE games SET archived_at = 1 WHERE id IN ('h3', 'h4')");
      // An archived game that was played still counts.
      turn(sql, "h5", at("2026-11-29", "20:00"), "bob");
      sql.exec("UPDATE games SET archived_at = 1 WHERE id = 'h5'");
      for (const id of ["ann", "bob", "cy"]) putIn(sql, "g1", id);
      assignDuties(sql, "g1", NOW);
      expect(holder(sql)).toBe("ann");
    });
  });

  it("Can't do it keeps the passer's place", async () => {
    await seed();
    await inServer(({ sql }) => {
      for (const id of ["ann", "bob", "cy"]) say(sql, id, "in");
      // Ties on turns go to the name.
      expect(holder(sql)).toBe("ann");
      expect(dutiesOf(sql, "g1", "ann")).toEqual(["beer"]);
      cantDoIt(sql, "ann", "g1", "beer", NOW + 60);
      expect(holder(sql)).toBe("bob");
      expect(dutiesOf(sql, "g1", "ann")).toEqual([]);
      // The game is played: only bob's turn counts, so ann is first again for the next game.
      sql.exec("UPDATE games SET status = 'final' WHERE id = 'g1'");
      addGame(sql, "g2", at("2026-12-13", "20:00"));
      for (const id of ["ann", "bob", "cy"]) say(sql, id, "in", NOW + 90, "g2");
      expect(holder(sql, "g2")).toBe("ann");
      // With nobody else to take it the duty stays open, and the passers are not given it back.
      cantDoIt(sql, "ann", "g2", "beer", NOW + 100);
      // bob took the g1 turn, so cy is next, then bob.
      expect(holder(sql, "g2")).toBe("cy");
      cantDoIt(sql, "cy", "g2", "beer", NOW + 110);
      expect(holder(sql, "g2")).toBe("bob");
      cantDoIt(sql, "bob", "g2", "beer", NOW + 120);
      expect(holder(sql, "g2")).toBeNull();
      assignDuties(sql, "g2", NOW + 130);
      expect(holder(sql, "g2")).toBeNull();
    });
  });

  it("duplicate Can't do it passes once", async () => {
    await seed();
    await inServer(({ sql }) => {
      for (const id of ["ann", "bob", "cy"]) say(sql, id, "in");
      cantDoIt(sql, "ann", "g1", "beer", NOW + 60);
      const before = notices(sql);
      cantDoIt(sql, "ann", "g1", "beer", NOW + 61);
      cantDoIt(sql, "ann", "g1", "beer", NOW + 62);
      expect(holder(sql)).toBe("bob");
      expect(notices(sql)).toEqual(before);
      expect(before).toEqual([noticeFor(1, "ann"), noticeFor(2, "bob")]);
      // Someone who does not hold it cannot pass it.
      cantDoIt(sql, "cy", "g1", "beer", NOW + 63);
      expect(holder(sql)).toBe("bob");
    });
  });

  it("a player who is in takes an open duty once, and the first of two keeps it", async () => {
    await seed();
    await inServer(({ sql }) => {
      for (const id of ["ann", "bob", "cy"])
        saveDutyOptIns(sql, id, "blue", [], NOW);
      saveGameSettings(sql, "blue", { max_skaters: 2 });
      for (const id of ["ann", "bob", "cy"]) say(sql, id, "in");
      say(sql, "dee", "out");
      const take = (who: string, duty: Duty = "beer", now = NOW) =>
        fails(() =>
          takeDuty(sql, as(who), "g1", duty, dutyVersion(sql, "g1", duty), now),
        );
      const shown = dutyVersion(sql, "g1", "beer");
      // cy waits for a spot, dee is Out.
      for (const who of ["cy", "dee"])
        expect(take(who)).toBe("Only a player who is in can hold a duty.");
      expect(
        fails(() =>
          takeDuty(
            sql,
            { ...as("ann"), onTeam: () => false },
            "g1",
            "beer",
            shown,
            NOW,
          ),
        ),
      ).toBe("Only this team’s players can take its duties.");
      expect(take("ann", "pucks")).toBe("That duty is not on for this team.");
      expect(take("ann", "beer", GAME)).toBe("This game has started.");
      expect(
        fails(() => takeDuty(sql, as("ann"), "g1", "beer", shown + 1, NOW)),
      ).toBe("This duty changed. Look again.");
      expect(holder(sql)).toBeNull();
      expect(take("ann")).toBe("");
      // The same press again, with what was shown before it.
      takeDuty(sql, as("ann"), "g1", "beer", shown, NOW);
      expect(take("bob")).toBe("ann already has beer.");
      expect(holder(sql)).toBe("ann");
      expect(notices(sql)).toEqual([noticeFor(shown + 1, "ann")]);
      sql.exec("UPDATE game_duties SET person_id = NULL, skipped = 1");
      expect(take("bob")).toBe("Nobody brings beer to this game.");
    });
  });

  it("the duty rotates across games open at the same time", async () => {
    await seed();
    await inServer(({ sql }) => {
      addGame(sql, "g2", at("2026-12-13", "20:00"));
      for (const id of ["ann", "bob", "cy"]) {
        putIn(sql, "g1", id);
        putIn(sql, "g2", id);
      }
      settleDuties(sql, NOW);
      expect(holder(sql, "g1")).toBe("ann");
      expect(holder(sql, "g2")).toBe("bob");
    });
  });

  it("a handover DM is sent only while it is the current holder's", async () => {
    await seed();
    await inServer(({ sql, core }) => {
      for (const id of ["ann", "bob", "cy"]) say(sql, id, "in");
      cantDoIt(sql, "ann", "g1", "beer", NOW + 60);
      const [stale, current] = [noticeFor(1, "ann"), noticeFor(2, "bob")];
      expect(noticeReady(core, stale, NOW * 1000)).toBe("drop");
      expect(noticeReady(core, current, NOW * 1000)).not.toBe("drop");
      // The queued placeholder carries no text; the check fills the DM in before it is sent.
      expect(
        sql.exec("SELECT message FROM notices WHERE id = ?", current).one()
          .message,
      ).toContain("beer is on you");
      expect(
        sql.exec("SELECT message FROM notices WHERE id = ?", current).one()
          .message,
      ).not.toContain(textEmoji("game"));
    });
  });

  it("a handover DM is dropped for a blocked account", async () => {
    await seed();
    await inServer(({ sql, core }) => {
      for (const id of ["ann", "bob", "cy"]) say(sql, id, "in");
      sql.exec(
        "INSERT INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, NULL, 1, 1)",
        accounts.get("ann"),
      );
      expect(noticeReady(core, noticeFor(1, "ann"), NOW * 1000)).toBe("drop");
    });
  });

  it("a duty handed over at 2 AM is released at once", async () => {
    await seed();
    const night = at("2026-12-10", "02:00");
    await inServer(({ sql, core }) => {
      for (const id of ["ann", "bob", "cy"]) putIn(sql, "g1", id);
      settleDuties(sql, night);
      const id = noticeFor(1, "ann");
      expect(notices(sql)).toEqual([id]);
      planNotices(core, night);
      expect(
        sql.exec("SELECT next_attempt FROM notices WHERE id = ?", id).one()
          .next_attempt,
      ).toBe(night * 1000);
    });
  });

  it("assigning a later game before an earlier one gives two different people", async () => {
    await seed();
    await inServer(({ sql }) => {
      addGame(sql, "g2", at("2026-12-13", "20:00"));
      for (const id of ["ann", "bob", "cy"]) {
        putIn(sql, "g1", id);
        putIn(sql, "g2", id);
      }
      assignDuties(sql, "g2", NOW);
      assignDuties(sql, "g1", NOW);
      expect(holder(sql, "g2")).toBe("ann");
      expect(holder(sql, "g1")).toBe("bob");
    });
  });

  it("a played game left scheduled still counts a turn", async () => {
    await seed();
    await inServer(({ sql }) => {
      turn(sql, "played", at("2026-12-05", "20:00"), "ann", "scheduled");
      for (const id of ["ann", "bob", "cy"]) putIn(sql, "g1", id);
      assignDuties(sql, "g1", NOW);
      expect(holder(sql)).toBe("bob");
    });
  });

  it("a holder whose game date changed keeps the duty untouched", async () => {
    await seed();
    await inServer(({ sql }) => {
      for (const id of ["ann", "bob", "cy"]) say(sql, id, "in");
      expect(holder(sql)).toBe("ann");
      requestReconfirm(sql, "g1");
      settleDuties(sql, NOW + 60);
      assignDuties(sql, "g1", NOW + 61);
      expect(holder(sql)).toBe("ann");
      expect(notices(sql)).toEqual([noticeFor(1, "ann")]);
      expect(
        sql.exec("SELECT set_by FROM game_duties WHERE game_id = 'g1'").one()
          .set_by,
      ).toBe("rotation");
    });
  });

  it("the only opted-in player keeps the duty through a date change and gets it back after Out then In", async () => {
    await seed();
    await inServer(({ sql }) => {
      for (const id of ["bob", "cy"]) saveDutyOptIns(sql, id, "blue", [], NOW);
      say(sql, "ann", "in");
      expect(holder(sql)).toBe("ann");
      requestReconfirm(sql, "g1");
      settleDuties(sql, NOW + 60);
      expect(holder(sql)).toBe("ann");
      expect(notices(sql)).toEqual([noticeFor(1, "ann")]);
      say(sql, "ann", "in", NOW + 70);
      expect(holder(sql)).toBe("ann");
      say(sql, "ann", "out", NOW + 80);
      expect(holder(sql)).toBeNull();
      say(sql, "ann", "in", NOW + 90);
      expect(holder(sql)).toBe("ann");
      // Can't do it stays respected for the game.
      cantDoIt(sql, "ann", "g1", "beer", NOW + 100);
      assignDuties(sql, "g1", NOW + 110);
      expect(holder(sql)).toBeNull();
    });
  });

  it("an Out then In mis-tap does not move the duty back and forth", async () => {
    await seed();
    await inServer(({ sql }) => {
      for (const id of ["ann", "bob", "cy"]) say(sql, id, "in");
      say(sql, "ann", "out", NOW + 60);
      expect(holder(sql)).toBe("bob");
      say(sql, "ann", "in", NOW + 70);
      expect(holder(sql)).toBe("bob");
    });
  });

  it("answering on a team with no duties does no duty work, and a duties failure never fails an answer", async () => {
    expectLogs("answer_duties_failed");
    await seed([]);
    await inServer(({ sql }) => {
      sql.exec("UPDATE games SET time_zone = 'Not/AZone' WHERE id = 'g1'");
      expect(fails(() => say(sql, "ann", "in"))).toBe("");
      expect(count(sql, "g1")).toBe(0);
      saveDutiesOn(sql, "blue", ["beer"]);
      expect(fails(() => say(sql, "bob", "in", NOW + 1))).toBe("");
      expect(
        sql
          .exec("SELECT status FROM availability WHERE person_id = 'bob'")
          .one().status,
      ).toBe("in");
      expect(count(sql, "g1")).toBe(0);
    });
  });

  it("duty work that fails partway leaves no duty rows and the answer stands", async () => {
    expectLogs("answer_duties_failed");
    await seed(["beer", "pucks"]);
    await inServer(({ sql }) => {
      sql.exec(
        "CREATE TRIGGER boom BEFORE INSERT ON game_duties WHEN NEW.duty = 'pucks' BEGIN SELECT RAISE(ABORT, 'boom'); END",
      );
      expect(fails(() => say(sql, "ann", "in"))).toBe("");
      expect(count(sql, "g1")).toBe(0);
      expect(
        sql
          .exec("SELECT status FROM availability WHERE person_id = 'ann'")
          .one().status,
      ).toBe("in");
    });
  });

  it("a game that fails in duties is logged, the others get theirs, and the alarm does not spin", async () => {
    expectLogs("team_duties_failed");
    await seed();
    await inServer(({ sql, storage }) => {
      addGame(sql, "bad", at("2026-12-11", "20:00"));
      for (const id of ["ann", "bob", "cy"]) {
        putIn(sql, "g1", id);
        putIn(sql, "bad", id);
      }
      // Still in the window with no rows: due again after the pause, never in the past.
      expect(teamWake(sql, NOW + 60)).toBe(NOW + 60 + DUTY_RETRY);
      sql.exec("UPDATE games SET time_zone = 'Not/AZone' WHERE id = 'bad'");
      runTeamSweeps({ storage }, NOW + 60);
      expect(holder(sql)).toBe("ann");
      expect(count(sql, "bad")).toBe(0);
    });
  });

  it("restart mid-sweep assigns once", async () => {
    await seed();
    await inServer(({ sql }) => {
      // The answers came before the duty was on, so nothing is assigned yet.
      for (const id of ["ann", "bob", "cy"]) putIn(sql, "g1", id);
    });
    // A sweep that fails after its writes leaves nothing behind.
    await expect(
      inServer(({ sql, storage }) => {
        runTeamSweeps({ storage }, NOW + 60);
        expect(holder(sql)).toBe("ann");
        throw new Error("after the write");
      }),
    ).rejects.toThrow("after the write");
    await inServer(({ sql, storage }) => {
      expect(holder(sql)).toBeNull();
      expect(notices(sql)).toEqual([]);
      runTeamSweeps({ storage }, NOW + 70);
    });
    await inServer(({ sql, storage }) => {
      runTeamSweeps({ storage }, NOW + 80);
      runTeamSweeps({ storage }, NOW + 90);
      expect(holder(sql)).toBe("ann");
      expect(notices(sql)).toEqual([noticeFor(1, "ann")]);
      expect(
        sql.exec("SELECT version FROM game_duties WHERE game_id = 'g1'").one()
          .version,
      ).toBe(1);
    });
  });

  it("the sweep wakes for the moment a game enters the assignment window, once", async () => {
    await seed();
    const far = at("2026-12-16", "20:00");
    // The game opens at midnight Los Angeles, 7 days before its own date.
    const opens = at("2026-12-09", "00:00");
    await inServer(({ sql, storage }) => {
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 'g1'");
      addGame(sql, "far", far);
      for (const id of ["ann", "bob", "cy"]) putIn(sql, "far", id);
      const before = at("2026-12-08", "12:00");
      expect(teamWake(sql, before)).toBe(opens);
      runTeamSweeps({ storage }, opens - 1);
      expect(count(sql, "far")).toBe(0);
      runTeamSweeps({ storage }, opens);
      expect(holder(sql, "far")).toBe("ann");
      // Assigned: no wake, not even a past one.
      expect(teamWake(sql, opens + 1)).toBeNull();
    });
  });

  it("a game nobody can take stops waking the sweep once it has been tried", async () => {
    await seed();
    await inServer(({ sql, storage }) => {
      for (const id of ["ann", "bob", "cy"])
        saveDutyOptIns(sql, id, "blue", [], NOW);
      const now = at("2026-12-10", "12:00");
      expect(teamWake(sql, now)).toBe(now + DUTY_RETRY);
      runTeamSweeps({ storage }, now);
      expect(holder(sql)).toBeNull();
      expect(teamWake(sql, now)).toBeNull();
      // A game already started never wakes it.
      addGame(sql, "past", at("2026-12-01", "20:00"));
      expect(teamWake(sql, now)).toBeNull();
    });
  });

  it("midnight LA boundary at 7 days", async () => {
    await seed();
    await inServer(({ sql }) => {
      // Today is 2026-12-09 in Los Angeles: the 16th at 23:59 is in range, the 17th at midnight is not.
      addGame(sql, "in7", at("2026-12-16", "23:59"));
      addGame(sql, "out8", at("2026-12-17", "00:00"));
      for (const game of ["in7", "out8"])
        for (const id of ["ann", "bob", "cy"]) putIn(sql, game, id);
      settleDuties(sql, at("2026-12-09", "23:59"));
      expect(holder(sql, "in7")).toBe("ann");
      expect(count(sql, "out8")).toBe(0);
      // One minute later it is the 10th, and the 17th is in range.
      settleDuties(sql, at("2026-12-10", "00:00"));
      // ann already holds the earlier open game, so the turn goes on to bob.
      expect(holder(sql, "out8")).toBe("bob");
    });
  });

  it("Captains set a duty by hand; others cannot", async () => {
    await seed();
    await inServer(({ sql }) => {
      for (const id of ["ann", "bob", "cy"]) say(sql, id, "in");
      expect(
        fails(() => setDuty(sql, as("ann"), "g1", "beer", "bob", NOW + 60)),
      ).toBe("Captains and Alternates only");
      setDuty(sql, as("cap"), "g1", "beer", "cy", NOW + 60);
      expect(holder(sql)).toBe("cy");
      expect(
        fails(() => setDuty(sql, as("cap"), "g1", "beer", "dee", NOW + 61)),
      ).toBe("Only a player who is in can hold a duty.");
      expect(
        fails(() => setDuty(sql, as("cap"), "g1", "pucks", "bob", NOW + 61)),
      ).toBe("That duty is not on for this team.");
      const before = notices(sql);
      setDuty(sql, as("cap"), "g1", "beer", "cy", NOW + 62);
      expect(notices(sql)).toEqual(before);
      // A duty a Captain left open stays open.
      setDuty(sql, as("cap"), "g1", "beer", null, NOW + 70);
      assignDuties(sql, "g1", NOW + 80);
      expect(holder(sql)).toBeNull();
      expect(
        fails(() => setDuty(sql, as("cap"), "g1", "beer", "bob", GAME)),
      ).toBe("This game has started.");
    });
  });

  it("while nobody is in, a Captain gives a duty to anyone who has not answered", async () => {
    await seed();
    await inServer(({ sql }) => {
      say(sql, "bob", "out");
      expect(mayHold(sql, "g1").has("cy")).toBe(true);
      expect(mayHold(sql, "g1").has("bob")).toBe(false);
      expect(
        fails(() => setDuty(sql, as("cap"), "g1", "beer", "bob", NOW + 1)),
      ).toBe("Only a player who is in can hold a duty.");
      setDuty(sql, as("cap"), "g1", "beer", "cy", NOW + 2);
      // The sweep leaves it with him until he answers, also once others are in.
      assignDuties(sql, "g1", NOW + 3);
      expect(holder(sql)).toBe("cy");
      say(sql, "ann", "in", NOW + 4);
      expect(holder(sql)).toBe("cy");
      expect([...mayHold(sql, "g1")]).toEqual(["ann"]);
      // Out passes it on to somebody who is in.
      say(sql, "cy", "out", NOW + 5);
      expect(holder(sql)).toBe("ann");
    });
  });

  it("setting a duty to its holder changes nothing", async () => {
    await seed();
    await inServer(({ sql }) => {
      for (const id of ["ann", "bob", "cy"]) say(sql, id, "in");
      expect(holder(sql)).toBe("ann");
      const before = notices(sql);
      setDuty(sql, as("cap"), "g1", "beer", "ann", NOW + 60);
      expect(holder(sql)).toBe("ann");
      expect(notices(sql)).toEqual(before);
      expect(before).toEqual([noticeFor(1, "ann")]);
      expect(
        sql.exec("SELECT version FROM game_duties WHERE game_id = 'g1'").one()
          .version,
      ).toBe(1);
    });
  });

  it("turning a duty off removes its holders and unsent DMs for games not started", async () => {
    await seed(["beer", "pucks"]);
    await inServer(({ sql }) => {
      addGame(sql, "g2", at("2026-12-13", "20:00"));
      turn(sql, "done", at("2026-12-01", "20:00"), "bob");
      turn(sql, "live", at("2026-12-08", "20:00"), "cy", "scheduled");
      for (const id of ["ann", "bob", "cy"]) {
        putIn(sql, "g1", id);
        putIn(sql, "g2", id);
      }
      saveDutyOptIns(sql, "ann", "blue", ["beer", "pucks"], NOW);
      settleDuties(sql, NOW);
      expect(count(sql, "g1")).toBe(2);
      expect(notices(sql)).toHaveLength(4);
      saveDutiesOn(sql, "blue", ["pucks"], NOW + 60);
      const beer = (gameId: string) =>
        sql
          .exec(
            "SELECT COUNT(*) AS n FROM game_duties WHERE game_id = ? AND duty = 'beer'",
            gameId,
          )
          .one().n;
      expect([beer("g1"), beer("g2"), beer("done"), beer("live")]).toEqual([
        0, 0, 1, 1,
      ]);
      expect(count(sql, "g1")).toBe(1);
      expect(notices(sql).every((id) => id.includes(":pucks:"))).toBe(true);
      expect(notices(sql)).toHaveLength(2);
    });
  });

  it("deleting a game takes its duties with it", async () => {
    await seed();
    await inServer(({ sql }) => {
      for (const id of ["ann", "bob", "cy"]) say(sql, id, "in");
      expect(count(sql, "g1")).toBe(1);
      deleteGame(sql, manager, "g1");
      expect(count(sql, "g1")).toBe(0);
      expect(notices(sql)).toEqual([]);
    });
  });
});
