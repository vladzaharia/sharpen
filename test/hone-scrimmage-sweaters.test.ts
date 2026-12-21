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
import {
  initSweaters,
  sweaterAgrees,
} from "../src/team/coaching/scrimmage-sweaters";
import { scrimmageKey } from "../src/team/coaching/scrimmage-types";
import { scrimmageHistory } from "../src/team/coaching/scrimmages";
import { coachingPanel } from "../src/team/coaching/service";
import { replayOverlaps } from "../src/team/coaching/study-pairs";
import type { CoachingActor } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import { guildId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const date = "2030-01-13";
const earlier = "2030-01-06";
const session = scrimmageFixture(date);
const captain: CoachingActor = {
  guildId,
  teamId: "t",
  staff: true,
  userId: "captain",
  personId: "t-b",
  now: session.endsAt + 60,
  review: false,
  admin: false,
};
const member = { ...captain, userId: "member", staff: false, personId: "t-a" };
const run = <T>(fn: (sql: SqlStorage, store: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, st) => fn(st.storage.sql, st.storage));
function ready(sql: SqlStorage, d = date, colors = [4, 9]) {
  const jerseys = colors.map((color) => ({
    number: 0,
    color,
    seconds: 42,
    at: 17,
  }));
  sql.exec(
    "UPDATE hone_studies SET status='ready',motion=? WHERE team_id='t' AND source=?",
    JSON.stringify({ jerseys, pairs: [] }),
    scrimmageKey(d),
  );
}
const read = (actor = captain) => run((sql) => scrimmageHistory(sql, actor));
const write = (data: Record<string, unknown>, actor = captain) =>
  run((_, storage) => coachingPanel(storage, actor, data));
const sweater = async (color: number | null = 9) => ({
  action: "scrimmage-link",
  requestId: crypto.randomUUID(),
  version: (await read())?.version,
  number: 0,
  dates: [date],
  person: "t-a",
  confirmed: true,
  sweater: color,
});
const current = async () => (await read())?.sessions[0]?.links?.[0];
const colors = () =>
  run((sql) =>
    sql
      .exec(
        "SELECT local_date,number,color FROM hone_scrimmage_colors ORDER BY local_date",
      )
      .toArray(),
  );
function sessionJob(sql: SqlStorage, state: string, color: number) {
  sql.exec(
    `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,kind,status,source,created_at,updated_at)
    VALUES('g','t',?,?,'America/Los_Angeles',?,'16:20','scrimmage','final','manual',0,0)`,
    session.startsAt - 2400,
    session.endsAt,
    date,
  );
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,
    starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
    SELECT 'job',team_id,id,id,'own',kind,'captain',?1,1,1,starts_at,ends_at,'t','','T','O','home',?2,'{}',?1='complete' FROM games WHERE id='g'`,
    state,
    JSON.stringify({
      assignment: { numbers: [{ number: 0, color, goalie: false }] },
    }),
  );
  sql.exec(
    "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES('job','t-a',0,0,?)",
    color,
  );
}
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
    for (const d of [earlier, date]) {
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
        d,
        JSON.stringify(scrimmageFixture(d)),
      );
      sql.exec("INSERT INTO hone_scrimmage_links VALUES('t',?,0,'t-a')", d);
      ready(sql, d);
    }
  });
});

describe("Chart recordings", () => {
  it("retires links for a new recording even when the date and duration are identical", () =>
    run((sql) => {
      const replacement = scrimmageFixture(date);
      replacement.video.rink.id = "new-camera";
      sql.exec(
        "UPDATE hone_scrimmages SET report=? WHERE local_date=?",
        JSON.stringify(replacement),
        date,
      );
      expect(
        sql.exec("SELECT local_date FROM hone_scrimmage_links").toArray(),
      ).toEqual([{ local_date: earlier }]);
      expect(
        sql.exec("SELECT local_date FROM confirmed_scrimmage_film").toArray(),
      ).toEqual([{ local_date: earlier }]);
    }));
});

describe("Per-recording sweater confirmations", () => {
  it("shows a single connected choice only to current staff and never picks it automatically", async () => {
    await run((sql) => ready(sql, date, [9]));
    expect((await current())?.sweater).toEqual({ colors: [9] });
    expect((await read(member))?.sessions[0]).not.toHaveProperty("links");
    expect(
      (await read({ ...captain, readOnly: true }))?.sessions[0]?.links?.[0],
    ).not.toHaveProperty("sweater");
    expect(await colors()).toEqual([]);
    const old = await sweater();
    await run((sql) => sql.exec("UPDATE hone_studies SET status='queued'"));
    expect(await current()).not.toHaveProperty("sweater");
    await expect(write(old)).rejects.toThrow(/changed/);
    await expect(write(await sweater())).rejects.toThrow();
  });

  it("projects anonymous observations for the team and only the confirmed skater’s measured examples", async () => {
    const at = 10;
    const line = Array.from({ length: 7 }, (_, i) => [i * 28, 180]);
    const example = {
      kind: "wide",
      at,
      color: 9,
      number: 0,
      line,
      peer: line.map(([x]) => [x, -180]),
    };
    const team = [
      { kind: "wide", at, read: "Two skaters enter in separate lanes." },
    ];
    await run((sql) =>
      sql.exec(
        "UPDATE hone_studies SET lessons=? WHERE source=?",
        JSON.stringify({
          plays: [],
          highlights: [],
          observations: {
            team,
            positions: [
              example,
              { ...example, number: 8 },
              { ...example, at: 118.8 },
              { ...example, color: 4, at: 218 },
            ],
          },
        }),
        scrimmageKey(date),
      ),
    );
    const actor = async (a: CoachingActor = member) =>
      (await read(a))?.sessions[0];
    expect(await actor()).toMatchObject({ observations: team });
    expect(await actor()).not.toHaveProperty("positions");
    await write(await sweater());
    const mine = [{ ...example, shift: 1, end: 11.2 }];
    expect((await actor())?.positions).toEqual(mine);
    expect((await actor(captain))?.positions).toEqual(mine);
    expect(await actor({ ...member, personId: "t-b" })).not.toHaveProperty(
      "positions",
    );
    expect((await read(member))?.sessions[1]).not.toHaveProperty("positions");
    await write(await sweater(4));
    expect((await actor())?.positions).toEqual([
      { ...example, color: 4, at: 218, shift: 2, end: 219.2 },
    ]);
    await write(await sweater(null));
    expect(await actor()).not.toHaveProperty("positions");
    await write(await sweater());
    await run((sql) =>
      sql.exec("DELETE FROM hone_scrimmage_links WHERE local_date=?", date),
    );
    expect(await actor()).not.toHaveProperty("positions");
    expect(await actor()).toMatchObject({ observations: team });
    await run((sql) => sql.exec("UPDATE team_hone SET plus_granted=0"));
    expect(await read(member)).toBeUndefined();
  });
  it("returns the current viewer’s confirmed number and color only on its recording", async () => {
    expect((await read(member))?.sessions[0]).not.toHaveProperty("myColor");
    await write(await sweater(9));
    const mine = (await read(member))?.sessions;
    expect(mine?.[0]).toMatchObject({ myNumber: 0, myColor: 9 });
    expect(mine?.[0]).not.toHaveProperty("links");
    expect(mine?.[1]).not.toHaveProperty("myColor");
    expect((await read())?.sessions[0]).not.toHaveProperty("myColor");
    expect((await read({ ...member, staff: true }))?.sessions[0]?.myColor).toBe(
      9,
    );
    await run((sql) => ready(sql, date, [4]));
    expect((await read(member))?.sessions[0]).not.toHaveProperty("myColor");
    await run((sql) => ready(sql));
    await write(await sweater(null));
    expect((await read(member))?.sessions[0]).not.toHaveProperty("myColor");
  });

  it("confirms once across concurrency and restart, changes or clears only one date and preserves the link", async () => {
    const add = await sweater();
    await Promise.all([write(add), write(add)]);
    await evictDurableObject(workshop());
    await write(add);
    expect(await colors()).toEqual([{ local_date: date, number: 0, color: 9 }]);
    expect((await current())?.sweater).toEqual({ colors: [4, 9], color: 9 });
    await expect(
      write({ ...add, requestId: crypto.randomUUID(), sweater: 4 }),
    ).rejects.toThrow(/changed/);
    await write(await sweater(4));
    expect((await current())?.sweater?.color).toBe(4);
    await write(await sweater(null));
    expect(await colors()).toEqual([]);
    expect((await read(member))?.sessions.map((s) => s.myNumber)).toEqual([
      0, 0,
    ]);
    expect(
      await run((sql) =>
        sql
          .exec(
            "SELECT before,after FROM team_audit WHERE subject='scrimmage-link' AND person_id='t-a' AND actor_id='captain' ORDER BY id",
          )
          .toArray(),
      ),
    ).toEqual(
      [
        [null, 9],
        [9, 4],
        [4, null],
      ].map(([before, after]) => ({
        before: JSON.stringify([date, 0, before]),
        after: JSON.stringify([date, 0, after]),
      })),
    );
  });

  it("requires a fresh explicit single-date confirmation with the linked player and a measured color", async () => {
    const body = await sweater();
    for (const override of [
      { person: null },
      { person: "t-b" },
      { dates: [date, earlier] },
      { dates: ["2030-01-20"] },
      { number: 8 },
      { confirmed: undefined },
      { confirmed: false },
      ...[null, undefined, 0, 17, 1.3, "9", true, 3].map((sweater) => ({
        sweater,
      })),
    ])
      await expect(write({ ...body, ...override })).rejects.toThrow();
    for (const actor of [
      member,
      { ...captain, staff: false },
      { ...captain, admin: true },
      { ...captain, review: true },
      { ...captain, readOnly: true },
      { ...captain, userId: "another" },
    ])
      await expect(write(body, actor)).rejects.toThrow();
    await run((sql) => sql.exec("UPDATE team_hone SET plus_granted=0"));
    await expect(write(body)).rejects.toThrow();
    expect(await read()).toBeUndefined();
    expect(await colors()).toEqual([]);
  });

  it.each(["reserved", "running", "complete"])(
    "checks a %s job again on both confirmation and draft read",
    async (state) => {
      await write(await sweater(9));
      const stale = await sweater(4);
      await run((sql) => sessionJob(sql, state, 4));
      await expect(write(stale)).rejects.toThrow(/changed/);
      expect((await current())?.sweater?.colors).toEqual([4]);
      expect((await read(member))?.sessions[0]).not.toHaveProperty("myColor");
      const allowed = () =>
        run((sql) =>
          sql
            .exec(`SELECT c.color FROM confirmed_scrimmage_film f JOIN hone_scrimmage_colors c
        USING(team_id,local_date,number) WHERE ${sweaterAgrees("f", "c.color")}`)
            .toArray(),
        );
      expect(await allowed()).toEqual([]);
      await write(await sweater(4));
      expect(await allowed()).toEqual([{ color: 4 }]);
      await expect(write(await sweater(9))).rejects.toThrow();
      await run((sql) => sql.exec("UPDATE hone_numbers SET disputed=1"));
      expect(await current()).toEqual({
        number: 0,
        personId: "t-a",
        withheld: true,
      });
      await expect(write(await sweater(9))).rejects.toThrow();
      expect(await allowed()).toEqual([]);
    },
  );

  it("clears a previous confirmation on unlink, relink, and a player's dispute", async () => {
    await write(await sweater());
    const change = async (person: string | null) =>
      write({
        action: "scrimmage-link",
        requestId: crypto.randomUUID(),
        version: (await read())?.version,
        dates: [date],
        number: 0,
        person,
      });
    await change(null);
    expect(await colors()).toEqual([]);
    await expect(write(await sweater())).rejects.toThrow();
    await change("t-a");
    expect((await current())?.sweater).not.toHaveProperty("color");
    await write(await sweater());
    const game = scrimmageKey(date);
    const version = await run((_, store) => coachingPanel(store, member));
    if (!("reviewVersions" in version)) throw Error("Missing review");
    await write(
      {
        action: "dispute",
        requestId: crypto.randomUUID(),
        game,
        version: version.reviewVersions?.[game],
      },
      member,
    );
    expect(await colors()).toEqual([]);
  });

  it("requires two independent confirmations before a connected pair reaches draft review", async () => {
    await run((sql) => {
      sql.exec("INSERT INTO hone_scrimmage_links VALUES('t',?,8,'t-b')", date);
      const jerseys = [0, 8].map((number) => ({
        number,
        color: 9,
        seconds: 42,
        at: 17,
      }));
      sql.exec(
        "UPDATE hone_studies SET motion=? WHERE source=?",
        JSON.stringify({
          jerseys,
          pairs: [{ a: 0, b: 8, color: 9, seconds: 41, at: 17 }],
        }),
        scrimmageKey(date),
      );
      sql.exec(
        `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,kind,status,source,created_at,updated_at)
          VALUES('next','t',?,?,'America/Los_Angeles','2030-01-14','17:00','game','scheduled','manual',0,0)`,
        session.startsAt + 86400,
        session.endsAt + 86400,
      );
    });
    const pairs = () => run((sql) => replayOverlaps(sql, "t", "next"));
    expect(await pairs()).toEqual([]);
    await write(await sweater());
    expect(await pairs()).toEqual([]);
    await write({ ...(await sweater()), number: 8, person: "t-b" });
    expect(await pairs()).toMatchObject([
      { a: "t-a", b: "t-b", seconds: 41, source: scrimmageKey(date) },
    ]);
    await run((sql) => sessionJob(sql, "running", 4));
    expect(await pairs()).toEqual([]);
    await run((sql) =>
      sql.exec("UPDATE hone_jobs SET state='cancelled' WHERE id='job'"),
    );
    expect(await pairs()).toHaveLength(1);
    await write(await sweater(null));
    expect(await pairs()).toEqual([]);
  });

  it("does not revoke links or colors for an ignored replacement", async () => {
    await write(await sweater());
    await run((sql) => {
      sql.exec("INSERT INTO hone_scrimmage_links VALUES('t',?,8,'t-b')", date);
      sql.exec(
        "UPDATE OR IGNORE hone_scrimmage_links SET person_id='t-b' WHERE local_date=? AND number=0",
        date,
      );
      expect(
        sql.exec("SELECT color FROM hone_scrimmage_colors").toArray(),
      ).toEqual([{ color: 9 }]);
      sql.exec(
        "UPDATE OR IGNORE hone_scrimmages SET local_date=?,report=? WHERE local_date=?",
        earlier,
        JSON.stringify(scrimmageFixture(earlier)),
        date,
      );
      expect(
        sql
          .exec(
            "SELECT number FROM hone_scrimmage_links WHERE local_date=? ORDER BY number",
            date,
          )
          .toArray(),
      ).toEqual([{ number: 0 }, { number: 8 }]);
    });
    expect(await colors()).toHaveLength(1);
  });

  it("guards direct owner updates, replacement and deletion with foreign keys", () =>
    run((sql) => {
      initSweaters(sql);
      const add = (color: number) =>
        sql.exec(
          "INSERT INTO hone_scrimmage_colors VALUES('t',?,0,?)",
          date,
          color,
        );
      for (const invalid of [0, -1, 1.5, 17])
        expect(() => add(invalid)).toThrow();
      const empty = () =>
        expect(
          sql.exec("SELECT color FROM hone_scrimmage_colors").toArray(),
        ).toEqual([]);
      add(9);
      sql.exec(
        "UPDATE hone_scrimmage_links SET person_id='t-b' WHERE local_date=?",
        date,
      );
      empty();
      add(4);
      sql.exec(
        "INSERT OR REPLACE INTO hone_scrimmage_links VALUES('t',?,0,'t-a')",
        date,
      );
      empty();
      add(9);
      sql.exec("DELETE FROM hone_scrimmages WHERE local_date=?", date);
      empty();
      expect(() => add(4)).toThrow();
    }));

  it.each([
    "startsAt",
    "endsAt",
    "video.rink.start",
    "video.rink.id",
    "video.follow.start",
    "video.follow.id",
  ])(
    "preserves metadata edits and clears both links and studies after a change to %s",
    async (field) => {
      await write(await sweater());
      await run((sql) => {
        sql.exec(
          "UPDATE hone_scrimmages SET report=? WHERE local_date=?",
          JSON.stringify({ ...session, opponent: "Revised" }).replace(
            '"start":20',
            '"start":20.0',
          ),
          date,
        );
        expect(
          sql.exec("SELECT color FROM hone_scrimmage_colors").one().color,
        ).toBe(9);
        const update = field.endsWith(".id") ? "replacement" : 20.125;
        sql.exec(
          "UPDATE hone_scrimmages SET report=json_set(report,?,?) WHERE local_date=?",
          `$.${field}`,
          update,
          date,
        );
        expect(
          sql.exec("SELECT local_date FROM hone_scrimmage_links").toArray(),
        ).toEqual([{ local_date: earlier }]);
        expect(
          sql
            .exec(
              "SELECT status FROM hone_studies WHERE source=?",
              scrimmageKey(date),
            )
            .one().status,
        ).toBe("queued");
      });
      expect(await colors()).toEqual([]);
    },
  );
});
