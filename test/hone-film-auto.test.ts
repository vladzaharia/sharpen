import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../src/core/migrations";
import { setTeamHone } from "../src/team/hone";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { lineupSettings } from "../src/team/smartmatch/method";
import { workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const migration = "team-0081-film-auto";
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

const settings = (sql: SqlStorage) =>
  sql
    .exec<{ team_id: string; film_auto: number; film_from: number }>(
      "SELECT team_id, film_auto, film_from FROM team_hone ORDER BY team_id",
    )
    .toArray();

describe("automatic film setting", () => {
  it("is on for existing teams from the upgrade, and a second run changes nothing", async () => {
    await run((sql, storage) => {
      sql.exec(`DROP TABLE hone_film_auto;
        ALTER TABLE team_hone DROP COLUMN film_auto;
        ALTER TABLE team_hone DROP COLUMN film_from;
        INSERT INTO teams(id,name) VALUES ('t','Team'),('u','Other');
        INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t',1,1),('u',0,0)`);
      sql.exec("DELETE FROM _migrations WHERE name=?", migration);
      // The mark comes from SQLite's clock, which the suite's clock doesn't move.
      const before = sql
        .exec<{ now: number }>("SELECT unixepoch() AS now")
        .one().now;
      runMigrations(storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const upgraded = settings(sql);
      expect(upgraded.map((r) => r.film_auto)).toEqual([1, 1]);
      for (const row of upgraded)
        expect(row.film_from).toBeGreaterThanOrEqual(before);
      expect(sql.exec("SELECT * FROM hone_film_auto").toArray()).toEqual([]);

      sql.exec("UPDATE team_hone SET film_from = 5");
      sql.exec("UPDATE team_hone SET film_auto = 0 WHERE team_id = 'u'");
      sql.exec("DELETE FROM _migrations WHERE name=?", migration);
      runMigrations(storage, TEAM_SCHEMA_MIGRATIONS, "team");
      expect(settings(sql)).toEqual([
        { team_id: "t", film_auto: 1, film_from: 5 },
        { team_id: "u", film_auto: 0, film_from: 5 },
      ]);
    });
  });

  it("is switched by the team, audited, and starts from now when turned on", async () => {
    await run((sql) => {
      sql.exec(`INSERT INTO teams(id,name) VALUES ('t','Team'),('u','Other');
        INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t',1,1),('u',0,1)`);
      const set = (
        team: string,
        action: "hone-plus" | "film-auto",
        enabled: boolean,
        now: number,
      ) => setTeamHone(sql, team, action, enabled, "admin", now);
      expect(lineupSettings(sql, "t").filmAuto).toBe(true);

      set("t", "film-auto", false, 100);
      expect(lineupSettings(sql, "t").filmAuto).toBe(false);
      expect(settings(sql)[0]?.film_from).toBe(0);
      set("t", "film-auto", true, 200);
      set("t", "film-auto", true, 300);
      expect(settings(sql)[0]).toEqual({
        team_id: "t",
        film_auto: 1,
        film_from: 200,
      });
      expect(
        sql
          .exec(
            "SELECT before, after, actor_id, at FROM team_audit WHERE team_id='t' AND subject='film-auto' ORDER BY at",
          )
          .toArray(),
      ).toEqual([
        { before: "true", after: "false", actor_id: "admin", at: 100_000 },
        { before: "false", after: "true", actor_id: "admin", at: 200_000 },
      ]);

      expect(() => set("u", "film-auto", false, 400)).toThrow(
        "This option is unavailable.",
      );
      set("u", "hone-plus", true, 500);
      expect(settings(sql)[1]).toEqual({
        team_id: "u",
        film_auto: 1,
        film_from: 500,
      });
    });
  });
});
