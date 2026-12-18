// @ts-check
import assert from "node:assert/strict";
import { guildId, PINNED_NOW as now } from "./player-checks/fixture.mjs";

/** @typedef {import("../src/team/coaching/video-api").VideoOptions} Options */
/** @typedef {import("../src/team/coaching/video-api").RunRequest} Order */
/** @typedef {import("../src/team/coaching/budget").BudgetQuote} Quote */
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
/** @type {Game[]} */
export const games = [cranes, kites].map((home, i) => {
  const away = i ? cranes : kites;
  return {
    key: ref(`meeting-${i + 1}`),
    home: home.id,
    away: away.id,
    homeName: home.name,
    awayName: away.name,
    startsAt: now - (i + 4) * 86400,
    minutes: 60,
    rink,
    venue: rink,
    surface: i ? "East" : "West",
  };
});

const zero = {
  downloads: 0,
  downloadMinutes: 0,
  footageMinutes: 0,
  recordingMicros: 0,
  processingMicros: 0,
  attemptMicros: 0,
  openaiMicros: 0,
  anthropicMicros: 0,
};

/** @param {boolean} enabled @param {number} downloads @returns {Options} */
function options(enabled, downloads) {
  const limit = enabled ? 35_000_000 : 0;
  const pool = {
    limitMicros: limit,
    availableMicros: limit,
    spentMicros: 0,
    heldMicros: 0,
  };
  return {
    billed: enabled,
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
    ],
    jobs: [
      {
        id: "previous",
        title: "Last meeting",
        gameId: null,
        level: "medium",
        state: "complete",
        created: now - 19 * 86400,
        startsAt: now - 20 * 86400,
        error: null,
        heldMicros: 0,
        paidMicros: 540000,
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
        id: "cancelled",
        title: "Earlier request",
        gameId: null,
        level: "deep",
        state: "cancelled",
        created: now - 21 * 86400,
        startsAt: now - 22 * 86400,
        error: null,
        heldMicros: 0,
        paidMicros: 0,
        clips: 0,
        seen: 0,
        coverage: null,
      },
    ],
    budget: {
      teamId: team,
      month,
      configured: enabled,
      limitMicros: 100_000_000,
      reserveMicros: 20_000_000,
      fixedMicros: enabled ? 6_000_000 : 0,
      subscriptionMicros: enabled ? 4_000_000 : 0,
      spentMicros: enabled ? 10_000_000 : 0,
      availableMicros: limit * 2,
      heldMicros: 0,
      own: pool,
      scout: pool,
      spent: zero,
      held: zero,
      remaining: {
        downloads: enabled ? downloads : 0,
        downloadMinutes: enabled ? downloads * 30 : 0,
        footageMinutes: enabled ? 600 : 0,
        openaiMicros: limit,
        anthropicMicros: limit,
      },
    },
  };
}

// Deliberately distinct microdollar amounts for each side of the home/away series.
/** @param {Order} order @returns {Quote} */
function price(order) {
  const own = order.level === "own";
  const clips = own ? 10 : order.fixture?.home === cranes.id ? 4 : 6;
  const openaiMicros = (own ? 350000 : 65000) + clips * 18000;
  const anthropicMicros = clips * 36000;
  const fixtureId = order.gameId ?? order.fixture?.key;
  assert.ok(fixtureId);
  return {
    fixtureId,
    teamId: team,
    jobId: order.id,
    month,
    level: order.level,
    state: "quoted",
    duplicate: false,
    upgrade: false,
    summary: true,
    clips,
    downloads: 2,
    downloadMinutes: 60,
    footageMinutes: 60,
    openaiMicros,
    anthropicMicros,
    recordingMicros: 200000,
    processingMicros: 125000,
    attemptMicros: 5153,
    totalMicros: openaiMicros + anthropicMicros + 330153,
  };
}

/** @param {import("playwright").Page} page @param {string} origin */
export async function mockDesk(page, origin) {
  const state = {
    enabled: false,
    downloads: 10,
    reads: 0,
    counts: /** @type {number[]} */ ([]),
    quotes: /** @type {Order[]} */ ([]),
    runs: /** @type {Order[]} */ ([]),
  };
  const path = "/api/gameday/hone/video";
  /** @param {import("playwright").Request} req */
  function respond(req) {
    const url = new URL(req.url());
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, path);
    assert.equal(url.searchParams.get("guild"), guildId);
    assert.equal(req.headers()["x-sharpen-guild"], guildId);
    if (req.method() === "GET") {
      assert.equal(url.searchParams.get("team"), team);
      if (!url.searchParams.has("opponent")) {
        state.reads++;
        return options(state.enabled, state.downloads);
      }
      assert.ok(state.enabled);
      assert.equal(url.searchParams.get("opponent"), cranes.id);
      const count = Number(url.searchParams.get("count"));
      assert.ok(Number.isInteger(count) && count >= 1 && count <= 10);
      state.counts.push(count);
      return { pending: false, games: games.slice(0, count) };
    }
    assert.ok(state.enabled);
    assert.equal(req.method(), "POST");
    assert.equal(req.headers()["x-csrf-token"], "csrf");
    const body = req.postDataJSON();
    /** @type {Order} */
    const order = body.request;
    assert.match(order.id, /^[\da-f-]{36}$/i);
    const quote = price(order);
    if (body.action === "quote") {
      assert.deepEqual(body, { action: "quote", team, request: order });
      state.quotes.push(order);
      return quote;
    }
    const request = state.quotes.findLast((q) => q.id === order.id);
    assert.ok(request, "Analysis needs an earlier quote");
    assert.deepEqual(body, {
      action: "run",
      team,
      request,
      ceiling: quote.totalMicros,
    });
    assert.ok(!state.runs.some((r) => r.id === order.id), "Duplicate analysis");
    state.runs.push(order);
    return { ...quote, state: "held" };
  }
  const match = /\/api\/[^/]+\/hone\/(?:video|upload)(?:\?|$)/;
  /** @type {unknown[]} */
  const errors = [];
  /** @param {import("playwright").Route} route */
  async function handle(route) {
    try {
      return route.fulfill({ json: respond(route.request()) });
    } catch (e) {
      errors.push(e);
      return route.fulfill({ status: 400, json: { error: String(e) } });
    }
  }
  await page.route(match, handle);
  return Object.assign(state, {
    async close() {
      await page.unroute(match, handle);
      if (errors.length) throw errors[0];
    },
  });
}
