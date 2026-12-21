import { env, evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { Env } from "../src/env";
import { positionView } from "../src/team/coaching/practice-reads";
import { historyPrefix } from "../src/team/coaching/replays";
import { scrimmageResources } from "../src/team/coaching/scrimmage-resources";
import { scrimmageKey } from "../src/team/coaching/scrimmage-types";
import { coachingPanel } from "../src/team/coaching/service";
import {
  drainStudies,
  type StudyLessons,
} from "../src/team/coaching/study-index";
import { studyWake } from "../src/team/coaching/study-store";
import {
  type CoachingActor,
  type HoneData,
  honeView,
} from "../src/team/coaching/view";
import { playerFilm } from "../src/team/film";
import { teamModule } from "../src/team/module";
import { claimPlayer } from "../src/team/players";
import { guildId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const date = "2030-01-13";
const earlier = "2030-01-06";
const game = scrimmageKey(date);
const now = Date.UTC(2030, 0, 21, 12) / 1000;
const actor = (name: string, staff = false) =>
  ({
    guildId,
    teamId: "t",
    userId: `account-${name}`,
    personId: `t-${name}`,
    now,
    staff,
    review: false,
    admin: false,
  }) satisfies CoachingActor;
const player = actor("a");
const teammate = actor("b");
const captain = actor("c", true);
const db = <T>(fn: (sql: SqlStorage, storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, { storage }) => fn(storage.sql, storage));
const read = (as: CoachingActor = player) => db((sql) => honeView(sql, as));
const film = (as = player) =>
  db((sql) => playerFilm(sql, as.teamId, as.personId, now));
const write = (as: CoachingActor, body: Record<string, unknown>) =>
  db((_, storage) => coachingPanel(storage, as, body));
const session = (data: HoneData, day = date) => {
  const row = data.scrimmages?.sessions.find((s) => s.date === day);
  if (!row) throw new Error(`Missing chart on ${day}`);
  return row;
};

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());
beforeEach(async () => {
  await workshop().bootstrap(guildId);
  await db((sql) => {
    seedTeam(sql, "t");
    seedTeam(sql, "u");
    sql.exec(`INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1),('u',1,1);
      INSERT INTO profiles(discord_id,person_id,roles) VALUES
        ('account-a','t-a','[]'),('account-b','t-b','[]'),('account-c','t-c','[]');
      INSERT INTO members(id,name) VALUES('account-a','A'),('account-b','B'),('account-c','C');
      INSERT INTO player_kinds(person_id,team_id,kind,source,updated_by,updated_at)
        VALUES ('t-a','t','goalie','self','account-a',0);
      INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,position,first_seen,last_seen)
        VALUES ('p','l','s','mine-t','ref-t-a','0','G',1,1),
               ('p','l','s','mine-t','ref-t-b','31','S',1,1),
               ('p','l','s','mine-u','ref-u-a','00','S',1,1)`);
  });
});

// Import after the current roster is established. No seeded chart assignments.
function archive(sql: SqlStorage, day = date, team = "t") {
  sql.exec(
    "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES(?,?,?)",
    team,
    day,
    JSON.stringify(scrimmageFixture(day)),
  );
}
const add = () => db((sql) => archive(sql));

function study(sql: SqlStorage) {
  const lessons: StudyLessons = {
    plays: [
      {
        index: 0,
        step: 1,
        at: 31.625,
        start: 25,
        end: 36,
        drill: 1,
        count: 3,
        title: "Outlet",
        cue: "Look low.",
        rep: "Pass to the open side.",
      },
    ],
    highlights: [119, 210].map((at) => ({
      kind: "goal",
      before: at - 1,
      at,
      after: at + 1,
    })),
  };
  const motion = {
    jerseys: [{ number: 31, color: 4, seconds: 42, at: 12 }],
    pairs: [],
  };
  sql.exec(
    "UPDATE hone_studies SET status='ready',lessons=?,motion=? WHERE team_id='t' AND source=?",
    JSON.stringify(lessons),
    JSON.stringify(motion),
    game,
  );
}

describe("Automatic jersey matches for dated team scrimmages", () => {
  it("uses the current team’s #0 over global #7 and a goalie profile, independently of another team's #00", async () => {
    await add();
    expect(await film()).toMatchObject([
      {
        gameId: game,
        personId: "t-a",
        kind: "scrimmage",
        number: 0,
        role: "skater",
        seconds: 207,
        shiftStarts: [0, 210],
      },
    ]);
    const me = await read();
    expect(session(me).myNumber).toBe(0);
    expect(session(me).myColor).toBeUndefined();
    expect(me.reviews).toMatchObject([
      {
        gameId: game,
        number: 0,
        kind: "scrimmage",
        role: "skater",
        official: null,
        url: "",
      },
    ]);
    expect(me.reviewVersions?.[game]).toBeTruthy();
    expect(me.practice.priorities).toContain(me.reviews?.[0]?.drill);
    const inNet = positionView(me, false);
    expect(inNet.practice.position).toBe("goalie");
    expect(inNet.practice.priorities).not.toContain(me.reviews?.[0]?.drill);
    expect(inNet.scrimmages).toBeUndefined();
    expect(positionView(me, false, "skater").practice.priorities).toContain(
      me.reviews?.[0]?.drill,
    );
    const staff = await read(captain);
    expect(session(staff).links).toMatchObject([
      { number: 0, personId: "t-a", automatic: true },
    ]);
    expect(session(staff).links?.[0]?.withheld).toBeUndefined();
    expect(staff.reviews).toMatchObject([
      { personId: "t-a", number: 0, gameId: game },
    ]);
    expect(me).toMatchObject({ last: null, next: null });
    await db((sql) => {
      for (const table of [
        "games",
        "attendance",
        "game_film",
        "game_player_stats",
        "hone_jobs",
      ])
        expect(sql.exec(`SELECT count(*) n FROM ${table}`).one().n, table).toBe(
          0,
        );
      expect(
        sql.exec("SELECT number FROM people WHERE id='t-a'").one().number,
      ).toBe("7");
    });
  });

  it("adds personal report and shift context only for the wearer, leaving the team’s examples available", async () => {
    await db((sql) => {
      archive(sql);
      study(sql);
    });
    const me = await read();
    expect(session(me).myNumber).toBe(0);
    const report = me.learning?.cards.find((c) => c.source === "report");
    expect(report).toMatchObject({
      role: "skater",
      lesson: { ice: { i: me.reviews?.[0]?.drill, net: false } },
      samples: [
        {
          game,
          session: "scrimmage",
          fact: me.reviews?.[0]?.plan.strength,
          jump: { kind: "report", game },
        },
      ],
    });
    const marks = (data: HoneData) =>
      scrimmageResources(session(data), data.learning)
        .map(({ jump, shift }) => [jump.at, shift])
        .sort(([a], [b]) => (a ?? 0) - (b ?? 0));
    expect(marks(me)).toEqual([
      [31.625, 1],
      [119, undefined],
      [210, 2],
    ]);
    expect(me.evidence?.personal).toEqual([]);
    const friend = await read(teammate);
    expect(friend.reviews).toEqual([]);
    expect(friend.scrimmages).not.toHaveProperty("roster");
    expect(friend.scrimmages).not.toHaveProperty("version");
    expect(session(friend)).not.toHaveProperty("myNumber");
    expect(session(friend)).not.toHaveProperty("links");
    expect(JSON.stringify([friend.scrimmages, friend.learning])).not.toMatch(
      /account-a|t-a|Player t-a/,
    );
    for (const viewer of [friend, await read(captain)]) {
      expect(marks(viewer)).toEqual([
        [31.625, undefined],
        [119, undefined],
        [210, undefined],
      ]);
      expect(viewer.learning?.cards.some((c) => c.source === "report")).toBe(
        false,
      );
    }
  });

  it.each(["0", "00"])(
    "withholds both teammates when another active roster row has #%s",
    async (number) => {
      await db((sql) => {
        sql.exec(
          "UPDATE league_roster SET roster_number=? WHERE player_ref='ref-t-b'",
          number,
        );
        archive(sql);
      });
      for (const as of [player, teammate]) {
        expect(session(await read(as)).myNumber).toBeUndefined();
        expect(await film(as)).toEqual([]);
      }
      expect(session(await read(captain)).links).toEqual([]);
    },
  );
});

async function unassigned(as = player, day = date) {
  const data = await read(as);
  const id = scrimmageKey(day);
  expect(session(data, day).myNumber).toBeUndefined();
  expect(data.reviews?.some((r) => r.gameId === id)).toBe(false);
  expect(data.reviewVersions?.[id]).toBeUndefined();
  expect((await film(as)).some((r) => r.gameId === id)).toBe(false);
  expect(
    data.learning?.cards
      .filter((c) => c.samples.some((s) => s.game === id))
      .every(
        (c) =>
          c.source !== "report" &&
          c.samples.every((s) => s.shift === undefined),
      ) ?? true,
  ).toBe(true);
}

async function change(number: number, person: string | null, day = date) {
  return {
    requestId: crypto.randomUUID(),
    action: "scrimmage-link",
    number,
    person,
    dates: [day],
    version: (await read(captain)).scrimmages?.version,
  };
}
function dispute(data: HoneData) {
  return {
    requestId: crypto.randomUUID(),
    action: "dispute",
    game,
    version: data.reviewVersions?.[game],
  };
}

describe("Dated evidence and current eligibility", () => {
  it("matches #08 to the team's #8 chart and ignores #31 seen only on camera", async () => {
    await db((sql) => {
      sql.exec(`UPDATE league_roster SET roster_number='08' WHERE player_ref='ref-t-a';
        UPDATE league_roster SET roster_number='8' WHERE player_ref='ref-u-a'`);
      archive(sql);
      study(sql);
    });
    expect(session(await read()).myNumber).toBe(8);
    // #31 was seen on camera but does not have a skater report.
    await unassigned(teammate);
    expect(session(await read(captain)).links).toMatchObject([
      { number: 8, personId: "t-a" },
    ]);
  });

  it("does not borrow a report from another team or a future session", async () => {
    await db((sql) => {
      archive(sql, date, "u");
      archive(sql, "2030-01-27");
    });
    for (const as of [player, captain]) {
      const data = await read(as);
      expect(data.scrimmages).toBeUndefined();
      expect(data.reviews).toEqual([]);
    }
    expect(await film()).toEqual([]);
  });

  it("never rebuilds old chart assignments from today's roster when migration records are lost", async () => {
    const later = "2030-01-20";
    await add();
    expect(session(await read()).myNumber).toBe(0);
    await db((sql) => {
      sql.exec(`DELETE FROM player_league_links WHERE person_id='t-a';
        UPDATE league_roster SET removed_at=10 WHERE player_ref='ref-t-a';
        UPDATE league_roster SET roster_number='0' WHERE player_ref='ref-t-b';
        DROP TABLE _migrations`);
    });
    await evictDurableObject(workshop());
    await unassigned(player);
    await unassigned(teammate);
    await db((sql) => {
      expect(
        sql
          .exec(
            "SELECT 1 FROM _migrations WHERE name='team-0062-scrimmage-roster'",
          )
          .toArray(),
      ).toHaveLength(1);
      archive(sql, later);
    });
    expect(session(await read(teammate), later).myNumber).toBe(0);
  });

  it("does not turn partner, goal or camera data into a missing skater's report", async () => {
    await db((sql) => {
      const chart = scrimmageFixture(date);
      chart.skaters = chart.skaters.filter((s) => s.number !== 0);
      chart.goals = [{ at: 30, forTeam: false, onIce: [0, 8] }];
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
        date,
        JSON.stringify(chart),
      );
      study(sql);
      sql.exec(
        "UPDATE hone_studies SET motion=json_set(motion,'$.jerseys[0].number',0)",
      );
    });
    await unassigned();
    expect(session(await read(captain)).links).toEqual([]);
  });

  it.each([
    ["no account", "DELETE FROM profiles WHERE person_id='t-a'"],
    ["departed account", "UPDATE members SET left_at=1 WHERE id='account-a'"],
    [
      "unlinked league player",
      "DELETE FROM player_league_links WHERE person_id='t-a'",
    ],
    [
      "disputed player link",
      "UPDATE player_league_links SET conflict='changed' WHERE person_id='t-a'",
    ],
    [
      "disputed team link",
      "UPDATE team_league_links SET conflict='changed' WHERE team_id='t'",
    ],
    [
      "removed roster row",
      "UPDATE league_roster SET removed_at=2 WHERE player_ref='ref-t-a'",
    ],
    [
      "removed season",
      "INSERT INTO league_seasons(provider,league_ref,season_ref,discovered_at,removed_at) VALUES('p','l','s',1,2)",
    ],
    [
      "older season only",
      "INSERT INTO team_league_links(team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at) VALUES('t','p','l','new','mine-t','test',2)",
    ],
    [
      "no team numeral",
      "UPDATE league_roster SET roster_number='' WHERE player_ref='ref-t-a'",
    ],
  ])("refuses a matching global number with %s", async (_, update) => {
    await db((sql) => {
      sql.exec("UPDATE people SET number='0' WHERE id='t-a'");
      sql.exec(update);
      archive(sql);
    });
    await unassigned();
    expect(session(await read(captain)).links).toEqual([]);
  });

  it.each([
    ["profile loss", "DELETE FROM profiles WHERE person_id='t-a'"],
    ["departure", "UPDATE members SET left_at=2 WHERE id='account-a'"],
    [
      "a conflicting player link",
      "UPDATE player_league_links SET conflict='changed' WHERE person_id='t-a'",
    ],
    [
      "a new unlinked teammate wearing #00",
      `INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen)
       VALUES ('p','l','s','mine-t','unlinked','00',2,2)`,
    ],
  ])(
    "revokes an existing claim after %s and refuses an open confirmation",
    async (_, update) => {
      await add();
      expect(session(await read()).myNumber).toBe(0);
      const pending = await change(0, null);
      await db((sql) => {
        sql.exec(update);
      });
      await unassigned();
      await expect(write(captain, pending)).rejects.toThrow();
      await evictDurableObject(workshop());
      await unassigned();
      expect((await read(captain)).reviews).toEqual([]);
    },
  );

  it("never transfers a dated jersey when the current season reassigns it", async () => {
    await add();
    const me = await read();
    expect(session(me).myNumber).toBe(0);
    const pending = await change(0, null);
    await db((sql) => {
      sql.exec(`UPDATE league_roster SET roster_number=CASE player_ref
        WHEN 'ref-t-a' THEN '31' ELSE '0' END WHERE league_team_ref='mine-t'`);
    });
    await evictDurableObject(workshop());
    await unassigned(teammate);
    await unassigned();
    await expect(write(player, dispute(me))).rejects.toThrow();
    await expect(write(captain, pending)).rejects.toThrow();
    expect((await read(captain)).reviews).toEqual([]);
  });

  it("withholds only the conflicting session until attendance is resolved", async () => {
    await db((sql) => {
      archive(sql, earlier);
      archive(sql);
    });
    expect((await film()).map((f) => f.gameId)).toEqual([
      game,
      scrimmageKey(earlier),
    ]);
    await db((sql) => {
      const s = scrimmageFixture(date);
      sql.exec(
        `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,kind,status,source,created_at,updated_at)
        VALUES ('rally','t',?,?,'America/Los_Angeles',?,'17:00','scrimmage','final','manual',0,0)`,
        s.startsAt,
        s.endsAt,
        date,
      );
      sql.exec(`INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at)
        VALUES ('rally','t-a','no_show','confirm','account-c',1)`);
    });
    await unassigned();
    expect(session(await read(), earlier).myNumber).toBe(0);
    await db((sql) => {
      sql.exec(
        "UPDATE attendance SET status='late',disagreement='sheet-absent'",
      );
    });
    await unassigned();
    await db((sql) => {
      sql.exec("UPDATE attendance SET resolved_at=2");
    });
    expect(session(await read()).myNumber).toBe(0);
  });
});

describe("Corrections to automatic matches", () => {
  it.each(["staff unlink", "player dispute"])(
    "keeps a %s across retries, reopening and eviction until a fresh manual correction",
    async (action) => {
      await db((sql) => {
        archive(sql, earlier);
        archive(sql);
        study(sql);
      });
      const before = await read();
      expect(session(before).myNumber).toBe(0);
      const card = before.learning?.cards.find(
        (c) => c.source === "report" && c.samples[0]?.game === game,
      );
      expect(card).toBeDefined();
      await write(player, {
        action: "focus",
        id: card?.id,
        version: before.learning?.version,
        requestId: crypto.randomUUID(),
      });
      expect((await read()).learning?.personal?.id).toBe(card?.id);
      const unlink = await change(0, null);
      const challenge = dispute(before);
      const [as, request] =
        action === "staff unlink"
          ? ([captain, unlink] as const)
          : ([player, challenge] as const);
      await Promise.all([write(as, request), write(as, request)]);
      await unassigned();
      expect(session(await read(), earlier).myNumber).toBe(0);
      expect((await read()).learning?.personal).toBeUndefined();
      expect(session(await read(captain)).links).toEqual([]);
      await evictDurableObject(workshop());
      await write(as, request);
      await unassigned();
      expect(session(await read(captain)).links).toEqual([]);
      const relink = await change(0, player.personId);
      await write(captain, relink);
      const after = await read();
      expect(session(after).myNumber).toBe(0);
      expect(
        session(await read(captain)).links?.[0]?.automatic,
      ).toBeUndefined();
      expect(after.reviewVersions?.[game]).not.toBe(
        before.reviewVersions?.[game],
      );
      expect(after.learning?.personal).toBeUndefined();
      await expect(
        write(player, { ...challenge, requestId: crypto.randomUUID() }),
      ).rejects.toThrow(/changed/);
      await expect(
        write(captain, { ...unlink, requestId: crypto.randomUUID() }),
      ).rejects.toThrow(/changed/);
      await write(as, request);
      expect(session(await read()).myNumber).toBe(0);
    },
  );

  it("keeps older dated corrections available even after the review picker fills", async () => {
    const earliest = "2029-12-01";
    const id = scrimmageKey(earliest);
    await db((sql) => {
      archive(sql, earliest);
      for (let i = 2; i <= 29; i++)
        archive(sql, `2029-12-${String(i).padStart(2, "0")}`);
    });
    const before = await read();
    expect(before.reviews?.some((r) => r.gameId === id)).toEqual(false);
    expect(session(before, earliest).myNumber).toEqual(0);
    const version = before.reviewVersions?.[id];
    expect(version).toBeTruthy();
    const body = {
      action: "dispute",
      game: id,
      version,
      requestId: crypto.randomUUID(),
    };
    await db((sql) => {
      sql.exec(
        "UPDATE hone_scrimmages SET revision=revision+1 WHERE local_date=?",
        earliest,
      );
    });
    await expect(write(player, body)).rejects.toThrow(/changed/);
    const updated = (await read()).reviewVersions?.[id];
    expect(updated).not.toBe(version);
    await write(player, {
      ...body,
      version: updated,
      requestId: crypto.randomUUID(),
    });
    await evictDurableObject(workshop());
    await unassigned(player, earliest);
    expect(session(await read(), "2029-12-02").myNumber).toBe(0);
  });

  it.each([true, false])(
    "uses an existing class roster after a real player claim only on confirmation (team role %s)",
    async (holdsRole) => {
      await db((sql) => {
        sql.exec(`DELETE FROM player_league_links WHERE person_id='t-a';
          UPDATE people SET name='Alex Example' WHERE id='t-a';
          INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at)
          VALUES('t','role-t','test',0);
          INSERT INTO league_players(provider,league_ref,player_ref,name,seen_at)
          VALUES('p','l','ref-t-a','Alex Example',1);
          INSERT INTO link_suggestions(kind,subject_id,target_ref,confidence,evidence,source,created_at)
          VALUES('player-league','t-a','p:l:ref-t-a',0.85,'{}','system',1)`);
        archive(sql);
        study(sql);
      });
      expect((await read()).scrimmages?.reviewRoster).toBe(true);
      await unassigned();
      expect(
        await db((sql, storage) =>
          storage.transactionSync(() =>
            claimPlayer(
              sql,
              player.personId,
              "p:l:ref-t-a",
              { id: player.userId, roles: holdsRole ? ["role-t"] : [] },
              now,
            ),
          ),
        ),
      ).toBe(holdsRole ? "linked" : "claimed");
      await evictDurableObject(workshop());
      const me = await read();
      expect(me.scrimmages?.reviewRoster).toBeUndefined();
      if (!holdsRole) return await unassigned();
      expect(session(me).myNumber).toBe(0);
      expect(me.reviews).toMatchObject([
        { gameId: game, number: 0, role: "skater" },
      ]);
      expect(me.reviewVersions?.[game]).toBeTruthy();
      expect(session(await read(captain)).links).toMatchObject([
        { number: 0, personId: player.personId, automatic: true },
      ]);
    },
  );

  it("offers the existing league claim only to the unlinked player on that team", async () => {
    await add();
    await db((sql) => {
      sql.exec(`DELETE FROM player_league_links WHERE person_id='t-b';
        INSERT INTO link_suggestions(kind,subject_id,target_ref,confidence,evidence,source,created_at)
        VALUES('player-league','t-b','p:l:ref-u-a',0.7,'{}','system',1)`);
    });
    expect((await read(teammate)).scrimmages?.reviewRoster).toBeUndefined();
    await db((sql) => {
      sql.exec(
        "UPDATE link_suggestions SET target_ref='p:l:ref-t-b' WHERE subject_id='t-b'",
      );
    });
    expect((await read(teammate)).scrimmages?.reviewRoster).toBe(true);
    expect((await read()).scrimmages?.reviewRoster).toBeUndefined();
    expect(
      (await read({ ...teammate, staff: true })).scrimmages?.reviewRoster,
    ).toBeUndefined();
    expect(
      (await read({ ...teammate, readOnly: true })).scrimmages?.reviewRoster,
    ).toBeUndefined();
    await unassigned(teammate);
    await db((sql) => {
      sql.exec(
        "UPDATE link_suggestions SET source='claim' WHERE subject_id='t-b'",
      );
    });
    expect((await read(teammate)).scrimmages?.reviewRoster).toBeUndefined();
    await db((sql) => {
      sql.exec(
        "UPDATE link_suggestions SET source='system' WHERE subject_id='t-b'",
      );
      sql.exec(
        "INSERT INTO player_league_links(person_id,provider,league_ref,player_ref,confirmed_by,confirmed_at) VALUES('t-b','p','l','ref-t-b','test',1)",
      );
    });
    expect((await read(teammate)).scrimmages?.reviewRoster).toBeUndefined();
  });
  it("preserves a staff exception on one date without overriding either manual link", async () => {
    await db((sql) => {
      archive(sql, earlier);
      archive(sql);
    });
    expect(session(await read()).myNumber).toBe(0);
    await write(captain, await change(0, null));
    await write(captain, await change(8, player.personId));
    await write(captain, await change(0, teammate.personId));
    await evictDurableObject(workshop());
    expect((await film()).map((r) => [r.gameId, r.number])).toEqual([
      [game, 8],
      [scrimmageKey(earlier), 0],
    ]);
    expect(session(await read(teammate)).myNumber).toBe(0);
    expect(session(await read()).myNumber).toBe(8);
    await expect(
      write(captain, await change(0, player.personId)),
    ).rejects.toThrow();
    await expect(write(captain, await change(8, "t-d"))).rejects.toThrow();
    expect(session(await read(captain)).links).toMatchObject([
      { number: 0, personId: "t-b" },
      { number: 8, personId: "t-a" },
    ]);
  });

  it("rechecks the film grant for the chart, player review, lesson and both open corrections", async () => {
    await db((sql) => {
      archive(sql);
      study(sql);
    });
    const before = await read();
    expect(session(before).myNumber).toBe(0);
    const pending = await change(0, null);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    for (const as of [player, captain]) {
      const hidden = await read(as);
      expect(hidden.scrimmages).toBeUndefined();
      expect(hidden.reviews).toBeUndefined();
      expect(hidden.learning).toBeUndefined();
    }
    expect(await film()).toEqual([]);
    await expect(write(captain, pending)).rejects.toThrow();
    await expect(write(player, dispute(before))).rejects.toThrow();
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1 WHERE team_id='t'");
    });
    expect(session(await read()).myNumber).toBe(0);
  });
});

it("publishes only the newer study after a dispute while the first lease reads a highlight", async () => {
  await add();
  const before = await read();
  expect(session(before).myNumber).toBe(0);
  const chart = scrimmageFixture(date);
  const prefix = historyPrefix(guildId, "t", chart);
  const key = `${prefix}highlights.json`;
  const bucket = (env as Env).HONE_FILM;
  const index = {
    version: 1,
    seconds: chart.endsAt - chart.startsAt,
    parts: [{ start: 0, seconds: 20 }],
  };
  const highlight = (at: number) =>
    JSON.stringify([{ kind: "goal", before: at - 1, at, after: at + 1 }]);
  await bucket.put(`${prefix}index.json`, JSON.stringify(index));
  await bucket.put(key, highlight(4));
  const lease = await db(async (sql, storage) => {
    const allowed = () => true;
    const delayed = {
      async get(path: string) {
        const file = await bucket.get(path);
        if (path === key) {
          coachingPanel(storage, player, dispute(before));
          const wake = studyWake(sql);
          if (wake === undefined) throw new Error("Missing retry");
          await bucket.put(key, highlight(12));
          await drainStudies(storage, bucket, guildId, allowed, wake);
        }
        return file;
      },
    };
    await drainStudies(storage, delayed, guildId, allowed, now * 1000);
    return sql
      .exec(
        "SELECT status,lease,attempts FROM hone_studies WHERE team_id='t' AND source=?",
        game,
      )
      .one();
  });
  expect(lease).toEqual({ status: "ready", lease: 2, attempts: 0 });
  await evictDurableObject(workshop());
  await unassigned();
  const data = await read();
  expect(scrimmageResources(session(data), data.learning)).toMatchObject([
    { jump: { kind: "replay", id: game, at: 12 }, shift: undefined },
  ]);
  await write(captain, await change(0, player.personId));
  const corrected = await read();
  expect(
    scrimmageResources(session(corrected), corrected.learning),
  ).toMatchObject([{ jump: { kind: "replay", id: game, at: 12 }, shift: 1 }]);
});
