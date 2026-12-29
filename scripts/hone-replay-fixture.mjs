// @ts-check
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync, inflateRawSync } from "node:zlib";
import { scrimmageFixture } from "../test/scrimmage-fixture.ts";

/** @typedef {import("../src/team/coaching/replay-format").ReplayIndex} ReplayIndex */
/** @typedef {import("../src/team/coaching/replay-format").ReplayTick} ReplayTick */
/** @typedef {import("./hone-browser-fixture.mjs").Hub} Hub */
/** @typedef {{id:string, kind:"index"|"plays"|"movie"|"map"|"sightings"|"highlights"|"goals"|"motion"|"record"|"denied", part?:number}} ReplayRead */

export const gameId = "game-10000000-0000-4000-8000-000000000001";
export const viewer = /** @type {const} */ ({
  name: "hone_fixture",
  value: "viewer",
  httpOnly: true,
  sameSite: "Strict",
});
/** @type {import("../src/team/coaching/topics").ClipMarker} */
export const scoutClip = {
  id: "20000000-0000-4000-8000-000000000001",
  at: 164,
  angle: "rink",
  matched: true,
  score: 94,
  replay: { start: 160, end: 170 },
  sequence: { before: 161, after: 167 },
};
export const dates = [
  "2025-01-12",
  "2025-01-05",
  "2024-12-29",
  "2024-12-22",
  "2024-12-15",
  "2024-12-08",
];

/** @type {import("../src/team/coaching/replay-plays").ReplayPlay} */
export const outlet = {
  start: 30,
  end: 39,
  title: "Find the low outlet",
  focus: "Wall support",
  cue: "Look over your shoulder before the puck arrives. Turn to show your blade.",
  counter: "If the wall closes, stay low.",
  limit: "One view of the wall.",
  drill: 1,
  count: 3,
  rep: "Call the open lane and deliver the puck to your partner’s blade.",
  steps: [30, 34, 37].map((seconds, i) => ({
    seconds,
    title: ["Scan", "Show a target", "Receive"][i] ?? "Outlet",
    read: [
      "The puck is on its way around the wall.",
      "The defender closes on the wall.",
      "The short lane is open.",
    ][i],
    action: [
      "Look over your shoulder before it arrives.",
      "Turn and show your blade.",
      "Move into the short lane.",
    ][i],
    marks: [],
  })),
};

// Mirror the private projection. A goal's displayed time and playback lead
// are both relative to the scrimmage, never to a source recording.
/** @param {boolean} staff */
export function sessions(staff) {
  return dates.map((date) => {
    const {
      video: _video,
      skaters,
      goals,
      ...session
    } = scrimmageFixture(date);
    return {
      ...session,
      goals: goals.map((goal) => ({
        ...goal,
        onIce: [0, 8, 25, 38, 89],
        watchAt: 24,
      })),
      skaters: skaters.map((skater) => ({
        ...skater,
        url: "",
        ...(skater.number === 0 && { estimatedEdges: 2 }),
      })),
      ...(staff && { links: [] }),
    };
  });
}

// Generated 160x80 H.264 MP4, 10 seconds at 10 fps. Green, red and blue
// vertical bars (60, 40 and 60 pixels). No encoder needed on the CI runner.
const movie = inflateRawSync(
  Buffer.from(
    "7VVBaBNBFP27ia1U0ZVW7aGVCFoqtSGpNYhWSW0POWjpRQ8q2E022yzdbdbdSagRMVoFLUWK9ZRgyKFQvUR6DQhBevBQvKsoVQ815KDHgof6Z9KM24CF3jxkyJ/3/s6fP3/+n/ABoEMlt03Njp8GEIEiSsAw+/2orxnxeBIAdCMZU2DLcP1gILDf3yFstarXg7DtEHFDmVjyBPIbZIKd6drG+87OzaOMssVHhqLJSDyGUn+vbjZfWWbQG1N0q7aS1JSo0/Iq6vGQPKnoUWoj+AxtUkXSljSYU2cIx5TqWodiRVVHiHsTlu7Z5L9sEtYRF2xiKw6b53Iy4v9nAvJ4pRBiqGZx8BLaB055+/q9fp/Po2vhqb5Av2NH+8YGzl60GhIullo2vsLhccSPLd7SME23m06jA6FMWgB37P3+d2gtmbJtbp5PRbIJsR0+UbcjDr0N9VRdpGgTiTv0biMZnUL0EIth7X71dwwnFEKLdc2IMqTjqLMwWExLNk3dualX022CePwVidNDOxWZbWbOMUMqZsgfoBnCb+v4zGlVJEONOTIvrOJTZFUj9LsIZ6rf3XR9TqjG2UZUhWwNWXhJrMQkvuZdqCj0VYvVhTmUPpSWhvwP4s4Z+CqQz0YfPzx7YAaaB0yQEvPzsyUTBlxP7/qC4skgSCew6CudYnjffX8ziCXwHFrugD0A6eui/+bCd9+ROe0BajHY3TUMglAC6d50WnItsQl3jIHqM6ELmsIjIyPFyuJiIVesFIrlcmWxQEkqVa5QkssVU5XXGI93MOO58OTteqFn5tuSd2V55c7as+lP7eeXWiOt4Vs/L//+/GLt3Icv9hsG9J/fNJgJSvnxKhvjLM1ZnrMSZ6s1lgXOPJxxf1nuL8v9Zbm/LPeX5f4y3F+G+2vE14ivEd9O4hsyVIu2rB6CuNlhao2mrke6XAJrR9jArFqLHfoD",
    "base64",
  ),
);
export const partSeconds = 10;
// Pano centers red. Auto opens on blue with one linked skater off to
// the left in green, then moves to green itself after five seconds.
/** @type {ReplayTick[]} */
const ticks = Array.from({ length: partSeconds * 5 }, (_, i) => [
  i < 25 ? 45 : -45,
  0,
  48,
  100,
  [[7, 960, 980, 70, 140, null, null, 2, 0, 1, 0, 0]],
]);
// Full recordings can carry a tentative number with reciprocal links.
// Keep the original 12-field packet on every clip-scoped request.
/** @type {ReplayTick[]} */
const linked = ticks.map(([yaw, pitch, fov, score]) => [
  yaw,
  pitch,
  fov,
  score,
  [[7, 960, 980, 70, 140, null, null, 2, 14, 1, 0, 0, 1, 1, 85]],
]);
const headers = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

/** WebKit gives a route no Cookie header: ask the jar what it would send.
 * @param {import("playwright").Request} req */
async function sentCookies(req) {
  const header = await req.headerValue("cookie");
  if (header !== null) return header.split("; ");
  const context = req.frame().page().context();
  return (await context.cookies(req.url())).map((c) => `${c.name}=${c.value}`);
}

/** Mine in the made-up record, and on the profile of these pages. */
const recordMine = 17;
const profileMine = 24;
/** Our people in the made-up record, by number. Number 23 has no shifts to give. */
const recordNames = [
  ["a", 9, "Dolo"],
  ["a", 23, "Germaine"],
  ["a", 44, "Hitch"],
];
/** A teammate's seconds of film: short, so their end is soon there. */
const recordMates = {
  9: [
    { shift: 4, from: 2, to: 4 },
    { shift: 8, from: 6, to: 8 },
  ],
};

/** The made-up game's record, answered as the server answers it.
 * @param {import("playwright").Route} route @param {URLSearchParams} params @param {number} worn my number in the film @param {string[]} making the word for a later reading */
function serveRecord(route, params, worn, making) {
  const made = JSON.parse(
    readFileSync(
      new URL("../test/fixtures/record/player-layers.json", import.meta.url),
      "utf8",
    ),
  );
  const what = params.get("record") ?? "";
  const extra = ["head", "shifts", "names"].includes(what)
    ? ["more"]
    : what === "mate"
      ? ["number", "side"]
      : what === "paths"
        ? []
        : ["minute"];
  assert.deepEqual(
    [...params.keys()].sort(),
    ["guild", "id", "record", "team", ...extra, ...making].sort(),
  );
  const json = (/** @type {unknown} */ body) =>
    route.fulfill({ headers, json: body });
  const packed = (/** @type {unknown} */ body) =>
    route.fulfill({
      headers,
      contentType: "application/octet-stream",
      body: gzipSync(JSON.stringify(body)),
    });
  const minute = params.get("minute") ?? "";
  if (what === "head")
    return json({
      ...made.head,
      figures: made.figures,
      today: [],
      own: made.figures,
      twice: [],
      cuts: [],
    });
  // This drawn fixture has ice positions and no optional body tracks.
  if (what === "body") return route.fulfill({ status: 404, json: {} });
  if (what === "names") return json(recordNames);
  if (what === "mate") {
    assert.equal(params.get("side"), "a");
    return json(recordMates[Number(params.get("number"))] ?? []);
  }
  if (what === "numbers")
    return json(
      (made.numbers[minute] ?? []).map(
        (/** @type {number[]} */ [path, number, ...rest]) => [
          path,
          number === recordMine ? worn : number,
          ...rest,
        ],
      ),
    );
  if (what === "paths" || what === "shifts") return packed(made[what]);
  assert.ok(["places", "movement", "puck"].includes(what), what);
  return packed(made[what][minute]);
}

/** @param {import("playwright").Route} route @param {Hub} data @param {ReplayRead[]} log @param {typeof import("./hone-drawn-fixture.mjs").drawn} [drawn] @param {boolean | number} [record] the film has a record; a number: I wear that one in it @param {string} [reading] the film was read again, and this reading stands @param {import("../src/team/coaching/replay-goals").ReplayGoal[]} [goals] */
export async function serveReplay(
  route,
  data,
  log,
  drawn,
  record,
  reading,
  goals = [],
) {
  const req = route.request();
  const params = new URL(req.url()).searchParams;
  assert.equal(params.get("guild"), data.guildId);
  // A film's own request: WebKit calls it "other".
  if (["media", "other"].includes(req.resourceType())) {
    assert.ok(params.has("part") && !params.has("map") && !params.has("plays"));
  } else {
    assert.equal(req.resourceType(), "fetch");
    assert.equal(req.headers()["x-sharpen-guild"], data.guildId);
  }
  const id = params.get("id");
  assert.ok(data.plus && id);
  if (!(await sentCookies(req)).includes(`${viewer.name}=${viewer.value}`)) {
    log.push({ id, kind: "denied" });
    return route.fulfill({
      status: 403,
      headers,
      json: { error: "Unavailable." },
    });
  }
  const session = data.scrimmages?.sessions.find(
    (s) => `scrimmage-${s.date}` === id,
  );
  const marker = [
    ...(data.evidence?.team ?? []),
    ...(data.evidence?.personal ?? []),
  ]
    .flatMap((f) => f.games.flatMap((game) => game.clips))
    .find((c) => c.id === id && c.replay);
  const game = data.replays?.find((g) => g.id === (marker?.reel ?? id));
  const scout = data.evidence && id === scoutClip.id;
  const seconds = session
    ? session.endsAt - session.startsAt
    : scout
      ? 3600
      : game?.seconds;
  assert.ok(seconds && seconds % partSeconds === 0, "Unlisted replay");
  // Maps and the record are of one reading. The movie and what was said of it stay with the film.
  const making = reading ? ["make"] : [];
  if (params.has("record") && record) {
    log.push({ id, kind: "record" });
    return serveRecord(
      route,
      params,
      typeof record === "number" ? record : profileMine,
      making,
    );
  }
  if (params.has("record")) {
    // No film of this server has a record: the page asks once and goes on as it is.
    assert.deepEqual([...params.keys()].sort(), [
      "guild",
      "id",
      "more",
      "record",
      "team",
    ]);
    assert.equal(params.get("record"), "head");
    assert.equal(params.get("more"), "1");
    log.push({ id, kind: "record" });
    return route.fulfill({
      status: 404,
      headers,
      json: { error: "Unavailable." },
    });
  }
  const part = params.get("part");
  const keys = ["guild", "team", "id"];
  if (part !== null) keys.push("part");
  if (params.has("map")) {
    assert.equal(params.get("tracks"), "1");
    keys.push("map", "tracks", ...making);
  }
  if (params.has("plays")) keys.push("plays");
  if (params.has("sightings")) keys.push("sightings", ...making);
  if (params.has("highlights")) keys.push("highlights");
  if (params.has("goals")) keys.push("goals");
  if (params.has("puck")) {
    assert.equal(params.get("highlights"), "1");
    assert.equal(params.get("puck"), "1");
    keys.push("puck");
  }
  if (params.has("motion")) keys.push("motion", "jersey", "color", ...making);
  assert.deepEqual([...params.keys()].sort(), keys.sort());
  if (params.has("goals")) {
    assert.ok(id === gameId && !part && params.get("goals") === "1");
    log.push({ id, kind: "goals" });
    return route.fulfill({ headers, json: goals });
  }
  if (params.has("highlights")) {
    assert.ok(
      (id === gameId || session) && !part && params.get("highlights") === "1",
    );
    log.push({ id, kind: "highlights" });
    const highlights = [
      { kind: "pass", before: 12.2, at: 14, after: 15.4 },
      { kind: "shot", before: 31.4, at: 32, after: 33 },
      { kind: "contact", before: 115, at: 116, after: 117 },
    ];
    if (drawn)
      return route.fulfill({
        headers,
        json: params.has("puck")
          ? { highlights: drawn.highlights, puckPaths: [] }
          : drawn.highlights,
      });
    const puckPaths = [30_400_000, 34_200_000].map((at) =>
      Array.from({ length: 8 }, (_, i) => [
        at + 200000 * i,
        1820 + 39 * i,
        930 - 8 * i,
        40 * i - 120,
        50 - i,
      ]),
    );
    return route.fulfill({
      headers,
      json: params.has("puck") ? { highlights, puckPaths } : highlights,
    });
  }
  if (params.has("motion")) {
    const page = Number(part),
      jersey = Number(params.get("jersey")),
      color = Number(params.get("color"));
    if (drawn) {
      const rows = drawn.rows(page, Math.min(16, seconds / partSeconds - page));
      return route.fulfill({
        headers,
        json: { part: page, jersey, color, rows },
      });
    }
    assert.ok(
      part !== null &&
        page % 16 === 0 &&
        page >= 0 &&
        page * partSeconds < seconds &&
        (id === gameId || session) &&
        params.get("motion") === "1" &&
        ((jersey === 85 && [14, 11].includes(color)) ||
          (id === gameId && jersey === 24 && color === 9)),
    );
    log.push({ id, kind: "motion" });
    const start = jersey === 24 ? 550 : color === 11 ? 150 : 0;
    const length = jersey === 24 || color === 11 ? 50 : 150;
    const rows =
      page === 0
        ? Array.from({ length }, (_, i) => [
            (start + i) * 200000,
            jersey === 24 ? 9 : 7,
            Math.round(780 * Math.sin(i / 34)),
            Math.round(220 * Math.cos(i / 17)),
            i === 0 || i === 70 ? 0 : 1,
            i === 69 || i === length - 1 ? 0 : 1,
          ])
        : [];
    return route.fulfill({
      headers,
      json: { part: page, jersey, color, rows },
    });
  }
  if (params.has("sightings")) {
    assert.ok(
      part === null &&
        (id === gameId || session) &&
        params.get("sightings") === "1",
    );
    log.push({ id, kind: "sightings" });
    return route.fulfill({
      headers,
      json: drawn?.sightings(seconds) ?? [
        [2100, 85, 14],
        [12100, 85, 14],
        [23100, 85, 14],
        [33100, 85, 11],
        [41100, 0],
        ...(id === gameId ? [[114200, 24, 9]] : []),
      ],
    });
  }
  if (params.has("plays")) {
    assert.ok(
      session &&
        part === null &&
        !params.has("map") &&
        params.get("plays") === "1",
    );
    log.push({ id, kind: "plays" });
    return route.fulfill({
      headers,
      json: session.study?.plays ? [outlet] : [],
    });
  }
  // Only [100,230) surrounds this scouting clip. Two parts belonging to
  // earlier clips are withheld, so the first authorized R2 index is 2.
  const first = scout ? 2 : 0;
  const count = scout ? 13 : seconds / partSeconds;
  if (part === null) {
    assert.ok(!params.has("map"));
    /** @type {ReplayIndex} */
    const index = {
      version: 1,
      seconds,
      lens: drawn?.lens ?? [0, 0, 0],
      parts: Array.from({ length: count }, (_, i) => ({
        index: first + i,
        start: (scout ? 100 : 0) + i * partSeconds,
        seconds: partSeconds,
      })),
    };
    log.push({ id, kind: "index" });
    const told = reading ? { ...headers, "X-Replay-Making": reading } : headers;
    return route.fulfill({
      headers:
        session || id === gameId
          ? {
              ...told,
              "X-Replay-Highlights": "1",
              "X-Replay-Puck": "1",
              ...(record && { "X-Replay-Record": "1" }),
            }
          : told,
      json: index,
    });
  }
  assert.match(part, /^(0|[1-9]\d*)$/);
  assert.ok(Number(part) >= first && Number(part) < first + count);
  if (params.has("map")) {
    assert.equal(params.get("map"), "1");
    log.push({ id, kind: "map", part: Number(part) });
    if (drawn)
      return route.fulfill({ headers, json: drawn.ticks(Number(part)) });
    if (id === gameId && part === "11")
      return route.fulfill({
        headers,
        json: linked.map((t, i) => [
          ...t.slice(0, 4),
          [
            [
              9,
              Math.round(960 + 1890 * Math.min(1, Math.max(0, (i - 21) / 19))),
              1053,
              70,
              140,
              Math.round(780 * Math.sin(i / 34)),
              Math.round(220 * Math.cos(i / 17)),
              2,
              9,
              Number(i > 0),
              0,
              0,
              Number(i > 0),
              Number(i < 49),
              19,
            ],
          ],
        ]),
      });
    return route.fulfill({
      headers,
      json:
        session || id === gameId
          ? part === "4" || part === "3"
            ? linked.map((t) => {
                const mark = [...(t[4]?.[0] ?? [])];
                mark[8] = part === "4" ? 0 : 11;
                mark[14] = part === "4" ? 0 : 85;
                return [...t.slice(0, 4), [mark]];
              })
            : linked
          : ticks,
    });
  }
  log.push({ id, kind: "movie", part: Number(part) });
  const film = drawn?.movie(Number(part)) ?? movie;
  const range = req.headers().range?.match(/^bytes=(\d+)-(\d*)$/);
  if (range) {
    const lo = Number(range[1]);
    const end = Math.min(
      range[2] ? Number(range[2]) + 1 : film.length,
      film.length,
    );
    assert.ok(lo >= 0 && end > lo);
    return route.fulfill({
      status: 206,
      headers: {
        ...headers,
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes ${lo}-${end - 1}/${film.length}`,
      },
      body: film.subarray(lo, end),
      contentType: "video/mp4",
    });
  }
  return route.fulfill({ headers, body: film, contentType: "video/mp4" });
}
