import { env, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import type { Env } from "../src/env";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import { saveEvidence } from "../src/team/coaching/evidence";
import { drainReplayCleanup } from "../src/team/coaching/replay-cleanup";
import { clipPath, stillsPath } from "../src/team/coaching/resources";
import type { Read, ReviewedClip } from "../src/team/coaching/video-api";
import { applyMergeAction } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { admin, guildId, userId, workshop } from "./helpers";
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
const film = () => (env as Env).HONE_FILM;
const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx));
const all = (query: string, ...values: string[]) =>
  db((sql) => sql.exec(query, ...values).toArray());
const forget = (id = "t-a") => workshop().platformForget(id, admin.id);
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
) {
  seedGame(sql, "t", id, ago, {});
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
    VALUES(?1,'t',?1,?1,'own','game','staff','complete',?2,?2,?3,'t','bears','Our team','Bears','home','{}','{}',1)`,
    id,
    now,
    now - ago * 86400,
  );
  sql.exec(
    "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?1,85,?2,0),(?1,71,'t-b',0)",
    id,
    mine,
  );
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
    review(sql, "second", 4, "t-d");
    for (const [who, discord] of [
      ["t-a", userId],
      ["t-b", OTHER],
    ]) {
      sql.exec(
        "INSERT INTO game_film(game_id,person_id,report) VALUES ('first',?,'{\"number\":85}')",
        who,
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
        "INSERT INTO hone_uploads(id,team_id,owner,created,bytes,goalie_camera) VALUES ('camera-'||?1,'t','staff',1,1,json_object('personId',?1,'number',85))",
        who,
      );
      sql.exec(
        "INSERT INTO team_audit(team_id,person_id,subject,actor_id,at,after) VALUES ('t',?,'film-correction','staff',1,'first')",
        who,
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

  expect(await forget()).toEqual({ forgotten: true });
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

  // Cut only for them: gone. With somebody else in it: kept, without them.
  expect(
    await all(
      "SELECT c.source,c.samples,r.jersey,r.unit FROM hone_clips c LEFT JOIN hone_reads r ON r.clip=c.id WHERE c.job='first' ORDER BY c.at",
    ),
  ).toEqual([
    { source: "play-1", samples: null, jersey: 71, unit: null },
    {
      source: "play-2",
      samples: JSON.stringify([
        { start: 40, end: 41, control: "home", visible: [71] },
        { start: 41, end: 42, control: "home", number: 71, visible: [71] },
      ]),
      jersey: null,
      unit: null,
    },
  ]);
  await drain();
  expect(await files("first")).toEqual(filesOf("play-1", "play-2").sort());
  expect(await files("second")).toHaveLength(6);
  expect(await all("SELECT * FROM hone_replay_cleanup")).toEqual([]);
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
  expect(await forget()).toEqual({ forgotten: true });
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
  expect(await all("SELECT target,leased FROM hone_replay_cleanup")).toEqual([
    { target: "first/play-0", leased: 0 },
  ]);
  // The wait is over.
  await db((sql) => sql.exec("UPDATE hone_replay_cleanup SET next_attempt=0"));
  await drain();
  expect(await files("first")).toEqual(filesOf("play-1", "play-2").sort());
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
