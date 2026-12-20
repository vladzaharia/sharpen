import {
  env,
  evictDurableObject,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { replayResponse } from "../src/replay-route";
import { REVIEW_USER } from "../src/review/club";
import {
  manifestBytes,
  mapBytes,
  type ReplayManifest,
  type ReplayTick,
} from "../src/team/coaching/replay-format";
import type { Sighting } from "../src/team/coaching/replay-sightings";
import {
  archivePrefix,
  historyPrefix,
  type ReplayLocation,
} from "../src/team/coaching/replays";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { signedIn } from "./session";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const member = "100000000000000011",
  alternate = "100000000000000012",
  admin = "100000000000000013",
  other = "100000000000000014";
const origin = "https://sharpen.example";
const player = "/api/player/hone",
  rally = "/api/gameday/hone";
const job = "10000000-0000-4000-8000-000000000001";
const full = `game-${job}`;
const sightings = "&sightings=1";
const clip = "20000000-0000-4000-8000-000000000004";
const date = "2026-12-13";
const past = `scrimmage-${date}`;
const db = (fn: (sql: SqlStorage) => void) =>
  runInDurableObject(workshop(), (_, state) => {
    fn(state.storage.sql);
  });
const film = () => (env as Env).HONE_FILM;
const storeSightings = (prefix: string, rows: Sighting[]) =>
  film().put(`${prefix}sightings.json`, JSON.stringify(rows));

async function setup() {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const { kv, sql } = state.storage;
    kv.put("settings", {
      ...kv.get<Record<string, unknown>>("settings"),
      alternateRoleId: alternate,
    });
    sql.exec("INSERT INTO teams(id,name) VALUES ('t','Blue'),('u','White')");
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES ('t',?,'test',0),('u',?,'test',0)",
      member,
      other,
    );
    sql.exec("INSERT INTO people(id,name) VALUES ('p','Skater')");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,'p',?)",
      userId,
      JSON.stringify([member]),
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1),('u',1,1,0)",
    );
  });
  let roles = [member];
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/guilds/${guildId}/members/${userId}`))
      return Response.json({ roles, user: { username: "Skater" } });
    if (url.endsWith(`/guilds/${guildId}/roles`))
      return Response.json([
        { id: guildId, name: "Everyone", permissions: "0" },
        { id: admin, name: "Admin", permissions: "8" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected provider request");
  });
  const session = await signedIn({ id: userId });
  const get = (path: string, init: RequestInit = {}) => {
    const url = new URL(path, origin);
    url.searchParams.set("guild", guildId);
    if (!url.searchParams.has("team")) url.searchParams.set("team", "t");
    return SELF.fetch(url.href, {
      headers: { Cookie: session.cookie },
      ...init,
    });
  };
  const replay = (
    id: string,
    query = "",
    surface = player,
    init?: RequestInit,
  ) => get(`${surface}/replay?id=${encodeURIComponent(id)}${query}`, init);
  return {
    get,
    replay,
    as: (...next: string[]) => {
      roles = next;
    },
  };
}

const manifest: ReplayManifest = {
  version: 1,
  seconds: 3600,
  lens: [-1, 20, 0.5],
  parts: [
    { start: 0, seconds: 20 },
    { start: 43.5, seconds: 0.5 },
  ],
};
const bytes = (index: number) =>
  new Uint8Array([0, 0, 0, 12, 102, 116, 121, 112, 0, 0, 0, index]);
const ticks = (seconds: number): ReplayTick[] =>
  Array.from(
    { length: Math.ceil(seconds * 5) },
    (_, i): ReplayTick =>
      i === 0
        ? [0, 18, 56, 89, [[7, 500, 700, 40, 60, null, null, 2, 0, 0, 0, 0]]]
        : [0, 18, 56, 0, null],
  );
async function storeTracks(prefix: string, part: number, seconds: number) {
  const extended = ticks(seconds);
  extended[0] = [
    0,
    18,
    56,
    89,
    [
      [7, 500, 700, 40, 60, null, null, 2, 0, 0, 0, 0, 0, 2, 0],
      [8, 900, 700, 40, 60, 85, 52, 1, 1, 0, 0, 0, 0, 1, null],
    ],
  ];
  extended[1] = [
    2,
    18,
    55,
    90,
    [[8, 910, 700, 40, 60, 86, 52, 2, 14, 1, 10, 0, 1, 0, 99]],
  ];
  extended[2] = [
    4,
    18,
    54,
    91,
    [[7, 510, 700, 40, 60, null, null, 2, 0, 0, 5, 0, 2, 0, null]],
  ];
  for (const [i, tick] of extended.entries()) tick[5] = 10_000 + 200_000 * i;
  await film().put(`${prefix}${part}.json`, JSON.stringify(extended));
  const legacy = extended.map(([yaw, pitch, fov, quality, spots, us]) => [
    yaw,
    pitch,
    fov,
    quality,
    spots?.map((s) => s.slice(0, 12).with(8, 0)) ?? null,
    us,
  ]);
  return { extended, legacy };
}
async function store(prefix: string, source: ReplayManifest) {
  await film().put(`${prefix}index.json`, JSON.stringify(source));
  for (const [index, p] of source.parts.entries()) {
    await film().put(`${prefix}${index}.mp4`, bytes(index));
    if (source.lens)
      await film().put(
        `${prefix}${index}.json`,
        JSON.stringify(ticks(p.seconds)),
      );
  }
}
function game(sql: SqlStorage, id: string, at: number, status: string) {
  sql.exec(
    `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
 VALUES (?1,'t',?2,?2+3600,'America/Los_Angeles','2030-01-01','02:00','Red','manual',?3,?2,?2)`,
    id,
    at,
    status,
  );
}
async function archive(
  source = manifest,
  level: "own" | "medium" | "deep" = "own",
) {
  const own = level === "own",
    now = Math.floor(Date.now() / 1000),
    start = now - 7200;
  await db((sql) => {
    if (own) game(sql, "game", start, "final");
    else game(sql, "next", now + 86400, "scheduled");
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
   VALUES (?1,'t',?2,'f',?3,'game','p','complete',?4,?4,?4,?4+3600,?5,json_array('name','red'),?6,'Red',?7,'{}','{}',1,?8)`,
      job,
      own ? "game" : null,
      level,
      start,
      own ? "t" : JSON.stringify(["name", "green"]),
      own ? "Blue" : "Green",
      own ? "home" : null,
      JSON.stringify({
        complete: false,
        replay: { parts: source.parts.length, mapped: !!source.lens },
      }),
    );
  });
  const prefix = archivePrefix(guildId, "t", job, own);
  await store(prefix, source);
  return { prefix, start };
}
function privateResponse(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Cross-Origin-Resource-Policy")).toBe(
    "same-origin",
  );
  expect(response.headers.has("Location")).toBe(false);
}
async function json(reply: Promise<Response>) {
  const response = await reply;
  privateResponse(response, 200);
  expect(response.headers.get("Content-Type")).toContain("application/json");
  return response.json();
}
async function movie(reply: Promise<Response>, index: number) {
  const response = await reply;
  privateResponse(response, 200);
  expect(response.headers.get("Content-Type")).toBe("video/mp4");
  expect(response.headers.get("Content-Length")).toBe(
    String(bytes(index).length),
  );
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes(index));
}
async function missing(reply: Promise<Response>) {
  const response = await reply;
  privateResponse(response, 404);
  expect(await response.json()).toEqual({ error: "Replay unavailable." });
}

describe("Jersey sightings", () => {
  it("returns only time and jersey on a separate authorized full replay read", async () => {
    const { get, replay, as } = await setup();
    const { prefix } = await archive();
    // Old maps have no sidecar. An enhanced map alone also grants no jumps.
    expect(await json(replay(full, sightings))).toEqual([]);
    const { extended, legacy } = await storeTracks(prefix, 1, 0.5);
    expect(await json(replay(full, sightings))).toEqual([]);
    expect(await film().head(`${prefix}sightings.json`)).toBeNull();
    const rows: Sighting[] = [
      [0, 0],
      [0, 99],
      [19_999, 7],
      [43_510, 0],
      [43_710, 99],
    ];
    await storeSightings(prefix, rows);
    as(member, alternate);
    for (const surface of [player, rally]) {
      expect(await json(replay(full, sightings, surface))).toEqual(rows);
      expect(await json(replay(full, "", surface))).toEqual({
        ...manifest,
        parts: manifest.parts.map((span, index) => ({ ...span, index })),
      });
      const panel = await (await get(surface)).json();
      expect(panel).toMatchObject({ replays: [{ id: full }] });
      expect(JSON.stringify(panel)).not.toContain("sightings");
      expect(await json(replay(full, "&part=1&map=1", surface))).toEqual(
        legacy,
      );
      expect(
        await json(replay(full, "&part=1&map=1&tracks=1", surface)),
      ).toEqual(extended);
    }
    const native = await signedIn({ id: userId }, { audience: "activity" });
    await evictDurableObject(workshop());
    expect(
      await json(
        replay(full, sightings, player, {
          headers: { Authorization: native.authorization ?? "" },
        }),
      ),
    ).toEqual(rows);
    await film().delete(`${prefix}sightings.json`);
    expect(await json(replay(full, sightings))).toEqual([]);
    await movie(replay(full, "&part=1"), 1);
  });

  it("rejects duplicate, malformed and combined sightings selectors", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    await storeSightings(prefix, [[0, 7]]);
    for (const query of [
      "&sightings",
      "&sightings=",
      "&sightings=0",
      "&sightings=01",
      "&sightings=1.0",
      "&sightings=true",
      "&sightings=1%20",
      "&sightings=1&sightings=1",
      "&sightings=1&%73ightings=0",
      "&sightings=1&part=0",
      "&sightings=1&map=1",
      "&sightings=1&tracks=1",
      "&sightings=1&plays=1",
      "&part=0&map=1&sightings=1",
      "&part=0&map=1&tracks=1&sightings=1",
      `&sightings=1&id=${full}`,
      "&sightings=1&team=t&team=t",
    ])
      await missing(replay(full, query));
    expect(await json(replay(full, sightings))).toEqual([[0, 7]]);
  });

  it("discards the whole optional file on malformed, extra, duplicate or unordered data", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    const key = `${prefix}sightings.json`;
    for (const bad of [
      "",
      "{",
      "null",
      '{"sightings":[[0,7]]}',
      "[0,7]",
      "[[-1,7]]",
      "[[0.5,7]]",
      '[["0",7]]',
      "[[0,null]]",
      "[[0,true]]",
      "[[0,-1]]",
      "[[0,100]]",
      "[[0,7.5]]",
      '[[0,"7"]]',
      "[[0,7],[1]]",
      "[[0,7],[1,8,42]]",
      '[[0,7],[1,8,"p"]]',
      '[[0,7],{"millis":1,"jersey":8,"account":"p"}]',
      "[[0,7],[0,7]]",
      "[[0,7],[0,6]]",
      "[[1,7],[0,8]]",
    ]) {
      await film().put(key, bad);
      expect(await json(replay(full, sightings)), bad).toEqual([]);
    }
    await movie(replay(full, "&part=0"), 0);
    expect(await json(replay(full, "&part=0&map=1"))).toEqual(ticks(20));
  });

  it("bounds the encoded file and the entry count independently", async () => {
    const { replay } = await setup();
    // Use distinct jerseys per part, including for the first excess row.
    const parts = Array.from({ length: 64 }, (_, start) => ({
      start,
      seconds: 1,
    }));
    const { prefix } = await archive({ ...manifest, parts });
    const rows = Array.from(
      { length: 6144 },
      (_, i): Sighting => [Math.floor(i / 96) * 1000, i % 96],
    );
    await storeSightings(prefix, rows);
    expect(await json(replay(full, sightings))).toEqual(rows);
    await storeSightings(prefix, [...rows, [63_000, 96]]);
    expect(await json(replay(full, sightings))).toEqual([]);
    const key = `${prefix}sightings.json`;
    const padded = "[[0,7]]".padEnd(128 * 1024);
    await film().put(key, padded);
    expect(await json(replay(full, sightings))).toEqual([[0, 7]]);
    await film().put(key, `${padded} `);
    expect(await json(replay(full, sightings))).toEqual([]);
  });

  it("checks the game clock against mapped spans, excluding flat inserts and gaps", async () => {
    const { replay } = await setup();
    const { prefix } = await archive({
      ...manifest,
      parts: [
        // 1500 ms is one microsecond early. 9000 ms is still mapped.
        { start: 1.500001, seconds: 2.499999 },
        { start: 4, seconds: 4, plain: true },
        { start: 8, seconds: 1.000001 },
        { start: 43.5, seconds: 0.5 },
      ],
    });
    const rows: Sighting[] = [
      [1501, 0],
      [3999, 99],
      [8000, 0],
      [9000, 99],
      [43_500, 0],
      [43_999, 99],
    ];
    await storeSightings(prefix, rows);
    expect(await json(replay(full, sightings))).toEqual(rows);
    for (const ms of [1500, 4000, 7999, 9001, 43_499, 44_000, 3_600_000]) {
      const mixed: Sighting[] = [...rows, [ms, 7]];
      await storeSightings(
        prefix,
        mixed.sort(([a], [b]) => a - b),
      );
      expect(await json(replay(full, sightings)), String(ms)).toEqual([]);
    }
    await movie(replay(full, "&part=1"), 1);
  });

  it("requires the full Workshop grant even for a game-shaped query and a matching index", async () => {
    await setup();
    const { prefix } = await archive();
    await storeSightings(prefix, [[1000, 9]]);
    const loc: ReplayLocation = {
      prefix,
      seconds: manifest.seconds,
      expected: { parts: manifest.parts.length, mapped: true },
    };
    const query = new URLSearchParams(`id=${full}${sightings}`);
    const read = (grant: ReplayLocation) =>
      replayResponse(film(), grant, query);
    const granted = { ...loc, fullGame: true as const };
    expect(await json(read(granted))).toEqual([[1000, 9]]);
    await missing(read(loc));
    await missing(read({ ...granted, window: { start: 0, end: 20 } }));
    await missing(read({ ...granted, required: { start: 0, end: 2 } }));
  });

  it("withholds sightings for a saved master even with stale mapped metadata", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    await storeSightings(prefix, [[1000, 9]]);
    await film().put(`${prefix}master.json`, JSON.stringify(manifest));
    await db((sql) => {
      sql.exec(
        "UPDATE hone_jobs SET state='failed',active=0,coverage=?",
        JSON.stringify({
          complete: false,
          replayOnly: true,
          replay: { parts: manifest.parts.length, mapped: true, master: true },
        }),
      );
    });
    await movie(replay(full, "&part=0"), 0);
    await missing(replay(full, sightings));
  });
});

describe("Authenticated team replays", () => {
  it("opts into track links only on a fresh full-game map request", async () => {
    const { replay, as } = await setup();
    const { prefix } = await archive();
    const map = "&part=1&map=1";
    const tracks = `${map}&tracks=1`;
    expect(await json(replay(full, tracks))).toEqual(ticks(0.5));
    const { extended, legacy } = await storeTracks(prefix, 1, 0.5);
    as(member, alternate);
    for (const surface of [player, rally]) {
      expect(await json(replay(full, map, surface))).toEqual(legacy);
      expect(await json(replay(full, tracks, surface))).toEqual(extended);
      await movie(replay(full, "&part=1", surface), 1);
    }
    as(member);
    await missing(replay(full, tracks, rally));
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    await evictDurableObject(workshop());
    await missing(replay(full, tracks));
  });

  it("withholds the camera map for a flat substitute even when a stale file exists", async () => {
    const { replay, as } = await setup();
    const source: ReplayManifest = {
      ...manifest,
      parts: [
        { start: 0, seconds: 20 },
        { start: 20, seconds: 1, plain: true },
      ],
    };
    await archive(source);
    as(member, alternate);
    expect(await json(replay(full, "", player))).toMatchObject({
      parts: [{ index: 0 }, { index: 1, plain: true }],
    });
    await movie(replay(full, "&part=1", player), 1);
    expect(await json(replay(full, "&part=0&map=1", player))).toEqual(
      ticks(20),
    );
    await missing(replay(full, "&part=1&map=1", player));
    await missing(replay(full, "&part=1&map=1&tracks=1", player));
  });
  it("lists and streams a gapped own game without reviewed clips or a paid analysis policy", async () => {
    const { get, replay, as } = await setup();
    const { prefix, start } = await archive();
    const native = await signedIn({ id: userId }, { audience: "activity" });
    as(member, alternate);
    for (const surface of [player, rally]) {
      const panel = await (await get(surface)).json();
      expect(panel).toMatchObject({
        replays: [
          {
            id: full,
            game: "game",
            startsAt: start,
            seconds: 3600,
            opponent: "Red",
          },
        ],
      });
      expect(JSON.stringify(panel)).not.toContain(prefix);
      expect(JSON.stringify(panel)).not.toMatch(
        /"(?:\w*micros|budget|cost|currency)"\s*:/i,
      );
      expect(await json(replay(full, "", surface))).toEqual({
        ...manifest,
        parts: [
          { start: 0, seconds: 20, index: 0 },
          { start: 43.5, seconds: 0.5, index: 1 },
        ],
      });
      await movie(replay(full, "&part=0", surface), 0);
      expect(await json(replay(full, "&part=1&map=1", surface))).toEqual(
        ticks(0.5),
      );
    }
    await evictDurableObject(workshop());
    await movie(
      replay(full, "&part=1", player, {
        headers: { Authorization: native.authorization ?? "" },
      }),
      1,
    );
    await missing(replay(job));
    await missing(replay("game-game"));
    await missing(replay("game-../index.json"));
    await missing(replay(`${prefix}0.mp4`));
  });

  it("requires a real session, the right team and fresh membership on every object", async () => {
    const { replay, as } = await setup();
    const { prefix } = await archive();
    await storeSightings(prefix, [[0, 7]]);
    const demo = await signedIn({ id: REVIEW_USER }, { audience: "review" });
    for (const headers of [
      new Headers(),
      new Headers({ Cookie: demo.cookie }),
    ]) {
      for (const query of ["&part=0", sightings]) {
        const response = await replay(full, query, player, { headers });
        expect(response.status).toBe(401);
        expect(response.headers.get("Cache-Control")).toContain("no-store");
      }
    }
    expect((await replay(full, "", player, { method: "POST" })).status).toBe(
      405,
    );
    expect((await replay(full, "", "/api/team/hone")).status).toBe(404);
    await missing(replay(full, "", rally));
    as(member, alternate);
    await movie(replay(full, "&part=1", rally), 1);
    expect(await json(replay(full, sightings, rally))).toEqual([[0, 7]]);
    as(member);
    await missing(replay(full, "&part=1", rally));
    await missing(replay(full, sightings, rally));
    await movie(replay(full, "&part=1"), 1);
    expect(await json(replay(full, sightings))).toEqual([[0, 7]]);
    as(admin);
    await missing(replay(full, "&part=0", rally));
    await missing(replay(full, "&part=0"));
    await missing(replay(full, sightings, rally));
    await missing(replay(full, sightings));
    as(other);
    await missing(replay(full, "&part=1&map=1"));
    await missing(replay(full, "&team=u"));
    await missing(replay(full, sightings));
    await missing(replay(full, `${sightings}&team=u`));
    as();
    await missing(replay(full));
    await missing(replay(full, sightings));
  });

  it("keeps a teammate’s private clip reference separate from the shared game replay", async () => {
    const { replay, as } = await setup();
    const { prefix } = await archive();
    const { extended, legacy } = await storeTracks(prefix, 0, 20);
    await storeSightings(prefix, [[7000, 7]]);
    const tracks = "&part=0&map=1&tracks=1";
    const expires = Math.floor(Date.now() / 1000) + 1800;
    await db((sql) => {
      sql.exec("INSERT INTO people(id,name) VALUES ('q','Teammate')");
      sql.exec(
        "INSERT INTO hone_numbers(job,person_id,number,goalie) VALUES (?,'q',7,0)",
        job,
      );
      sql.exec(
        "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES (?,?,'sample','rink',2,12,7,91,?)",
        clip,
        job,
        expires,
      );
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) VALUES (?,'home','touch',1,0.98,7,7)",
        clip,
      );
    });
    as(member, alternate);
    await movie(replay(full, "&part=0"), 0);
    await missing(replay(clip, "&part=0"));
    await movie(replay(clip, "&part=0", rally), 0);
    await missing(replay(clip, tracks));
    expect(await json(replay(clip, tracks, rally))).toEqual(legacy);
    expect(await json(replay(full, tracks, rally))).toEqual(extended);
    await missing(replay(clip, sightings));
    await missing(replay(clip, sightings, rally));
    expect(await json(replay(full, sightings, rally))).toEqual([[7000, 7]]);
    await db((sql) => {
      sql.exec("UPDATE hone_numbers SET person_id='p' WHERE job=?", job);
    });
    await movie(replay(clip, "&part=0"), 0);
    expect(await json(replay(clip, tracks))).toEqual(legacy);
    await missing(replay(clip, sightings));
    await missing(replay(clip, `${sightings}&fullGame=1&history=1`));
    expect(await json(replay(full, sightings))).toEqual([[7000, 7]]);
    await db((sql) => {
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE job=?", job);
    });
    await missing(replay(clip));
    await missing(replay(clip, "&part=0&map=1", rally));
    await missing(replay(clip, tracks, rally));
    await missing(replay(clip, sightings));
    await movie(replay(full, "&part=0"), 0);
  });

  it("rechecks each grant and denies even a known part after a withdrawal or restart", async () => {
    const { get, replay, as } = await setup();
    const { prefix } = await archive();
    await storeSightings(prefix, [[43_500, 0]]);
    as(member, alternate);
    for (const field of ["plus_granted", "plus_enabled", "enabled"]) {
      await movie(replay(full, "&part=1"), 1);
      expect(await json(replay(full, sightings))).toEqual([[43_500, 0]]);
      await db((sql) => {
        sql.exec(`UPDATE team_hone SET ${field}=0 WHERE team_id='t'`);
      });
      await evictDurableObject(workshop());
      await missing(replay(full));
      await missing(replay(full, "&part=1", rally));
      await missing(replay(full, "&part=1&map=1"));
      await missing(replay(full, sightings));
      await missing(replay(full, sightings, rally));
      expect(await (await get(player)).json()).not.toHaveProperty("replays");
      await db((sql) => {
        sql.exec(`UPDATE team_hone SET ${field}=1 WHERE team_id='t'`);
      });
    }
    await db((sql) => {
      sql.exec("INSERT INTO server_hone(id,enabled) VALUES (1,0)");
    });
    await missing(replay(full, "&part=0"));
    await missing(replay(full, sightings));
  });

  it("withdraws a replay if the current fixture, publication or job state no longer matches", async () => {
    const { get, replay } = await setup();
    const { prefix } = await archive();
    await storeSightings(prefix, [[0, 5]]);
    await movie(replay(full, "&part=0"), 0);
    for (const change of [
      "UPDATE games SET opponent='Green'",
      "UPDATE games SET opponent='Red',ends_at=ends_at-1",
      "UPDATE games SET ends_at=ends_at+1,team_id='u'",
      "UPDATE games SET team_id='t',archived_at=1",
      "UPDATE games SET archived_at=NULL,kind='practice'",
    ]) {
      await db((sql) => {
        sql.exec(change);
      });
      await missing(replay(full, "&part=0"));
      await missing(replay(full, sightings));
    }
    await db((sql) => {
      sql.exec("UPDATE games SET kind='scrimmage'");
      sql.exec("UPDATE hone_jobs SET kind='scrimmage'");
    });
    await movie(replay(full, "&part=0"), 0);
    expect(await json(replay(full, sightings))).toEqual([[0, 5]]);
    for (const state of [
      "active=0",
      "active=1,state='running'",
      "state='complete',coverage=NULL",
    ]) {
      await db((sql) => {
        sql.exec(`UPDATE hone_jobs SET ${state}`);
      });
      await missing(replay(full, "&part=1&map=1"));
      await missing(replay(full, sightings));
      expect(await (await get(player)).json()).not.toHaveProperty("replays");
    }
  });
});

describe("Historical scrimmages", () => {
  it("keeps six reports on their own clocks and hides both source identities in Stride and Rally", async () => {
    const { get, replay, as } = await setup();
    const dates = [
      date,
      "2026-12-06",
      "2026-11-22",
      "2026-11-15",
      "2026-11-08",
      "2026-10-25",
    ];
    const fixtures = dates.map(scrimmageFixture);
    await db((sql) => {
      for (const s of fixtures)
        sql.exec(
          "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES ('t',?,?)",
          s.date,
          JSON.stringify(s),
        );
      sql.exec(
        "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES ('t',?,0,'p')",
        date,
      );
    });
    for (const [i, s] of fixtures.entries()) {
      const prefix = historyPrefix(guildId, "t", s);
      await store(prefix, {
        ...manifest,
        seconds: s.endsAt - s.startsAt,
        parts: [{ start: i, seconds: 10 }],
      });
      if (i < fixtures.length - 1)
        await storeSightings(prefix, [[i * 1000, i]]);
    }
    as(member, alternate);
    for (const surface of [player, rally]) {
      const panel = await (await get(surface)).json<{
        scrimmages: { sessions: { date: string }[] };
      }>();
      expect(panel.scrimmages.sessions.map((s) => s.date)).toEqual(dates);
      expect(panel).toMatchObject({ reviews: [{ gameId: past, number: 0 }] });
      expect(JSON.stringify(panel)).not.toMatch(
        /test-video[12]|"video":|replays\/|https?:\/\//i,
      );
      for (const [i, s] of fixtures.entries()) {
        const id = `scrimmage-${s.date}`;
        expect(await json(replay(id, "", surface))).toEqual({
          version: 1,
          lens: manifest.lens,
          seconds: 430,
          parts: [{ index: 0, start: i, seconds: 10 }],
        });
        expect(await json(replay(id, sightings, surface))).toEqual(
          i < fixtures.length - 1 ? [[i * 1000, i]] : [],
        );
      }
      await movie(replay(past, "&part=0", surface), 0);
    }
    await missing(replay("scrimmage-2026-12-14"));
    await missing(replay("scrimmage-2026-12-13/0.mp4"));
    const replacement = scrimmageFixture(date);
    replacement.video.rink.start += 0.5;
    await db((sql) => {
      sql.exec(
        "UPDATE hone_scrimmages SET report=? WHERE local_date=?",
        JSON.stringify(replacement),
        date,
      );
    });
    await missing(replay(past));
    await missing(replay(past, "&part=0", rally));
    await missing(replay(past, "&part=0&map=1"));
    await missing(replay(past, sightings));
    const next = historyPrefix(guildId, "t", replacement);
    const updated = {
      ...manifest,
      seconds: replacement.endsAt - replacement.startsAt,
    };
    await store(next, updated);
    expect(await json(replay(past, sightings))).toEqual([]);
    await storeSightings(next, [[0, 99]]);
    expect(await json(replay(past, sightings, rally))).toEqual([[0, 99]]);
    await film().put(
      `${next}index.json`,
      JSON.stringify({ ...updated, lens: undefined }),
    );
    await missing(replay(past, sightings));
  });
  it("binds optional play annotations to the authorized historical recording and rejects invalid pointers", async () => {
    const { replay } = await setup();
    const s = scrimmageFixture(date);
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES ('t',?,?)",
        date,
        JSON.stringify(s),
      );
    });
    const prefix = historyPrefix(guildId, "t", s);
    await store(prefix, { ...manifest, seconds: s.endsAt - s.startsAt });
    const { extended, legacy } = await storeTracks(prefix, 1, 0.5);
    const tracks = () => replay(past, "&tracks=1&map=1&part=1");
    expect(await json(tracks())).toEqual(extended);
    expect(await json(replay(past, "&part=1&map=1"))).toEqual(legacy);
    const plays = () => replay(past, "&plays=1");
    await missing(plays());
    const play = {
      start: 1,
      end: 5,
      title: "Exit",
      focus: "Wall",
      cue: "Look up",
      counter: "Pressure",
      limit: "One angle",
      drill: 1,
      count: 2,
      rep: "Pass",
      steps: [
        {
          seconds: 2,
          title: "Outlet",
          read: "Space",
          action: "Turn",
          marks: [{ x: 100, y: 300, name: "Lane" }],
        },
      ],
    };
    await film().put(`${prefix}plays.json`, JSON.stringify([play]));
    expect(await json(plays())).toEqual([play]);
    await storeSightings(prefix, [[2000, 0]]);
    expect(await json(replay(past, sightings))).toEqual([[2000, 0]]);
    await missing(replay(past, "&plays=1&sightings=1"));
    await missing(replay(past, "&sightings=1&plays=1"));
    await missing(replay(past, "&part=0&plays=1"));
    await missing(replay(past, "&plays=1&tracks=1"));
    const close = {
      ...play.steps[0],
      framing: "net",
      marks: [
        { x: 598, y: 899, name: "Left post" },
        { x: 658, y: 876, name: "Right post" },
      ],
    };
    const framed = { ...play, steps: [close] };
    await film().put(`${prefix}plays.json`, JSON.stringify([framed]));
    expect(await json(plays())).toEqual([framed]);
    for (const invalid of [
      { ...play, steps: [{ ...close, framing: "track" }] },
      { ...play, steps: [{ ...close, marks: close.marks.slice(1) }] },
      { ...play, steps: [{ ...close, marks: [...close.marks].reverse() }] },
      { ...play, steps: [{ ...close, extra: true }] },
      { ...play, end: 431 },
      { ...play, focus: "https://example.invalid" },
      { ...play, steps: [{ ...play.steps[0], seconds: 5 }] },
    ]) {
      await film().put(`${prefix}plays.json`, JSON.stringify([invalid]));
      await missing(plays());
    }
    await film().put(`${prefix}plays.json`, JSON.stringify([play]));
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    await missing(plays());
    await missing(tracks());
    await missing(replay(past, sightings));
  });
});

const red = "20000000-0000-4000-8000-000000000001";
const green = "20000000-0000-4000-8000-000000000002";
const unreviewed = "20000000-0000-4000-8000-000000000003";
const scout: ReplayManifest = {
  ...manifest,
  // Red covers [100,230) and Green covers [160,290). Parts 2 and 3 are shared.
  // Part 0 straddles the first start and part 5 straddles the second end.
  parts: [
    { start: 91, seconds: 10 },
    { start: 101, seconds: 20 },
    { start: 160, seconds: 20 },
    { start: 210, seconds: 20 },
    { start: 230, seconds: 20 },
    { start: 280, seconds: 20 },
    { start: 350, seconds: 20 },
  ],
};
async function scoutArchive(level: "medium" | "deep") {
  const { prefix } = await archive(scout, level);
  const expires = Math.floor(Date.now() / 1000) + 1800;
  await db((sql) => {
    for (const [id, start, side] of [
      [red, 160, "away"],
      [green, 220, "home"],
      [unreviewed, 350, null],
    ] as const) {
      sql.exec(
        `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
       VALUES (?1,?2,?1,'rink',?3,?3+10,?3+5,91,?4)`,
        id,
        job,
        start,
        expires,
      );
      if (side)
        sql.exec(
          "INSERT INTO hone_reads(clip,side,metric,observed,confidence,at) VALUES (?,?,'scout0',1,0.96,?)",
          id,
          side,
          start + 5,
        );
    }
  });
  return prefix;
}
describe("Reviewed scouting windows", () => {
  it.each(["medium", "deep"] as const)(
    "keeps %s scouting inside its window and withholds tracks and sightings",
    async (level) => {
      const { replay, as } = await setup();
      const prefix = await scoutArchive(level);
      const { legacy } = await storeTracks(prefix, 2, 20);
      // Even a sighting inside both currently authorized windows stays private.
      await storeSightings(prefix, [[165_000, 7]]);
      const tracks = "&part=2&map=1&tracks=1";
      as(member, alternate);
      expect(await json(replay(red, tracks))).toEqual(legacy);
      expect(await json(replay(green, tracks, rally))).toEqual(legacy);
      await missing(replay(green, tracks));
      await missing(replay(full, tracks, rally));
      await missing(replay(red, "&part=4&map=1&tracks=1", rally));
      for (const surface of [player, rally]) {
        await missing(replay(red, sightings, surface));
        await missing(replay(green, sightings, surface));
        await missing(replay(full, sightings, surface));
      }
    },
  );
  it("does not substitute another retained window when the selected footage is missing", async () => {
    const { replay, as } = await setup();
    await scoutArchive("medium");
    as(member, alternate);
    await db((sql) => {
      sql.exec(
        "UPDATE hone_clips SET start=810, end=820, at=815 WHERE id=?",
        red,
      );
      sql.exec("UPDATE hone_reads SET at=815 WHERE clip=?", red);
    });
    await movie(replay(green, "&part=2", rally), 2);
    await missing(replay(red));
    await missing(replay(red, "&part=2", rally));
    await missing(replay(red, "&part=2&map=1"));
  });
  it("returns original part indices only for wholly contained footage and maps, even with overlap and gaps", async () => {
    const { get, replay, as } = await setup();
    await scoutArchive("medium");
    as(member, alternate);
    const expected = (indices: number[]) => ({
      ...scout,
      parts: indices.map((index) => ({ ...scout.parts[index], index })),
    });
    for (const surface of [player, rally]) {
      expect(await (await get(surface)).json()).not.toHaveProperty("replays");
      expect(await json(replay(red, "", surface))).toEqual(expected([1, 2, 3]));
      await movie(replay(red, "&part=3", surface), 3);
      expect(await json(replay(red, "&part=3&map=1", surface))).toEqual(
        ticks(20),
      );
      for (const id of [full, job, unreviewed]) {
        await missing(replay(id, "", surface));
        await missing(replay(id, "&part=6", surface));
      }
      for (const index of [0, 4, 6]) {
        await missing(replay(red, `&part=${index}`, surface));
        await missing(replay(red, `&part=${index}&map=1`, surface));
      }
    }
    await missing(replay(green));
    await missing(replay(green, "&part=2"));
    expect(await json(replay(green, "", rally))).toEqual(expected([2, 3, 4]));
    await movie(replay(green, "&part=4", rally), 4);
    await missing(replay(green, "&part=5", rally));
  });
  it("rechecks the next opponent, retained clip, read and camera on each seek", async () => {
    const { replay, as } = await setup();
    await scoutArchive("deep");
    as(member, alternate);
    await movie(replay(red, "&part=2"), 2);
    await db((sql) => {
      sql.exec("UPDATE games SET opponent='Green' WHERE id='next'");
    });
    await missing(replay(red, "&part=2"));
    await missing(replay(red, "&part=2&map=1"));
    await movie(replay(green, "&part=2"), 2);
    await movie(replay(red, "&part=2", rally), 2);
    await db((sql) => {
      sql.exec("UPDATE hone_clips SET angle='goalie' WHERE id=?", red);
    });
    await missing(replay(red, "&part=2", rally));
    await db((sql) => {
      sql.exec("UPDATE hone_clips SET angle='rink',expires=0 WHERE id=?", red);
    });
    await missing(replay(red, "", rally));
    await db((sql) => {
      sql.exec("DELETE FROM hone_reads WHERE clip=?", green);
    });
    await missing(replay(green, "&part=2"));
    await missing(replay(green, "&part=2&map=1", rally));
  });
});

describe("Private archive validation", () => {
  it("does not publish retained media for an invalid replay part count", async () => {
    const { get, replay } = await setup();
    await archive();
    for (const coverage of [
      "{",
      ...[
        ...[0, "0", "2", true, 0.5, 1025].map((parts) => ({
          parts,
          mapped: true,
        })),
        ...[undefined, 1, "true"].map((mapped) => ({ parts: 2, mapped })),
      ].map((receipt) => JSON.stringify({ complete: false, replay: receipt })),
    ]) {
      await db((sql) => {
        sql.exec("UPDATE hone_jobs SET coverage=?", coverage);
      });
      await missing(replay(full, "&part=0"));
      const response = await get(player);
      expect(response.status, coverage).toBe(200);
      expect(await response.json(), coverage).not.toHaveProperty("replays");
    }
  });
  it("binds the full R2 index count and lens availability to the published receipt before streaming", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    await storeSightings(prefix, [[0, 7]]);
    const panoOnly = { ...manifest, lens: undefined };
    for (const mismatch of [
      { parts: manifest.parts.slice(0, 1) },
      { parts: [...manifest.parts, { start: 44, seconds: 10 }] },
      panoOnly,
    ]) {
      await film().put(
        `${prefix}index.json`,
        JSON.stringify({ ...manifest, ...mismatch }),
      );
      await missing(replay(full));
      await missing(replay(full, "&part=0"));
      await missing(replay(full, "&part=0&map=1"));
      await missing(replay(full, sightings));
    }
    await db((sql) => {
      sql.exec(
        "UPDATE hone_jobs SET coverage=?",
        JSON.stringify({
          complete: false,
          replay: { parts: 2, mapped: false },
        }),
      );
    });
    await film().put(`${prefix}index.json`, JSON.stringify(panoOnly));
    await movie(replay(full, "&part=0"), 0);
    expect(await json(replay(full))).not.toHaveProperty("lens");
    await missing(replay(full, "&part=0&map=1"));
    await missing(replay(full, sightings));
    await film().put(`${prefix}index.json`, JSON.stringify(manifest));
    await missing(replay(full));
    await missing(replay(full, "&part=1"));
    await missing(replay(full, "&part=1&map=1"));
    await missing(replay(full, sightings));
  });
  it("refuses ambiguous object pointers and bytes stored outside the current manifest", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    await film().put(`${prefix}2.mp4`, bytes(2));
    await film().put(`${prefix}2.json`, JSON.stringify(ticks(0.5)));
    await film().put(`${prefix}plays.json`, "[]");
    for (const query of [
      "&part=",
      "&part=00",
      "&part=-1",
      "&part=1.0",
      "&part=1e0",
      "&part=2",
      "&part=2&map=1",
      "&part=0&part=1",
      "&id=other",
      "&team=t&team=u",
      "&map=1",
      "&part=0&map=0",
      "&part=0&map=1&map=1",
      "&tracks=1",
      "&part=0&tracks=1",
      "&map=1&tracks=1",
      "&part=0&map=1&tracks",
      "&part=0&map=1&tracks=0",
      "&part=0&map=1&tracks=01",
      "&part=0&map=1&tracks=1&tracks=1",
      "&part=0&map=1&tracks=1&%74racks=0",
      "&part=0&map=1&tracks=1&id=game-other",
      "&plays=1",
    ]) {
      await missing(replay(full, query));
    }
    await film().put(`${prefix}1.mp4`, new Uint8Array(0));
    await missing(replay(full, "&part=1"));
    await film().delete(`${prefix}0.mp4`);
    await missing(replay(full, "&part=0"));
    await film().delete(`${prefix}index.json`);
    await missing(replay(full));
    await missing(replay(full, "&part=1&map=1"));
  });

  it("validates the clock and every span even on direct requests for an existing object", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    for (const bad of [
      "{",
      JSON.stringify(manifest).padEnd(manifestBytes + 1),
      ...[
        { version: 2 },
        { seconds: 3599 },
        { lens: [0, 91, 0] },
        { path: "other" },
        { parts: [] },
        { parts: [{ index: 1, start: 0, seconds: 1 }, manifest.parts[1]] },
        { parts: [{ start: 0, seconds: 20.11 }, manifest.parts[1]] },
        {
          parts: [
            { start: 0, seconds: 20 },
            { start: 19.99, seconds: 10 },
          ],
        },
        {
          parts: [
            { start: 0, seconds: 20 },
            { start: 3599.5, seconds: 1 },
          ],
        },
      ].map((patch) => JSON.stringify({ ...manifest, ...patch })),
    ]) {
      await film().put(`${prefix}index.json`, bad);
      await missing(replay(full, "&part=0"));
      await missing(replay(full));
    }
  });

  it("publishes only complete, ordered, part-local exposure clocks", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    const map = () => replay(full, "&part=1&map=1");
    const write = (stamps: unknown[]) =>
      film().put(
        `${prefix}1.json`,
        JSON.stringify(
          stamps.map((at) =>
            at === undefined ? [4, 18, 50, 75, []] : [4, 18, 50, 75, [], at],
          ),
        ),
      );
    for (const stamps of [
      [-1, 200_000, 400_000],
      [0, 200_000.1, 400_000],
      [0, "200000", 400_000],
      [0, undefined, 400_000],
      [0, 0, 200_000, 400_000],
      [0, 199_999, 199_998, 400_000],
      [0, 300_001, 400_000],
      [0, 100_000, 200_000, 300_000, 400_000],
      [0, 200_000, 500_000],
      [200_000, 400_000],
      [0, 200_000],
    ]) {
      await write(stamps);
      await missing(map());
    }
    for (const stamps of [
      [12_000, 179_000, 356_000],
      [135_000, 335_000],
    ]) {
      await write(stamps);
      const value = (await json(map())) as ReplayTick[];
      expect(value.map((t) => t[5])).toEqual(stamps);
    }
  });

  it("refuses invalid or uncalibrated maps and keeps valid Pano footage available", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    const map = () => replay(full, "&part=1&map=1");
    const marker = [7, 500, 700, 40, 60, null, null, 2, 0, 0, 0, 0];
    const valid = ticks(0.5);
    for (const bad of [
      "not JSON",
      JSON.stringify(valid).padEnd(mapBytes + 1),
      JSON.stringify(valid.slice(1)),
      ...[
        [1, 0, 9],
        [0, 13, 9],
        [0, 0, "9"],
        [0, 0, 9, "name"],
      ].map((tail) =>
        JSON.stringify([
          [0, 18, 56, 90, [[...marker, ...tail]]],
          ...valid.slice(1),
        ]),
      ),
      ...[
        [0, 18, 22, 90, null],
        [0, 18, 56, 101, null],
        [0, 18, 56, 90, [marker, marker]],
        [0, 18, 56, 90, [[...marker, "Skater"]]],
        [0, 18, 56, 90, [[7, 500, 700, 40, 60, 50, null, 2, 0, 0, 0, 0]]],
      ].map((tick) => JSON.stringify([tick, ...valid.slice(1)])),
    ]) {
      await film().put(`${prefix}1.json`, bad);
      await missing(map());
      await missing(replay(full, "&part=1&map=1&tracks=1"));
    }
    await film().delete(`${prefix}1.json`);
    await missing(map());
    await movie(replay(full, "&part=1"), 1);
    await film().put(`${prefix}1.json`, JSON.stringify(valid));
    expect(await json(map())).toEqual(valid);
  });
});
