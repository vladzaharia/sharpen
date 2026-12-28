import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { keepAway } from "../src/people/removed";
import { lookAt } from "../src/person-removal/look";
import { removePerson } from "../src/person-removal/store";
import { forgetFilm } from "../src/team/coaching/forget";
import { withdraw } from "../src/team/coaching/jobs";
import { runGameMerged } from "../src/team/league/game-merged";
import { applyMergeAction } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { admin, guildId, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const now = Date.UTC(2030, 0, 15, 20) / 1000;
const SECRET = "a comment nobody reads";
const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, ctx) =>
    ctx.storage.transactionSync(() => fn(ctx.storage.sql, ctx)),
  );

function review(sql: SqlStorage, id: string, ago = 2) {
  seedGame(sql, "t", id, ago, {});
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
      VALUES(?1,'t',?1,'film-'||?1,'own','game','captain','complete',?2,?2,?3,'t','w','Our team','Wolves','home','{}','{}',1)`,
    id,
    now,
    now - ago * 86400,
  );
  sql.exec(
    "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?1,85,'t-a',0),(?1,71,'t-b',0)",
    id,
  );
}

type Stored = {
  person: string;
  kind: string;
  game: string;
  key: string;
  number: number | null;
  verdict: string;
  at: number;
  films: string[];
};
/** A row as it is stored, with a comment. */
function stored(sql: SqlStorage, id: string, patch: Partial<Stored> = {}) {
  const row = {
    person: "t-a",
    kind: "play",
    game: "first",
    key: "press2.us.me.true.4000",
    number: 85,
    verdict: "down",
    at: now,
    films: [] as string[],
    ...patch,
  };
  sql.exec(
    `INSERT INTO hone_ratings(id,team_id,person_id,kind,game,key,fixture,second,number,subject,verdict,comment,said,role,maker,made,first,at,films)
      VALUES(?1,'t',?2,?3,?4,?5,CASE WHEN ?3='play' THEN 'film-'||?4 END,4,?6,json_object('kind',?3,'game',?4),?7,?8,'Said','player','hosted','{}',?9,?9,?10)`,
    id,
    row.person,
    row.kind,
    row.game,
    row.key,
    row.number,
    row.verdict,
    SECRET,
    row.at,
    JSON.stringify(row.films),
  );
}
const ids = (sql: SqlStorage) =>
  sql
    .exec<{ id: string }>("SELECT id FROM hone_ratings ORDER BY id")
    .toArray()
    .map((row) => row.id);
/** Every table that holds the comment. */
const commentsIn = (sql: SqlStorage) =>
  sql
    .exec<{ name: string }>(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'",
    )
    .toArray()
    .map(({ name }) => name)
    .filter((name) =>
      JSON.stringify(sql.exec(`SELECT * FROM "${name}"`).toArray()).includes(
        SECRET,
      ),
    );

describe("Where a rating goes with what it is about", () => {
  const seed = () =>
    db((sql) => {
      seedTeam(sql, "t");
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
      );
      review(sql, "first");
      review(sql, "second", 4);
      for (const game of ["first", "second"]) {
        stored(sql, `${game}-play`, { game });
        stored(sql, `${game}-review`, {
          ...{ game: "all", kind: "review", key: `me.skater.${game}` },
          films: [`film-${game}`, "film-other"],
        });
      }
      stored(sql, "habit", { kind: "habit", game: "", key: "w.press2" });
      stored(sql, "season", {
        ...{ kind: "review", game: "all", key: "me.goalie.film" },
        films: ["film-other"],
      });
    });

  it("loses what was said of a film that is taken away, and of no other", async () => {
    await seed();
    await db((sql) => {
      withdraw(
        sql,
        {
          ...{ guildId, teamId: "t", userId, now, personId: "t-c" },
          ...{ staff: true, manager: true, timeZone: "UTC" },
        } as unknown as Parameters<typeof withdraw>[1],
        "first",
      );
      expect(ids(sql)).toEqual([
        "habit",
        "season",
        "second-play",
        "second-review",
      ]);
      sql.exec("DELETE FROM hone_jobs WHERE id='second'");
      expect(ids(sql)).toEqual(["habit", "season"]);
      expect(
        sql.exec("SELECT * FROM pragma_foreign_key_list('hone_ratings')").one(),
      ).toMatchObject({ table: "teams", on_delete: "CASCADE" });
    });
  });

  it("loses the review of a scrimmage that is taken away", async () => {
    await seed();
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) SELECT 't',value,json_object('date',value,'skaters',json_array()) FROM json_each('[\"2030-01-10\",\"2030-01-11\"]')",
      );
      stored(sql, "skated", {
        ...{ kind: "review", game: "all", key: "me.skater.film" },
        films: ["scrimmage-2030-01-10"],
      });
      sql.exec("DELETE FROM hone_scrimmages WHERE local_date='2030-01-11'");
      expect(ids(sql)).toContain("skated");
      sql.exec("DELETE FROM hone_scrimmages WHERE local_date='2030-01-10'");
      expect(ids(sql)).not.toContain("skated");
      expect(ids(sql)).toContain("season");
    });
  });

  it("follows a game into the one it is joined with, and the later of two stays", async () => {
    await seed();
    await db((sql) => {
      stored(sql, "first-old", { game: "first", key: "k1", at: now - 5 });
      stored(sql, "second-new", { game: "second", key: "k1", at: now - 1 });
      stored(sql, "first-new", { game: "first", key: "k2", at: now - 1 });
      stored(sql, "second-old", { game: "second", key: "k2", at: now - 5 });
      runGameMerged(sql, "first", "second", now);
      expect(ids(sql)).toEqual(
        ["first-new", "first-review", "habit", "season", "second-new"]
          // Of one time the survivor's stays.
          .concat("second-play", "second-review")
          .sort(),
      );
      expect(
        sql
          .exec(
            "SELECT DISTINCT game,subject->>'$.game' said FROM hone_ratings WHERE kind='play'",
          )
          .toArray(),
      ).toEqual([{ game: "second", said: "second" }]);
    });
  });

  it("moves with a joined player, keeps the later of two, and leaves no comment in the join's record", async () => {
    await seed();
    await db((sql) => {
      stored(sql, "b-play", { person: "t-b", at: now + 5 });
      stored(sql, "b-review", {
        ...{ person: "t-b", kind: "review", game: "all" },
        ...{ key: "me.skater.first", at: now - 5 },
      });
      sql.exec("DELETE FROM hone_numbers WHERE person_id='t-b'");
      applyMergeAction(
        {
          sql,
          who: {
            access: { manager: true },
            actorId: admin.id,
            rank: () => null,
          },
          now,
        },
        { action: "player-join", keepId: "t-a", dropId: "t-b" },
      );
      expect(ids(sql)).toEqual(
        ["b-play", "first-review", "habit", "season"].concat(
          "second-play",
          "second-review",
        ),
      );
      expect(
        sql.exec("SELECT DISTINCT person_id FROM hone_ratings").toArray(),
      ).toEqual([{ person_id: "t-a" }]);
      expect(commentsIn(sql)).toEqual(["hone_ratings"]);
    });
  });

  it("goes with a forgotten player, and so does what others said of that sweater", async () => {
    await seed();
    await db((sql) => {
      stored(sql, "b-their", { person: "t-b" });
      stored(sql, "b-own", { person: "t-b", key: "k", number: 71 });
      stored(sql, "b-step", {
        ...{ person: "t-b", kind: "step", game: "", key: "s.d", number: null },
      });
      forgetFilm(sql, "t-a", now);
      expect(ids(sql)).toEqual(["b-own", "b-step"]);
    });
  });

  it("leaves no comment anywhere after a person is removed", async () => {
    await seed();
    await db((sql) => {
      sql.exec("DELETE FROM _migrations");
      expect(commentsIn(sql)).toEqual(["hone_ratings"]);
    });
    await db((sql, { storage }) => {
      const roles = {
        ...{ captainRoleId: "role-c", alternateRoleId: "role-a" },
        administratorRoleIds: [admin.id],
      };
      const look = lookAt(storage, "t-a", { now, roles });
      if (!look) throw new Error("Nobody");
      expect(
        removePerson({ storage } as Core, "t-a", {
          operatorId: "operator",
          now,
          shown: { name: look.name, counts: look.counts, film: true },
          roles,
          keepAway,
        }),
      ).toMatchObject({ removed: true });
      expect(commentsIn(sql)).toEqual([]);
      expect(ids(sql)).toEqual([]);
    });
  });
});
