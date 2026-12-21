// @ts-check
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { guildId, PINNED_NOW as now } from "./player-checks/fixture.mjs";

/** @typedef {import("../src/team/coaching/video-api").VideoOptions} Options */
/** @typedef {import("../src/team/coaching/video-api").RunRequest} Order */
/** @typedef {import("../src/team/coaching/video-api").VideoReview} Review */
/** @typedef {import("../src/team/coaching/scout").ScoutGame} Game */

const team = "t1";
const month = "2026-12";
export const jerseys = {
  home: { primary: "#14d6ff", secondary: "#101214" },
  away: { primary: "#f3f7f8", secondary: "#12e8ca" },
};
const rink = "Paper Lake Arena";
export const awayGame = {
  id: "paper-away",
  opponent: "Cranes",
  kind: "game",
  rink,
  startsAt: now - 172800,
  endsAt: now - 172800 + 3600,
  side: /** @type {const} */ ("away"),
};

/** @param {string} id */
const ref = (id) => JSON.stringify(["fixture", "pond", "winter", id]);
const cranes = { id: ref("a"), name: "Cranes" };
const kites = { id: ref("b"), name: "Kites" };
// The middle date repeats the first matchup on another sheet.
/** @type {Game[]} */
export const games = [
  { id: 1, home: cranes, surface: "West", minutes: 60 },
  { id: 3, home: cranes, surface: "North", minutes: 90 },
  { id: 2, home: kites, surface: "East", minutes: 60 },
].map(({ id, home, surface, minutes }, i) => {
  const away = home === cranes ? kites : cranes;
  return {
    key: ref(`meeting-${id}`),
    home: home.id,
    away: away.id,
    homeName: home.name,
    awayName: away.name,
    startsAt: now - (i + 4) * 86400,
    minutes,
    rink,
    venue: rink,
    surface,
  };
});

/** @param {Order} order */
function credits(order) {
  if (order.level === "medium") return 3;
  if (order.level === "deep") return 7;
  if (order.gameId === "paper-scrimmage") return 4;
  if (order.gameId === "paper-practice") return order.skills ? 3 : 6;
  return 15;
}

export const recordingLimit = "Not enough recording time or downloads remain.";
export const stalePreview = "Availability changed. Check the video again.";
export const sample = {
  name: "breakout.mp4",
  mimeType: "video/mp4",
  buffer: readFileSync(
    new URL("../public/sharpen-ui-media/breakout.mp4", import.meta.url),
  ),
};

/** @param {boolean} enabled @param {number} downloads @returns {Options} */
function options(enabled, downloads) {
  return {
    teamId: team,
    month,
    enabled,
    used: { downloads: 2, downloadMinutes: 60, footageMinutes: 75 },
    remaining: {
      downloads: enabled ? downloads : 0,
      downloadMinutes: enabled ? downloads * 30 : 0,
      footageMinutes: enabled ? 600 : 0,
    },
    livebarn: enabled,
    upload: enabled,
    colors: jerseys,
    teams: [cranes, kites],
    games: [
      {
        ...awayGame,
        id: "paper-home",
        opponent: kites.name,
        side: "home",
        startsAt: now - 86400,
        endsAt: now - 86400 + 3600,
      },
      awayGame,
      {
        id: "paper-scrimmage",
        opponent: "",
        kind: "scrimmage",
        startsAt: now - 259200,
        endsAt: now - 259200 + 3600,
        rink,
      },
      {
        id: "paper-practice",
        opponent: "",
        kind: "practice",
        startsAt: now - 7 * 86400,
        endsAt: now - 7 * 86400 + 3600,
        rink,
      },
    ],
    jobs: [
      {
        id: "screened",
        title: "West Coast",
        gameId: null,
        level: "deep",
        state: "complete",
        created: now - 3600,
        startsAt: now - 36000,
        error: null,
        clips: 12,
        seen: 17,
        coverage: {
          complete: false,
          mode: "full",
          seconds: 4500,
          sampledFrames: 22500,
          intervals: [{ start: 0, end: 4500 }],
          screening: {
            windows: 563,
            frames: 4500,
            reviewed: 60,
            reviewedFrames: 318,
            reviewedSeconds: 439,
            audited: 9,
          },
        },
      },
      {
        id: "previous",
        title: "Last meeting",
        gameId: null,
        level: "medium",
        state: "complete",
        created: now - 19 * 86400,
        startsAt: now - 20 * 86400,
        error: null,
        clips: 2,
        seen: 3,
        coverage: {
          complete: false,
          mode: "clips",
          seconds: 83,
          sampledFrames: 415,
          intervals: [{ start: 20, end: 103 }],
        },
      },
      {
        id: "upgrade",
        title: "Return game",
        gameId: null,
        level: "deep",
        state: "complete",
        created: now - 10800,
        startsAt: now - 172800,
        error: null,
        clips: 2,
        additionalReviews: 7,
        seen: 4,
        coverage: {
          complete: false,
          mode: "full",
          seconds: 3600,
          sampledFrames: 18000,
          intervals: [{ start: 0, end: 3600 }],
        },
      },
      {
        id: "pending",
        title: "Recent request",
        gameId: null,
        level: "medium",
        state: "uncertain",
        created: now - 86400,
        startsAt: now - 172800,
        error: null,
        clips: 0,
        seen: 0,
        coverage: null,
      },
      {
        id: "cancelled",
        title: "Earlier request",
        gameId: null,
        level: "deep",
        state: "cancelled",
        created: now - 21 * 86400,
        startsAt: now - 22 * 86400,
        error: null,
        clips: 0,
        seen: 0,
        coverage: null,
      },
    ],
  };
}

/** @param {Order} request */
function key(request) {
  const id = request.gameId ?? request.fixture?.key;
  assert.ok(id);
  return id;
}

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

/** @param {import("playwright").Page} page @param {string} origin */
export async function mockDesk(page, origin) {
  const state = {
    enabled: false,
    downloads: 10,
    calls: 0,
    reads: 0,
    counts: /** @type {number[]} */ ([]),
    previews: /** @type {Order[][]} */ ([]),
    runs: /** @type {Order[][]} */ ([]),
    requested: /** @type {Set<string>} */ (new Set()),
    allowRun: false,
    allowUpload: false,
    uploadId: "10000000-0000-4000-8000-000000000001",
    upload: "idle",
  };
  /** @type {Review | undefined} */
  let preview;
  /** @type {Review | undefined} */
  let expired;
  /** @param {import("playwright").Request} req @param {URLSearchParams} params */
  function upload(req, params) {
    const id = state.uploadId;
    if (req.headers()["content-type"] === "application/octet-stream") {
      assert.equal(state.upload, "started");
      assert.equal(params.get("team"), team);
      assert.equal(params.get("id"), id);
      assert.equal(params.get("part"), "1");
      assert.deepEqual(req.postDataBuffer(), sample.buffer);
      state.upload = "received";
      return { ok: true };
    }
    const body = req.postDataJSON();
    if (body.action === "start") {
      assert.ok(state.allowUpload, "Upload needs explicit approval");
      state.allowUpload = false;
      assert.equal(state.upload, "idle");
      assert.match(body.id, uuid);
      assert.notEqual(body.id, id);
      assert.deepEqual(body, {
        team,
        action: "start",
        id: body.id,
        level: "own",
        bytes: sample.buffer.length,
      });
      state.upload = "started";
      return { id, chunk: 16 * 1024 ** 2 };
    }
    assert.equal(state.upload, "received");
    assert.deepEqual(body, { team, action: "finish", id });
    state.upload = "complete";
    return { ok: true };
  }

  const path = "/api/gameday/hone/video";
  /** @param {import("playwright").Request} req */
  function respond(req) {
    state.calls++;
    const url = new URL(req.url());
    assert.equal(url.origin, origin);
    assert.equal(url.searchParams.get("guild"), guildId);
    assert.equal(req.headers()["x-sharpen-guild"], guildId);
    if (req.method() === "POST") {
      assert.ok(state.enabled);
      assert.equal(req.headers()["x-csrf-token"], "csrf");
      if (url.pathname === "/api/gameday/hone/upload")
        return upload(req, url.searchParams);
    }
    assert.equal(url.pathname, path);
    if (req.method() === "GET") {
      assert.equal(url.searchParams.get("team"), team);
      if (!url.searchParams.has("opponent")) {
        state.reads++;
        return options(state.enabled, state.downloads);
      }
      assert.ok(state.enabled);
      assert.equal(url.searchParams.get("opponent"), cranes.id);
      const count = Number(url.searchParams.get("count"));
      assert.equal(count, 10, "Fetch the latest ten games together");
      state.counts.push(count);
      return { pending: false, games: games.slice(0, count) };
    }
    assert.equal(req.method(), "POST");
    const body = req.postDataJSON();
    if (body.action === "preview") {
      /** @type {Order[]} */
      const requests = body.requests;
      assert.deepEqual(body, { action: "preview", team, requests });
      assert.ok(
        Array.isArray(requests) &&
          requests.length >= 1 &&
          requests.length <= 10,
      );
      assert.equal(new Set(requests.map((r) => r.id)).size, requests.length);
      assert.equal(new Set(requests.map(key)).size, requests.length);
      preview = {
        teamId: team,
        payer: "team",
        confirmation: `20000000-0000-4000-8000-${String(state.previews.length + 1).padStart(12, "0")}`,
        games: requests.map((r) => {
          assert.match(r.id, uuid);
          if (requests.length > 1)
            assert.ok(r.fixture && r.recording && !r.feeds.length);
          if (r.feeds.length) assert.equal(state.upload, "complete");
          const duplicate = state.requested.has(key(r));
          const downloads = r.recording && !duplicate ? 2 : 0;
          const clips =
            r.level === "own" ? 10 : r.fixture?.home === cranes.id ? 4 : 6;
          return {
            id: r.id,
            level: r.level,
            credits: duplicate ? 0 : credits(r),
            duplicate,
            upgrade: false,
            clips: duplicate ? 0 : clips,
            downloads,
            downloadMinutes: downloads * 30,
            footageMinutes: duplicate ? 0 : r.recording ? 60 : 1,
          };
        }),
      };
      state.previews.push(requests);
      return preview;
    }
    assert.ok(state.allowRun, "Analysis needs explicit approval");
    state.allowRun = false;
    const requests = state.previews.at(-1);
    assert.ok(preview && requests, "Analysis needs an earlier preview");
    assert.deepEqual(body, {
      action: "run",
      team,
      requests,
      confirmation: preview.confirmation,
    });
    const result = preview;
    preview = undefined;
    state.runs.push(requests);
    if (result === expired) return { error: stalePreview };
    if (result.games.reduce((n, g) => n + g.downloads, 0) > state.downloads)
      return { error: recordingLimit };
    for (const r of requests) state.requested.add(key(r));
    return result;
  }
  const match = /\/api\/[^/]+\/hone\/(?:video|upload)(?:\?|$)/;
  /** @type {unknown[]} */
  const errors = [];
  /** @param {import("playwright").Route} route */
  async function handle(route) {
    try {
      const json = respond(route.request());
      return route.fulfill({ status: "error" in json ? 400 : 200, json });
    } catch (e) {
      errors.push(e);
      return route.fulfill({ status: 400, json: { error: String(e) } });
    }
  }
  await page.route(match, handle);
  return Object.assign(state, {
    expirePreview() {
      assert.ok(preview);
      expired = preview;
    },
    async close() {
      await page.unroute(match, handle);
      if (errors.length) throw errors[0];
    },
  });
}
