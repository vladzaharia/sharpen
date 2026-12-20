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
import { measuredGames } from "../src/team/coaching/control";
import {
  clipLocation,
  evidence,
  saveEvidence,
} from "../src/team/coaching/evidence";
import { assignedNumbers } from "../src/team/coaching/identity";
import type { NumberLink, ReviewedClip } from "../src/team/coaching/video-api";
import { decideReview } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.UTC(2030, 0, 15, 20) / 1000;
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
    for (const id of ["old", "keep", "other"]) seedGame(sql, "t", id, 1, {});
    sql.exec(`UPDATE games SET kind='practice',home=NULL;
    UPDATE games SET source='league',season_ref='s' WHERE id='old';
    UPDATE games SET status='scheduled' WHERE id='keep';
    INSERT INTO league_review(id,game_id,team_id,kind,subject,detail,created_at,updated_at)
      VALUES('merge','old','t','adopt','old','{"yours":["keep"]}',0,0);
    INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)`);
  }),
);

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

const blue = { personId: "t-a", number: 85, color: 14, goalie: false };
const red = { personId: "t-b", number: 85, color: 4, goalie: false };
const green = { personId: "t-c", number: 85, color: 7, goalie: false };
const swapped = [
  { ...blue, personId: red.personId },
  { ...red, personId: blue.personId },
];

function job(
  sql: SqlStorage,
  game: string,
  id: string,
  links: NumberLink[],
  state = "running",
) {
  const numbers = links.map(({ number, color, goalie }) => ({
    number,
    color,
    goalie,
  }));
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,
       starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote)
     SELECT ?1,team_id,id,id,'own',kind,'captain',?2,?3,?3,starts_at,ends_at,
      't','','Our team','Practice','home',?4,'{}' FROM games WHERE id=?5`,
    id,
    state,
    now,
    JSON.stringify({ assignment: { numbers } }),
    game,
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

// Separate the two colors by both timestamp and outcome. Neither account
// may inherit the other player's clips or measured control after a merge.
function deliver(
  sql: SqlStorage,
  id: string,
  plays: (NumberLink & { unit?: number[]; time?: number })[],
) {
  const clips: ReviewedClip[] = plays.map(
    ({ number, color: sweater, unit, time }, i) => {
      const at = time ?? 10 * i + 4;
      return {
        id: `play-${i}`,
        start: at - 4,
        end: at + 4,
        at,
        score: 90,
        angle: "rink",
        reads: [
          {
            at,
            side: "home",
            metric: "touch",
            observed: sweater === blue.color,
            confidence: 0.99,
            sideConfidence: 0.99,
            number,
            unit,
            numberConfidence: 0.99,
            sweater,
          },
        ],
        samples: [
          {
            start: at,
            end: at + 1,
            control: "home",
            number,
            sweater,
            visible: [number],
          },
        ],
      };
    },
  );
  saveEvidence(
    sql,
    {
      job: id,
      maxClips: clips.length,
      seconds: 3600,
      side: "home",
      practice: true,
      skatersOnly: false,
    },
    {
      coverage: {
        complete: false,
        mode: "clips",
        seconds: 60,
        sampledFrames: 300,
        intervals: [{ start: 0, end: 60 }],
      },
      usage: emptyUsage(),
      clips,
      reviewed: clips.length,
    },
    now,
  );
  sql.exec("UPDATE hone_jobs SET state='complete',active=1 WHERE id=?", id);
}

const conflicts = (sql: SqlStorage) =>
  sql
    .exec<{ key: string }>(
      "SELECT job||':'||person_id AS key FROM hone_numbers WHERE disputed=1 ORDER BY job,person_id",
    )
    .toArray()
    .map((r) => r.key);
const view = (sql: SqlStorage, person: string) =>
  evidence(sql, "t", now, person, false);

describe("reviewed assignments on a merged game", () => {
  it.each(["old", "keep"])(
    "withholds both players' reversed #85s when %s finishes late",
    async (late) => {
      const pending = await run((sql) => {
        if (late === "old") job(sql, "old", "late", swapped);
        job(sql, late === "old" ? "keep" : "old", "early", [blue, red]);
        if (late === "keep") job(sql, "keep", "late", swapped);
        deliver(sql, "early", [blue, red]);
        expect(view(sql, "t-a").personal).toMatchObject([{ seen: 1, hits: 1 }]);
        expect(view(sql, "t-b").personal).toMatchObject([{ seen: 1, hits: 0 }]);
        expect(view(sql, "t-a").times?.[0]?.players).toMatchObject([
          { id: "t-a", control: 1000 },
        ]);
        expect(view(sql, "t-b").times?.[0]?.players).toMatchObject([
          { id: "t-b", control: 1000 },
        ]);
        merge(sql);
        return sql.exec(`${assignedNumbers()} AND n.job='late'`).toArray();
      });
      await evictDurableObject(workshop());
      await run((sql) => {
        deliver(sql, "late", swapped);
        const clips = sql
          .exec<{ id: string }>("SELECT id FROM hone_clips")
          .toArray();
        for (const person of ["t-a", "t-b", "t-d"]) {
          const result = view(sql, person);
          expect(result.personal).toEqual([]);
          expect(result.team).toEqual([]);
          expect(result.times).toBeUndefined();
          for (const { id } of clips)
            expect(
              clipLocation(sql, "t", now, person, false, undefined, id),
            ).toBeNull();
        }
        expect(pending).toEqual([]);
        expect(clips).toHaveLength(2);
        expect(conflicts(sql)).toEqual([
          "early:t-a",
          "early:t-b",
          "late:t-a",
          "late:t-b",
        ]);
        expect(evidence(sql, "t", now, undefined, true).players).toEqual([]);
      });
    },
  );

  it("withholds the entire unit's clip on a conflicting #85 without hiding an independent play", () =>
    run((sql) => {
      const partner = {
        personId: "t-c",
        number: 17,
        color: blue.color,
        goalie: false,
      };
      const unit = { ...partner, unit: [17, 85] };
      job(sql, "old", "one", [blue, partner]);
      job(sql, "keep", "two", [{ ...blue, personId: "t-b" }, partner]);
      deliver(sql, "one", [unit, partner]);
      deliver(sql, "two", [unit]);
      const blocked = sql
        .exec<{ id: string }>("SELECT id FROM hone_clips WHERE source='play-0'")
        .toArray();
      expect(blocked).toHaveLength(2);
      for (const { id } of blocked)
        expect(
          clipLocation(sql, "t", now, "t-c", false, undefined, id),
        ).not.toBeNull();
      merge(sql);
      expect(conflicts(sql)).toEqual(["one:t-a", "two:t-b"]);
      expect(view(sql, "t-c").personal).toMatchObject([
        { seen: 1, games: [{ clips: [{ at: 14 }] }] },
      ]);
      for (const { id } of blocked)
        for (const staff of [false, true])
          expect(
            clipLocation(sql, "t", now, "t-c", staff, undefined, id),
          ).toBeNull();
    }));

  it.each([
    ["number", { ...blue, number: 0 }],
    ["color", { ...blue, color: 16 }],
    ["role", { ...blue, goalie: true }],
    ["owner", { ...blue, personId: "t-b" }],
    ["legacy owner", { personId: "t-b", number: 85, goalie: false }],
  ] as const)("withholds both assignments on a conflicting %s", (_, other) =>
    run((sql) => {
      job(sql, "old", "one", [blue]);
      job(sql, "keep", "two", [other]);
      merge(sql);
      expect(conflicts(sql)).toEqual(["one:t-a", `two:${other.personId}`]);
    }),
  );

  it("does not revive a disputed assignment through another copy of the same session", () =>
    run((sql) => {
      job(sql, "old", "one", [blue, red]);
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-a'");
      job(sql, "keep", "two", [blue, red]);
      merge(sql);
      expect(conflicts(sql)).toEqual(["one:t-a", "two:t-a"]);
    }));

  it("rolls the disputes back with the schedule move and handles a retried merge", async () => {
    await run((sql) => {
      job(sql, "old", "one", [blue]);
      job(sql, "keep", "two", [{ ...blue, personId: "t-b" }], "reserved");
      deliver(sql, "one", [blue]);
    });
    await runInDurableObject(workshop(), (_, state) => {
      const { storage } = state;
      expect(() =>
        storage.transactionSync(() => {
          merge(storage.sql);
          expect(conflicts(storage.sql)).toEqual(["one:t-a", "two:t-b"]);
          throw Error("cancel schedule change");
        }),
      ).toThrow("cancel schedule change");
    });
    await evictDurableObject(workshop());
    await run((sql) => {
      expect(conflicts(sql)).toEqual([]);
      expect(view(sql, "t-a").personal[0]?.games[0]?.id).toBe("old");
      merge(sql);
      expect(conflicts(sql)).toEqual(["one:t-a", "two:t-b"]);
      expect(view(sql, "t-a").personal).toEqual([]);
    });
  });

  it.each(["game", "playoff"])(
    "requires a unique owner across %s jobs even without sweater codes",
    (kind) =>
      run((sql) => {
        sql.exec("UPDATE games SET kind=?", kind);
        const slot = { personId: "t-a", number: 85, goalie: false };
        job(sql, "old", "one", [slot]);
        job(sql, "keep", "two", [{ ...slot, personId: "t-b" }]);
        merge(sql);
        expect(conflicts(sql)).toEqual(["one:t-a", "two:t-b"]);
      }),
  );

  it("keeps a different recording clock from invalidating the adopted session", () =>
    run((sql) => {
      sql.exec(
        "UPDATE games SET starts_at=starts_at-7200,ends_at=ends_at-7200 WHERE id='keep'",
      );
      job(sql, "old", "one", [blue, red]);
      job(sql, "keep", "two", swapped);
      deliver(sql, "one", [blue, red]);
      deliver(sql, "two", swapped);
      merge(sql);
      expect(conflicts(sql)).toEqual([]);
      expect(view(sql, "t-a").personal).toMatchObject([{ seen: 1, hits: 1 }]);
      expect(view(sql, "t-b").personal).toMatchObject([{ seen: 1, hits: 0 }]);
    }));

  it("disputes all competing jobs and preserves distinct colors, inactive attempts and unrelated games", () =>
    run((sql) => {
      job(sql, "old", "first", [blue, green]);
      deliver(sql, "first", [blue, green]);
      job(sql, "keep", "second", swapped, "reserved");
      job(sql, "keep", "third", [blue, red, green]);
      for (const state of ["failed", "cancelled", "uncertain", "complete"])
        job(sql, "old", state, [{ ...green, personId: "t-d" }], state);
      job(sql, "other", "other", swapped);
      merge(sql);
      expect(conflicts(sql)).toEqual([
        "first:t-a",
        "second:t-a",
        "second:t-b",
        "third:t-a",
        "third:t-b",
      ]);
      expect(view(sql, "t-c").personal).toMatchObject([{ seen: 1 }]);
    }));

  it("combines agreeing histories and keeps same-number teammates on their own colors", () =>
    run((sql) => {
      job(sql, "old", "left", [blue, red]);
      job(sql, "keep", "right", [green, blue]);
      deliver(sql, "left", [blue, red]);
      deliver(sql, "right", [green, blue]);
      merge(sql);
      expect(conflicts(sql)).toEqual([]);
      expect(view(sql, "t-a").personal).toMatchObject([
        { seen: 2, hits: 2, games: [{ id: "keep" }] },
      ]);
      for (const person of ["t-b", "t-c"]) {
        const { personal: mine, times } = view(sql, person);
        expect(mine).toMatchObject([{ seen: 1, hits: 0 }]);
        expect(times).toMatchObject([
          {
            id: "keep",
            players: [{ id: person, control: 1000, clock: { elapsed: 1000 } }],
          },
        ]);
        const id = mine[0]?.games[0]?.clips[0]?.id;
        if (!id) throw Error("Missing clip");
        expect(
          clipLocation(sql, "t", now, person, false, undefined, id),
        ).not.toBeNull();
        expect(
          clipLocation(sql, "t", now, "t-a", false, undefined, id),
        ).toBeNull();
      }
      // Both jobs cover blue, but each names a different controller at
      // each instant. Neither overlap has a consensus for blue or staff.
      expect(view(sql, "t-a").times).toBeUndefined();
      expect(evidence(sql, "t", now, undefined, true).times).toBeUndefined();
    }));

  it.each(["left", "right"])(
    "unions duplicate and partially overlapping intervals once when %s arrives first",
    async (first) => {
      await run((sql) => {
        const second = first === "left" ? "right" : "left";
        job(sql, "old", first, [red]);
        job(sql, "keep", second, [red]);
        deliver(sql, first, [red, { ...red, time: 9 }]);
        merge(sql);
        deliver(sql, second, [
          red,
          { ...red, time: 9.25 },
          { ...red, time: 20 },
        ]);
      });
      await evictDurableObject(workshop());
      await run((sql) => {
        for (const staff of [true, false]) {
          const times = evidence(sql, "t", now, "t-b", staff).times;
          expect(times).toMatchObject([
            {
              id: "keep",
              clock: { elapsed: 0 },
              players: [{ id: "t-b", control: 3250, clock: { elapsed: 3250 } }],
            },
          ]);
        }
        expect(view(sql, "t-a").times).toBeUndefined();
      });
    },
  );

  it("withholds only the disputed interval when two authorized jobs disagree on control", () =>
    run((sql) => {
      job(sql, "old", "left", [red, green]);
      job(sql, "keep", "right", [red, green]);
      deliver(sql, "left", [red]);
      deliver(sql, "right", [{ ...green, time: 4.25 }]);
      merge(sql);
      expect(view(sql, "t-b").times?.[0]?.players).toMatchObject([
        { id: "t-b", control: 250 },
      ]);
      expect(view(sql, "t-c").times?.[0]?.players).toMatchObject([
        { id: "t-c", control: 250 },
      ]);
      expect(
        evidence(sql, "t", now, undefined, true).times?.[0]?.players,
      ).toMatchObject([
        { id: "t-b", control: 250 },
        { id: "t-c", control: 250 },
      ]);
    }));

  it("never borrows another job's #85 assignment for a partially withdrawn recording", () =>
    run((sql) => {
      job(sql, "old", "left", [red, green]);
      job(sql, "keep", "right", [red]);
      deliver(sql, "left", [red, green]);
      deliver(sql, "right", [{ ...red, time: 20 }]);
      merge(sql);
      expect(view(sql, "t-b").times?.[0]?.players).toMatchObject([
        { id: "t-b", control: 2000 },
      ]);
      // Even when given the old clip rows, the clock must honor the
      // current assignment in the job that actually saw the skater.
      const rows = sql
        .exec<Parameters<typeof measuredGames>[2][number]>(
          `SELECT j.game_id game,c.job,c.id clip,c.samples,j.our_side,
           j.home_name,j.away_name,j.kind,1 observed
           FROM hone_clips c JOIN hone_jobs j ON j.id=c.job`,
        )
        .toArray();
      sql.exec(
        "UPDATE hone_numbers SET disputed=1 WHERE job='left' AND person_id='t-b'",
      );
      expect(
        measuredGames(sql, "t", rows, "t-b", false)[0]?.players,
      ).toMatchObject([{ id: "t-b", control: 1000 }]);
      expect(
        measuredGames(sql, "t", rows, undefined, true)[0]?.players,
      ).toMatchObject([
        { id: "t-c", control: 1000 },
        { id: "t-b", control: 1000 },
      ]);
      sql.exec(
        "UPDATE hone_jobs SET state='withdrawn',active=0 WHERE id='right'",
      );
      expect(measuredGames(sql, "t", rows, "t-b", false)).toEqual([]);
      expect(view(sql, "t-b").times).toBeUndefined();
      expect(view(sql, "t-c").times?.[0]?.players).toMatchObject([
        { id: "t-c", control: 1000 },
      ]);
    }));

  it("counts conflicting competitive play once as unknown in either order and rejects a changed owner", () =>
    run((sql) => {
      sql.exec("UPDATE games SET kind='game'");
      const slot = { personId: "t-b", number: 0, goalie: false };
      job(sql, "old", "left", [slot]);
      job(sql, "keep", "right", [slot]);
      sql.exec("UPDATE hone_jobs SET state='complete',active=1");
      merge(sql);
      const home = {
        game: "keep",
        job: "left",
        clip: "home",
        our_side: "home" as const,
        home_name: "Team",
        away_name: "Visitors",
        kind: "game",
        observed: 1,
        samples: JSON.stringify([
          { start: 4, end: 5, control: "home", number: 0, visible: [0] },
        ]),
      };
      const away = {
        ...home,
        job: "right",
        clip: "away",
        samples: JSON.stringify([
          { start: 4.5, end: 5.5, control: "away", visible: [0] },
        ]),
      };
      const clock = { elapsed: 1500, home: 500, away: 500, unknown: 500 };
      for (const rows of [
        [home, away],
        [away, home],
      ]) {
        expect(measuredGames(sql, "t", rows, "t-b", false)).toMatchObject([
          { clock, players: [{ id: "t-b", clock, control: 500 }] },
        ]);
        expect(measuredGames(sql, "t", rows, "t-c", false)).toMatchObject([
          { clock, players: [] },
        ]);
      }
      sql.exec("UPDATE hone_numbers SET person_id='t-c' WHERE job='right'");
      for (const person of ["t-b", "t-c"])
        expect(measuredGames(sql, "t", [home, away], person, false)).toEqual(
          [],
        );
    }));
});
