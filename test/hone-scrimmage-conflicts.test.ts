import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { scrimmageConflict } from "../src/team/coaching/scrimmage-conflicts";
import { scrimmageKey } from "../src/team/coaching/scrimmage-types";
import {
  linkScrimmage,
  scrimmageHistory,
} from "../src/team/coaching/scrimmages";
import { challenge } from "../src/team/coaching/service";
import type { CoachingActor } from "../src/team/coaching/view";
import { playerFilm, saveFilm } from "../src/team/film";
import type { Film } from "../src/team/film-types";
import { teamModule } from "../src/team/module";
import { filmOverlaps } from "../src/team/smartmatch/film";
import { guildId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const session = scrimmageFixture("2030-01-06");
const now = session.endsAt + 7200;
const archived = scrimmageKey(session.date);
const reports = session.skaters.map((report) => ({
  personId: report.number === 0 ? "t-a" : "t-b",
  report,
}));
const player = (personId: string): CoachingActor => ({
  guildId,
  teamId: "t",
  personId,
  userId: personId,
  staff: false,
  review: false,
  admin: false,
  now,
});
const run = <T>(test: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => test(state.storage.sql)),
  );

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(async () => {
  await workshop().bootstrap(guildId);
  await run((sql) => {
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    sql.exec(
      "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
      session.date,
      JSON.stringify(session),
    );
    for (const { personId, report } of reports)
      sql.exec(
        "INSERT INTO hone_scrimmage_links VALUES('t',?,?,?)",
        session.date,
        report.number,
        personId,
      );
    sql.exec(
      `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,kind,status,source,created_at,updated_at)
       VALUES('rally','t',?,?,'America/Los_Angeles',?,'16:20','scrimmage','final','manual',0,0)`,
      session.startsAt - 2400,
      session.endsAt,
      session.date,
    );
  });
});

function save(sql: SqlStorage, rows: { personId: string; report: Film }[]) {
  const game = sql
    .exec<Parameters<typeof saveFilm>[1]>(
      "SELECT * FROM games WHERE id='rally'",
    )
    .one();
  saveFilm(
    sql,
    game,
    {
      gameId: game.id,
      revision: game.gameday_revision,
      note: "",
      reports: rows,
    },
    "captain",
    now,
  );
}
function existing(sql: SqlStorage) {
  for (const { personId, report } of reports)
    sql.exec(
      "INSERT INTO game_film VALUES('rally',?,?)",
      personId,
      JSON.stringify(report),
    );
}
const reviews = (sql: SqlStorage, person = "t-a") =>
  playerFilm(sql, "t", person, now).map((r) => r.gameId);
const mine = (sql: SqlStorage, person = "t-a") =>
  scrimmageHistory(sql, player(person))?.sessions[0]?.myNumber;
const captain = { ...player("t-d"), staff: true };
const links = (sql: SqlStorage) =>
  sql
    .exec("SELECT person_id,number FROM hone_scrimmage_links ORDER BY number")
    .toArray();
const revision = (sql: SqlStorage) =>
  sql.exec("SELECT revision FROM hone_scrimmages").one().revision;
const manual = reports.map(({ personId, report }) => ({
  personId,
  report: { ...report, url: "" },
}));

describe("Rally and archived scrimmages", () => {
  it("retires imported jerseys and keeps both disputes withdrawn after restart", async () => {
    await run((sql) => {
      expect(reviews(sql)).toEqual([archived]);
      expect(mine(sql)).toBe(0);
      expect(filmOverlaps(sql, "t")).toMatchObject([{ seconds: 191 }]);
      save(sql, reports);
      expect(reviews(sql)).toEqual(["rally"]);
      expect(filmOverlaps(sql, "t")).toHaveLength(1);
      expect(links(sql)).toEqual([]);
      expect(revision(sql)).toBeGreaterThan(1);
      challenge(sql, player("t-a"), "rally");
      expect(reviews(sql)).toEqual([]);
      challenge(sql, player("t-b"), "rally");
    });
    await evictDurableObject(workshop());
    await run((sql) => {
      expect(reviews(sql)).toEqual([]);
      expect(reviews(sql, "t-b")).toEqual([]);
      expect(filmOverlaps(sql, "t")).toEqual([]);
      expect(links(sql)).toEqual([]);
    });
  });

  it("withdraws pre-existing assignments before deleting or replacing their Rally evidence", () =>
    run((sql) => {
      existing(sql);
      challenge(sql, player("t-a"), "rally");
      expect(reviews(sql)).toEqual([]);
      expect(reviews(sql, "t-b")).toEqual(["rally"]);
      expect(revision(sql)).toBeGreaterThan(1);
      save(sql, []);
      expect(links(sql)).toEqual([]);
      expect(reviews(sql, "t-b")).toEqual([]);
    }));

  it("invalidates a reassigned number and a reassigned person even with a shifted schedule", () =>
    run((sql) => {
      sql.exec("UPDATE games SET starts_at=ends_at,ends_at=ends_at+3600");
      save(
        sql,
        reports.slice(1).map(({ report }) => ({ personId: "t-a", report })),
      );
      expect(links(sql)).toEqual([]);
      expect(mine(sql)).toBeUndefined();
      expect(mine(sql, "t-b")).toBeUndefined();
      expect(reviews(sql)).toEqual(["rally"]);
      expect(reviews(sql, "t-b")).toEqual([]);
      challenge(sql, player("t-a"), "rally");
      expect(reviews(sql)).toEqual([]);
    }));

  it("preserves adjacent unnamed sessions while suppressing only overlapping assignments", () =>
    run((sql) => {
      sql.exec("UPDATE games SET ends_at=?", session.startsAt);
      save(sql, manual);
      expect(reviews(sql)).toEqual([archived, "rally"]);
      expect(filmOverlaps(sql, "t")).toHaveLength(2);
      sql.exec("UPDATE games SET ends_at=ends_at+1");
      expect(reviews(sql)).toEqual(["rally"]);
      expect(filmOverlaps(sql, "t")).toHaveLength(1);
      sql.exec("DELETE FROM game_film");
      save(sql, manual.slice(0, 1));
      expect(links(sql)).toEqual([{ person_id: "t-b", number: 8 }]);
      expect(reviews(sql, "t-b")).toEqual([archived]);
    }));

  it("withholds the absent skater and shared time while a matching attendance conflict stands", () =>
    run((sql) => {
      sql.exec(
        "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES('rally','t-a','no_show','confirm','coach',0)",
      );
      expect(reviews(sql)).toEqual([]);
      expect(reviews(sql, "t-b")).toEqual([archived]);
      expect(mine(sql)).toBeUndefined();
      expect(mine(sql, "t-b")).toBe(8);
      expect(scrimmageHistory(sql, captain)?.sessions[0]?.links).toContainEqual(
        {
          number: 0,
          personId: "t-a",
          withheld: true,
        },
      );
      expect(filmOverlaps(sql, "t")).toEqual([]);
      sql.exec(
        "UPDATE attendance SET status='late',disagreement='sheet-absent'",
      );
      expect(reviews(sql)).toEqual([]);
      sql.exec("UPDATE attendance SET resolved_at=1");
      expect(reviews(sql)).toEqual([archived]);
      expect(filmOverlaps(sql, "t")).toHaveLength(1);
      sql.exec("UPDATE attendance SET status='excused'");
      sql.exec("UPDATE games SET ends_at=?", session.startsAt);
      expect(reviews(sql)).toEqual([archived]);
      save(sql, reports.slice(1));
      expect(reviews(sql)).toEqual([]);
    }));

  it("uses the same assignment and attendance checks for a new link as a saved link", () =>
    run((sql) => {
      const blocked = (number: number, person: string) =>
        scrimmageConflict(sql, "t", session.date, number, person);
      sql.exec("DELETE FROM hone_scrimmage_links");
      save(sql, reports.slice(0, 1));
      expect(blocked(0, "t-a")).toBe(true);
      expect(blocked(0, "t-c")).toBe(true);
      expect(blocked(8, "t-a")).toBe(true);
      expect(blocked(8, "t-c")).toBe(false);
      sql.exec(
        "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES('rally','t-c','no_show','confirm','coach',0)",
      );
      expect(blocked(8, "t-c")).toBe(true);
      sql.exec("UPDATE games SET archived_at=1");
      expect(blocked(0, "t-a")).toBe(false);
      expect(blocked(8, "t-c")).toBe(false);
      sql.exec("UPDATE games SET archived_at=NULL,status='cancelled'");
      expect(blocked(0, "t-a")).toBe(false);
      expect(blocked(8, "t-c")).toBe(false);
      sql.exec("UPDATE games SET status='scheduled',kind='playoff'");
      expect(blocked(0, "t-a")).toBe(false);
      expect(blocked(8, "t-c")).toBe(false);
    }));

  it("refuses a whole selection when one date conflicts and leaves the other date available", () =>
    run((sql) => {
      const earlier = scrimmageFixture("2029-12-30");
      sql.exec("DELETE FROM hone_scrimmage_links");
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
        earlier.date,
        JSON.stringify(earlier),
      );
      save(sql, reports.slice(0, 1));
      const version = scrimmageHistory(sql, captain)?.version;
      const link = (dates: string[]) =>
        linkScrimmage(sql, captain, {
          version,
          number: 0,
          person: "t-c",
          dates,
        });
      expect(() => link([earlier.date, session.date])).toThrow(/attendance/);
      expect(links(sql)).toEqual([]);
      link([earlier.date]);
      expect(reviews(sql, "t-c")).toEqual([scrimmageKey(earlier.date)]);
    }));

  it("keeps all links and revisions together on failed imports and disputes", async () => {
    await expect(
      run((sql) => {
        save(sql, reports);
        expect(links(sql)).toEqual([]);
        throw new Error("abort import");
      }),
    ).rejects.toThrow("abort import");
    await run((sql) => {
      expect(links(sql)).toHaveLength(2);
      expect(revision(sql)).toBe(1);
      expect(reviews(sql)).toEqual([archived]);
      existing(sql);
    });
    await expect(
      run((sql) => {
        challenge(sql, player("t-a"), "rally");
        expect(reviews(sql)).toEqual([]);
        throw new Error("abort dispute");
      }),
    ).rejects.toThrow("abort dispute");
    await run((sql) => {
      expect(links(sql)).toHaveLength(2);
      expect(revision(sql)).toBe(1);
      expect(reviews(sql)).toEqual(["rally"]);
    });
  });

  it("keeps unavailable film private and rejects dated goalie rows on write and read", () =>
    run((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
      expect(() => save(sql, reports)).toThrow("Game film is unavailable.");
      sql.exec("UPDATE team_hone SET plus_granted=1");
      expect(() =>
        save(
          sql,
          reports.map(({ personId, report }) => ({
            personId,
            report: { ...report, role: "goalie" },
          })),
        ),
      ).toThrow(/video totals/);
      existing(sql);
      sql.exec(
        "UPDATE game_film SET report=json_set(report,'$.role','goalie')",
      );
      expect(reviews(sql)).toEqual([archived]);
      expect(filmOverlaps(sql, "t")).toMatchObject([
        { scrimmage: 1, won: null },
      ]);
    }));

  it("rejects dated skater charts outside scrimmages and never counts legacy charts as wins", () =>
    run((sql) => {
      for (const kind of ["game", "playoff", "practice"]) {
        sql.exec("UPDATE games SET kind=?,result='W'", kind);
        expect(() => save(sql, reports)).toThrow(/video totals/);
      }
      sql.exec("UPDATE games SET kind='game'");
      existing(sql);
      expect(reviews(sql)).toEqual([archived]);
      expect(filmOverlaps(sql, "t")).toMatchObject([
        { scrimmage: 1, won: null },
      ]);
      save(sql, manual);
      expect(filmOverlaps(sql, "t")).toHaveLength(2);
      expect(links(sql)).toHaveLength(2);
    }));
});
