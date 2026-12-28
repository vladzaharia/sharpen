import {
  env,
  evictDurableObject,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { replayResponse } from "../src/replay-route";
import { REVIEW_USER } from "../src/review/club";
import {
  type RecordGrant,
  recordGrant,
} from "../src/team/coaching/record/grant";
import {
  manifestBytes,
  mapBytes,
  type ReplayManifest,
  type ReplaySpot,
  type ReplayTick,
} from "../src/team/coaching/replay-format";
import {
  highlightBytes,
  type ReplayHighlight,
  validHighlights,
} from "../src/team/coaching/replay-highlights";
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
const motion = (part = 0, jersey = 0, color = 14) =>
  `&motion=1&part=${part}&jersey=${jersey}&color=${color}`;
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
/** Staff set the colors of the game: ours is 14, theirs 4. Without them a player gets no chart. */
const wear = () =>
  db((sql) => {
    sql.exec(
      "UPDATE hone_studies SET home_color=14,away_color=4 WHERE source=?",
      full,
    );
  });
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
    await wear();
    await storeSightings(prefix, [[1000, 9]]);
    const loc: ReplayLocation = {
      prefix,
      seconds: manifest.seconds,
      expected: { parts: manifest.parts.length, mapped: true },
    };
    const query = new URLSearchParams(`id=${full}${sightings}`);
    const record = await runInDurableObject(
      workshop(),
      (_, { storage }) =>
        recordGrant(
          storage.sql,
          {
            ...{ teamId: "t", guildId, now: Math.floor(Date.now() / 1000) },
            ...{ admin: false, review: false, staff: false, personId: "p" },
          },
          full,
        ) as RecordGrant,
    );
    const read = (grant: ReplayLocation) =>
      replayResponse(film(), grant, query, null, record);
    const granted = { ...loc, fullGame: true as const };
    expect(await json(read(granted))).toEqual([[1000, 9]]);
    await missing(replayResponse(film(), granted, query));
    await missing(read(loc));
    await missing(read({ ...granted, window: { start: 0, end: 20 } }));
    await missing(read({ ...granted, required: { start: 0, end: 2 } }));
    const movement = (grant: ReplayLocation) =>
      replayResponse(
        film(),
        grant,
        new URLSearchParams(`id=${full}${motion()}`),
        null,
        record,
      );
    expect((await movement(granted)).status).toBe(200);
    await missing(movement(loc));
    await missing(movement({ ...granted, window: { start: 0, end: 20 } }));
    await missing(movement({ ...granted, required: { start: 0, end: 2 } }));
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
    await missing(replay(full, motion()));
  });
});

describe("Replay motion", () => {
  const mark = (id: number, color = 14, previous = 0, next = 0): ReplaySpot => [
    id,
    1250,
    960,
    45,
    110,
    0,
    0,
    2,
    color,
    previous === 1 ? 1 : 0,
    7,
    -3,
    previous,
    next,
    0,
  ];
  const frame = (...spots: ReplaySpot[]): ReplayTick => [0, 18, 56, 89, spots];
  const put = (prefix: string, part: number, data: ReplayTick[]) =>
    film().put(`${prefix}${part}.json`, JSON.stringify(data));

  it("separates two colors of #0, withholding conflicting samples and coordinates outside the rounded corners", async () => {
    const { replay, as } = await setup();
    const { prefix } = await archive({
      ...manifest,
      parts: [{ start: 0, seconds: 1.2 }],
    });
    await wear();
    const redZero = mark(2, 4);
    redZero[5] = -310;
    redZero[6] = 123;
    const corner = mark(11);
    corner[5] = 950;
    corner[6] = -370;
    const uncalibrated = mark(12);
    uncalibrated[5] = uncalibrated[6] = null;
    const otherNumber = mark(13, 0);
    otherNumber[14] = 8;
    await put(prefix, 0, [
      frame(mark(1), redZero),
      frame(mark(3), mark(4, 4), mark(5)),
      frame(mark(6, 0), mark(7), mark(8, 4)),
      frame(mark(9, 0)),
      frame(corner, otherNumber),
      frame(uncalibrated),
    ]);
    as(member, alternate);
    for (const surface of [player, rally]) {
      expect(await json(replay(full, motion(), surface))).toEqual({
        part: 0,
        jersey: 0,
        color: 14,
        rows: [
          [0, 1, 0, 0, 0, 0],
          [800_000, 11, null, null, 0, 0],
          [1_000_000, 12, null, null, 0, 0],
        ],
      });
    }
    // The other team's charts are for a Captain or Alternate alone.
    expect(await json(replay(full, motion(0, 0, 4), rally))).toEqual({
      part: 0,
      jersey: 0,
      color: 4,
      rows: [
        [0, 2, -310, 123, 0, 0],
        [200_000, 4, 0, 0, 0, 0],
      ],
    });
    await missing(replay(full, motion(0, 0, 4)));
  });

  it("uses the exposure clock and clears both links around weak and missed measurements", async () => {
    const { replay } = await setup();
    const { prefix } = await archive({
      ...manifest,
      parts: [{ start: 43.500001, seconds: 1.2 }],
    });
    await wear();
    const direct = mark(77, 14, 1, 1);
    const weak = mark(77, 14, 1, 1);
    weak[7] = 1;
    const samples = [
      frame(direct),
      frame(direct),
      frame(weak),
      frame(mark(77, 14, 1, 2)),
      frame(),
      frame(mark(77, 14, 2, 1)),
    ];
    for (const [i, sample] of samples.entries())
      sample[5] = 11_111 + i * 199_999;
    await put(prefix, 0, samples);
    expect(await json(replay(full, motion()))).toEqual({
      part: 0,
      jersey: 0,
      color: 14,
      rows: [
        [43_511_112, 77, 0, 0, 0, 1],
        [43_711_111, 77, 0, 0, 1, 0],
        [44_111_109, 77, 0, 0, 0, 0],
        [44_511_107, 77, 0, 0, 0, 0],
      ],
    });
  });

  it("keeps direct links at a shared boundary but breaks them across a one-microsecond gap", async () => {
    const { replay } = await setup();
    const { prefix } = await archive({
      ...manifest,
      parts: [
        { start: 0, seconds: 0.2 },
        { start: 0.2, seconds: 0.2 },
        { start: 0.400001, seconds: 0.2 },
      ],
    });
    await wear();
    for (const part of [0, 1, 2])
      await put(prefix, part, [frame(mark(23, 14, 1, 1))]);
    expect(await json(replay(full, motion()))).toEqual({
      part: 0,
      jersey: 0,
      color: 14,
      rows: [
        [0, 23, 0, 0, 0, 1],
        [200_000, 23, 0, 0, 1, 0],
        [400_001, 23, 0, 0, 0, 0],
      ],
    });
  });

  it("cannot bridge a whole unmeasured part even when the surrounding detections are 200 ms apart", async () => {
    const { replay } = await setup();
    const { prefix } = await archive({
      ...manifest,
      parts: [
        { start: 0, seconds: 0.2 },
        { start: 0.2, seconds: 0.1 },
        { start: 0.3, seconds: 0.2 },
      ],
    });
    await wear();
    const edge = mark(23, 14, 1, 1);
    await put(prefix, 0, [[0, 18, 56, 89, [edge], 150_000]]);
    await put(prefix, 1, [[0, 18, 56, 0, null]]);
    await put(prefix, 2, [[0, 18, 56, 89, [edge], 50_000]]);
    expect(await json(replay(full, motion()))).toEqual({
      part: 0,
      jersey: 0,
      color: 14,
      rows: [
        [150_000, 23, 0, 0, 0, 0],
        [350_000, 23, 0, 0, 0, 0],
      ],
    });
  });

  it("counts plain parts, skips their stale maps and reads only the current side of a page boundary", async () => {
    const { replay } = await setup();
    const { prefix } = await archive({
      ...manifest,
      parts: Array.from({ length: 17 }, (_, i) => ({
        start: i / 5,
        seconds: 0.2,
        ...((i === 1 || i === 14) && { plain: true as const }),
      })),
    });
    await wear();
    const linked = [frame(mark(17, 14, 1, 1))];
    for (const part of [0, 1, 15, 16]) await put(prefix, part, linked);
    await film().delete(`${prefix}14.json`);
    const first = {
      part: 0,
      jersey: 0,
      color: 14,
      rows: [
        [0, 17, 0, 0, 0, 0],
        [3_000_000, 17, 0, 0, 0, 1],
      ],
    };
    const last = {
      part: 16,
      jersey: 0,
      color: 14,
      rows: [[3_200_000, 17, 0, 0, 1, 0]],
    };
    expect(await json(replay(full, motion()))).toEqual(first);
    expect(await json(replay(full, motion(16)))).toEqual(last);
    await missing(replay(full, motion(1)));
    await missing(replay(full, motion(15)));
    await missing(replay(full, motion(32)));
    await film().delete(`${prefix}16.json`);
    await missing(replay(full, motion(16)));
    expect(await json(replay(full, motion()))).toEqual(first);
    await put(prefix, 16, linked);
    await film().put(`${prefix}15.json`, "not JSON");
    await missing(replay(full, motion()));
    expect(await json(replay(full, motion(16)))).toEqual(last);
  });

  it("rejects incomplete, duplicated, noncanonical and combined selectors without falling back to video", async () => {
    const { replay } = await setup();
    await archive();
    const query = motion();
    for (const key of ["motion", "part", "jersey", "color"]) {
      const params = new URLSearchParams(query);
      const value = params.get(key);
      params.delete(key);
      await missing(replay(full, `&${params}`));
      await missing(replay(full, `${query}&${key}=${value}`));
      params.set(key, "");
      await missing(replay(full, `&${params}`));
      params.set(key, `0${value}`);
      await missing(replay(full, `&${params}`));
    }
    for (const bad of [
      motion(0, -1),
      motion(0, 1.5),
      motion(0, 100),
      motion(0, 0, 0),
      motion(0, 0, 17),
      query.replace("motion=1", "motion=0"),
      query.replace("color=14", "color=14%20"),
      ...[
        "map=1",
        "tracks=1",
        "map=1&tracks=1",
        "plays=1",
        "highlights=1",
        "sightings=1",
        "%63olor=4",
        `id=${full}`,
        "team=t&team=t",
      ].map((extra) => `${query}&${extra}`),
    ])
      await missing(replay(full, bad));
    await movie(replay(full, "&part=0"), 0);
  });

  it("returns empty legacy data but refuses the whole page for a missing, oversized or invalid map", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    await wear();
    const query = motion(0, 99);
    expect(await json(replay(full, query))).toEqual({
      part: 0,
      jersey: 99,
      color: 14,
      rows: [],
    });
    await storeTracks(prefix, 1, 0.5);
    expect(await json(replay(full, query))).toEqual({
      part: 0,
      jersey: 99,
      color: 14,
      rows: [[43_710_000, 8, 86, 52, 0, 0]],
    });
    const path = `${prefix}0.json`;
    const legacy = ticks(20);
    for (const bad of [
      JSON.stringify(legacy).padEnd(mapBytes + 1),
      JSON.stringify(legacy.slice(1)),
      JSON.stringify([frame(mark(1), mark(1)), ...legacy.slice(1)]),
    ]) {
      await film().put(path, bad);
      await missing(replay(full, query));
    }
    await film().delete(path);
    await missing(replay(full, query));
  });

  it("never serves what a review was unsure about", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    await film().put(`${prefix}evidence/reads-0.json`, "[]");
    // An unknown word is read as no word: the index, as before.
    const index = await json(replay(full, ""));
    expect(await json(replay(full, "&evidence=reads-0"))).toEqual(index);
    expect(JSON.stringify(index)).not.toContain("evidence");
    for (const query of [
      "&part=evidence/reads-0",
      "&map=evidence/reads-0",
      "&tracks=evidence%2Freads-0",
      "&puck=evidence/reads-0",
    ])
      await missing(replay(full, query));
  });

  it("binds a dated scrimmage to its calibrated source, without needing a roster link", async () => {
    const { replay, as } = await setup();
    const report = scrimmageFixture(date);
    const save = () =>
      db((sql) => {
        sql.exec(
          "INSERT OR REPLACE INTO hone_scrimmages(team_id,local_date,report) VALUES ('t',?,?)",
          date,
          JSON.stringify(report),
        );
      });
    await save();
    const prefix = historyPrefix(guildId, "t", report);
    const source = {
      ...manifest,
      seconds: report.endsAt - report.startsAt,
      parts: [{ start: 7.125, seconds: 0.2 }],
    };
    await store(prefix, source);
    await put(prefix, 0, [frame(mark(71))]);
    as(member, alternate);
    for (const surface of [player, rally])
      expect(await json(replay(past, motion(), surface))).toEqual({
        part: 0,
        jersey: 0,
        color: 14,
        rows: [[7_125_000, 71, 0, 0, 0, 0]],
      });
    const key = `${prefix}index.json`;
    await film().put(key, JSON.stringify({ ...source, lens: undefined }));
    await missing(replay(past, motion()));
    await film().put(key, JSON.stringify(source));
    report.video.rink.start += 0.5;
    await save();
    await missing(replay(past, motion(), rally));
  });

  it("rechecks membership, staff access and the team grant after eviction", async () => {
    const { replay, as } = await setup();
    const { prefix } = await archive();
    await wear();
    await storeTracks(prefix, 1, 0.5);
    const query = motion(0, 99);
    const result = {
      part: 0,
      jersey: 99,
      color: 14,
      rows: [[43_710_000, 8, 86, 52, 0, 0]],
    };
    as(member, alternate);
    expect(await json(replay(full, query, rally))).toEqual(result);
    as(member);
    await missing(replay(full, query, rally));
    expect(await json(replay(full, query))).toEqual(result);
    as(other);
    await missing(replay(full, query));
    await missing(replay(full, `${query}&team=u`));
    as(admin);
    await missing(replay(full, query, rally));
    as(member, alternate);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    await evictDurableObject(workshop());
    for (const surface of [player, rally])
      await missing(replay(full, query, surface));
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
    await missing(replay(clip, motion(0, 99), rally));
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
    await missing(replay(clip, motion(0, 99)));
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
      await missing(replay(full, motion()));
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
        await missing(replay(red, motion(0, 99), surface));
        await missing(replay(green, motion(0, 99), surface));
        await missing(replay(full, motion(0, 99), surface));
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

describe("Replay highlights", () => {
  const query = "&highlights=1";
  const save: ReplayHighlight = { kind: "save", before: 0, at: 1.25, after: 2 };
  const pass: ReplayHighlight = {
    kind: "pass",
    before: 43.5,
    at: 43.666667,
    after: 43.999999,
  };
  const put = (prefix: string, rows: ReplayHighlight[] = [save]) =>
    film().put(`${prefix}highlights.json`, JSON.stringify(rows));
  const header = "X-Replay-Highlights";
  async function checked(request: Promise<Response>, advertised = false) {
    const reply = await request;
    expect(reply.headers.get(header)).toBe(advertised ? "1" : null);
    return reply;
  }
  const read = (request: Promise<Response>, advertised = false) =>
    json(checked(request, advertised));
  const denied = (request: Promise<Response>) => missing(checked(request));
  const snapshot = () =>
    Promise.all([
      runInDurableObject(workshop(), (_, { storage: { sql } }) => ({
        clips: sql.exec("SELECT * FROM hone_clips").toArray(),
        reads: sql.exec("SELECT * FROM hone_reads").toArray(),
        film: sql.exec("SELECT * FROM game_film").toArray(),
        reports: sql.exec("SELECT * FROM hone_scrimmages").toArray(),
      })),
      film()
        .list()
        .then(({ objects }) => objects.map((o) => [o.key, o.version])),
    ]);

  it("serves measured puck paths only to current full Pano viewers and preserves the old highlight response", async () => {
    const { replay, as } = await setup();
    const { prefix } = await archive();
    const paths = [
      Array.from({ length: 7 }, (_, i) => [
        i * 200000,
        100 + i * 30,
        780,
        30 * i,
        8,
      ]),
    ];
    const key = `${prefix}puck.json`;
    const include = `${query}&puck=1`;
    await put(prefix);
    await film().put(key, JSON.stringify(paths));
    as(member, alternate);
    const before = await snapshot();
    for (const surface of [player, rally]) {
      expect(
        (await replay(full, "", surface)).headers.get("X-Replay-Puck"),
      ).toBe("1");
      expect(await read(replay(full, query, surface))).toEqual([save]);
      expect(await read(replay(full, include, surface))).toEqual({
        highlights: [save],
        puckPaths: paths,
      });
      for (const extra of [
        "&puck=1",
        `${query}&puck=2`,
        `${include}&puck=1`,
        `${include}&part=0`,
        `${include}&sightings=1`,
        `${include}&map=1`,
      ])
        await denied(replay(full, extra, surface));
      await denied(replay(clip, include, surface));
    }
    expect(await snapshot()).toEqual(before);
    for (const bad of [
      "[]",
      "{",
      JSON.stringify([[[0, 1, 1, 1, 1, "Red"]]]),
      JSON.stringify(paths).padEnd(192 * 1024 + 1),
    ]) {
      await film().put(key, bad);
      expect(await read(replay(full, include))).toEqual({
        highlights: [save],
        puckPaths: [],
      });
    }
    await film().put(key, JSON.stringify(paths));
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    await denied(replay(full, include));
    await denied(replay(full, include, rally));
  });

  it("advertises only the full index and serves private plays without creating coaching evidence", async () => {
    const { replay, as } = await setup();
    const { prefix } = await archive();
    await wear();
    await put(prefix, [save, pass]);
    const before = await snapshot();
    expect(before[0]).toMatchObject({ clips: [], reads: [], film: [] });
    as(member, alternate);
    for (const surface of [player, rally]) {
      expect(await read(replay(full, "", surface), true)).toEqual({
        ...manifest,
        parts: manifest.parts.map((span, index) => ({ ...span, index })),
      });
      expect(await read(replay(full, query, surface))).toEqual([save, pass]);
    }
    await movie(checked(replay(full, "&part=1")), 1);
    expect(await read(replay(full, "&part=1&map=1"))).toEqual(ticks(0.5));
    expect(await read(replay(full, sightings))).toEqual([]);
    await read(replay(full, motion()));
    const native = await signedIn({ id: userId }, { audience: "activity" });
    await evictDurableObject(workshop());
    expect(
      await read(
        replay(full, query, player, {
          headers: { Authorization: native.authorization ?? "" },
        }),
      ),
    ).toEqual([save, pass]);
    expect(await snapshot()).toEqual(before);
  });

  it("supports flat full games, playoffs and scrimmages but never practice", async () => {
    const { replay } = await setup();
    const { prefix } = await archive({ ...manifest, lens: undefined });
    await put(prefix);
    for (const kind of ["game", "playoff", "scrimmage", "practice"]) {
      await db((sql) => {
        sql.exec("UPDATE games SET kind=?", kind);
        sql.exec("UPDATE hone_jobs SET kind=?", kind);
      });
      if (kind === "practice") {
        await denied(replay(full));
        await denied(replay(full, query));
      } else {
        await read(replay(full), true);
        expect(await read(replay(full, query))).toEqual([save]);
        await denied(replay(full, `${query}&puck=1`));
      }
    }
  });

  it("binds historical highlights to the current recording without changing the report", async () => {
    const { replay, as } = await setup();
    const report = scrimmageFixture(date);
    const publish = () =>
      db((sql) => {
        sql.exec(
          "INSERT OR REPLACE INTO hone_scrimmages(team_id,local_date,report) VALUES ('t',?,?)",
          date,
          JSON.stringify(report),
        );
      });
    await publish();
    const prefix = historyPrefix(guildId, "t", report);
    const source = { ...manifest, seconds: report.endsAt - report.startsAt };
    await store(prefix, source);
    await read(replay(past), true);
    expect(await read(replay(past, query))).toEqual([]);
    const puckPaths = [
      Array.from({ length: 5 }, (_, i) => [
        1000000 + i * 200000,
        330 + i * 12,
        750,
        10 * i,
        4,
      ]),
    ];
    await film().put(`${prefix}puck.json`, JSON.stringify(puckPaths));
    await put(prefix, [pass]);
    await film().put(`${prefix}plays.json`, "[]");
    const before = await snapshot();
    as(member, alternate);
    for (const surface of [player, rally]) {
      await read(replay(past, "", surface), true);
      expect(await read(replay(past, query, surface))).toEqual([pass]);
      expect(await read(replay(past, `${query}&puck=1`, surface))).toEqual({
        highlights: [pass],
        puckPaths,
      });
      expect(await read(replay(past, "&plays=1", surface))).toEqual([]);
      await denied(replay(past, `${query}&plays=1`, surface));
    }
    expect(await snapshot()).toEqual(before);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    await denied(replay(past, query));
    await denied(replay(past, query, rally));
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1 WHERE team_id='t'");
    });
    report.video.rink.start += 0.5;
    await publish();
    await denied(replay(past, query));
    await store(historyPrefix(guildId, "t", report), source);
    expect(await read(replay(past, query, rally))).toEqual([]);
    await db((sql) => {
      sql.exec("DELETE FROM hone_scrimmages");
    });
    await denied(replay(past, query, rally));
  });

  it("opens a film whose record cannot be read, or not in time, and speaks of none", async () => {
    await setup();
    const { prefix } = await archive();
    await put(prefix);
    const wait = vi.spyOn(scheduler, "wait").mockResolvedValue();
    for (const head of [
      () => Promise.reject(new Error("storage")),
      () => new Promise<never>(() => {}),
    ]) {
      const bucket = {
        get: (key: string) =>
          key.endsWith("/head.json") ? head() : film().get(key),
      } as unknown as R2Bucket;
      const answer = await replayResponse(
        bucket,
        { prefix, seconds: manifest.seconds, fullGame: true },
        new URLSearchParams(`id=${full}`),
      );
      expect(answer.status).toBe(200);
      expect(answer.headers.has("X-Replay-Record")).toBe(false);
      await answer.body?.cancel();
    }
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it("reads only the index until explicitly requested and checks the grant before opening R2", async () => {
    await setup();
    const { prefix } = await archive();
    await put(prefix);
    const bucket = film();
    const get = vi.spyOn(bucket, "get");
    const grant: ReplayLocation = {
      prefix,
      seconds: manifest.seconds,
      fullGame: true,
    };
    const load = (location: ReplayLocation | undefined, selector = query) =>
      replayResponse(
        bucket,
        location,
        new URLSearchParams(`id=${full}${selector}`),
      );
    await read(load(grant, ""), true);
    // And whether it has a record, which the page keeps room for.
    expect(get.mock.calls).toEqual([
      [`${prefix}index.json`],
      [`${prefix}record/head.json`],
    ]);
    get.mockClear();
    const reply = load(grant);
    expect((await reply).headers.get("Cache-Control")).toBe(
      "private, no-store",
    );
    expect(await read(reply)).toEqual([save]);
    expect(get.mock.calls).toEqual([
      [`${prefix}index.json`],
      [`${prefix}highlights.json`],
    ]);
    get.mockClear();
    const span = { start: 0, end: 20 };
    await denied(load(undefined));
    await denied(load({ prefix, seconds: manifest.seconds }));
    await denied(load({ ...grant, window: span }));
    await denied(load({ ...grant, required: span }));
    await denied(load({ ...grant, master: true }));
    await denied(load({ ...grant, replayOnly: true }));
    expect(get).not.toHaveBeenCalled();
    await read(load({ ...grant, window: span }, ""));
    await read(load({ ...grant, required: span }, ""));
    expect(get.mock.calls).toEqual([
      [`${prefix}index.json`],
      [`${prefix}index.json`],
    ]);
  });

  it("offers the goals that are tied to the film of a whole game, and nothing else of them", async () => {
    const { replay, as } = await setup();
    await archive();
    const goals = "&goals=1";
    const offered = async (query = "") =>
      (await replay(full, query)).headers.get("X-Replay-Goals");
    expect(await offered()).toBeNull();
    await missing(replay(full, goals));
    const goal = { period: 1, left: 900, strength: "PP", at: 180, sure: 41 };
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_path_films(team_id,film,job,parts) VALUES ('t',?,?,'{}')",
        ...[full, job],
      );
      sql.exec(
        "INSERT INTO hone_goal_moments(team_id,film,moments,tied) VALUES ('t',?,'{}',?)",
        full,
        JSON.stringify([
          { ...goal, side: "ours", whistle: 1840, drop: 2000 },
          { ...goal, left: 500, side: "theirs", whistle: null, drop: null },
        ]),
      );
    });
    expect(await offered()).toBe("1");
    expect(await offered("&part=1")).toBeNull();
    for (const surface of [player, rally]) {
      as(member, alternate);
      expect(await json(replay(full, goals, surface))).toEqual([
        { at: 159, stamp: 184, forTeam: true },
      ]);
    }
    for (const more of [goals, "&part=0", "&highlights=1", "&plays=1"])
      await missing(replay(full, `${goals}${more}`));
    await missing(replay(full, "&goals=0"));
    // A film whose review failed keeps its movie alone.
    await db((sql) =>
      sql.exec(
        "UPDATE hone_jobs SET state='failed',active=0,coverage=json_set(coverage,'$.replayOnly',json('true'))",
      ),
    );
    expect(await offered()).toBeNull();
    await missing(replay(full, goals));
    as();
    expect((await replay(full, goals)).status).not.toBe(200);
  });

  it("rejects ambiguous or combined selectors without falling back to an index or movie", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    await put(prefix);
    for (const selector of [
      "&highlights",
      "&highlights=",
      "&highlights=01",
      "&highlights=0",
      "&highlights=true",
      "&highlights=1.0",
      "&highlights=1%20",
      `${query}${query}`,
      `${query}&%68ighlights=0`,
      `${query}&id=${full}`,
      `${query}&team=t&team=t`,
      `${query}&part=0`,
      `${query}&map=1`,
      `${query}&part=0&map=1&tracks=1`,
      `${query}&tracks=1`,
      `${query}&plays=1`,
      `${query}${sightings}`,
      `${motion()}${query}`,
      `${query}&jersey=0`,
      `${query}&color=14`,
    ])
      await denied(replay(full, selector));
    expect(await read(replay(full, query))).toEqual([save]);
  });

  it("treats missing, oversized and malformed optional data as empty without leaking a partial list", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    const key = `${prefix}highlights.json`;
    const load = () => read(replay(full, query));
    await read(replay(full), true);
    expect(await load()).toEqual([]);
    expect(await film().head(key)).toBeNull();
    const padded = JSON.stringify([save, pass]).padEnd(highlightBytes);
    await film().put(key, padded);
    expect(await load()).toEqual([save, pass]);
    for (const invalid of [
      "",
      "{",
      "null",
      `${padded} `,
      JSON.stringify({ highlights: [save] }),
      JSON.stringify([save, { ...pass, id: clip }]),
      JSON.stringify([save, { ...pass, number: 7 }]),
      JSON.stringify([save, { ...pass, kind: "assist" }]),
      JSON.stringify([save, { ...pass, before: 18 }]),
      JSON.stringify([save, { ...pass, after: 44 }]),
      JSON.stringify([save, { ...pass, at: 43.5555555 }]),
      JSON.stringify([pass, save]),
    ]) {
      await film().put(key, invalid);
      expect(await load()).toEqual([]);
    }
    await put(prefix);
    expect(await load()).toEqual([save]);
    await film().delete(key);
    expect(await load()).toEqual([]);
    await movie(checked(replay(full, "&part=0")), 0);
  });

  it("refuses an orphaned highlights file after the index expires or no longer matches the publication", async () => {
    const { replay } = await setup();
    const { prefix } = await archive();
    await put(prefix);
    const key = `${prefix}index.json`;
    await read(replay(full), true);
    await film().delete(key);
    await denied(replay(full, query));
    for (const invalid of [
      "{",
      JSON.stringify({ ...manifest, seconds: manifest.seconds - 1 }),
      JSON.stringify({ ...manifest, parts: manifest.parts.slice(0, 1) }),
      JSON.stringify({ ...manifest, lens: undefined }),
    ]) {
      await film().put(key, invalid);
      await denied(replay(full, query));
    }
    await film().put(key, JSON.stringify(manifest));
    expect(await read(replay(full, query))).toEqual([save]);
    await db((sql) => {
      sql.exec("UPDATE hone_jobs SET active=0");
    });
    await denied(replay(full, query));
    expect(await film().head(`${prefix}highlights.json`)).not.toBeNull();
  });

  it("requires a fresh eligible session, team membership and grant on both surfaces", async () => {
    const { replay, as } = await setup();
    const { prefix } = await archive();
    await put(prefix);
    const demo = await signedIn({ id: REVIEW_USER }, { audience: "review" });
    for (const headers of [
      new Headers(),
      new Headers({ Cookie: demo.cookie }),
    ]) {
      const reply = await checked(replay(full, query, player, { headers }));
      expect(reply.status).toBe(401);
      expect(reply.headers.get("Cache-Control")).toContain("no-store");
    }
    expect(
      (await checked(replay(full, query, player, { method: "POST" }))).status,
    ).toBe(405);
    expect((await checked(replay(full, query, "/api/team/hone"))).status).toBe(
      404,
    );
    as(member, alternate);
    await read(replay(full, "", rally), true);
    as(member);
    await denied(replay(full, query, rally));
    expect(await read(replay(full, query))).toEqual([save]);
    as(admin);
    await denied(replay(full, query, rally));
    await denied(replay(full, query));
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1 WHERE team_id='u'");
    });
    as(other);
    await denied(replay(full, query));
    await denied(replay(full, `${query}&team=u`));
    as(member, alternate);
    for (const field of ["plus_granted", "plus_enabled", "enabled"]) {
      await read(replay(full), true);
      await db((sql) => {
        sql.exec(`UPDATE team_hone SET ${field}=0 WHERE team_id='t'`);
      });
      await evictDurableObject(workshop());
      for (const surface of [player, rally])
        await denied(replay(full, query, surface));
      await db((sql) => {
        sql.exec(`UPDATE team_hone SET ${field}=1 WHERE team_id='t'`);
      });
    }
    await db((sql) => {
      sql.exec("INSERT INTO server_hone(id,enabled) VALUES (1,0)");
    });
    await denied(replay(full, query));
  });

  it("withholds full-game highlights even from authorized own clip readers", async () => {
    const { replay, as } = await setup();
    const { prefix } = await archive();
    await put(prefix);
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_numbers(job,person_id,number,goalie) VALUES (?,'p',7,0)",
        job,
      );
      sql.exec(
        "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES (?,?,'sample','rink',0,12,7,91,?)",
        clip,
        job,
        Math.floor(Date.now() / 1000) + 1800,
      );
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) VALUES (?,'home','touch',1,0.98,7,7)",
        clip,
      );
    });
    const before = await snapshot();
    as(member, alternate);
    for (const surface of [player, rally]) {
      await read(replay(clip, "", surface));
      await denied(replay(clip, query, surface));
      await denied(replay(clip, `${query}&history=1&fullGame=1`, surface));
      expect(await read(replay(full, query, surface))).toEqual([save]);
    }
    expect(await snapshot()).toEqual(before);
    await db((sql) => {
      sql.exec("UPDATE hone_clips SET expires=0");
    });
    await denied(replay(clip));
    await denied(replay(clip, query));
    expect(await read(replay(full, query))).toEqual([save]);
  });

  it.each(["medium", "deep"] as const)(
    "never advertises or serves highlights for %s scout windows",
    async (level) => {
      const { replay, as } = await setup();
      const prefix = await scoutArchive(level);
      await put(prefix, [{ ...save, before: 164, at: 165, after: 166 }]);
      as(member, alternate);
      await read(replay(red));
      await read(replay(green, "", rally));
      for (const surface of [player, rally]) {
        for (const id of [red, green, unreviewed, full])
          await denied(replay(id, query, surface));
      }
    },
  );

  it.each(["failed", "uncertain"])(
    "keeps %s mapped archives and raw masters playable without highlights",
    async (state) => {
      const { replay, as } = await setup();
      const { prefix } = await archive();
      await put(prefix);
      await film().put(`${prefix}master.json`, JSON.stringify(manifest));
      as(member, alternate);
      await read(replay(full), true);
      expect(await read(replay(full, query))).toEqual([save]);
      for (const master of [undefined, true]) {
        await db((sql) => {
          sql.exec(
            "UPDATE hone_jobs SET state=?,active=0,coverage=?",
            state,
            JSON.stringify({
              complete: false,
              replayOnly: true,
              replay: { parts: manifest.parts.length, mapped: true, master },
            }),
          );
        });
        await evictDurableObject(workshop());
        for (const surface of [player, rally]) {
          await read(replay(full, "", surface));
          await movie(checked(replay(full, "&part=0", surface)), 0);
          await denied(replay(full, query, surface));
        }
      }
    },
  );

  describe("validHighlights", () => {
    const continuous: ReplayManifest = {
      version: 1,
      seconds: 1200,
      parts: Array.from({ length: 60 }, (_, i) => ({
        start: i * 20,
        seconds: 20,
      })),
    };

    it("accepts every supported play, bounded by the reviewed count and the absolute cap", () => {
      for (const kind of [
        "pass",
        "goal",
        "save",
        "shot",
        "block",
        "takeaway",
        "deke",
        "rush",
        "contact",
        "recovery",
      ])
        expect(validHighlights([{ ...save, kind }], manifest, 1), kind).toBe(
          true,
        );
      expect(validHighlights([], manifest, 0)).toBe(true);
      expect(validHighlights([save, pass], manifest, 2)).toBe(true);
      for (const count of [-1, 0, 1, 2.5, 385, NaN, Infinity])
        expect(validHighlights([save, pass], manifest, count)).toBe(false);
      const rows = Array.from({ length: 385 }, (_, i) => ({
        kind: "shot",
        before: i * 3,
        at: i * 3 + 1,
        after: i * 3 + 2,
      }));
      expect(validHighlights(rows.slice(0, 384), continuous)).toBe(true);
      expect(validHighlights(rows, continuous)).toBe(false);
    });

    it("requires just the play and three ordered, finite microsecond timestamps", () => {
      for (const row of [
        null,
        [],
        "goal",
        {},
        { ...save, kind: "Goal" },
        { ...save, kind: "constructor" },
        { ...save, kind: "__proto__" },
        { ...save, kind: 0 },
        { ...save, id: clip },
        { ...save, team: "t" },
        { ...save, number: 0 },
        { ...save, side: "home" },
        { ...save, before: -0.000001 },
        { ...save, before: save.at },
        { ...save, after: save.at },
        { ...save, after: 0.5 },
        { ...save, at: "1" },
        { ...save, at: NaN },
        { ...save, at: 1.0000001 },
        { ...save, after: Infinity },
        { ...pass, after: 44 },
        { ...pass, before: 43.499999 },
        { ...save, after: 43.6 },
        { ...save, after: 600 },
      ])
        expect(validHighlights([row], manifest), JSON.stringify(row)).toBe(
          false,
        );
      expect(validHighlights([pass, save], manifest)).toBe(false);
      expect(validHighlights([save, save], manifest)).toBe(false);
    });

    it("requires continuous film between the three frames, including across adjacent parts", () => {
      const row = { ...save, before: 19, at: 21, after: 22 };
      expect(validHighlights([row], continuous)).toBe(true);
      const gap = {
        ...continuous,
        parts: [
          { start: 0, seconds: 20 },
          { start: 20.000001, seconds: 20 },
        ],
      };
      expect(validHighlights([row], gap)).toBe(false);
      expect(validHighlights([{ ...row, at: 19.5 }], gap)).toBe(false);
      expect(validHighlights([{ ...row, before: 20.000001 }], gap)).toBe(true);
      expect(validHighlights([{ ...save, after: 20 }], gap)).toBe(false);
      expect(validHighlights([{ ...save, after: 20 }], continuous)).toBe(true);
    });

    it("separates repeated plays by strictly more than two seconds even across another kind", () => {
      const first = { ...save, at: 2.001, after: 2.25 };
      const middle = { ...save, kind: "shot", at: 3, after: 4 };
      const valid = (at: number) =>
        validHighlights([first, middle, { ...save, at, after: 5 }], manifest);
      expect(valid(4.001001)).toBe(true);
      expect(valid(4.000999)).toBe(false);
      expect(valid(4.001)).toBe(false);
    });

    it("keeps the two-second shot boundary exact through storage and retrieval", async () => {
      const { replay } = await setup();
      const { prefix } = await archive();
      for (const [at, accepted] of [
        [5.000002, false],
        [5.000003, true],
      ] as const) {
        const shots: ReplayHighlight[] = [
          { kind: "shot", before: 2, at: 3.000002, after: 4 },
          { kind: "shot", before: 5, at, after: 6 },
        ];
        expect(validHighlights(shots, manifest, 2)).toBe(accepted);
        await put(prefix, shots);
        expect(await read(replay(full, query))).toEqual(accepted ? shots : []);
      }
    });

    it("accepts exactly 60 seconds at a fractional start and rejects an extra microsecond", () => {
      const valid = (after: number) =>
        validHighlights(
          [{ ...save, before: 4.001, at: 20, after }],
          continuous,
        );
      expect(valid(64.001001)).toBe(false);
      expect(valid(64.001)).toBe(true);
    });
  });
});
