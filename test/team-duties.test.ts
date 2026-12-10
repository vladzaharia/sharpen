import { runInDurableObject } from "cloudflare:test";
import { Temporal } from "@js-temporal/polyfill";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { type Answer, type Answerer, answer } from "../src/team/availability";
import {
  assignDuties,
  cantDoIt,
  DUTIES,
  type Duty,
  dutiesOn,
  dutyNoticeId,
  dutyOf,
  dutyOptIns,
  gameDuties,
  saveDutiesOn,
  saveDutyOptIns,
  setDuty,
  settleDuties,
} from "../src/team/duties";
import { deleteGame, type Who } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { noticeReady } from "../src/team/nudges";
import type { Rank } from "../src/team/ranks";
import { saveGameSettings } from "../src/team/settings";
import { guildId, workshop } from "./helpers";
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

  it("fewest turns first, then the oldest, then the name; only final counted turns count", async () => {
    await seed();
    await inServer(({ sql }) => {
      turn(sql, "h1", at("2026-11-01", "20:00"), "ann");
      turn(sql, "h2", at("2026-11-08", "20:00"), "ann");
      turn(sql, "h3", at("2026-11-15", "20:00"), "bob");
      turn(sql, "h4", at("2026-11-22", "20:00"), "cy");
      // Not counted: a game not final, a turn that was passed.
      turn(sql, "h5", at("2026-11-29", "20:00"), "bob", "scheduled");
      turn(sql, "h6", at("2026-12-01", "20:00"), "bob", "final", 0);
      for (const id of ["ann", "bob", "cy"]) putIn(sql, "g1", id);
      assignDuties(sql, "g1", NOW);
      expect(holder(sql)).toBe("bob");
      cantDoIt(sql, "bob", "g1", "beer", NOW + 60);
      expect(holder(sql)).toBe("cy");
    });
  });

  it("Can't do it keeps the passer's place", async () => {
    await seed();
    await inServer(({ sql }) => {
      for (const id of ["ann", "bob", "cy"]) say(sql, id, "in");
      // Ties on turns go to the name.
      expect(holder(sql)).toBe("ann");
      expect(dutyOf(sql, "g1", "ann")).toBe("beer");
      cantDoIt(sql, "ann", "g1", "beer", NOW + 60);
      expect(holder(sql)).toBe("bob");
      expect(dutyOf(sql, "g1", "ann")).toBeNull();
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
      ).toContain("duty is yours");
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
      inServer(({ sql }) => {
        settleDuties(sql, NOW + 60);
        expect(holder(sql)).toBe("ann");
        throw new Error("after the write");
      }),
    ).rejects.toThrow("after the write");
    await inServer(({ sql }) => {
      expect(holder(sql)).toBeNull();
      expect(notices(sql)).toEqual([]);
      settleDuties(sql, NOW + 70);
    });
    await inServer(({ sql }) => {
      settleDuties(sql, NOW + 80);
      settleDuties(sql, NOW + 90);
      expect(holder(sql)).toBe("ann");
      expect(notices(sql)).toEqual([noticeFor(1, "ann")]);
      expect(
        sql.exec("SELECT version FROM game_duties WHERE game_id = 'g1'").one()
          .version,
      ).toBe(1);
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
