import { env, evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Env } from "../src/env";
import { InputError } from "../src/errors";
import type { KitChange, StudyKits } from "../src/team/coaching/learning-types";
import { countedFor } from "../src/team/coaching/record/grant";
import { scrimmageKey } from "../src/team/coaching/scrimmage-types";
import { drainStudies } from "../src/team/coaching/study-index";
import {
  digest,
  kitChoices,
  updateKits,
} from "../src/team/coaching/study-library";
import type { StudyMotion } from "../src/team/coaching/study-motion";
import { replayOverlaps } from "../src/team/coaching/study-pairs";
import type { CoachingActor } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import { setOverride } from "../src/team/ranks";
import { guildId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.UTC(2030, 0, 15, 20) / 1000;
const captain: CoachingActor = {
  teamId: "t",
  guildId,
  userId: "coach",
  personId: "t-c",
  staff: true,
  admin: false,
  review: false,
  now,
};
const coach = {
  id: captain.userId,
  roles: [],
  permissions: "0",
  name: "Coach",
};
const alternate = { ...coach, id: "alternate" };
const player = { ...coach, id: "player" };
const db = <T>(fn: (sql: SqlStorage, store: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx.storage));

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const motion: StudyMotion = {
  // Both sides have a #0 and #8. Only an explicit side choice can select a pair.
  jerseys: [9, 4].flatMap((color) =>
    [0, 8].map((number) => ({ number, color, seconds: 90, at: 45 })),
  ),
  pairs: [
    { a: 0, b: 8, color: 9, seconds: 60, at: 30 },
    { a: 0, b: 8, color: 4, seconds: 20, at: 70 },
  ],
};

function ready(sql: SqlStorage, source: string, data = motion) {
  expect(
    sql.exec(
      "UPDATE hone_studies SET status='ready',motion=? WHERE team_id='t' AND source=?",
      JSON.stringify(data),
      source,
    ).rowsWritten,
  ).toBe(1);
}

function recording(
  sql: SqlStorage,
  id = "own",
  kind: "game" | "playoff" | "scrimmage" = "game",
  home = true,
) {
  seedGame(sql, "t", id, kind === "game" ? 3 : 2, {});
  sql.exec(
    "UPDATE games SET local_date=date(starts_at,'unixepoch'),kind=?,home=? WHERE id=?",
    kind,
    Number(home),
    id,
  );
  const session = kind === "scrimmage";
  const numbers = [0, 8].map((number) => ({
    number,
    goalie: false,
    ...(session && { color: 9 }),
  }));
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
        home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
     SELECT id,team_id,id,id,'own',kind,'coach','complete',ends_at,ends_at,starts_at,ends_at,
        iif(home,team_id,json_array('name','wolves')),iif(home,json_array('name','wolves'),team_id),
        iif(home,'Team t',opponent),iif(home,opponent,'Team t'),iif(home,'home','away'),?,'{}',1,?
     FROM games WHERE id=?`,
    JSON.stringify({
      assignment: { numbers, expectedSide: home ? "home" : "away" },
    }),
    JSON.stringify({ complete: false, replay: { parts: 4, mapped: true } }),
    id,
  );
  sql.exec(
    "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?1,'t-a',0,0,?2),(?1,'t-b',8,0,?2)",
    id,
    session ? 9 : 0,
  );
  ready(sql, `game-${id}`);
}

beforeEach(async () => {
  vi.setSystemTime(now * 1000);
  await workshop().bootstrap(guildId);
  await db((sql) => {
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES('coach','t-c','[]'),('alternate','t-d','[]'),('player','t-a','[]')",
    );
    setOverride(
      sql,
      { administrator: true },
      "t",
      "t-c",
      "captain",
      "test",
      undefined,
      { captainRoleId: "", alternateRoleId: "" },
    );
    setOverride(
      sql,
      { administrator: true },
      "t",
      "t-d",
      "alternate",
      "test",
      undefined,
      { captainRoleId: "", alternateRoleId: "" },
    );
    recording(sql);
  });
});

const choices = (actor = captain) => db((sql) => kitChoices(sql, actor));
const panel = (body?: Record<string, unknown>, actor = coach) =>
  workshop().honePanel(actor, "gameday", "t", body);
const overlaps = () => db((sql) => replayOverlaps(sql, "t"));
function change(
  { id, version }: StudyKits,
  home: number | null = 9,
  away: number | null = 4,
) {
  return {
    action: "study-colors",
    id,
    version,
    home,
    away,
    requestId: crypto.randomUUID(),
  } satisfies KitChange & { requestId: string };
}
async function current(id = "game-own") {
  const row = (await choices()).find((r) => r.id === id);
  if (!row) throw new Error(`Missing kit choice for ${id}`);
  return row;
}

// Seed an import predating automatic dispute flags. Calling saveFilm here
// would retire the old assignment before exercising either read guard.
function importRow(
  sql: SqlStorage,
  game: string,
  person: string,
  number: number,
  role = "skater",
) {
  const report = {
    ...scrimmageFixture("2030-01-12").skaters[0],
    url: "",
    number,
    role,
    partners: [],
  };
  sql.exec(
    "INSERT INTO game_film VALUES(?,?,?)",
    game,
    person,
    JSON.stringify(report),
  );
}

const stored = () =>
  db((sql) => ({
    colors: sql
      .exec(
        "SELECT home_color home,away_color away,revision FROM hone_studies WHERE source='game-own'",
      )
      .one(),
    game: sql
      .exec<{ revision: number }>(
        "SELECT gameday_revision revision FROM games WHERE id='own'",
      )
      .one().revision,
    lineup: sql
      .exec("SELECT state,published_slots FROM rosters WHERE game_id='own'")
      .one(),
    audit: sql
      .exec(
        "SELECT before,after,actor_id,at FROM team_audit WHERE team_id='t' AND subject='film' ORDER BY id",
      )
      .toArray(),
  }));

describe("Recording-specific sweater choices", () => {
  it("offers the same choice for a scrimmage against a team from outside alone", async () => {
    await db((sql) => recording(sql, "s", "scrimmage"));
    const offered = async () => (await choices()).map((r) => r.id);
    expect(await offered()).toContain("game-s");
    const row = await current("game-s");
    expect(row).toMatchObject({ title: "Wolves", choices: [4, 9] });
    await panel(change(row));
    expect(await current("game-s")).toMatchObject({ home: 9, away: 4 });
    // Blue against White is named too: staff say that both sides are ours.
    const whom = () => db((sql) => countedFor(sql, "game-s"));
    expect(await whom()).toBe(9);
    await panel(change(await current("game-s"), 0, 0));
    expect(await current("game-s")).toMatchObject({ both: true });
    expect(await whom()).toBe("both");
    await panel(change(await current("game-s"), null, null));
    expect((await current("game-s")).both).toBeUndefined();
    // A game is against another team whatever anybody says.
    expect((await current()).mayBeBoth).toBeUndefined();
    expect(await panel(change(await current(), 0, 0))).toHaveProperty("error");
    // A team of the server's, or no team at all: both sides are ours, and nothing is asked.
    await db((sql) => {
      sql.exec("INSERT INTO teams(id,name) VALUES('w','Wolves')");
      sql.exec("UPDATE games SET opponent_team_id='w' WHERE id='s'");
    });
    expect(await offered()).not.toContain("game-s");
    await db((sql) =>
      sql.exec(
        "UPDATE games SET opponent_team_id=NULL,opponent='' WHERE id='s'",
      ),
    );
    expect(await offered()).not.toContain("game-s");
  });

  it("requires explicit confirmation for each side, even for matching jersey numbers on both teams", async () => {
    await db((sql) => recording(sql, "away", "playoff", false));
    expect(await choices()).toEqual([
      {
        id: "game-away",
        title: "Wolves",
        startsAt: now - 2 * 86400,
        choices: [4, 9],
        ourSide: "away",
        version: expect.any(String),
      },
      {
        id: "game-own",
        title: "Wolves",
        startsAt: now - 3 * 86400,
        choices: [4, 9],
        ourSide: "home",
        version: expect.any(String),
      },
    ]);
    expect(await overlaps()).toEqual([]);
    const saved = await panel(change(await current()));
    expect(saved).toMatchObject({
      result: {
        studyKits: [{ id: "game-away" }, { id: "game-own", home: 9, away: 4 }],
      },
    });
    expect(await overlaps()).toMatchObject([
      { game: "own", a: "t-a", b: "t-b", seconds: 60 },
    ]);
    await panel(change(await current("game-away")));
    expect(await overlaps()).toMatchObject([
      { game: "own", seconds: 60 },
      { game: "away", seconds: 20 },
    ]);
  });

  it.each([
    ["a different owner", "t-d", 0, "skater"],
    ["a changed number", "t-a", 7, "skater"],
    ["a changed role", "t-a", 0, "goalie"],
  ] as const)(
    "rechecks a historical import with %s even when the original assignment was never flagged",
    async (_, person, number, role) => {
      const pending = change(await current());
      await db((sql) => importRow(sql, "own", person, number, role));
      const result = await panel(pending);
      expect(await overlaps()).toEqual([]);
      expect(result).toHaveProperty("error");
      expect(await choices()).toEqual([]);
    },
  );
});

describe("The other team's number taken out of a game", () => {
  it("leaves our season pair whole when the colors are corrected afterwards", async () => {
    await panel(change(await current(), 4, 9));
    expect(
      await workshop().platformForgetOther("t", "own", 8, "100000000000000900"),
    ).toEqual({ done: true });
    await panel(change(await current(), 9, 4));
    expect(await overlaps()).toMatchObject([
      { game: "own", a: "t-a", b: "t-b", seconds: 60 },
    ]);
  });
});

describe("What a study holds", () => {
  const study = () =>
    db((sql) =>
      sql
        .exec<Record<string, SqlStorageValue>>(
          "SELECT * FROM hone_studies WHERE source='game-own'",
        )
        .one(),
    );

  it("is read as before with both sides in it, and nothing else in it changes", async () => {
    const before = await study();
    const row = await current();
    const { guildId, teamId, userId, personId } = captain;
    expect(row.version).toBe(
      digest([
        ...[guildId, teamId, userId, personId],
        {
          id: "game-own",
          side: "home",
          starts: row.startsAt,
          title: "Wolves",
          rev: 0,
          edition: before.id,
          home: null,
          away: null,
          options: "[9,4]",
          assignments: '[[0,"t-a"],[8,"t-b"]]',
        },
      ]),
    );
    await panel(change(row));
    await panel(change(await current(), 4, 9));
    expect(await study()).toEqual({
      ...before,
      home_color: 4,
      away_color: 9,
      revision: 2,
    });
    expect(await overlaps()).toMatchObject([{ game: "own", seconds: 20 }]);
  });

  it("offers both colors beside our own rows, and wakes to read the map again after a choice", async () => {
    const colors = [4, 9];
    await db((sql) =>
      ready(sql, "game-own", {
        colors,
        jerseys: motion.jerseys.filter((j) => j.color === 9),
        pairs: motion.pairs.filter((p) => p.color === 9),
      }),
    );
    expect((await current()).choices).toEqual(colors);
    await panel(change(await current()));
    expect(await overlaps()).toMatchObject([{ game: "own", seconds: 60 }]);
    await db((_, store) => store.deleteAlarm());
    await panel(change(await current(), 4, 9));
    expect(await overlaps()).toEqual([]);
    expect(
      (await db((_, store) => store.getAlarm())) ?? Infinity,
    ).toBeLessThanOrEqual(now * 1000 + 250);
    // Its film is not there any more.
    await db((_, store) =>
      drainStudies(
        store,
        (env as Env).HONE_FILM,
        guildId,
        () => true,
        now * 1000 + 250,
      ),
    );
    expect(await study()).toMatchObject({
      status: "ready",
      motion: JSON.stringify({ colors, jerseys: [], pairs: [] }),
      progress: null,
      check_at: null,
    });
    expect((await current()).choices).toEqual(colors);
  });
});

describe("Assignment and recording changes", () => {
  it("withdraws a saved pair on a conflicting import but allows a matching report and number reuse on a different date", async () => {
    await db((sql) => {
      recording(sql, "away", "playoff", false);
      importRow(sql, "away", "t-d", 0);
      importRow(sql, "own", "t-a", 0);
    });
    expect((await choices()).map((c) => c.id)).toEqual(["game-own"]);
    await panel(change(await current()));
    expect(await overlaps()).toMatchObject([
      { game: "own", a: "t-a", b: "t-b", seconds: 60 },
    ]);
    const pending = change(await current(), 4, 9);
    await db((sql) => importRow(sql, "own", "t-d", 8));
    expect(await overlaps()).toEqual([]);
    expect(await panel(pending)).toHaveProperty("error");
    await panel(change(await current(), null, null));
    expect((await stored()).colors).toEqual({
      home: null,
      away: null,
      revision: 2,
    });
    expect(await choices()).toEqual([]);
  });

  it("keeps own scrimmages and dated charts on per-player sweaters, even alongside a matching competitive replay", async () => {
    const report = scrimmageFixture("2030-01-13");
    const source = scrimmageKey(report.date);
    await db((sql) => {
      recording(sql, "session", "scrimmage");
      // Our own: no team from outside is named.
      sql.exec("UPDATE games SET opponent='' WHERE id='session'");
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
        report.date,
        JSON.stringify(report),
      );
      ready(sql, source);
      sql.exec(
        "INSERT INTO hone_scrimmage_links VALUES('t',?,0,'t-a'),('t',?,8,'t-b')",
        report.date,
        report.date,
      );
      sql.exec(
        "INSERT INTO hone_scrimmage_colors VALUES('t',?,0,9),('t',?,8,9)",
        report.date,
        report.date,
      );
    });
    const body = change(await current());
    expect((await choices()).map((c) => c.id)).toEqual(["game-own"]);
    for (const id of ["game-session", source])
      expect(await panel({ ...body, id })).toHaveProperty("error");
    expect(await overlaps()).toMatchObject([
      { game: "session", seconds: 60 },
      { game: source, seconds: 60 },
    ]);
    await panel(body);
    await db((sql) => {
      expect(
        sql
          .exec(
            "SELECT source FROM hone_studies WHERE home_color IS NOT NULL OR away_color IS NOT NULL",
          )
          .toArray(),
      ).toEqual([{ source: "game-own" }]);
      expect(
        sql
          .exec(
            "SELECT number,color FROM hone_scrimmage_colors ORDER BY number",
          )
          .toArray(),
      ).toEqual([
        { number: 0, color: 9 },
        { number: 8, color: 9 },
      ]);
      importRow(sql, "session", "t-d", 0);
    });
    expect((await overlaps()).map((p) => p.game)).toEqual(["own", source]);
    await db((sql) => {
      sql.exec("DELETE FROM game_film");
      sql.exec(
        "UPDATE hone_jobs SET request=json_set(request,'$.assignment.numbers[0].color',4) WHERE id='session'",
      );
      ready(sql, "game-session");
    });
    expect((await overlaps()).map((p) => p.game)).toEqual(["own", source]);
  });

  it("separates two scrimmage #0s only when the same recording confirms both sweaters and the imported owner is eligible", async () => {
    await db((sql) => {
      recording(sql, "session", "scrimmage");
      importRow(sql, "session", "t-d", 0);
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie,color) VALUES('session',0,'t-d',0,4)",
      );
    });
    expect(await overlaps()).toEqual([]);
    await db((sql) => {
      sql.exec(`UPDATE hone_jobs SET request=json_insert(request,'$.assignment.numbers[#]',
        json('{"number":0,"color":4,"goalie":false}')) WHERE id='session'`);
      ready(sql, "game-session");
    });
    expect(await overlaps()).toMatchObject([
      { game: "session", a: "t-a", b: "t-b", seconds: 60 },
    ]);
    await db((sql) => {
      sql.exec(
        "UPDATE hone_numbers SET disputed=1 WHERE job='session' AND person_id='t-d'",
      );
    });
    expect(await overlaps()).toEqual([]);
    await db((sql) => {
      sql.exec("UPDATE hone_numbers SET disputed=0");
      sql.exec(
        "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES('session','t-d','no_show','confirm','coach',0)",
      );
    });
    expect(await overlaps()).toEqual([]);
  });

  it("checks an overlapping historical scrimmage against the same recording before using an assigned print", async () => {
    const report = scrimmageFixture("2030-01-13");
    await db((sql) => {
      recording(sql, "session", "scrimmage");
      sql.exec(
        "UPDATE games SET starts_at=?,ends_at=? WHERE id='session'",
        report.startsAt,
        report.endsAt,
      );
      sql.exec(
        "UPDATE hone_jobs SET starts_at=?,ends_at=? WHERE id='session'",
        report.startsAt,
        report.endsAt,
      );
      ready(sql, "game-session");
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
        report.date,
        JSON.stringify(report),
      );
    });
    expect(await overlaps()).toMatchObject([{ game: "session", seconds: 60 }]);
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_scrimmage_links VALUES('t',?,0,'t-d')",
        report.date,
      );
    });
    expect(await overlaps()).toEqual([]);
    await db((sql) => {
      sql.exec("UPDATE hone_scrimmage_links SET person_id='t-a'");
      sql.exec(
        "INSERT INTO hone_scrimmage_colors VALUES('t',?,0,4)",
        report.date,
      );
    });
    expect(await overlaps()).toEqual([]);
    await db((sql) => {
      sql.exec("UPDATE hone_scrimmage_colors SET color=9");
    });
    expect(await overlaps()).toMatchObject([
      { game: "session", a: "t-a", b: "t-b", seconds: 60 },
    ]);
  });

  it("binds the original player, number and study edition even when the visible colors and opponent are unchanged", async () => {
    for (const mutate of [
      "UPDATE hone_numbers SET person_id='t-d' WHERE number=0",
      "UPDATE hone_numbers SET number=7 WHERE number=0",
      "UPDATE hone_jobs SET active=0; UPDATE hone_jobs SET active=1",
    ]) {
      const old = await current();
      await db((sql) => {
        sql.exec(mutate);
        ready(sql, "game-own");
      });
      const fresh = await current();
      expect(fresh).toEqual({ ...old, version: expect.any(String) });
      expect(fresh.version).not.toBe(old.version);
      expect(await panel(change(old))).toHaveProperty("error");
    }
    expect((await stored()).audit).toEqual([]);
  });
});

describe("Confirmation scope and replay", () => {
  it("binds confirmation to the viewer, linked person, server, team and staff surface", async () => {
    const original = await current();
    const body = change(original);
    const before = await stored();
    await db((sql, storage) => {
      seedTeam(sql, "u");
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('u',1,1)",
      );
      for (const patch of [
        { staff: false },
        { admin: true },
        { review: true },
        { teamId: "u" },
      ])
        expect(kitChoices(sql, { ...captain, ...patch })).toEqual([]);
      for (const patch of [
        { staff: false },
        { admin: true },
        { review: true },
        { readOnly: true },
        { teamId: "u" },
        { guildId: "other" },
        { userId: "other" },
        { personId: "t-d" },
        { personId: undefined },
      ])
        expect(() =>
          storage.transactionSync(() =>
            updateKits(sql, { ...captain, ...patch }, body),
          ),
        ).toThrow(InputError);
    });
    const personal = await workshop().honePanel(coach, "player", "t");
    expect(personal.result).toMatchObject({ plus: true });
    expect(personal.result).not.toHaveProperty("studyKits");
    expect(
      await workshop().honePanel(coach, "player", "t", body),
    ).toHaveProperty("error");
    expect(await panel(body, { ...player, permissions: "32" })).toMatchObject({
      denied: true,
    });
    expect(await panel(body, alternate)).toHaveProperty("error");
    expect(await stored()).toEqual(before);
    const { result } = await panel(undefined, alternate);
    const row = result && "studyKits" in result && result.studyKits?.[0];
    if (!row) throw new Error("Expected alternate access");
    expect(row.version).not.toBe(original.version);
    expect(await panel(change(row), alternate)).toMatchObject({
      result: { studyKits: [{ home: 9, away: 4 }] },
    });
    expect((await stored()).audit).toMatchObject([{ actor_id: alternate.id }]);
  });

  it("checks the acting seat before delivering an existing mutation after Workshop eviction", async () => {
    const body = change(await current());
    expect(await panel(body)).toHaveProperty("result");
    const saved = await stored();
    await db((sql) =>
      setOverride(
        sql,
        { administrator: true },
        "t",
        "t-c",
        null,
        "test",
        undefined,
        { captainRoleId: "", alternateRoleId: "" },
      ),
    );
    await evictDurableObject(workshop());
    for (const request of [
      undefined,
      body,
      { ...body, requestId: crypto.randomUUID() },
    ])
      expect(await panel(request)).toMatchObject({ denied: true });
    expect(await stored()).toEqual(saved);
  });

  it("applies one racing choice and ignores duplicate delivery, no-ops and a replay after a later edit", async () => {
    const row = await current();
    const first = change(row);
    const second = change(row, 4, 9);
    const before = await stored();
    const results = await Promise.all([panel(first), panel(second)]);
    expect(results.filter((r) => r.result)).toHaveLength(1);
    expect(results.filter((r) => r.error)).toHaveLength(1);
    const winner = results[0].result ? first : second;
    const { id, home, away } = winner;
    const saved = await stored();
    expect(saved).toEqual({
      colors: { home, away, revision: 1 },
      game: before.game + 1,
      lineup: before.lineup,
      audit: [
        {
          before: JSON.stringify([id, null, null]),
          after: JSON.stringify([id, home, away]),
          actor_id: coach.id,
          at: now * 1000,
        },
      ],
    });
    await evictDurableObject(workshop());
    const unchanged = change(await current(), home, away);
    for (const response of await Promise.all([
      panel(winner),
      panel(winner),
      panel(unchanged),
    ]))
      expect(response).toMatchObject({
        result: { studyKits: [{ id, home, away }] },
      });
    expect(
      await panel({ ...winner, requestId: crypto.randomUUID() }),
    ).toHaveProperty("error");
    expect(await stored()).toEqual(saved);

    await panel(change(await current(), away, home));
    expect(await panel(winner)).toMatchObject({
      result: { studyKits: [{ id, home: away, away: home }] },
    });
    await panel(change(await current(), null, null));
    expect(await overlaps()).toEqual([]);
    const cleared = await stored();
    expect(cleared.colors).toEqual({ home: null, away: null, revision: 3 });
    expect(cleared.audit).toHaveLength(3);
    expect(cleared.lineup).toEqual(before.lineup);
    expect(cleared.game).toBe(before.game + 3);
    expect((await current()).version).not.toBe(row.version);
  });

  it("defaults off and rechecks the grant and all switches even when the request ledger has a saved answer", async () => {
    const row = await current();
    const body = change(row);
    await panel(body);
    const saved = await stored();
    const edit = change(await current(), 4, 9);
    for (const [off, on] of [
      [
        "UPDATE team_hone SET plus_granted=0",
        "UPDATE team_hone SET plus_granted=1",
      ],
      [
        "UPDATE team_hone SET plus_enabled=0",
        "UPDATE team_hone SET plus_enabled=1",
      ],
      ["UPDATE team_hone SET enabled=0", "UPDATE team_hone SET enabled=1"],
      [
        "INSERT INTO server_hone(id,enabled) VALUES(1,0)",
        "UPDATE server_hone SET enabled=1",
      ],
      [
        "DELETE FROM team_hone",
        "INSERT INTO team_hone(team_id,plus_granted,plus_enabled) VALUES('t',1,1)",
      ],
    ] as const) {
      await db((sql) => {
        sql.exec(off);
      });
      expect(await choices()).toEqual([]);
      expect(await overlaps()).toEqual([]);
      const replay = await panel(body);
      expect(replay.result).toMatchObject({ plus: false });
      expect(replay.result).not.toHaveProperty("studyKits");
      expect(await panel(edit)).toHaveProperty("error");
      expect(await stored()).toEqual(saved);
      await db((sql) => {
        sql.exec(on);
      });
      expect(await overlaps()).toHaveLength(1);
    }
  });
});

describe("Eligible replays and color evidence", () => {
  it("requires the replay to have ended and carry a map even when the study has completed", async () => {
    const row = await current();
    const end = row.startsAt + 3600;
    expect(await choices({ ...captain, now: end - 1 })).toEqual([]);
    expect(await choices({ ...captain, now: end })).toEqual([row]);
    await db((sql) => {
      sql.exec(
        "UPDATE hone_jobs SET coverage=json_set(coverage,'$.replay.mapped',json('false'))",
      );
      ready(sql, "game-own");
    });
    expect(await choices()).toEqual([]);
    expect(await panel(change(row))).toHaveProperty("error");
  });

  it("offers distinct measured colors only and leaves a saved choice removable when observations disappear", async () => {
    const old = change(await current());
    const limited: StudyMotion = {
      jerseys: [
        ...motion.jerseys.filter((j) => j.color === 9),
        ...[0, 17, 4.5].map((color) => ({
          number: 0,
          color,
          seconds: 5,
          at: 5,
        })),
        { number: 0, color: 4, seconds: 0.999, at: 5 },
      ],
      pairs: [],
    };
    await db((sql) => ready(sql, "game-own", limited));
    expect(await choices()).toEqual([]);
    await db((sql) =>
      ready(sql, "game-own", {
        ...limited,
        jerseys: [
          { number: 8, color: 16, seconds: 1, at: 3 },
          ...limited.jerseys,
        ],
      }),
    );
    const row = await current();
    expect(row.choices).toEqual([9, 16]);
    expect(await panel(old)).toHaveProperty("error");
    expect(await panel(change(row, 9, 16))).toHaveProperty("result");
    await db((sql) => ready(sql, "game-own", limited));
    const reduced = await current();
    expect(reduced).toMatchObject({ choices: [9], home: 9, away: 16 });
    expect(await panel(change(reduced, 16, 9))).toHaveProperty("error");
    expect(await panel(change(reduced, null, null))).toHaveProperty("result");
    expect(await choices()).toEqual([]);
  });

  it("rejects unsupported colors, partial clears and invalid ids or versions without consuming a request", async () => {
    const body = change(await current());
    const before = await stored();
    for (const patch of [
      { home: 4 },
      { away: 9 },
      { id: "own" },
      { id: null },
      { version: undefined },
      { version: "old" },
      ...[null, undefined, false, "9", 0, 17, 3, 4.2, {}, []].flatMap(
        (value) => [{ home: value }, { away: value }],
      ),
    ])
      expect(await panel({ ...body, ...patch })).toHaveProperty("error");
    expect(await stored()).toEqual(before);
    expect(await panel(body)).toHaveProperty("result");
    expect((await stored()).colors).toEqual({ home: 9, away: 4, revision: 1 });
  });

  it.each([
    [
      "absent skater",
      "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES('own','t-a','no_show','confirm','coach',0)",
    ],
    ["disputed jersey", "UPDATE hone_numbers SET disputed=1 WHERE number=0"],
    [
      "goalie in place of a skater",
      "UPDATE hone_numbers SET goalie=1 WHERE number=8",
    ],
    ["merged player", "UPDATE people SET merged_into='t-c' WHERE id='t-a'"],
    [
      "session-only sweater key",
      "UPDATE hone_numbers SET color=9 WHERE number=0",
    ],
    ["missing second assignment", "DELETE FROM hone_numbers WHERE number=8"],
    ["reversed side", "UPDATE games SET home=0"],
    ["renamed opponent", "UPDATE games SET opponent='New club'"],
    ["revised end", "UPDATE games SET ends_at=ends_at+1"],
    ["withdrawn game", "UPDATE games SET archived_at=1"],
    ["withdrawn analysis", "UPDATE hone_jobs SET active=0"],
    ["missing measurements", "UPDATE hone_studies SET motion=NULL"],
    ["unfinished study", "UPDATE hone_studies SET status='queued'"],
  ])(
    "withholds an open confirmation after a change to eligibility (%s)",
    async (_, statement) => {
      const pending = change(await current());
      await db((sql) => {
        sql.exec(statement);
      });
      expect(await choices()).toEqual([]);
      expect(await panel(pending)).toHaveProperty("error");
      expect(
        await db((sql) =>
          sql.exec("SELECT 1 FROM team_audit WHERE subject='film'").toArray(),
        ),
      ).toEqual([]);
    },
  );

  it("withholds a competitive pair when a reviewed own jersey contradicts the chosen sweater", async () => {
    await panel(change(await current()));
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES('clip','own','first','rink',1,9,4,90,?)",
        now + 300,
      );
      sql.exec(`INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at,jersey_first,jersey_last,jersey_points)
        VALUES('clip','away','touch',1,0.99,0,4,2,4,'{"color":4,"points":[[1080,400],[1200,380]]}')`);
    });
    expect(await overlaps()).toMatchObject([{ game: "own", seconds: 60 }]);
    await db((sql) => {
      sql.exec("UPDATE hone_reads SET side='home'");
    });
    expect(await overlaps()).toEqual([]);
    await db((sql) => {
      sql.exec(
        "UPDATE hone_reads SET jersey_points=json_set(jersey_points,'$.color',9)",
      );
    });
    expect(await overlaps()).toMatchObject([{ game: "own", seconds: 60 }]);
  });
});
