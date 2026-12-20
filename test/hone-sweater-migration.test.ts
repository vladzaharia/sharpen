import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../src/core/migrations";
import { initAnalysis, initSweaterColors } from "../src/team/coaching/storage";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const migration = "team-0060-sweater-colors";
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const run = <T>(check: (sql: SqlStorage, storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    check(state.storage.sql, state.storage),
  );

function seed(sql: SqlStorage) {
  sql.exec(`INSERT INTO teams(id,name) VALUES ('t','Team');
    INSERT INTO people(id,name) VALUES ('a','A'),('b','B'),('c','C');
    INSERT INTO hone_jobs(id,team_id,fixture,level,kind,owner,state,created,updated,starts_at,
       home_ref,away_ref,home_name,away_name,request,quote,active)
      VALUES ('p','t','p','own','practice','coach','complete',1,1,1,'','','','','{}','{}',1),
        ('s','t','s','own','scrimmage','coach','running',1,1,1,'','','','','{}','{}',0),
        ('g','t','g','own','game','coach','reserved',1,1,1,'t','u','Team','Other','{}','{}',0)`);
}

function legacy(sql: SqlStorage) {
  // Leave the original withdrawal trigger installed on hone_jobs.
  sql.exec(`DROP TABLE hone_numbers;
    CREATE TABLE hone_numbers (
      job TEXT NOT NULL REFERENCES hone_jobs(id) ON DELETE CASCADE,
      person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
      number INTEGER NOT NULL CHECK(number BETWEEN 0 AND 99),
      goalie INTEGER NOT NULL, disputed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(job,number), UNIQUE(job,person_id)
    )`);
  sql.exec("DELETE FROM _migrations WHERE name=?", migration);
  seed(sql);
  sql.exec(`INSERT INTO hone_numbers(job,person_id,number,goalie,disputed)
    VALUES ('p','a',0,1,1),('s','b',17,0,0),('g','c',99,0,0);
    INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
      VALUES ('clip','p','clip','rink',0,8,4,90,10);
    INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at)
      VALUES ('clip','home','touch',1,1,0,4)`);
}

const triggers = (sql: SqlStorage) =>
  sql
    .exec(
      "SELECT name,sql FROM sqlite_schema WHERE type='trigger' AND name LIKE 'hone_cleanup_%' ORDER BY name",
    )
    .toArray();
const rows = (sql: SqlStorage) =>
  sql.exec("SELECT * FROM hone_numbers ORDER BY job,person_id").toArray();

function checkKey(sql: SqlStorage) {
  expect(
    sql
      .exec(
        `SELECT name,pk FROM pragma_table_info('hone_numbers') WHERE pk>0 ORDER BY pk`,
      )
      .toArray(),
  ).toEqual([
    { name: "job", pk: 1 },
    { name: "number", pk: 2 },
    { name: "color", pk: 3 },
  ]);
  expect(
    sql
      .exec(
        `SELECT type,"notnull",dflt_value FROM pragma_table_info('hone_numbers') WHERE name='color'`,
      )
      .one(),
  ).toEqual({ type: "INTEGER", notnull: 1, dflt_value: "0" });
}

describe(migration, () => {
  it("upgrades old jobs on restart without confirming a sweater or changing cleanup state", async () => {
    const before = await run((sql) => {
      legacy(sql);
      sql.exec(`INSERT INTO hone_replay_cleanup(team_id,kind,target,next_attempt,attempts,leased)
        VALUES('t','own','pending',4102444800,3,1);
        INSERT INTO hone_jobs(id,team_id,fixture,level,kind,owner,state,created,updated,starts_at,
          home_ref,away_ref,home_name,away_name,request,quote)
          VALUES ('done','t','done','own','practice','coach','withdrawn',1,1,1,'','','','','{}','{}')`);
      return {
        numbers: rows(sql),
        jobs: sql.exec("SELECT * FROM hone_jobs ORDER BY id").toArray(),
        cleanup: sql.exec("SELECT * FROM hone_replay_cleanup").toArray(),
        triggers: triggers(sql),
      };
    });
    await evictDurableObject(workshop());
    await run((sql, storage) => {
      expect(
        sql
          .exec("SELECT module FROM _migrations WHERE name=?", migration)
          .one(),
      ).toEqual({ module: "team" });
      checkKey(sql);
      expect(rows(sql)).toEqual(
        before.numbers.map((row) => ({ ...row, color: 0 })),
      );
      expect(sql.exec("SELECT * FROM hone_jobs ORDER BY id").toArray()).toEqual(
        before.jobs,
      );
      expect(sql.exec("SELECT * FROM hone_replay_cleanup").toArray()).toEqual(
        before.cleanup,
      );
      expect(triggers(sql)).toEqual(before.triggers);
      expect(sql.exec("SELECT jersey FROM hone_reads").one()).toEqual({
        jersey: 0,
      });
      sql.exec(
        "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES ('p','b',0,0,1)",
      );
      const current = rows(sql);
      sql.exec("DELETE FROM _migrations WHERE name=?", migration);
      runMigrations(storage, TEAM_SCHEMA_MIGRATIONS, "team");
      expect(rows(sql)).toEqual(current);
      sql.exec("UPDATE hone_jobs SET state='withdrawn',active=0 WHERE id='p'");
      expect(
        sql
          .exec("SELECT target FROM hone_replay_cleanup WHERE target='p'")
          .toArray(),
      ).toEqual([{ target: "p" }]);
      expect(
        sql.exec("SELECT job FROM hone_numbers WHERE job='p'").toArray(),
      ).toEqual([]);
      expect(sql.exec("SELECT id FROM hone_clips").toArray()).toEqual([]);
      expect(sql.exec("SELECT clip FROM hone_reads").toArray()).toEqual([]);
      sql.exec("DELETE FROM people WHERE id='b'");
      expect(rows(sql)).toMatchObject([{ job: "g", person_id: "c" }]);
      sql.exec("DELETE FROM hone_jobs WHERE id='g'");
      expect(rows(sql)).toEqual([]);
    });
  });

  it("rolls back the table and trigger together and preserves a partially added color", () =>
    run((sql, storage) => {
      legacy(sql);
      sql.exec(
        "ALTER TABLE hone_numbers ADD COLUMN color INTEGER NOT NULL DEFAULT 0",
      );
      sql.exec("UPDATE hone_numbers SET color=16 WHERE job='s'");
      const before = rows(sql);
      const cleanup = triggers(sql);
      expect(() =>
        storage.transactionSync(() => {
          initSweaterColors(sql);
          checkKey(sql);
          throw new Error("interrupted");
        }),
      ).toThrow("interrupted");
      expect(rows(sql)).toEqual(before);
      expect(triggers(sql)).toEqual(cleanup);
      expect(
        sql
          .exec(
            "SELECT pk FROM pragma_table_info('hone_numbers') WHERE name='color'",
          )
          .one(),
      ).toEqual({ pk: 0 });
      runMigrations(storage, TEAM_SCHEMA_MIGRATIONS, "team");
      checkKey(sql);
      expect(rows(sql)).toEqual(before);
      expect(triggers(sql)).toEqual(cleanup);
    }));

  it("initializes the same keys in isolation and bounds a sweater to one person per job", () =>
    run((sql) => {
      sql.exec("DROP TABLE hone_numbers");
      initAnalysis(sql);
      checkKey(sql);
      seed(sql);
      const add = (
        job: string,
        person: string,
        number: number,
        color: number | null,
      ) =>
        sql.exec(
          "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?,?,?,0,?)",
          job,
          person,
          number,
          color,
        );
      for (const session of ["p", "s"]) {
        add(session, "a", 0, 1);
        add(session, "b", 0, 16);
        expect(() => add(session, "c", 0, 16)).toThrow();
        expect(() => add(session, "b", 1, 2)).toThrow();
        for (const color of [-1, 17, 2.5, null])
          expect(() => add(session, "c", 1, color)).toThrow();
      }
      sql.exec(
        "INSERT INTO hone_numbers(job,person_id,number,goalie) VALUES('g','a',0,0)",
      );
      expect(() => add("g", "b", 0, 0)).toThrow();
      expect(rows(sql)).toHaveLength(5);
    }));
});
