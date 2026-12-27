import { env, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { JOIN_LEFT_OUT } from "../src/copy";
import type { Core } from "../src/core/module";
import type { Env } from "../src/env";
import { keepAway } from "../src/people/removed";
import { personOf } from "../src/person-removal/ids";
import { lookAt } from "../src/person-removal/look";
import { proofOf } from "../src/person-removal/proof";
import { removePerson } from "../src/person-removal/store";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import {
  clipLocation,
  clipStills,
  saveEvidence,
} from "../src/team/coaching/evidence";
import { forgetFilm, inFilm, LEFT } from "../src/team/coaching/forget";
import { applyPractice, practiceState } from "../src/team/coaching/practice";
import type { PathRow } from "../src/team/coaching/record/form";
import { writeNumbers } from "../src/team/coaching/record/numbers";
import { drainReplayCleanup } from "../src/team/coaching/replay-cleanup";
import { historyPrefix } from "../src/team/coaching/replays";
import { clipPath, stillsPath } from "../src/team/coaching/resources";
import { initScrimmageRoster } from "../src/team/coaching/scrimmage-roster";
import type { ScrimmageReport } from "../src/team/coaching/scrimmage-types";
import { drainStudies } from "../src/team/coaching/study-index";
import type { Read, ReviewedClip } from "../src/team/coaching/video-api";
import { applyMergeAction, joinPreview } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { admin, guildId, userId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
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
const OTHER = "100000000000000502";
const rival = JSON.stringify(["name", "wolves"]);
const roles = {
  captainRoleId: "role-c",
  alternateRoleId: "role-a",
  administratorRoleIds: [admin.id],
};
const film = () => (env as Env).HONE_FILM;
const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx));
const all = (query: string, ...values: string[]) =>
  db((sql) => sql.exec(query, ...values).toArray());
const forget = async (id = "t-a") =>
  workshop().platformForget(
    id,
    admin.id,
    await workshop().platformForgetLook(id),
  );
const drain = (bucket: Pick<R2Bucket, "list" | "delete"> = film()) =>
  db((_, ctx) => drainReplayCleanup(ctx.storage, bucket, guildId));
const merging = (payload: Record<string, unknown>) =>
  db((sql) =>
    applyMergeAction(
      {
        sql,
        who: { access: { manager: true }, actorId: admin.id, rank: () => null },
        now,
      },
      payload,
    ),
  );

/** A path on which a number was read from 1.0 to 2.0. */
const skated = (id: number): PathRow => [id, "skater", 97, "a", 95, 10, 20];
const read = (patch: Partial<Read> = {}): Read => ({
  metric: "press2",
  side: "home",
  at: 4,
  observed: true,
  confidence: 0.97,
  sideConfidence: 0.95,
  number: 85,
  numberConfidence: 0.99,
  unit: [85, 71],
  ...patch,
});
const cut = (
  id: string,
  start: number,
  reads: Read[],
  samples?: ReviewedClip["samples"],
): ReviewedClip => ({
  id,
  start,
  at: start + 4,
  end: start + 9,
  score: 86,
  angle: "rink",
  reads: reads.map((r) => ({ ...r, at: start + r.at })),
  ...(samples && { samples }),
});
const cuts = [
  // Theirs alone, somebody else's with them in the unit, and one both were seen in.
  cut("play-0", 0, [read()]),
  cut("play-1", 20, [read({ number: 71 })]),
  cut(
    "play-2",
    40,
    [read()],
    [
      { start: 40, end: 41, control: "home", number: 85, visible: [71, 85] },
      { start: 41, end: 42, control: "home", number: 71, visible: [71, 85] },
    ],
  ),
];

/** A reviewed game: 85 is `mine`, 71 is t-b. */
function review(
  sql: SqlStorage,
  id: string,
  ago: number,
  mine: string,
  clips = cuts,
  owner = userId,
) {
  seedGame(sql, "t", id, ago, {});
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
    VALUES(?1,'t',?1,?1,'own','game',?4,'complete',?2,?2,?3,'t',?5,'Our team','Wolves','home','{}','{}',1)`,
    id,
    now,
    now - ago * 86400,
    owner,
    rival,
  );
  sql.exec(
    "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?1,85,?2,0),(?1,71,'t-b',0)",
    id,
    mine,
  );
  deliver(sql, id, clips);
}
function deliver(sql: SqlStorage, id: string, clips: ReviewedClip[]) {
  saveEvidence(
    sql,
    { job: id, maxClips: 20, side: "home", seconds: 3600, skatersOnly: false },
    {
      coverage: {
        complete: false,
        mode: "full",
        seconds: 3600,
        sampledFrames: 18000,
        intervals: [{ start: 0, end: 3600 }],
      },
      reviewed: clips.length,
      clips,
      usage: emptyUsage(),
    },
    now,
  );
}

async function seed() {
  await db((sql) => {
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t',1,1)",
    );
    for (const [discord, person] of [
      [userId, "t-a"],
      [OTHER, "t-b"],
    ])
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,?,'[]')",
        discord,
        person,
      );
    review(sql, "first", 2, "t-a");
    // The same number on a teammate's back in another game.
    review(sql, "second", 4, "t-d", cuts, OTHER);
    for (const [who, discord, number] of [
      ["t-a", userId, 85],
      ["t-b", OTHER, 71],
    ] as const) {
      sql.exec(
        "INSERT INTO game_film(game_id,person_id,report) VALUES ('first',?,json_object('number',?,'role','skater'))",
        who,
        number,
      );
      sql.exec("DELETE FROM hone_film_sides WHERE person_id=?", who);
      sql.exec(
        "INSERT INTO hone_film_sides(team_id,game,person_id,side) VALUES ('t','first',?,'left')",
        who,
      );
      sql.exec(
        "INSERT INTO hone_practice(team_id,owner,staff,revision,data) VALUES ('t',?,0,1,?)",
        discord,
        JSON.stringify({ revision: 1, favorites: [], plan: null, log: [] }),
      );
      sql.exec(
        "INSERT INTO hone_focus(team_id,owner,revision,selection,at) VALUES ('t',?,1,NULL,1)",
        discord,
      );
      sql.exec(
        "INSERT INTO hone_skates(id,team_id,owner,owner_person,staff,plan,at) VALUES (?1,'t',?2,?1,0,json_object('participants',json_array(?1)),1)",
        who,
        discord,
      );
      sql.exec("INSERT INTO hone_skaters(skate,person_id) VALUES (?1,?1)", who);
      sql.exec(
        "INSERT INTO hone_uploads(id,team_id,owner,created,bytes,goalie_camera) VALUES ('camera-'||?1,'t',?2,1,1,json_object('personId',?1,'number',85))",
        who,
        discord,
      );
      sql.exec(
        "INSERT INTO team_audit(team_id,person_id,subject,actor_id,at,after) VALUES ('t',?,'film-correction',?,1,'first')",
        who,
        discord,
      );
    }
    // They changed something for the team, and corrected a teammate's film.
    sql.exec(
      "INSERT INTO hone_options(team_id,data,revision,updated,actor) VALUES ('t','{\"disabled\":[]}',1,1,?)",
      userId,
    );
    sql.exec(
      "INSERT INTO team_audit(team_id,person_id,subject,actor_id,at) VALUES ('t',NULL,'smartmatch-inputs',?1,1),('t','t-d','film-correction',?1,1)",
      userId,
    );
    // A clip sent to them, one they sent, and one between others.
    for (const [id, to, from, account] of [
      ["to", "t-a", "t-b", userId],
      ["from", "t-b", "t-a", OTHER],
      ["other", "t-b", "t-d", OTHER],
    ]) {
      sql.exec(
        "INSERT INTO clip_sends(team_id,person_id,clip_id,id,game_id,habit,words,sender_person,refused,created_at) SELECT 't',?2,id,?1,'first','press2','Nice.',?3,0,1 FROM hone_clips WHERE job='first' AND source=?4",
        id,
        to,
        from,
        id === "from" ? "play-0" : "play-1",
      );
      sql.exec(
        "INSERT INTO notices(id,user_id,message,next_attempt) VALUES ('clip:'||?,?,'{}',4102444800)",
        id,
        account,
      );
    }
    sql.exec(
      `INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES ('t','2030-01-01','{"date":"2030-01-01","skaters":[]}')`,
    );
    sql.exec(
      "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES ('t','2030-01-01',85,'t-a'),('t','2030-01-01',71,'t-b')",
    );
    sql.exec(
      `INSERT INTO hone_scrimmage_roster(team_id,local_date,number,slot)
        SELECT 't','2030-01-01',CASE person_id WHEN 't-a' THEN 85 ELSE 71 END,
          json_array(provider,league_ref,'s','mine-t',player_ref)
        FROM player_league_links WHERE person_id IN ('t-a','t-b')`,
    );
    // Their number, a teammate's, and the same number on somebody else in another game.
    for (const job of ["first", "second"])
      writeNumbers(
        sql,
        "t",
        `game-${job}`,
        [
          [1, 85, 1, 9, 95, 10, 20],
          [2, 71, 1, 9, 95, 10, 20],
        ],
        { paths: [1, 2].map(skated), shifts: [] },
      );
    // They gave up a sweater in a film that somebody else ordered, and a teammate gave up the other.
    sql.exec(
      "UPDATE hone_jobs SET request=? WHERE id='second'",
      JSON.stringify({
        assignment: {
          numbers: [
            { number: 9, color: 1, at: 1, goalie: false, released: "t-a" },
            { number: 9, color: 6, at: 2, goalie: false, released: "t-b" },
            {
              ...{ number: 10, color: 6, at: 3, goalie: false, released: true },
              by: { id: userId, at: 5 },
            },
            {
              ...{ number: 22, color: 6, at: 4, goalie: false },
              by: { id: OTHER, at: 6 },
            },
          ],
        },
      }),
    );
    // They said by hand who 71 is.
    sql.exec(
      "INSERT INTO hone_number_fixes(team_id,film,path,first,moment,number,by,at) SELECT 't',film,path,first,first,number,?,1 FROM hone_paths WHERE film='game-first' AND path=2",
      userId,
    );
  });
  for (const job of ["first", "second"])
    for (const { id } of cuts)
      for (const path of [clipPath, stillsPath])
        await film().put(path(guildId, "t", job, id), "film");
}
const files = async (job: string) =>
  (
    await film().list({
      prefix: clipPath(guildId, "t", job, "").replace(/\.mp4$/, ""),
    })
  ).objects
    .map((o) => o.key.split("/").at(-1))
    .sort();
const filesOf = (...ids: string[]) =>
  ids.flatMap((id) =>
    [clipPath, stillsPath].map((path) =>
      path(guildId, "t", "first", id).split("/").at(-1),
    ),
  );

/** Every table and kept value that mentions one of the ids. */
const mentions = (...ids: string[]) =>
  db((sql, ctx) => {
    const found = new Set<string>();
    const names = sql
      .exec<{ name: string }>(
        "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'",
      )
      .toArray();
    expect(names.length).toBeGreaterThan(50);
    const has = (value: unknown) => {
      const text = JSON.stringify(value) ?? "";
      return ids.some((id) =>
        new RegExp(`(?<![\\w-])${id}(?![\\w-])`).test(text),
      );
    };
    for (const { name } of names)
      if (sql.exec(`SELECT * FROM "${name}"`).toArray().some(has))
        found.add(name);
    for (const entry of ctx.storage.kv.list()) if (has(entry)) found.add("kv");
    return [...found].sort();
  });
const rowsOf = (sql: SqlStorage) =>
  Object.fromEntries(
    sql
      .exec<{ name: string }>(
        "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'",
      )
      .toArray()
      .map(({ name }) => [name, sql.exec(`SELECT * FROM "${name}"`).toArray()]),
  );
/** What stays: who they are on the team and in its games, which the film is not. */
const roster = [
  "forgotten_league_players",
  "lineup_excluded",
  "people",
  "player_league_links",
  "profiles",
  "rosters",
  "team_players",
];
const filmOf = (person: string, discord: string) =>
  db((sql) =>
    [
      "hone_numbers",
      "game_film",
      "hone_film_sides",
      "hone_scrimmage_links",
      "hone_skaters",
      "team_audit",
    ]
      .map((table) =>
        sql.exec(`SELECT * FROM ${table} WHERE person_id=?`, person).toArray(),
      )
      .concat(
        ["hone_practice", "hone_focus", "hone_skates"].map((table) =>
          sql.exec(`SELECT * FROM ${table} WHERE owner=?`, discord).toArray(),
        ),
      ),
  );

it("takes a player out of the film and leaves the team's clips and everybody else", async () => {
  await seed();
  const teammate = await filmOf("t-b", OTHER);
  expect(teammate.every((rows) => rows.length)).toBe(true);
  const elsewhere = () =>
    all(
      "SELECT c.*,r.* FROM hone_clips c JOIN hone_reads r ON r.clip=c.id WHERE c.job='second' ORDER BY c.id,r.metric",
    );
  const before = await elsewhere();
  expect(before).toHaveLength(3);
  expect(await mentions("t-a", userId)).toContain("hone_numbers");

  expect(await forget()).toMatchObject({ forgotten: true });
  expect(
    (await mentions("t-a", userId)).filter((name) => !roster.includes(name)),
  ).toEqual([]);
  expect(await filmOf("t-b", OTHER)).toEqual(teammate);
  expect(await elsewhere()).toEqual(before);
  expect(
    await all(
      "SELECT person_id FROM hone_numbers WHERE job='second' AND number=85",
    ),
  ).toEqual([{ person_id: "t-d" }]);

  // The sweater is off its path in this film, and stays on the one in the other.
  expect(
    await all("SELECT film,path,number FROM hone_paths ORDER BY film,path"),
  ).toEqual([
    { film: "game-first", path: 1, number: null },
    { film: "game-first", path: 2, number: 71 },
    { film: "game-second", path: 1, number: 85 },
    { film: "game-second", path: 2, number: 71 },
  ]);
  // It stays corrected, and no longer says by whom.
  expect(await all("SELECT by,at FROM hone_number_fixes")).toEqual([
    { by: "gone", at: 1 },
  ]);

  // The sweater they gave up stays given up, by nobody.
  expect(
    await all(
      "SELECT json_extract(value,'$.released') who,value->>'$.by' \"by\" FROM hone_jobs,json_each(request,'$.assignment.numbers') WHERE hone_jobs.id='second' ORDER BY value->>'$.at'",
    ),
  ).toEqual([
    { who: 1, by: null },
    { who: "t-b", by: null },
    // They said as a Captain who wore it. That stays, and no longer says by whom.
    { who: 1, by: '{"id":"gone","at":5}' },
    { who: null, by: JSON.stringify({ id: OTHER, at: 6 }) },
  ]);

  // Every cut that shows them by themselves is gone, also where somebody else was seen. The rest stays, without them.
  expect(
    await all(
      "SELECT c.source,c.samples,r.jersey,r.unit FROM hone_clips c LEFT JOIN hone_reads r ON r.clip=c.id WHERE c.job='first' ORDER BY c.at",
    ),
  ).toEqual([{ source: "play-1", samples: null, jersey: 71, unit: null }]);
  expect(await all("SELECT id FROM clip_sends")).toEqual([{ id: "other" }]);
  expect(await all("SELECT id FROM notices")).toEqual([{ id: "clip:other" }]);
  await drain();
  // Two at a time, with what was kept beside the film.
  await drain();
  expect(await files("first")).toEqual(filesOf("play-1").sort());
  expect(await files("second")).toHaveLength(6);
  expect(await all("SELECT * FROM hone_replay_cleanup")).toEqual([]);
});

it("takes them off the numbers of every film when an operator removes the person", async () => {
  await seed();
  await db((sql, { storage }) => {
    // A made-up id like "t-a" also stands inside other made-up names, which the search would find.
    sql.exec("DELETE FROM _migrations");
    sql.exec("UPDATE hone_uploads SET id='upload-'||rowid");
    const person = personOf(sql, "t-a");
    const look = lookAt(storage, "t-a", { now, roles });
    if (!person || !look) throw new Error("Nobody");
    expect(
      removePerson({ storage } as Core, "t-a", {
        operatorId: "operator",
        now,
        shown: { name: look.name, counts: look.counts, film: true },
        roles,
        keepAway,
      }),
    ).toMatchObject({ removed: true });
    expect(
      proofOf(storage, person, { except: ["person_removals"] }).left,
    ).toEqual([]);
  });
  expect(
    await all("SELECT film,path,number FROM hone_paths ORDER BY film,path"),
  ).toEqual([
    { film: "game-first", path: 1, number: null },
    { film: "game-first", path: 2, number: 71 },
    { film: "game-second", path: 1, number: 85 },
    { film: "game-second", path: 2, number: 71 },
  ]);
  expect(await all("SELECT by,at FROM hone_number_fixes")).toEqual([
    { by: "gone", at: 1 },
  ]);
});

it("changes nothing the second time", async () => {
  await seed();
  await forget();
  await drain();
  const film = () =>
    db((sql) =>
      sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_schema WHERE type='table' AND (name LIKE 'hone%' OR name='game_film' OR name='player_merges')",
        )
        .toArray()
        .map(({ name }) => [name, sql.exec(`SELECT * FROM ${name}`).toArray()]),
    );
  const before = await film();
  expect(await forget()).toMatchObject({ forgotten: true });
  expect(await film()).toEqual(before);
});

it("asks again when a clip's file is not deleted", async () => {
  await seed();
  await forget();
  const refused = {
    list: (options?: R2ListOptions) => film().list(options),
    delete: async () => {
      throw new Error("refused");
    },
  };
  await drain(refused);
  expect(await files("first")).toHaveLength(6);
  expect(
    await all("SELECT target,leased FROM hone_replay_cleanup ORDER BY target"),
  ).toEqual([
    { target: "first/play-0", leased: 0 },
    { target: "first/play-2", leased: 0 },
  ]);
  // The wait is over.
  await db((sql) => sql.exec("UPDATE hone_replay_cleanup SET next_attempt=0"));
  await drain();
  expect(await files("first")).toEqual(filesOf("play-1").sort());
  expect(await all("SELECT * FROM hone_replay_cleanup")).toEqual([]);
});

it.each(["the player", "the merged account"])(
  "forgets both records of a merged player, asked for by %s, and nothing brings them back",
  async (asked) => {
    await seed();
    await db((sql) => {
      sql.exec("DELETE FROM profiles WHERE discord_id=?", userId);
      sql.exec("DELETE FROM hone_practice WHERE owner=?", userId);
      sql.exec(
        "INSERT INTO people(id,name,number) VALUES ('old','Shoresy','85')",
      );
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,'old','[]')",
        userId,
      );
      review(sql, "third", 6, "old");
    });
    await merging({
      action: "player-merge",
      personId: "t-a",
      discordId: userId,
    });
    expect(await all("SELECT id FROM people WHERE merged_into='t-a'")).toEqual([
      { id: "old" },
    ]);
    expect(await mentions("old")).toContain("player_merges");

    await forget(asked === "the player" ? "t-a" : "old");
    expect(
      (await mentions("t-a", "old", userId)).filter(
        (name) => ![...roster, "team_audit"].includes(name),
      ),
    ).toEqual([]);
    // That a merge happened stays in the history; nothing of the film does.
    expect(
      await all(
        "SELECT DISTINCT subject FROM team_audit WHERE person_id IN ('t-a','old')",
      ),
    ).toEqual([{ subject: "merge" }]);
    await expect(
      merging({ action: "player-account-unlink", discordId: userId }),
    ).rejects.toThrow("That account is not merged.");
    expect(
      await all(
        "SELECT job FROM hone_numbers WHERE person_id IN ('t-a','old')",
      ),
    ).toEqual([]);
  },
);

/** What else changes with the film of a player. It names nobody by itself. */
const besides = [
  "games",
  "hone_clips",
  "hone_forgotten",
  "hone_number_fixes",
  "hone_paths",
  "hone_reads",
  "hone_replay_cleanup",
  "hone_scrimmages",
  "notices",
];
it("counts everything that forgetting clears as film of the player", async () => {
  await seed();
  await db((sql, ctx) => {
    sql.exec(
      `INSERT INTO player_merges(id,from_person,to_person,discord_id,actor_id,at,fields,moved,dropped)
        VALUES ('merge','t-a','t-d',?,?,1,'{}','[{"table":"hone_numbers"}]','[]')`,
      userId,
      admin.id,
    );
    // Rows of somebody else that name them in one place only.
    for (const query of [
      `INSERT INTO hone_uploads(id,team_id,owner,created,bytes,goalie_camera) VALUES ('camera','t',?,1,1,'{"personId":"t-a","number":85}')`,
      `INSERT INTO hone_skates(id,team_id,owner,owner_person,staff,plan,at) VALUES ('skate','t',?,'t-b',0,'{"participants":["t-b","t-a"],"binding":""}',1)`,
      `INSERT INTO hone_practice(team_id,owner,staff,revision,data) VALUES ('t',?,1,1,'{"plan":{"participants":["t-b","t-a"]}}')`,
      `UPDATE hone_practice SET data='{"otherPlan":{"participants":["t-b","t-a"]}}' WHERE owner=? AND staff=0`,
    ])
      sql.exec(query, OTHER);
    const undone = new Error("undone");
    const trial = (run: () => void) =>
      expect(() =>
        ctx.storage.transactionSync(() => {
          sql.exec("PRAGMA defer_foreign_keys=ON");
          run();
          throw undone;
        }),
      ).toThrow(undone);
    const before = rowsOf(sql);
    let cleared: [string, Record<string, SqlStorageValue>][] = [];
    trial(() => {
      forgetFilm(sql, "t-a", now);
      expect(inFilm(sql, "t-a")).toBe(false);
      const after = rowsOf(sql);
      cleared = Object.keys(before)
        .filter((table) => !besides.includes(table))
        .flatMap((table) => {
          const left = new Set(after[table]?.map((row) => JSON.stringify(row)));
          return (before[table] ?? [])
            .filter((row) => !left.has(JSON.stringify(row)))
            .map((row): (typeof cleared)[number] => [table, row]);
        });
    });
    expect(cleared.map(([table]) => table)).toEqual(
      expect.arrayContaining(["hone_scrimmage_roster", "player_merges"]),
    );
    // Each row is enough by itself.
    for (const [table, row] of cleared)
      trial(() => {
        forgetFilm(sql, "t-a", now);
        sql.exec(`DELETE FROM ${table}`);
        const columns = Object.keys(row);
        sql.exec(
          `INSERT INTO ${table}(${columns}) VALUES (${columns.map(() => "?")})`,
          ...Object.values(row),
        );
        expect(inFilm(sql, "t-a"), `${table} ${JSON.stringify(row)}`).toBe(
          true,
        );
      });
  });
});

/** A forgotten player, t-a, and a second record, "old". For a link, `drop` has the account. */
async function duplicate(how: string, drop: string) {
  await seed();
  await forget();
  await drain();
  await db((sql) => sql.exec("DELETE FROM profiles WHERE person_id='t-a'"));
  await db((sql) => {
    sql.exec(
      "INSERT INTO people(id,name,number) VALUES ('old','Shoresy','85')",
    );
    if (how === "link")
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,?,'[]')",
        userId,
        drop,
      );
  });
}
const joining = (how: string, keep: string, drop: string) =>
  merging(
    how === "join"
      ? { action: "player-join", keepId: keep, dropId: drop }
      : { action: "player-merge", personId: keep, discordId: userId },
  );
const ways = [
  ["join", "the forgotten record", "t-a", "old"],
  ["join", "the duplicate", "old", "t-a"],
  ["link", "the forgotten record", "t-a", "old"],
  ["link", "the duplicate", "old", "t-a"],
] as const;

it.each(ways)(
  "refuses a %s that keeps %s while the other record is in the film, and changes nothing",
  async (how, _, keep, drop) => {
    await duplicate(how, drop);
    await db((sql) => review(sql, "third", 6, "old"));
    const before = await db(rowsOf);
    await expect(joining(how, keep, drop)).rejects.toThrow(JOIN_LEFT_OUT);
    if (how === "join")
      await db((sql) =>
        expect(() => joinPreview(sql, keep, drop)).toThrow(JOIN_LEFT_OUT),
      );
    expect(await db(rowsOf)).toEqual(before);

    // The way out: the other record is left out as well.
    await forget("old");
    await joining(how, keep, drop);
    expect(
      await all("SELECT 1 yes FROM lineup_excluded WHERE person_id=?", keep),
    ).toEqual([{ yes: 1 }]);
    expect(await inTheFilm()).toEqual([]);
  },
);

it.each(["join", "link"])(
  "finds what a player corrected and gave up after a %s of their two records",
  async (how) => {
    await seed();
    await db((sql) =>
      sql.exec(
        "INSERT INTO people(id,name,number) VALUES ('old','Shoresy','85')",
      ),
    );
    const mine = async () => [
      ...(await all("SELECT by who FROM hone_number_fixes")),
      ...(await all(
        "SELECT value->>'$.released' who FROM hone_jobs,json_each(request,'$.assignment.numbers') WHERE hone_jobs.id='second' AND value->>'$.at'=1",
      )),
      ...(await all(
        "SELECT value->>'$.by.id' who FROM hone_jobs,json_each(request,'$.assignment.numbers') WHERE hone_jobs.id='second' AND value->>'$.at'=3",
      )),
    ];
    // A join keeps the record that has the account. A link moves the account over.
    if (how === "join") {
      await db((sql) =>
        sql.exec(
          "UPDATE hone_jobs SET request=replace(request,'\"t-a\"','\"old\"') WHERE id='second'",
        ),
      );
      await joining(how, "t-a", "old");
      expect(await mine()).toEqual([
        { who: userId },
        { who: "t-a" },
        { who: userId },
      ]);
    } else {
      await joining(how, "old", "t-a");
      expect(await mine()).toEqual([
        { who: userId },
        { who: "old" },
        { who: userId },
      ]);
    }
    await forget(how === "join" ? "t-a" : "old");
    expect(await mine()).toEqual([
      { who: "gone" },
      { who: 1 },
      { who: "gone" },
    ]);
    expect(
      (await mentions("t-a", "old", userId)).filter((name) =>
        name.startsWith("hone"),
      ),
    ).toEqual([]);
  },
);

/** What names either record besides the roster and the written join. */
const inTheFilm = async () =>
  (await mentions("t-a", "old")).filter(
    (name) =>
      ![
        ...roster,
        "lineup_excluded_via",
        "player_merges",
        "team_audit",
      ].includes(name),
  );

it.each(ways)(
  "lets a %s that keeps %s through when the other record has no film",
  async (how, _, keep, drop) => {
    await duplicate(how, drop);
    await joining(how, keep, drop);
    expect(await inTheFilm()).toEqual([]);
    expect(
      await all(
        "SELECT value->>'$.table' name FROM player_merges,json_each(moved) WHERE name LIKE 'hone%' OR name IN ('game_film','clip_sends')",
      ),
    ).toEqual([]);
    expect(
      await all("SELECT 1 yes FROM lineup_excluded WHERE person_id=?", keep),
    ).toEqual([{ yes: 1 }]);
    if (how === "join") return;

    // Taking the account back leaves the mark with the player who asked, and with nobody else.
    await merging({ action: "player-account-unlink", discordId: userId });
    expect(
      await all(
        "SELECT person_id FROM lineup_excluded WHERE person_id IN ('t-a','old')",
      ),
    ).toEqual([{ person_id: "t-a" }]);
    expect(await inTheFilm()).toEqual([]);
  },
);

it("counts a mark that came with an earlier link", async () => {
  await duplicate("link", "t-a");
  await joining("link", "old", "t-a");
  expect(
    await all("SELECT inherited FROM lineup_excluded WHERE person_id='old'"),
  ).toEqual([{ inherited: 1 }]);
  await db((sql) => {
    sql.exec("INSERT INTO people(id,name) VALUES ('third','Shoresy')");
    review(sql, "third", 6, "third");
  });
  const join = { action: "player-join", keepId: "old", dropId: "third" };
  await expect(merging(join)).rejects.toThrow(JOIN_LEFT_OUT);
  await forget("third");
  await merging(join);
});

it.each([
  [
    "a practice plan",
    `INSERT INTO hone_practice(team_id,owner,staff,revision,data) VALUES ('t',?,0,1,'{"plan":null}')`,
  ],
  [
    "a focus",
    "INSERT INTO hone_focus(team_id,owner,revision,selection,at) VALUES ('t',?,1,NULL,1)",
  ],
])("refuses to link an account with %s", async (_, query) => {
  await duplicate("link", "old");
  await db((sql) => sql.exec(query, userId));
  await expect(joining("link", "t-a", "old")).rejects.toThrow(JOIN_LEFT_OUT);
  expect(
    await all("SELECT person_id FROM profiles WHERE discord_id=?", userId),
  ).toEqual([{ person_id: "old" }]);
});

const nobody = { number: undefined, unit: undefined };
/** One game in two reviews. The names say who may play a cut before: everybody, its player, or nobody at all. */
const game: Record<string, ReviewedClip[]> = {
  first: [
    cut("theirs", 0, [read()]),
    cut("beside", 5, [read(nobody)]),
    cut("together", 40, [
      read(),
      read({ metric: "support", number: 71, unit: undefined }),
    ]),
    cut("beside-together", 45, [read(nobody)]),
    cut("open", 60, [read(nobody)]),
    cut("line", 80, [read({ number: undefined })]),
    cut("unknown-line", 100, [read({ number: undefined, unit: [85, 40] })]),
    cut("theirs-again", 120, [read()]),
    cut("teammate", 125, [read({ number: 71, unit: undefined })]),
    cut("beside-teammate", 130, [read(nobody)]),
  ],
  again: [
    cut("beside", 3, [read(nobody)]),
    cut("beside-together", 47, [read(nobody)]),
    cut("open", 200, [read(nobody)]),
  ],
};
/** What each reader can play or see of the film: as a cut, in the whole recording, and as a picture. */
const readers: [string, string | undefined, boolean][] = [
  ["teammate seen with them", "t-b", false],
  ["other teammate", "t-c", false],
  ["member without a player record", undefined, false],
  ["captain", "t-d", true],
];
const playable = () =>
  db((sql) => {
    const clips = sql
      .exec<{ id: string; job: string; source: string }>(
        "SELECT id,job,source FROM hone_clips ORDER BY job,at",
      )
      .toArray();
    return readers.map(([, person, staff]) => {
      const pictures = clipStills(
        sql,
        { guildId, teamId: "t", staff, ...(person && { personId: person }) },
        now,
        rival,
        clips.map(({ id }) => ({
          id,
          source: id,
          game: true,
          n: 0,
          size: "s",
        })),
      ).map((still) => still.id);
      return clips.flatMap(({ id, job, source }) => {
        const name = `${job}/${source}`;
        const place = (replay: boolean) =>
          clipLocation(sql, "t", now, person, staff, rival, id, replay);
        return [
          ...(place(false) ? [name] : []),
          ...(place(true) ? [`${name} in the recording`] : []),
          ...(pictures.includes(id) ? [`${name} picture`] : []),
        ];
      });
    });
  });
function twice(
  sql: SqlStorage,
  id: string,
  ago: number,
  mine: string,
  first = game.first ?? [],
) {
  review(sql, id, ago, mine, []);
  // A third player, who says afterwards that 40 was somebody else.
  sql.exec(
    "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?,40,'t-c',0)",
    id,
  );
  deliver(sql, id, first);
  sql.exec("UPDATE hone_numbers SET disputed=1 WHERE number=40");
  // The second review matched the teammate only.
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
      SELECT id||'-again',team_id,game_id,fixture||'-again',level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active
      FROM hone_jobs WHERE id=?`,
    id,
  );
  sql.exec(
    "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?||'-again',71,'t-b',0)",
    id,
  );
  deliver(sql, `${id}-again`, game.again ?? []);
}
const published = (sql: SqlStorage) => {
  sql.exec(
    `UPDATE hone_jobs SET ends_at=starts_at+3600,coverage='{"replay":{"parts":1,"mapped":true}}'`,
  );
  sql.exec("UPDATE hone_clips SET stills=json_array(json_array(at,'s',0,900))");
};

it.each(["one record", "two merged records"])(
  "opens no film to anybody that was closed to them before, for %s",
  async (records) => {
    await seed();
    await db((sql) => {
      sql.exec("DELETE FROM hone_jobs");
      sql.exec(
        "INSERT INTO people(id,name,number) VALUES ('old','Shoresy','85')",
      );
      twice(sql, "game", 2, "t-a");
      if (records !== "one record") {
        sql.exec("DELETE FROM profiles WHERE discord_id=?", userId);
        sql.exec("DELETE FROM hone_practice WHERE owner=?", userId);
        sql.exec(
          "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,'old','[]')",
          userId,
        );
        twice(sql, "older", 6, "old", game.first?.slice(0, 5));
      }
    });
    if (records !== "one record")
      await merging({
        action: "player-merge",
        personId: "t-a",
        discordId: userId,
      });
    await db(published);
    for (const [job, clips] of Object.entries({
      game: game.first,
      "game-again": game.again,
    }))
      for (const { id } of clips ?? [])
        for (const path of [clipPath, stillsPath])
          await film().put(path(guildId, "t", job, id), "film");
    expect(
      await all("SELECT id FROM hone_clips WHERE job LIKE 'game%'"),
    ).toHaveLength(13);
    const before = await playable();
    const [, other = [], member, captain = []] = before;
    for (const open of ["game/open", "game/line", "game-again/open"])
      for (const how of ["", " in the recording", " picture"])
        expect(other).toContain(open + how);
    for (const closed of [
      "game/theirs",
      "game/beside",
      "game/together",
      "game-again/beside",
      "game/beside-teammate",
    ])
      expect(other).not.toContain(closed);
    expect(member).toEqual(other);
    expect(captain).toContain("game/theirs");
    expect(captain).not.toContain("game/unknown-line");

    await forget();
    const after = await playable();
    readers.forEach(([reader], i) => {
      expect(
        after[i]?.filter((film) => !before[i]?.includes(film)),
        reader,
      ).toEqual([]);
    });
    // Nor is anything taken that was open to everybody.
    expect(after[1]).toEqual(other);
    const left = (await all(
      "SELECT job,source FROM hone_clips WHERE job LIKE 'game%' ORDER BY job,at",
    )) as { job: string; source: string }[];
    expect(left.map((c) => `${c.job}/${c.source}`)).toEqual([
      "game/open",
      "game/line",
      "game/teammate",
      "game/beside-teammate",
      "game-again/open",
    ]);
    // Their files go too, in both reviews, some at a time.
    while ((await all("SELECT target FROM hone_replay_cleanup")).length)
      await drain();
    expect(await files("game-again")).toEqual(
      [clipPath, stillsPath].map((path) =>
        path(guildId, "t", "game-again", "open").split("/").at(-1),
      ),
    );
    expect(await files("game")).toHaveLength(8);
  },
);

it("deletes a clip that nobody is ever shown, and one of open ice that their line kept closed", async () => {
  await seed();
  await db((sql) => {
    review(sql, "ice", 3, "t-a", [
      cut("samples", 0, [read(nobody)]),
      cut("line", 20, [read({ number: 71 })]),
      cut("alone", 40, [read({ number: 71, unit: undefined })]),
    ]);
    sql.exec(
      `UPDATE hone_clips SET samples='[{"start":0,"end":1,"control":"home","number":85,"visible":[71,85]}]' WHERE job='ice' AND source='samples'`,
    );
    sql.exec(
      "DELETE FROM hone_reads WHERE clip=(SELECT id FROM hone_clips WHERE job='ice' AND source='samples')",
    );
    sql.exec(
      "UPDATE hone_jobs SET game_id=NULL,kind='practice' WHERE id='ice'",
    );
  });
  await forget();
  expect(await all("SELECT source FROM hone_clips WHERE job='ice'")).toEqual([
    { source: "alone" },
  ]);
});

it("keeps a teammate's unclear link closed when the other record of the number is theirs", async () => {
  await seed();
  // Their report says the teammate's number, so the teammate's link counts for nothing.
  await db((sql) => {
    sql.exec(
      "UPDATE game_film SET report=json_set(report,'$.number',71) WHERE person_id='t-a'",
    );
    sql.exec(
      "UPDATE hone_reads SET unit=NULL WHERE clip=(SELECT id FROM hone_clips WHERE job='first' AND source='play-1')",
    );
  });
  await db(published);
  const before = await playable();
  await forget();
  const after = await playable();
  readers.forEach(([reader], i) => {
    expect(
      after[i]?.filter((film) => !before[i]?.includes(film)),
      reader,
    ).toEqual([]);
  });
  expect(await all("SELECT source FROM hone_clips WHERE job='first'")).toEqual([
    { source: "play-1" },
  ]);
});

it("leaves a teammate's shared skate as it was, without them", async () => {
  await seed();
  const actor = (person: string, id: string) => ({
    teamId: "t",
    guildId,
    userId: id,
    personId: person,
    staff: false,
    roles: [],
    now: Math.floor(Date.now() / 1000),
    priorities: [],
  });
  const b = actor("t-b", OTHER);
  const d = actor("t-d", "100000000000000504");
  await db((sql) => {
    sql.exec("DELETE FROM hone_skates");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,'t-d','[]')",
      d.userId,
    );
    for (const [id, member] of [
      [userId, "Doug Glatt"],
      [OTHER, "Reggie Dunlop"],
      [d.userId, "Charlie Conway"],
    ])
      sql.exec(
        "INSERT OR IGNORE INTO members(id,name) VALUES (?,?)",
        id,
        member,
      );
    const group = {
      op: "build",
      setup: {
        people: 3,
        goalie: false,
        minutes: 30,
        small: false,
        basics: false,
      },
      participants: ["t-b", "t-a", "t-d"],
    };
    const { revision } = practiceState(sql, b);
    applyPractice(sql, b, revision, group);
    applyPractice(sql, b, revision + 1, { op: "share" });
  });
  const shares = () =>
    db((sql) => [b, d].map((who) => practiceState(sql, who).shared[0]));
  const before = await shares();
  expect(before.every((share) => share?.participants.length === 3)).toBe(true);

  await forget();
  const left = (share: (typeof before)[number]) =>
    share && {
      ...share,
      participants: share.participants.map((p) =>
        p.id === "t-a" ? { id: "", name: "Someone who left" } : p,
      ),
    };
  expect(await shares()).toEqual(before.map(left));
  expect(
    await all("SELECT person_id FROM hone_skaters ORDER BY person_id"),
  ).toEqual([{ person_id: "t-b" }, { person_id: "t-d" }]);
  await db((sql) => {
    // The rest of the owner's own plan, and a copy of the share, need only the empty place filled.
    expect(practiceState(sql, b).plan?.participants.map((p) => p.id)).toEqual([
      "t-b",
      "t-d",
    ]);
    const copy = applyPractice(sql, d, practiceState(sql, d).revision, {
      op: "copy",
      id: before[1]?.id,
    });
    expect(copy.plan?.participants.map((p) => p.id)).toEqual(["t-b", "t-d"]);
    expect(copy.plan?.drills).toEqual(before[1]?.drills);
  });
});

it("moves nobody into the net when the goalie of a teammate's plan is forgotten", async () => {
  await seed();
  const actor = {
    teamId: "t",
    guildId,
    userId: OTHER,
    personId: "t-b",
    staff: false,
    roles: [],
    now: Math.floor(Date.now() / 1000),
    priorities: [],
  };
  await db((sql) =>
    applyPractice(sql, actor, practiceState(sql, actor).revision, {
      op: "build",
      setup: {
        people: 2,
        goalie: true,
        minutes: 30,
        small: false,
        basics: false,
      },
      participants: ["t-a", "t-b"],
    }),
  );
  await forget();
  expect(await db((sql) => practiceState(sql, actor).plan)).toMatchObject({
    people: 2,
    goalie: true,
    participants: [],
  });
});

it("does not match them on a later scrimmage chart, in a store from before too", async () => {
  await seed();
  await db((sql) => {
    for (const [ref, number] of [
      ["ref-t-a", "85"],
      ["ref-t-b", "71"],
    ])
      sql.exec(
        "INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen) VALUES ('p','l','s','mine-t',?,?,1,1)",
        ref,
        number,
      );
  });
  await forget();
  await db((sql) => {
    sql.exec("DROP VIEW confirmed_scrimmage_film");
    sql.exec("DROP VIEW scrimmage_assignments");
    initScrimmageRoster(sql);
    sql.exec(
      `INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES ('t','2030-01-08','{"date":"2030-01-08","skaters":[{"number":85,"role":"skater"},{"number":71,"role":"skater"}]}')`,
    );
  });
  const matched = () =>
    all(
      "SELECT person_id FROM scrimmage_assignments WHERE local_date='2030-01-08' ORDER BY person_id",
    );
  expect(await matched()).toEqual([{ person_id: "t-a" }, { person_id: "t-b" }]);
  await db((sql) =>
    TEAM_SCHEMA_MIGRATIONS.find(
      (step) => step.name === "team-0094-forgotten-film",
    )?.run(sql),
  );
  expect(await matched()).toEqual([{ person_id: "t-b" }]);
  expect(await all("SELECT person_id FROM confirmed_scrimmage_film")).toEqual([
    { person_id: "t-b" },
  ]);
});

it("puts one word for everybody in place of who did it, which owns nothing", async () => {
  await seed();
  await forget();
  await forget("t-b");
  expect(LEFT).not.toBe("auto");
  expect(LEFT).not.toMatch(/^\d+$/);
  for (const table of ["hone_jobs", "hone_uploads"])
    expect(await all(`SELECT DISTINCT owner FROM ${table}`)).toEqual([
      { owner: LEFT },
    ]);
  expect(await all("SELECT actor FROM hone_options")).toEqual([
    { actor: LEFT },
  ]);
  // Neither account opens an upload any more, not even its own.
  expect(
    await all(
      "SELECT id FROM hone_uploads WHERE owner IN (SELECT discord_id FROM profiles)",
    ),
  ).toEqual([]);
  expect(await mentions(OTHER)).not.toContain("hone_uploads");
});

const day = "2030-01-08";
const recorded = (id: string): ScrimmageReport => {
  const report = scrimmageFixture(day);
  return { ...report, video: { ...report.video, follow: { id, start: 12 } } };
};
const blue = recorded("test-blue01");
const again = recorded("test-blue02");
const white = recorded("test-white1");
const importDay = (report: ScrimmageReport, team = "t") =>
  db((sql) =>
    sql.exec(
      "INSERT OR REPLACE INTO hone_scrimmages(team_id,local_date,report) VALUES(?,?,?)",
      team,
      day,
      JSON.stringify(report),
    ),
  );
const marks = () =>
  all(
    "SELECT team_id,film,number,color,at>0 at FROM hone_forgotten ORDER BY team_id,film,number,color",
  );
const cleanUp = async () => {
  for (let i = 0; i < 6; i++) await drain();
};
/** What a study holds of the sweaters: 8 is theirs, 0 is a teammate's, and 8 in color 3 is on somebody else. */
const studied = () => ({
  motion: {
    jerseys: [
      { number: 0, color: 9, seconds: 60, at: 30 },
      { number: 8, color: 9, seconds: 50, at: 25 },
      { number: 8, color: 3, seconds: 40, at: 20 },
    ],
    pairs: [
      { a: 0, b: 8, color: 9, seconds: 40, at: 20 },
      { a: 8, b: 17, color: 9, seconds: 40, at: 20 },
      { a: 0, b: 17, color: 9, seconds: 40, at: 20 },
      { a: 0, b: 8, color: 3, seconds: 30, at: 20 },
    ],
    routes: [
      { number: 0, color: 9 },
      { number: 8, color: 9 },
      { number: 8, color: 3 },
    ],
  },
  lessons: {
    plays: [{ at: 1 }],
    highlights: [],
    observations: {
      positions: [
        { number: 8, color: 9 },
        { number: 0, color: 9 },
      ],
    },
  },
  progress: {
    next: 1,
    end: 2,
    live: [{ key: 908 }, { key: 900 }],
    reads: { 1: { number: 8, color: 9 }, 2: { number: 0, color: 9 } },
    jerseys: { size: 3, rows: { 900: [1], 908: [2], 308: [3] } },
    pairs: { size: 3, rows: { 90008: [1], 90817: [2], 90017: [3] } },
  },
});
const setStudy = (team: string, source: string) =>
  db((sql) => {
    const { motion, lessons, progress } = studied();
    sql.exec(
      "DELETE FROM hone_studies WHERE team_id=? AND source=?",
      team,
      source,
    );
    sql.exec(
      "INSERT INTO hone_studies(team_id,source,due,motion,lessons,progress) VALUES (?,?,1,?,?,?)",
      team,
      source,
      ...[motion, lessons, progress].map((value) => JSON.stringify(value)),
    );
  });
const studyOf = (team: string, source: string) =>
  db((sql) => {
    const row = sql
      .exec<{ motion: string; lessons: string; progress: string | null }>(
        "SELECT motion,lessons,progress FROM hone_studies WHERE team_id=? AND source=?",
        team,
        source,
      )
      .one();
    return {
      motion: JSON.parse(row.motion),
      lessons: JSON.parse(row.lessons),
      progress: JSON.parse(row.progress ?? "null"),
    };
  });
/** Two teams on one day, each with its own recording and somebody in 8. */
async function twoTeams() {
  await seed();
  await db((sql) => {
    sql.exec("UPDATE team_hone SET enabled=1");
    sql.exec("INSERT INTO teams(id,name) VALUES ('u','White')");
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('u',1,1,1)",
    );
  });
  await importDay(blue);
  await importDay(white, "u");
  await db((sql) => {
    for (const [team, number, person] of [
      ["t", 8, "t-a"],
      ["t", 0, "t-b"],
      ["u", 8, "t-d"],
    ] as const) {
      sql.exec(
        "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES (?,?,?,?)",
        team,
        day,
        number,
        person,
      );
      sql.exec(
        "INSERT OR REPLACE INTO hone_scrimmage_colors(team_id,local_date,number,color) VALUES (?,?,?,9)",
        team,
        day,
        number,
      );
    }
  });
}

it("leaves a mark on the day of a recording and in the game they were in, not for another team", async () => {
  await twoTeams();
  await setStudy("t", `scrimmage-${day}`);
  await setStudy("u", `scrimmage-${day}`);
  await forget();
  const left = [
    // A day without a recording is marked as well: one can still come.
    { team_id: "t", film: "day-2030-01-01", number: 85, color: 0, at: 1 },
    { team_id: "t", film: `day-${day}`, number: 8, color: 0, at: 1 },
    { team_id: "t", film: "game-first", number: 85, color: 0, at: 1 },
  ];
  expect(await marks()).toEqual(left);
  expect(await studyOf("u", `scrimmage-${day}`)).toEqual(studied());

  // The number is gone alone and in every pair, in every color: what was noted and what was read can differ.
  const { motion, lessons, progress } = studied();
  const cleared = {
    motion: {
      jerseys: [motion.jerseys[0]],
      pairs: [motion.pairs[2]],
      routes: [motion.routes[0]],
    },
    lessons: {
      ...lessons,
      observations: { positions: [{ number: 0, color: 9 }] },
    },
    progress: {
      ...progress,
      live: [{ key: 900 }],
      reads: { 2: { number: 0, color: 9 } },
      jerseys: { size: 1, rows: { 900: [1] } },
      pairs: { size: 1, rows: { 90017: [3] } },
    },
  };
  expect(await studyOf("t", `scrimmage-${day}`)).toEqual(cleared);

  await forget();
  expect(await marks()).toEqual(left);
  expect(await studyOf("t", `scrimmage-${day}`)).toEqual(cleared);
});

it("clears a number of no known color in every color", async () => {
  await twoTeams();
  await db((sql) => sql.exec("DELETE FROM hone_scrimmage_colors"));
  await setStudy("t", `scrimmage-${day}`);
  await forget();
  expect(await marks()).toContainEqual({
    team_id: "t",
    film: `day-${day}`,
    number: 8,
    color: 0,
    at: 1,
  });
  const { motion } = await studyOf("t", `scrimmage-${day}`);
  expect(motion.jerseys).toEqual([studied().motion.jerseys[0]]);
  expect(motion.pairs).toEqual([studied().motion.pairs[2]]);
});

/** Both sweaters skate for two seconds in the film. */
async function putReplay(report: ScrimmageReport) {
  const prefix = historyPrefix(guildId, "t", report);
  const tick = [
    0,
    18,
    56,
    90,
    [
      [1, 900, 730, 40, 70, 0, 0, 2, 9, 1, 0, 0, 1, 1, 0],
      [2, 1300, 720, 40, 70, 70, 60, 2, 9, 1, 0, 0, 1, 1, 8],
    ],
  ];
  await film().put(
    `${prefix}index.json`,
    JSON.stringify({
      version: 1,
      seconds: report.endsAt - report.startsAt,
      lens: [0, 18, 0],
      parts: [{ start: 0, seconds: 2 }],
    }),
  );
  await film().put(
    `${prefix}0.json`,
    JSON.stringify(Array.from({ length: 10 }, () => tick)),
  );
}
const study = (onRead = (_key: string, _sql: SqlStorage) => {}) =>
  db(async (_, { storage }) => {
    storage.sql.exec(
      "DELETE FROM hone_studies WHERE team_id<>'t' OR source<>?",
      `scrimmage-${day}`,
    );
    await drainStudies(
      storage,
      {
        async get(key: string) {
          const body = await film().get(key);
          onRead(key, storage.sql);
          return body;
        },
      } as Pick<R2Bucket, "get">,
      guildId,
      () => true,
      now * 1000,
    );
    const { status, motion } = storage.sql
      .exec<{ status: string; motion: string }>(
        "SELECT status,motion FROM hone_studies",
      )
      .one();
    expect(status).toBe("ready");
    const { jerseys, pairs } = JSON.parse(motion);
    return [
      jerseys.map((j: { number: number }) => j.number),
      pairs.map((p: { a: number; b: number }) => [p.a, p.b]),
    ];
  });

it("keeps them out of a film that is being read, and of the same film read again", async () => {
  await twoTeams();
  await putReplay(blue);
  let forgotten = false;
  expect(
    await study((key, sql) => {
      if (!key.endsWith("/0.json")) return;
      forgotten = true;
      forgetFilm(sql, "t-a", now);
    }),
  ).toEqual([[0], []]);
  expect(forgotten).toBe(true);
  await importDay(blue);
  await cleanUp();
  expect((await marks()).map((m) => m.film)).toContain(`day-${day}`);
  await putReplay(blue);
  expect(await study()).toEqual([[0], []]);
});

it("keeps them out of another recording of the same day, whenever it comes", async () => {
  await twoTeams();
  await forget();
  const left = await marks();
  await importDay(again);
  await putReplay(again);
  expect(await study()).toEqual([[0], []]);
  await cleanUp();
  expect(await marks()).toEqual(left);
});

it("keeps the marks of a withdrawn game as long as the game is there", async () => {
  await seed();
  await forget();
  const left = await marks();
  expect(left.map((m) => m.film)).toEqual(["day-2030-01-01", "game-first"]);
  await db((sql) =>
    sql.exec("UPDATE hone_jobs SET state='withdrawn' WHERE id='first'"),
  );
  await cleanUp();
  expect(await marks()).toEqual(left);
  await db((sql) => {
    for (const table of ["game_film", "rosters"])
      sql.exec(`DELETE FROM ${table} WHERE game_id='first'`);
    sql.exec("DELETE FROM games WHERE id='first'");
  });
  expect((await marks()).map((m) => m.film)).toEqual(["day-2030-01-01"]);
});
