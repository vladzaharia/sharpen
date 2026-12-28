import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { keepAway } from "../src/people/removed";
import { lookAt } from "../src/person-removal/look";
import { removePerson } from "../src/person-removal/store";
import { forgetFilm } from "../src/team/coaching/forget";
import {
  saySweater,
  sweaterAsk,
  sweatersOf,
} from "../src/team/coaching/sweater-asks";
import { runGameMerged } from "../src/team/league/game-merged";
import { applyMergeAction } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { admin, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const start = Date.UTC(2030, 0, 16, 0, 20) / 1000;
const now = start - 3600;
const date = "2030-01-15";
const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, ctx) =>
    ctx.storage.transactionSync(() => fn(ctx.storage.sql, ctx)),
  );

const white = 1;
const navy = 10;
const worn = (number: number, color = white) =>
  ({ answer: "worn", number, color }) as const;

function game(sql: SqlStorage, id: string, at = start, kind = "scrimmage") {
  sql.exec(
    `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,kind,jersey,source,status,created_at,updated_at)
      VALUES(?,'t',?,?,'America/Los_Angeles',?,'16:20','',?,'dark','manual','scheduled',0,0)`,
    id,
    at,
    at + 3600,
    new Date((at - 8 * 3600) * 1000).toISOString().slice(0, 10),
    kind,
  );
}

function answers(sql: SqlStorage, person: string, status = "in", id = "night") {
  sql.exec(
    `INSERT OR REPLACE INTO availability(game_id,person_id,status,source,set_by,set_at,first_set_at)
      VALUES(?,?,?,'dm',?,0,0)`,
    id,
    person,
    status,
    person,
  );
}

beforeEach(() =>
  db((sql) => {
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    sql.exec(
      "UPDATE teams SET jerseys=? WHERE id='t'",
      JSON.stringify({
        jerseyColors: {
          home: { primary: "#ececee", secondary: "#ce0e2d" },
          away: { primary: "#001f5b", secondary: "#ffffff" },
        },
        loginJersey: "app",
      }),
    );
    game(sql, "night");
    answers(sql, "t-a");
    answers(sql, "t-b");
  }),
);

const ask = (sql: SqlStorage, person = "t-a", at = now) =>
  sweaterAsk(sql, "night", person, at);

it("asks who is In before a scrimmage, tonight's color first", () =>
  db((sql) => {
    // Known by 7, and the game says dark.
    expect(ask(sql)).toEqual({
      offer: { number: 7, color: navy },
      colors: [navy, white],
      tonight: navy,
    });
    sql.exec("UPDATE games SET jersey='light'");
    expect(ask(sql)?.colors).toEqual([white, navy]);
    sql.exec("UPDATE games SET jersey=NULL");
    expect(ask(sql)).toEqual({ colors: [white, navy] });
  }));

it.each([
  ["a practice", "UPDATE games SET kind='practice'"],
  ["a league game", "UPDATE games SET kind='game'"],
  ["a game called off", "UPDATE games SET status='cancelled'"],
  ["Hone+ off", "UPDATE team_hone SET plus_enabled=0"],
  ["no film for the team", "UPDATE team_hone SET film_auto=0"],
  ["no team colors", "UPDATE teams SET jerseys=NULL"],
  ["out", "UPDATE availability SET status='out'"],
  ["maybe", "UPDATE availability SET status='maybe'"],
  ["left out", "INSERT INTO lineup_excluded(person_id,at) VALUES('t-a',0)"],
  [
    "in goal in the lineup",
    `INSERT INTO rosters(game_id,state,published_slots,updated_at) VALUES('night','published','[{"slot":"G","personId":"t-a","rankUsed":1}]',1)`,
  ],
])("asks nothing: %s", (_, change) =>
  db((sql) => {
    sql.exec(change);
    expect(ask(sql)).toBeUndefined();
  }),
);

it("asks nothing once the game has started, and saves nothing", () =>
  db((sql) => {
    saySweater(sql, "night", "t-a", worn(17), now);
    expect(ask(sql, "t-a", start)).toBeUndefined();
    expect(() => saySweater(sql, "night", "t-a", worn(18), start)).toThrow(
      "The game has started.",
    );
  }));

it("keeps the last word, and shows it though nothing would be asked", () =>
  db((sql) => {
    saySweater(sql, "night", "t-a", worn(17), now);
    saySweater(sql, "night", "t-a", worn(17), now);
    expect(ask(sql)?.said).toEqual(worn(17));
    saySweater(sql, "night", "t-a", { answer: "goal" }, now + 1);
    saySweater(sql, "night", "t-b", { answer: "skip" }, now);
    expect(sweatersOf(sql, "t", date)).toEqual([
      { person_id: "t-a", said: { answer: "goal" } },
      { person_id: "t-b", said: { answer: "skip" } },
    ]);
    sql.exec("UPDATE team_hone SET film_auto=0");
    expect(ask(sql)?.said).toEqual({ answer: "goal" });
  }));

it("refuses with a sentence", () =>
  db((sql) => {
    for (const number of [-1, 100, 1.5, Number.NaN])
      expect(() => saySweater(sql, "night", "t-a", worn(number), now)).toThrow(
        "Pick a number from 0 to 99.",
      );
    expect(() => saySweater(sql, "night", "t-a", worn(1, 4), now)).toThrow(
      "Pick one of your team's colors.",
    );
    expect(() => saySweater(sql, "night", "t-c", worn(1), now)).toThrow(
      "You aren't In for this game.",
    );
    sql.exec("UPDATE games SET kind='game'");
    expect(() => saySweater(sql, "night", "t-a", worn(1), now)).toThrow(
      "You aren't In for this game.",
    );
    expect(sql.exec("SELECT * FROM hone_sweaters").toArray()).toEqual([]);
  }));

it("offers the last sweater worn at a scrimmage, in the team's colors", () =>
  db((sql) => {
    game(sql, "before", start - 7 * 86400);
    game(sql, "older", start - 14 * 86400);
    answers(sql, "t-a", "in", "before");
    answers(sql, "t-a", "in", "older");
    saySweater(sql, "older", "t-a", worn(12), start - 15 * 86400);
    saySweater(sql, "before", "t-a", worn(30), start - 8 * 86400);
    expect(ask(sql)?.offer).toEqual({ number: 30, color: white });
    // A read of film from a later scrimmage counts the same.
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
        VALUES('read','t','f','own','scrimmage','captain','complete',0,0,?,'t','t','Us','Us','home','{}','{}',1)`,
      start - 86400,
    );
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES('read','t-a',44,0,?)",
      navy,
    );
    expect(ask(sql)?.offer).toEqual({ number: 44, color: navy });
    sql.exec("UPDATE hone_numbers SET color=4");
    expect(ask(sql)?.offer).toEqual({ number: 30, color: white });
  }));

it("gives no words for a date with two scrimmages or none", () =>
  db((sql) => {
    saySweater(sql, "night", "t-a", worn(17), now);
    expect(sweatersOf(sql, "t", date)).toHaveLength(1);
    expect(sweatersOf(sql, "t", "2030-01-16")).toEqual([]);
    expect(sweatersOf(sql, "u", date)).toEqual([]);
    game(sql, "late", start + 7200);
    expect(sweatersOf(sql, "t", date)).toEqual([]);
    sql.exec("UPDATE games SET status='cancelled' WHERE id='late'");
    expect(sweatersOf(sql, "t", date)).toHaveLength(1);
    answers(sql, "t-a", "out");
    expect(sweatersOf(sql, "t", date)).toEqual([]);
  }));

const rows = (sql: SqlStorage) =>
  sql
    .exec(
      "SELECT game_id,person_id,number FROM hone_sweaters ORDER BY game_id,person_id",
    )
    .toArray();

function two(sql: SqlStorage) {
  game(sql, "other", start + 7200);
  answers(sql, "t-a", "in", "other");
  saySweater(sql, "night", "t-a", worn(1), now);
  saySweater(sql, "night", "t-b", worn(2), now);
  saySweater(sql, "other", "t-a", worn(3), now + 5);
}

it("follows a game that is joined, and the surviving game's word stays", () =>
  db((sql) => {
    two(sql);
    runGameMerged(sql, "other", "night", now);
    expect(rows(sql)).toEqual([
      { game_id: "night", person_id: "t-a", number: 1 },
      { game_id: "night", person_id: "t-b", number: 2 },
    ]);
  }));

it("moves with a joined player, and the later word stays", () =>
  db((sql) => {
    saySweater(sql, "night", "t-a", worn(1), now);
    saySweater(sql, "night", "t-b", worn(2), now + 5);
    applyMergeAction(
      {
        sql,
        who: { access: { manager: true }, actorId: admin.id, rank: () => null },
        now,
      },
      { action: "player-join", keepId: "t-a", dropId: "t-b" },
    );
    expect(rows(sql)).toEqual([
      { game_id: "night", person_id: "t-a", number: 2 },
    ]);
  }));

it("goes with a forgotten player, a removed game and a removed person", async () => {
  await db((sql) => {
    two(sql);
    forgetFilm(sql, "t-a", now);
    expect(rows(sql)).toEqual([
      { game_id: "night", person_id: "t-b", number: 2 },
    ]);
    saySweater(sql, "other", "t-a", worn(3), now);
    sql.exec("DELETE FROM availability WHERE game_id='other'");
    sql.exec("DELETE FROM games WHERE id='other'");
    expect(rows(sql)).toHaveLength(1);
  });
  await db((sql, { storage }) => {
    const roles = {
      captainRoleId: "role-c",
      alternateRoleId: "role-a",
      administratorRoleIds: [admin.id],
    };
    const look = lookAt(storage, "t-b", { now, roles });
    if (!look) throw new Error("Nobody");
    expect(
      removePerson({ storage } as Core, "t-b", {
        operatorId: "operator",
        now,
        shown: { name: look.name, counts: look.counts, film: true },
        roles,
        keepAway,
      }),
    ).toMatchObject({ removed: true });
    expect(rows(sql)).toEqual([]);
  });
});
