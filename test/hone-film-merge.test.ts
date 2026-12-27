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
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import {
  clipLocation,
  evidence,
  saveEvidence,
} from "../src/team/coaching/evidence";
import { assignedNumbers } from "../src/team/coaching/identity";
import { printKey } from "../src/team/coaching/replay-print";
import type { NumberLink, ReviewedClip } from "../src/team/coaching/video-api";
import { playerFilm, saveFilm } from "../src/team/film";
import { decideReview } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.UTC(2030, 0, 15, 20) / 1000;
const rival = JSON.stringify(["p", "l", "s", "wolves"]);
const run = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => fn(state.storage.sql)),
  );

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());
beforeEach(() =>
  run((sql) => {
    seedTeam(sql, "t");
    for (const id of ["old", "keep"]) seedGame(sql, "t", id, 1, {});
    sql.exec(`UPDATE games SET source='league',season_ref='s',opponent_ref='wolves',home=1 WHERE id='old';
      UPDATE games SET status='scheduled' WHERE id='keep';
      INSERT INTO league_review(id,game_id,team_id,kind,subject,detail,created_at,updated_at)
        VALUES('merge','old','t','adopt','old','{"yours":["keep"]}',0,0)`);
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
  }),
);

function job(
  sql: SqlStorage,
  game: string,
  links: NumberLink[] = [
    { personId: "t-a", number: 0, goalie: false },
    { personId: "t-b", number: 8, goalie: false },
    { personId: "t-c", number: 31, goalie: true },
  ],
  id = "video",
) {
  const numbers = links.map(({ number, goalie, color }) => ({
    number,
    goalie,
    color,
  }));
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,
       starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote)
     SELECT ?4,team_id,id,id,'own',kind,'captain','running',?1,?1,
       starts_at,ends_at,'t',?2,'Our team',opponent,'home',?5,'{}' FROM games WHERE id=?3`,
    now,
    rival,
    game,
    id,
    JSON.stringify({ assignment: { numbers } }),
  );
  for (const link of links)
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?,?,?,?,?)",
      id,
      link.personId,
      link.number,
      Number(link.goalie),
      link.color ?? 0,
    );
}

const owner = { personId: "t-a", number: 85, color: 14, goalie: false };
const peer = { personId: "t-b", number: 85, color: 4, goalie: false };
function repeatedNumber(sql: SqlStorage, kind: string) {
  sql.exec("UPDATE games SET kind=?", kind);
  job(sql, "old", [owner, peer]);
}

function film(sql: SqlStorage, id: string, rows: [string, number, boolean?][]) {
  const game = sql
    .exec<Parameters<typeof saveFilm>[1]>("SELECT * FROM games WHERE id=?", id)
    .one();
  const reports = rows.map(([personId, number, goalie]) => ({
    personId,
    report: {
      number,
      role: goalie ? "goalie" : "skater",
      url: "",
      partners: [],
      shifts: 1,
      seconds: 40,
      longest: 40,
      goalsFor: 0,
      goalsAgainst: 0,
    },
  }));
  saveFilm(
    sql,
    game,
    { gameId: id, revision: game.gameday_revision, note: "", reports },
    "captain",
    now,
  );
}

function merge(sql: SqlStorage) {
  decideReview(
    sql,
    { access: { manager: true }, actorId: "manager", rank: () => null },
    now,
    "merge",
    "apply",
    "keep",
  );
}

const disputed = (sql: SqlStorage) =>
  sql
    .exec("SELECT number FROM hone_numbers WHERE disputed=1 ORDER BY number")
    .toArray()
    .map((r) => r.number);

// Both the individual and the unit carry a separate opponent observation.
// Losing the player must not turn either clip into team or opponent film.
function deliver(sql: SqlStorage) {
  const clips: ReviewedClip[] = [0, 8, 8].map((number, i) => {
    const start = 10 * i;
    const read = {
      at: start + 4,
      observed: true,
      confidence: 0.99,
      sideConfidence: 0.99,
    };
    return {
      id: `clip-${i}`,
      start,
      end: start + 8,
      at: read.at,
      score: 90,
      angle: "rink",
      reads: [
        {
          ...read,
          metric: "touch",
          side: "home",
          number,
          numberConfidence: 0.99,
          ...(i === 1 && { unit: [0, 8] }),
        },
        ...(i === 2
          ? []
          : [{ ...read, metric: "scout0" as const, side: "away" as const }]),
      ],
      ...(i === 0 && {
        samples: [
          {
            start: 2,
            end: 3,
            control: "home" as const,
            number,
            visible: [number],
          },
        ],
      }),
    };
  });
  saveEvidence(
    sql,
    {
      job: "video",
      maxClips: 3,
      seconds: 3600,
      skatersOnly: false,
      side: "home",
    },
    {
      clips,
      reviewed: clips.length,
      usage: emptyUsage(),
      coverage: {
        complete: false,
        mode: "clips",
        seconds: 30,
        sampledFrames: 150,
        intervals: [{ start: 0, end: 30 }],
      },
    },
    now,
  );
  sql.exec("UPDATE hone_jobs SET state='complete',active=1 WHERE id='video'");
}

describe("film assignments after a schedule merge", () => {
  it("has the surviving game's films named again", () =>
    run((sql) => {
      job(sql, "old");
      sql.exec("INSERT INTO hone_sheet_news VALUES('old')");
      merge(sql);
      expect(sql.exec("SELECT game_id FROM hone_sheet_news").toArray()).toEqual(
        [{ game_id: "keep" }],
      );
    }));

  it.each(["practice", "scrimmage"])(
    "allows both #85 sweaters when the %s report has an explicit, confirmed owner",
    (kind) =>
      run((sql) => {
        repeatedNumber(sql, kind);
        film(sql, "keep", [["t-a", 85]]);
        merge(sql);
        expect(disputed(sql)).toEqual([]);
        expect(playerFilm(sql, "t", "t-a", now)).toMatchObject([
          { gameId: "keep", number: 85 },
        ]);
        expect(playerFilm(sql, "t", "t-b", now)).toEqual([]);
        // The direct save path has the same semantics as adopting a chart.
        film(sql, "keep", [["t-a", 85]]);
        expect(disputed(sql)).toEqual([]);
      }),
  );

  it.each(["game", "playoff"])(
    "keeps a single owner per #85 for a %s even with different stored colors",
    (kind) =>
      run((sql) => {
        repeatedNumber(sql, kind);
        film(sql, "old", [["t-a", 85]]);
        expect(disputed(sql)).toEqual([85]);
        expect(
          sql.exec("SELECT person_id FROM hone_numbers WHERE disputed=1").one()
            .person_id,
        ).toBe("t-b");
      }),
  );

  it.each([
    ["missing owner", "DELETE FROM hone_numbers WHERE person_id='t-a'", 1],
    [
      "owner disputed",
      "UPDATE hone_numbers SET disputed=1 WHERE person_id='t-a'",
      2,
    ],
    ["legacy receipt", "UPDATE hone_jobs SET request='{}'", 1],
    [
      "unconfirmed color",
      "UPDATE hone_numbers SET color=0 WHERE person_id='t-a'",
      1,
    ],
    [
      "changed receipt",
      "UPDATE hone_jobs SET request=json_set(request,'$.assignment.numbers[0].color',8)",
      1,
    ],
    [
      "different owner role",
      "UPDATE hone_numbers SET goalie=1 WHERE person_id='t-a'",
      2,
    ],
  ] as const)(
    "withholds the other #85 on a number-only import with %s",
    (_, change, count) =>
      run((sql) => {
        repeatedNumber(sql, "practice");
        sql.exec(change);
        film(sql, "old", [["t-a", 85]]);
        expect(disputed(sql)).toEqual(Array(count).fill(85));
        expect(
          sql
            .exec("SELECT disputed FROM hone_numbers WHERE person_id='t-b'")
            .one().disputed,
        ).toBe(1);
      }),
  );

  it("does not use the report owner from an independent assignment to explain an ambiguous #85", () =>
    run((sql) => {
      sql.exec("UPDATE games SET kind='practice'");
      job(sql, "old", [peer]);
      job(sql, "keep", [owner], "separate");
      film(sql, "keep", [["t-a", 85]]);
      merge(sql);
      expect(disputed(sql)).toEqual([85]);
      expect(
        sql.exec("SELECT person_id FROM hone_numbers WHERE disputed=1").one()
          .person_id,
      ).toBe("t-b");
    }));

  it("checks the owner's actual role even when both sweaters are confirmed", () =>
    run((sql) => {
      sql.exec("UPDATE games SET kind='practice'");
      job(sql, "old", [peer, { ...owner, goalie: true }]);
      film(sql, "old", [["t-a", 85, true]]);
      expect(disputed(sql)).toEqual([]);
      film(sql, "old", [["t-a", 85]]);
      expect(disputed(sql)).toEqual([85, 85]);
      film(sql, "old", [["t-a", 85, true]]);
      expect(disputed(sql)).toEqual([85, 85]);
    }));

  it("checks the report owner against surviving attendance before making a sweater exception", () =>
    run((sql) => {
      repeatedNumber(sql, "practice");
      film(sql, "keep", [["t-a", 85]]);
      sql.exec(
        "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES ('old','t-a','no_show','confirm','captain',0)",
      );
      merge(sql);
      expect(playerFilm(sql, "t", "t-a", now)).toEqual([]);
      expect(disputed(sql)).toEqual([85]);
      expect(
        sql.exec("SELECT person_id FROM hone_numbers WHERE disputed=1").one()
          .person_id,
      ).toBe("t-b");
    }));

  it("does not turn the other sweater's temporary absence into a permanent dispute", () =>
    run((sql) => {
      repeatedNumber(sql, "practice");
      sql.exec(
        "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES ('old','t-b','no_show','confirm','captain',0)",
      );
      film(sql, "old", [["t-a", 85]]);
      const peerLinks = () =>
        sql.exec(`${assignedNumbers()} AND n.person_id='t-b'`).toArray();
      expect(peerLinks()).toEqual([]);
      sql.exec("UPDATE attendance SET status='here' WHERE person_id='t-b'");
      expect(peerLinks()).toMatchObject([
        { person_id: "t-b", number: printKey(peer.number, peer.color) },
      ]);
      expect(disputed(sql)).toEqual([]);
    }));

  it("does not use a conflicting owner from either job to justify the second sweater", () =>
    run((sql) => {
      repeatedNumber(sql, "practice");
      job(sql, "keep", [{ ...owner, color: 7 }], "separate");
      film(sql, "keep", [["t-a", 85]]);
      merge(sql);
      expect(disputed(sql)).toEqual([85, 85, 85]);
    }));

  it("does not confuse the survivor's previous scrimmage with the newly adopted date", () =>
    run((sql) => {
      repeatedNumber(sql, "scrimmage");
      film(sql, "old", [["t-a", 85]]);
      const previous = scrimmageFixture("2030-01-06");
      sql.exec(
        "UPDATE games SET local_date=?,starts_at=?,ends_at=? WHERE id='keep'",
        previous.date,
        previous.startsAt,
        previous.startsAt + 3600,
      );
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
        previous.date,
        JSON.stringify(previous),
      );
      sql.exec(
        "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES('t',?,0,'t-a')",
        previous.date,
      );
      merge(sql);
      expect(disputed(sql)).toEqual([]);
      expect(playerFilm(sql, "t", "t-a", now).map((r) => r.number)).toEqual([
        85, 0,
      ]);
    }));

  it.each(["old", "keep"])(
    "checks every assignment when the reviewed reports started on %s",
    (id) =>
      run((sql) => {
        job(sql, id === "old" ? "keep" : "old");
        film(sql, id, [
          ["t-d", 0],
          ["t-b", 9],
          ["t-c", 31],
        ]);
        expect(disputed(sql)).toEqual([]);
        merge(sql);
        expect(disputed(sql)).toEqual([0, 8, 31]);
        expect(sql.exec("SELECT game_id,fixture FROM hone_jobs").one()).toEqual(
          {
            game_id: "keep",
            fixture: id === "old" ? "keep" : "old",
          },
        );
      }),
  );

  it("uses only the surviving report set and never reverses an earlier dispute", () =>
    run((sql) => {
      film(sql, "old", [["t-d", 8]]);
      job(sql, "keep");
      film(sql, "keep", [
        ["t-a", 0],
        ["t-c", 31, true],
      ]);
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE number=0");
      merge(sql);
      expect(disputed(sql)).toEqual([0]);
      expect(playerFilm(sql, "t", "t-d", now)).toEqual([]);
      expect(playerFilm(sql, "t", "t-a", now)).toMatchObject([
        { gameId: "keep", number: 0 },
      ]);
    }));

  it.each([
    ["game", "2030-01-01", false],
    ["scrimmage", "2030-01-02", false],
    ["scrimmage", "2030-01-01", true],
  ] as const)(
    "checks a dated chart only against the adopted %s on %s",
    (kind, date, applies) =>
      run((sql) => {
        job(sql, "old");
        const session = scrimmageFixture("2030-01-01");
        sql.exec("UPDATE games SET kind='scrimmage' WHERE id='keep'");
        sql.exec(
          "UPDATE games SET kind=?,local_date=? WHERE id='old'",
          kind,
          date,
        );
        sql.exec(
          "INSERT INTO game_film VALUES('keep','t-d',?)",
          JSON.stringify(session.skaters[0]),
        );
        merge(sql);
        expect(disputed(sql)).toEqual(applies ? [0] : []);
        expect(playerFilm(sql, "t", "t-d", now)).toHaveLength(applies ? 1 : 0);
        expect(
          sql.exec("SELECT * FROM hone_scrimmage_links").toArray(),
        ).toEqual([]);
      }),
  );

  it.each(["before", "after"])(
    "withholds personal and unit clips delivered %s the merge",
    async (when) => {
      await run((sql) => {
        job(sql, "old");
        film(sql, "keep", [["t-d", 0]]);
        if (when === "before") {
          deliver(sql);
          expect(evidence(sql, "t", now, "t-a", false).personal[0]?.seen).toBe(
            1,
          );
        }
        merge(sql);
      });
      await evictDurableObject(workshop());
      await run((sql) => {
        if (when === "after") deliver(sql);
        const view = evidence(sql, "t", now, "t-a", true, rival);
        expect(view.personal).toEqual([]);
        expect(view.players).toMatchObject([{ id: "t-b" }]);
        expect(view.team).toMatchObject([{ key: "touch", seen: 1 }]);
        expect(view.scouts).toEqual([]);
        expect(view.times).toBeUndefined();
        const clips = sql
          .exec<{ id: string }>(
            "SELECT id FROM hone_clips WHERE source<>'clip-2'",
          )
          .toArray();
        expect(clips).toHaveLength(when === "before" ? 2 : 0);
        for (const { id } of clips)
          expect(
            clipLocation(sql, "t", now, "t-b", false, rival, id),
          ).toBeNull();
      });
    },
  );
});

it.each([
  ["takes the absorbed game's automatic order", [], "absorbed"],
  ["keeps its own automatic order", ["keep"], "survivor"],
])("a merged game %s", (_, survivors, job) =>
  run((sql) => {
    const add = (game: string, id: string) =>
      sql.exec(
        "INSERT INTO hone_film_auto(team_id,game_id,job,attempts,at) VALUES('t',?,?,1,?)",
        game,
        id,
        now,
      );
    add("old", "absorbed");
    for (const game of survivors) add(game, "survivor");
    merge(sql);
    expect(
      sql.exec("SELECT game_id,job FROM hone_film_auto").toArray(),
    ).toEqual([{ game_id: "keep", job }]);
  }),
);
