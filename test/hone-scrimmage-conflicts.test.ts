import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { clipLocation, evidence } from "../src/team/coaching/evidence";
import { assignedNumbers } from "../src/team/coaching/identity";
import { readChanged } from "../src/team/coaching/record/numbers";
import { printKey } from "../src/team/coaching/replay-print";
import type { Runtime } from "../src/team/coaching/resources";
import { reviewOrder } from "../src/team/coaching/review-order";
import {
  chartAssignments,
  sameSession,
  scrimmageConflict,
  scrimmageJob,
} from "../src/team/coaching/scrimmage-conflicts";
import { scrimmageKey } from "../src/team/coaching/scrimmage-types";
import {
  linkScrimmage,
  scrimmageHistory,
} from "../src/team/coaching/scrimmages";
import { challenge } from "../src/team/coaching/service";
import type { NumberLink } from "../src/team/coaching/video-api";
import type { CoachingActor } from "../src/team/coaching/view";
import { playerFilm, saveFilm } from "../src/team/film";
import type { Film } from "../src/team/film-types";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { filmOverlaps } from "../src/team/smartmatch/film";
import { guildId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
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
afterEach(() => expect(outbound).not.toHaveBeenCalled());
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
       VALUES('rally','t',?,?,'America/Los_Angeles',?,'16:40','scrimmage','final','manual',0,0)`,
      session.startsAt - 1200,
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

const blue = { personId: "t-a", number: 0, color: 9, goalie: false };
const red = { personId: "t-c", number: 0, color: 4, goalie: false };

function analysis(
  sql: SqlStorage,
  rows: NumberLink[],
  state = "complete",
  id = "job",
) {
  const numbers = rows.map(({ number, color, goalie }) => ({
    number,
    color,
    goalie,
  }));
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,
     starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
     SELECT ?1,team_id,id,id,'own',kind,'captain',?2,?3,?3,starts_at,ends_at,
       't','','Team','Scrimmage','home',?4,'{}',?2='complete' FROM games WHERE id='rally'`,
    id,
    state,
    now,
    JSON.stringify({ assignment: { numbers } }),
  );
  for (const row of rows)
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?,?,?,?,?)",
      id,
      row.personId,
      row.number,
      Number(row.goalie),
      row.color ?? 0,
    );
}

const assigned = (sql: SqlStorage) =>
  sql
    .exec<{ person_id: string }>(`${assignedNumbers()} ORDER BY n.person_id`)
    .toArray()
    .map((r) => r.person_id);

const runtime: Runtime = {
  HONE_PROCESSING: "on",
  HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
  HONE_LIVEBARN_PASSWORD: "test-only-password",
  HONE_OPENAI_API_KEY: "test-only",
};

function order(id: string, numbers: NumberLink[], confirmation?: string) {
  return runInDurableObject(workshop(), (_, { storage }) =>
    storage.transactionSync(() =>
      reviewOrder(
        storage,
        captain,
        runtime,
        [],
        [
          {
            id,
            gameId: "rally",
            level: "own",
            feeds: [],
            recording: { venue: "Test rink", surface: "East", view: "pano" },
            assignment: { expectedSide: "home", numbers },
          },
        ],
        confirmation,
      ),
    ),
  );
}

describe("Dated links and analyzed scrimmages", () => {
  it("reads the old chart before the color migration and rechecks existing jobs after it", () =>
    run((sql) => {
      analysis(sql, [{ ...red, personId: "t-b" }]);
      sql.exec(`DROP VIEW confirmed_scrimmage_film;
        DROP TABLE hone_numbers;
        CREATE TABLE hone_numbers (
          job TEXT NOT NULL REFERENCES hone_jobs(id) ON DELETE CASCADE,
          person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
          number INTEGER NOT NULL, goalie INTEGER NOT NULL, disputed INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(job,number), UNIQUE(job,person_id)
        );
        INSERT INTO hone_numbers(job,person_id,number,goalie) VALUES('job','t-b',0,0)`);
      for (const m of TEAM_SCHEMA_MIGRATIONS.filter((m) =>
        /^team-005[789]-/.test(m.name),
      ))
        m.run(sql);
      expect(mine(sql, "t-b")).toBe(8);
      const migration = TEAM_SCHEMA_MIGRATIONS.find(
        (m) => m.name === "team-0060-sweater-colors",
      );
      if (!migration) throw Error("Missing sweater migration");
      migration.run(sql);
      expect(mine(sql, "t-b")).toBeUndefined();
      expect(links(sql)).toHaveLength(2);
      expect(assigned(sql)).toEqual([]);
      sql.exec("UPDATE hone_jobs SET state='withdrawn',active=0");
      expect(mine(sql, "t-b")).toBe(8);
    }));

  it("imports no film of a player who asked to be left out, except by themself", () =>
    run((sql) => {
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-a',1)");
      expect(() => save(sql, reports)).toThrow(
        /^Choose another player for \d+\.$/,
      );
      expect(sql.exec("SELECT * FROM game_film").toArray()).toEqual([]);
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id) VALUES('captain','t-a')",
      );
      save(sql, reports);
      expect(sql.exec("SELECT * FROM game_film").toArray()).toHaveLength(2);
    }));

  it("checks both the player and the dated number before a reservation", async () => {
    const id = crypto.randomUUID();
    await expect(order(id, [{ ...red, personId: "t-b" }])).rejects.toThrow(
      /existing report/,
    );
    await expect(order(id, [red])).rejects.toThrow(/existing report/);
    await expect(order(id, [{ ...blue, number: 21 }])).rejects.toThrow(
      /existing report/,
    );
    const review = await order(id, [blue, red]);
    expect(review.dispatch).toEqual([]);
    await run((sql) => {
      sql.exec("UPDATE hone_scrimmages SET revision=revision+1");
    });
    await evictDurableObject(workshop());
    await expect(
      order(id, [blue, red], review.result.confirmation),
    ).rejects.toThrow(/changed/);
    await run((sql) => {
      expect(sql.exec("SELECT id FROM hone_jobs").toArray()).toEqual([]);
      expect(sql.exec("SELECT job_id FROM hone_budget_jobs").toArray()).toEqual(
        [],
      );
    });
    const { result } = await order(id, [blue, red]);
    const held = await order(id, [blue, red], result.confirmation);
    expect(held.dispatch).toHaveLength(1);
    expect(
      (await order(id, [blue, red], result.confirmation)).dispatch,
    ).toEqual([]);
    await run((sql) => {
      expect(assigned(sql)).toEqual(["t-a", "t-c"]);
      expect(mine(sql)).toBe(0);
    });
  });

  it("accepts only one of a simultaneous #8 chart link and #0 job for the same player", async () => {
    const id = crypto.randomUUID();
    const numbers = [{ ...red, personId: "t-b" }];
    const version = await run((sql) => {
      sql.exec("DELETE FROM hone_scrimmage_links");
      return scrimmageHistory(sql, captain)?.version;
    });
    const { result } = await order(id, numbers);
    const [job, chart] = await Promise.allSettled([
      order(id, numbers, result.confirmation),
      run((sql) =>
        linkScrimmage(sql, captain, {
          version,
          dates: [session.date],
          number: 8,
          person: "t-b",
        }),
      ),
    ]);
    expect(job.status).not.toBe(chart.status);
    if (job.status === "rejected")
      expect(job.reason.message).toMatch(/existing report/);
    if (chart.status === "rejected")
      expect(chart.reason.message).toMatch(/jersey reports/);
    await run((sql) => {
      const reserved = job.status === "fulfilled";
      expect(assigned(sql)).toEqual(reserved ? ["t-b"] : []);
      expect(mine(sql, "t-b")).toBe(reserved ? undefined : 8);
      expect(
        sql.exec("SELECT job_id FROM hone_budget_jobs").toArray(),
      ).toHaveLength(Number(reserved));
    });
  });

  it.each(["reserved", "running", "complete"])(
    "blocks an archived #8 and an analyzed #0 for one player while %s",
    (state) =>
      run((sql) => {
        analysis(sql, [{ ...red, personId: "t-b" }], state);
        expect(reviews(sql, "t-b")).toEqual([]);
        expect(mine(sql, "t-b")).toBeUndefined();
        expect(mine(sql)).toBeUndefined();
        expect(filmOverlaps(sql, "t")).toEqual([]);
        expect(links(sql)).toHaveLength(2);
        expect(assigned(sql)).toEqual([]);
        sql.exec("DELETE FROM hone_scrimmage_links");
        for (const [number, person] of [
          [8, "t-b"],
          [0, "t-a"],
        ] as const)
          expect(() =>
            linkScrimmage(sql, captain, {
              dates: [session.date],
              number,
              person,
              version: scrimmageHistory(sql, captain)?.version,
            }),
          ).toThrow(/jersey reports/);
        expect(links(sql)).toEqual([]);
        expect(assigned(sql)).toEqual(["t-b"]);
      }),
  );

  it("keeps both #0 sweaters and the original report for its explicitly confirmed owner", () =>
    run((sql) => {
      analysis(sql, [blue, red]);
      expect(mine(sql)).toBe(0);
      expect(mine(sql, "t-c")).toBeUndefined();
      expect(assigned(sql)).toEqual(["t-a", "t-c"]);
      expect(filmOverlaps(sql, "t")).toHaveLength(1);
      expect(scrimmageConflict(sql, "t", session.date, 0, "t-a")).toBe(false);
      expect(scrimmageConflict(sql, "t", session.date, 0, "t-c")).toBe(false);
      expect(scrimmageConflict(sql, "t", session.date, 0, "t-d")).toBe(true);
    }));

  it("accepts a chart after three #0 sweaters are confirmed and keeps them distinct through an import", () =>
    run((sql) => {
      sql.exec("DELETE FROM hone_scrimmage_links WHERE number=0");
      analysis(
        sql,
        [blue, red, { ...red, personId: "t-d", color: 16 }],
        "running",
      );
      linkScrimmage(sql, captain, {
        version: scrimmageHistory(sql, captain)?.version,
        dates: [session.date],
        number: 0,
        person: "t-a",
      });
      expect(mine(sql)).toBe(0);
      expect(assigned(sql)).toEqual(["t-a", "t-c", "t-d"]);
      save(sql, reports);
      expect(links(sql)).toEqual([]);
      expect(reviews(sql)).toEqual(["rally"]);
      expect(assigned(sql)).toEqual(["t-a", "t-c", "t-d"]);
    }));

  it("studies changed films again when a left-out player takes a chart number", () =>
    run((sql) => {
      sql.exec("DELETE FROM hone_scrimmage_links");
      analysis(sql, []);
      sql.exec(
        "INSERT INTO hone_path_films(team_id,film,job,parts) VALUES('t','game-job','job','[]')",
      );
      sql.exec(
        "INSERT INTO hone_number_fixes(team_id,film,path,first,moment,number,by,at) VALUES('t','game-job',1,0,0,22,'x',0)",
      );
      sql.exec(
        "INSERT OR REPLACE INTO hone_studies(team_id,source,status) VALUES('t','game-job','ready')",
      );
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-d',1)");
      // Only they may put themself on a number.
      sql.exec(
        "INSERT OR REPLACE INTO profiles(discord_id,person_id) VALUES('t-d','t-d')",
      );
      // Read once at the revision it has, as when the change was made.
      readChanged(sql, now);
      sql.exec(
        "UPDATE hone_studies SET status='ready' WHERE source='game-job'",
      );
      linkScrimmage(sql, captain, {
        version: scrimmageHistory(sql, captain)?.version,
        dates: [session.date],
        number: 8,
        person: "t-d",
      });
      readChanged(sql, now);
      expect(
        sql
          .exec("SELECT status FROM hone_studies WHERE source='game-job'")
          .one().status,
      ).toBe("queued");
    }));

  it("does not borrow the report owner's confirmation from another job", () =>
    run((sql) => {
      analysis(sql, [blue]);
      analysis(sql, [red], "running", "next");
      expect(mine(sql)).toBeUndefined();
      expect(mine(sql, "t-b")).toBe(8);
      expect(assigned(sql)).toEqual(["t-a"]);
    }));

  it.each(["reserved", "running", "complete"])(
    "retires only the matching dated link on a %s job dispute without a Rally report",
    async (state) => {
      await run((sql) => {
        analysis(sql, [blue, red], state);
        challenge(sql, player("t-c"), "rally");
        expect(mine(sql)).toBe(0);
        expect(revision(sql)).toBe(1);
        challenge(sql, player("t-a"), "rally");
        expect(revision(sql)).toBe(2);
        expect(links(sql)).toEqual([{ person_id: "t-b", number: 8 }]);
        sql.exec("UPDATE hone_jobs SET state='withdrawn',active=0");
        expect(sql.exec("SELECT job FROM hone_numbers").toArray()).toEqual([]);
      });
      await evictDurableObject(workshop());
      await run((sql) => {
        expect(mine(sql)).toBeUndefined();
        expect(reviews(sql)).toEqual([]);
        expect(mine(sql, "t-b")).toBe(8);
      });
    },
  );

  it("preserves unrelated numbers and ignores a stale disputed assignment", () =>
    run((sql) => {
      analysis(sql, [blue], "complete", "obsolete");
      sql.exec(
        "UPDATE hone_numbers SET disputed=1; UPDATE hone_jobs SET starts_at=starts_at-60",
      );
      analysis(sql, [{ ...blue, number: 8 }], "running");
      challenge(sql, player("t-a"), "rally");
      expect(links(sql)).toHaveLength(2);
      expect(revision(sql)).toBe(1);
    }));

  it("rolls back a job dispute and its dated link removal together", async () => {
    await run((sql) => analysis(sql, [blue, red], "running"));
    await expect(
      run((sql) => {
        challenge(sql, player("t-a"), "rally");
        expect(assigned(sql)).toEqual(["t-c"]);
        expect(links(sql)).toEqual([{ person_id: "t-b", number: 8 }]);
        throw new Error("abort correction");
      }),
    ).rejects.toThrow("abort correction");
    await run((sql) => {
      expect(assigned(sql)).toEqual(["t-a", "t-c"]);
      expect(mine(sql)).toBe(0);
      expect(revision(sql)).toBe(1);
    });
  });

  it("limits a dated dispute to the matching sweater on the current recording clock", () =>
    run((sql) => {
      analysis(sql, [blue], "complete", "obsolete");
      sql.exec("UPDATE hone_jobs SET ends_at=ends_at+60");
      analysis(sql, [blue], "reserved", "previous");
      sql.exec(
        "UPDATE hone_jobs SET starts_at=starts_at-86400,ends_at=ends_at-86400 WHERE id='previous'",
      );
      analysis(sql, [blue, red], "running");
      const current = sql
        .exec(
          `SELECT j.id FROM hone_scrimmages s
        JOIN games g ON ${sameSession} JOIN hone_jobs j ON ${scrimmageJob}
        WHERE s.team_id='t' AND s.local_date=?`,
          session.date,
        )
        .toArray();
      expect(current).toEqual([{ id: "job" }]);
      challenge(sql, player("t-a"), archived);
      expect(
        sql
          .exec("SELECT job,person_id FROM hone_numbers WHERE disputed=1")
          .toArray(),
      ).toEqual([{ job: "job", person_id: "t-a" }]);
      expect(links(sql)).toEqual([{ person_id: "t-b", number: 8 }]);
    }));

  it("withholds a previously playable clip after an overlapping report appears, even on restart", async () => {
    await run((sql) => {
      sql.exec("DELETE FROM hone_scrimmage_links");
      analysis(sql, [{ ...red, personId: "t-b" }]);
      sql.exec(
        `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
        VALUES('play','job','sample','rink',0,8,4,90,?)`,
        now + 60,
      );
      sql.exec(
        `INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at)
        VALUES('play','home','touch',1,1,?,4)`,
        printKey(red.number, red.color),
      );
      expect(evidence(sql, "t", now, "t-b", false).personal).toMatchObject([
        { key: "touch", seen: 1 },
      ]);
      expect(
        clipLocation(sql, "t", now, "t-b", false, undefined, "play"),
      ).not.toBeNull();
      sql.exec(
        "INSERT INTO hone_scrimmage_links VALUES('t',?,8,'t-b')",
        session.date,
      );
    });
    await evictDurableObject(workshop());
    await run((sql) => {
      expect(mine(sql, "t-b")).toBeUndefined();
      expect(evidence(sql, "t", now, "t-b", false).personal).toEqual([]);
      expect(evidence(sql, "t", now, undefined, true).players).toEqual([]);
      expect(
        clipLocation(sql, "t", now, "t-b", false, undefined, "play"),
      ).toBeNull();
      expect(
        clipLocation(sql, "t", now, undefined, true, undefined, "play"),
      ).toBeNull();
    });
  });

  it("checks both sweater confirmations again if a saved assignment is malformed", () =>
    run((sql) => {
      analysis(sql, [blue, red], "running");
      const owner = { number: 0, color: blue.color, goalie: false };
      const peer = { number: 0, color: red.color, goalie: false };
      for (const numbers of [
        [peer],
        [peer, owner, owner],
        [peer, { ...owner, color: "9" }],
        [peer, { ...owner, goalie: true }],
        [peer, { ...owner, number: 8 }],
        [peer, { ...owner, color: 0 }],
        [peer, null],
      ]) {
        sql.exec(
          "UPDATE hone_jobs SET request=?",
          JSON.stringify({ assignment: { numbers } }),
        );
        expect(mine(sql)).toBeUndefined();
        expect(assigned(sql)).toEqual([]);
      }
      sql.exec("UPDATE hone_jobs SET request='invalid'");
      expect(mine(sql)).toBeUndefined();
      expect(assigned(sql)).toEqual([]);
      sql.exec(
        "UPDATE hone_jobs SET request=?",
        JSON.stringify({ assignment: { numbers: [owner, peer] } }),
      );
      expect(mine(sql)).toBe(0);
      expect(assigned(sql)).toEqual(["t-a", "t-c"]);
    }));

  it("respects an explicit chart for a number-only job without using it to name a second player", () =>
    run((sql) => {
      analysis(sql, [{ number: 0, goalie: false, personId: "t-a" }]);
      expect(mine(sql)).toBe(0);
      expect(assigned(sql)).toEqual([]);
      expect(scrimmageConflict(sql, "t", session.date, 0, "t-c")).toBe(true);
      sql.exec("UPDATE hone_numbers SET person_id='t-c'");
      expect(mine(sql)).toBeUndefined();
      expect(mine(sql, "t-b")).toBe(8);
    }));

  it("withholds the second sweater when the chart owner is absent or disputed", () =>
    run((sql) => {
      analysis(sql, [blue, red]);
      sql.exec(`INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at)
        VALUES('rally','t-a','no_show','confirm','captain',0)`);
      expect(mine(sql)).toBeUndefined();
      expect(assigned(sql)).toEqual([]);
      sql.exec("UPDATE attendance SET status='here'");
      expect(assigned(sql)).toEqual(["t-a", "t-c"]);
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-a'");
      expect(mine(sql)).toBeUndefined();
      expect(assigned(sql)).toEqual([]);
      expect(mine(sql, "t-b")).toBe(8);
    }));

  it("does not apply an obsolete schedule, a different team or an unsuccessful job to an archive", () =>
    run((sql) => {
      seedTeam(sql, "u");
      analysis(sql, [red]);
      expect(mine(sql)).toBeUndefined();
      sql.exec("UPDATE hone_jobs SET team_id='u'");
      expect(mine(sql)).toBe(0);
      sql.exec("UPDATE hone_jobs SET team_id='t',starts_at=starts_at-1");
      expect(mine(sql)).toBe(0);
      sql.exec("UPDATE hone_jobs SET starts_at=starts_at+1,ends_at=ends_at-1");
      expect(mine(sql)).toBe(0);
      sql.exec("UPDATE hone_jobs SET ends_at=NULL");
      expect(mine(sql)).toBeUndefined();
      for (const state of [
        "failed",
        "cancelled",
        "uncertain",
        "complete",
        "withdrawn",
      ]) {
        sql.exec("UPDATE hone_jobs SET state=?,active=0", state);
        expect(mine(sql)).toBe(0);
      }
    }));

  it("binds the raw dated assignments and revision to the session, even for withheld links", () =>
    run((sql) => {
      const rows = [
        { person_id: "t-a", number: 0, goalie: 0, revision: 3 },
        { person_id: "t-b", number: 8, goalie: 0, revision: 3 },
      ];
      sql.exec("UPDATE hone_scrimmages SET revision=3");
      analysis(sql, [red]);
      expect(chartAssignments(sql, "rally")).toEqual(rows);
      expect(chartAssignments(sql, "missing")).toEqual([]);
      sql.exec("UPDATE games SET ends_at=?", session.startsAt);
      expect(chartAssignments(sql, "rally")).toEqual([]);
      existing(sql);
      expect(chartAssignments(sql, "rally")).toEqual(rows);
      sql.exec("UPDATE games SET kind='game'");
      expect(chartAssignments(sql, "rally")).toEqual([]);
    }));
});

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
