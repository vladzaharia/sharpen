import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { json } from "node:stream/consumers";
import { Temporal } from "@js-temporal/polyfill";
import { holidayOn, marked } from "../src/core/holidays.ts";
import { chromium, webkit } from "./browsers.mjs";
import { fixture as training } from "./hone-browser-fixture.mjs";
import { userAgent } from "./mobile-browser-fixture.mjs";
import { bundleWorker } from "./offline-worker.mjs";
import { guildId, mockPlayer } from "./player-checks/fixture.mjs";
import { payload } from "./player-checks/game.mjs";
import { sample } from "./player-checks/mobile-trip.mjs";
import { kept, keptReads } from "./player-checks/offline.mjs";
import { asSaid } from "./said.mjs";

// The offline workers in a real browser, against one build of the app served by `vite preview`.
// A small proxy stands between them, so the check can hold an answer, take the network away and serve a changed or retiring worker without building again. API answers are stubbed there: a signed-out app would otherwise leave for the sign-in host.
execFileSync("npm", ["run", "build"], { stdio: "inherit" });

const assets = ".cloudflare/output/v1/workers/default/assets";
const built = (app) => readFileSync(`${assets}/sw-${app}.js`, "utf8");

async function preview() {
  const child = spawn(
    "npx",
    ["vite", "preview", "--port", "0", "--host", "127.0.0.1"],
    { detached: true, stdio: ["ignore", "pipe", "ignore"] },
  );
  const stop = () => {
    try {
      process.kill(-child.pid);
    } catch {}
  };
  process.once("exit", stop);
  let seen = "";
  const port = await new Promise((resolve, reject) => {
    const limit = setTimeout(
      () => reject(new Error("No preview address")),
      120_000,
    );
    child.stdout.on("data", (chunk) => {
      seen += chunk;
      const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(
        seen.replaceAll("\u001b", "").replace(/\[[0-9;]*m/g, ""),
      );
      if (!match) return;
      clearTimeout(limit);
      resolve(Number(match[1]));
    });
  });
  return { port, stop };
}

const net = {
  down: false,
  held: null,
  /** Says which requests are never answered. */
  hang: null,
  minimum: null,
  /** Answers the API for a signed-in person. */
  api: null,
  overrides: new Map(),
  asked: [],
  unanswered: new Set(),
};

function proxy(upstream) {
  const server = http.createServer(async (request, response) => {
    const path = new URL(request.url, "http://x").pathname;
    net.asked.push(path);
    const waiting = { path };
    net.unanswered.add(waiting);
    response.once("close", () => net.unanswered.delete(waiting));
    if (net.down) return request.socket.destroy();
    if (net.hang?.(path, request)) return;
    if (net.held && request.headers.accept?.includes("text/html"))
      await net.held.promise;
    const override = net.overrides.get(path);
    if (override) {
      response.writeHead(override.status ?? 200, {
        "Content-Type": override.type,
        "Cache-Control": override.cacheControl ?? "no-store",
      });
      return response.end(override.body);
    }
    if (path.startsWith("/api/") && net.api) {
      const { status = 200, headers, json } = await net.api(request);
      response.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...headers,
      });
      return response.end(JSON.stringify(json));
    }
    if (path.startsWith("/api/")) {
      response.writeHead(503, {
        "Content-Type": "application/json",
        ...(net.minimum ? { "Sharpen-Minimum-Build": net.minimum } : {}),
      });
      return response.end('{"error":"Unavailable"}');
    }
    request.pipe(
      http
        .request(
          {
            host: "127.0.0.1",
            port: upstream,
            path: request.url,
            method: request.method,
            headers: request.headers,
          },
          (answer) => {
            response.writeHead(answer.statusCode, answer.headers);
            answer.pipe(response);
          },
        )
        .on("error", () => response.destroy()),
    );
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(server)),
  );
}

const app = await preview();
const server = await proxy(app.port);
const { port } = server.address();
const at = (host, path = "/") =>
  `http://${host ? `${host}.` : ""}sharpen.localhost:${port}${path}`;

const controlled = (page) =>
  page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
const cacheNames = (page) => page.evaluate(() => caches.keys());
const registrations = (page) =>
  page.evaluate(
    async () => (await navigator.serviceWorker.getRegistrations()).length,
  );
const rendered = (page) =>
  page.waitForFunction(
    () => document.querySelector("#root, main")?.children.length,
  );

/** `waitForFunction` does not wait for a promise, so what needs one is asked again from here. */
async function until(page, check, argument) {
  const limit = Date.now() + 30_000;
  while (!(await page.evaluate(check, argument))) {
    if (Date.now() >= limit)
      assert.fail(
        `still waiting for ${check}, unanswered: ${[...net.unanswered].map(({ path }) => path).join(" ") || "nothing"}, ${await workers(page)}`,
      );
    await page.waitForTimeout(100);
  }
}

/** What the page's registration holds, for the message of a check that gave up. */
const workers = (page) =>
  page.evaluate(async () => {
    const registration = await navigator.serviceWorker?.getRegistration();
    const { controller } = navigator.serviceWorker ?? {};
    const states = ["installing", "waiting", "active"].map(
      (place) => `${place}: ${registration?.[place]?.state ?? "none"}`,
    );
    return [
      ...states,
      `controller: ${controller?.state ?? "none"}`,
      `caches: ${(await caches.keys()).join(" ") || "none"}`,
    ].join(", ");
  });

async function visit(context, url) {
  const page = await context.newPage();
  await page.goto(url);
  await controlled(page);
  return page;
}

/** Reload with no network: the page and every built file it asks for must come from the worker. */
async function startsOffline(page, label) {
  const failed = [];
  // Only the reloaded page's requests. The last one goes on loading until the new one takes its
  // place, and what it still loads then is cancelled.
  const asked = new WeakSet();
  let leaving = false;
  let arrived = false;
  const ask = (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame())
      leaving = true;
    if (arrived && new URL(request.url()).pathname.startsWith("/assets/"))
      asked.add(request);
  };
  let built = 0;
  const arrive = (frame) => {
    if (leaving && frame === page.mainFrame()) arrived = true;
  };
  const note = (request) => {
    if (asked.has(request)) failed.push(request.url());
  };
  const count = (request) => {
    if (asked.has(request)) built += 1;
  };
  page.on("request", ask);
  page.on("framenavigated", arrive);
  page.on("requestfailed", note);
  page.on("requestfinished", count);
  net.down = true;
  try {
    const response = await page.reload();
    assert.equal(response.fromServiceWorker(), true, `${label}: saved page`);
    await rendered(page);
    assert.deepEqual(failed, [], `${label}: built files`);
    // A guide reads without any.
    if (label !== "guides")
      assert.ok(built > 0, `${label}: no built file seen`);
  } finally {
    net.down = false;
    page.off("request", ask);
    page.off("framenavigated", arrive);
    page.off("requestfailed", note);
    page.off("requestfinished", count);
  }
}

async function planWorks(page) {
  const map = page.locator(
    ".rinks-plan__view:not([data-old]) .rinks-plan__map",
  );
  // The map is a sized origin for what lies on it, not a box with a height.
  await map.waitFor({ state: "attached" });
  const zoom = page.getByRole("button", { name: "Zoom in" });
  await zoom.waitFor();
  const before = await map.evaluate(
    (node) => node.getBoundingClientRect().width,
  );
  await zoom.click();
  await until(
    page,
    (width) =>
      document
        .querySelector(".rinks-plan__view:not([data-old]) .rinks-plan__map")
        .getBoundingClientRect().width > width,
    before,
  );
  assert.equal(await page.getByText("This page broke").count(), 0);
}

async function apps(browser) {
  for (const host of ["stride", "rally", "grind", "frontoffice", "guides"]) {
    const context = await browser.newContext();
    await startsOffline(await visit(context, at(host)), host);
    await context.close();
  }

  const context = await browser.newContext();
  const page = await visit(context, at("rinks"));
  const pictures = JSON.parse(
    /"?media"?:(\[[^\]]*\])/.exec(built("rinks"))[1],
  ).length;
  await until(
    page,
    async (count) => {
      const name = (await caches.keys()).find((key) => key.includes(":media:"));
      return name && (await (await caches.open(name)).keys()).length === count;
    },
    pictures,
  );
  await startsOffline(page, "rink list");
  await page.goto(at("rinks", "/everett"));
  await startsOffline(page, "rink guide");
  net.down = true;
  // Wide enough for the pane beside the guide, and never opened before.
  await page.goto(at("rinks", "/kent-valley"));
  await planWorks(page);
  net.down = false;
  await context.close();
}

async function network(browser) {
  const context = await browser.newContext();
  const page = await visit(context, at("stride"));

  const html = await (await page.request.get(at("stride"))).text();
  net.overrides.set("/", {
    type: "text/html; charset=utf-8",
    body: `${html}<!--later-->`,
  });
  net.held = Promise.withResolvers();
  const saved = await page.reload({ timeout: 15_000 });
  assert.equal(saved.fromServiceWorker(), true);
  assert.equal((await saved.text()).includes("<!--later-->"), false);
  net.held.resolve();
  net.held = null;
  await until(page, async () =>
    (await (await caches.match("/"))?.text())?.includes("<!--later-->"),
  );
  net.overrides.clear();

  const api = page.waitForResponse((response) =>
    response.url().endsWith("/api/config"),
  );
  await page.evaluate(() => fetch("/api/config").then(() => {}));
  assert.equal((await api).fromServiceWorker(), false);
  net.down = true;
  assert.equal(
    await page.evaluate(() =>
      fetch("/api/config").then(
        () => "answered",
        () => "failed",
      ),
    ),
    "failed",
  );
  net.down = false;

  net.overrides.set("/assets/absent.js", {
    type: "text/html",
    body: "<!doctype html>",
  });
  assert.equal(
    await page.evaluate(async () => {
      await fetch("/assets/absent.js");
      return Boolean(await caches.match("/assets/absent.js"));
    }),
    false,
  );
  net.overrides.clear();
  await context.close();
}

async function updates(browser) {
  const context = await browser.newContext();
  const page = await visit(context, at("stride"));
  const [first] = (await cacheNames(page)).filter((name) =>
    name.startsWith("sharpen-offline:player:v:"),
  );
  const version = first.split(":").at(-1);
  // A chunk this page has not loaded, dropped from the next version's list and from the server.
  const loaded = await page.evaluate(() =>
    performance.getEntriesByType("resource").map((entry) => entry.name),
  );
  const source = built("player");
  const chunk = source
    .match(/\/assets\/[\w.-]+\.js/g)
    .find((path) => !loaded.some((name) => name.endsWith(path)));
  net.overrides.set("/sw-player.js", {
    type: "text/javascript",
    body: source
      .replace(version, "next")
      .replace(`"${chunk}",`, "")
      .replace(
        sha256(readFileSync(`${assets}/asset-guard.js`)),
        sha256("/* next */"),
      ),
  });
  // A file without a hash in its name, changed in the next version.
  net.overrides.set("/asset-guard.js", {
    type: "text/javascript",
    body: "/* next */",
  });
  await page.evaluate(async () => {
    window.stayed = true;
    await (await navigator.serviceWorker.getRegistration()).update();
  });
  await until(page, async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return (
      (await caches.keys()).includes("sharpen-offline:player:v:next") &&
      !registration.installing &&
      !registration.waiting &&
      registration.active.state === "activated"
    );
  });
  assert.equal(await page.evaluate(() => window.stayed), true, "no reload");
  assert.ok((await cacheNames(page)).includes(first), "earlier files are kept");
  net.overrides.delete("/asset-guard.js");
  assert.equal(
    await page.evaluate(async () => (await fetch("/asset-guard.js")).text()),
    "/* next */",
    "the current version's file wins",
  );
  net.overrides.set(chunk, { status: 404, type: "text/plain", body: "" });
  assert.equal(
    await page.evaluate(async (path) => (await fetch(path)).status, chunk),
    200,
    "an earlier chunk loads",
  );
  net.overrides.clear();

  net.overrides.set("/sw-player.js", {
    type: "text/javascript",
    body: await bundleWorker(
      {
        app: "player",
        version: "gone",
        files: [],
        media: [],
        mediaVersion: "",
        hashes: {},
        mark: "",
      },
      { retire: true },
    ),
  });
  await page.evaluate(async () => {
    await caches.open("elsewhere");
    await (await navigator.serviceWorker.getRegistration()).update();
  });
  await until(
    page,
    async () =>
      !(await caches.keys()).length &&
      !(await navigator.serviceWorker.getRegistrations()).length,
  );
  net.overrides.clear();
  await context.close();
}

async function minimumBuild(browser) {
  const context = await browser.newContext();
  const page = await visit(context, at("stride"));
  let loads = 0;
  page.on("load", () => loads++);
  net.minimum = "99";
  await page.reload();
  await page.waitForEvent("load");
  await page.waitForLoadState("networkidle");
  assert.equal(loads, 2, "one reload for one minimum");
  net.minimum = null;
  await context.close();
}

/** The player fixture's answers without a page: a page with a worker does not pass its requests to Playwright. */
async function playerApi(rename = (text) => text) {
  const now = Math.floor(Date.now() / 1000);
  const handlers = [];
  await mockPlayer(
    { route: async (pattern, handler) => handlers.push([pattern, handler]) },
    "",
    { now },
  );
  const [, answer] = handlers.find(([pattern]) => pattern === "/api/**");
  const own = {
    "/api/session": { json: { csrf: "csrf" } },
    "/api/logout": {
      headers: { "Set-Cookie": "sharpen_marker=; Path=/; Max-Age=0" },
      json: { signedOut: true },
    },
    "/api/player/games/g1": {
      json: { csrf: "csrf", guildId, ...payload("upcoming", now) },
    },
    "/api/player/hone": {
      json: {
        ...training({ id: "t1", name: "Ice Hogs", hone: "training" }, false),
        guildId,
      },
    },
  };
  return async ({ url, method }, body = {}) => {
    const { href, pathname } = new URL(url, "http://x");
    const reply =
      own[pathname] ??
      (await new Promise((fulfill, reject) => {
        const request = () => ({
          url: () => href,
          method: () => method,
          postDataJSON: () => body,
        });
        answer({ request, fulfill }).catch(reject);
      }));
    return { ...reply, json: JSON.parse(rename(JSON.stringify(reply.json))) };
  };
}

/** A change that waits, as Rally stores it. */
const queueChange = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open("sharpen-queue", 2);
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore("ops", {
            autoIncrement: true,
          });
          store.createIndex("name", "name");
          store.createIndex("opId", "opId", { unique: true });
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const change = db.transaction("ops", "readwrite");
          change.objectStore("ops").add({
            name: "sharpen-queue:gameday:server:person",
            opId: crypto.randomUUID(),
            at: Date.now(),
            payload: { waits: "Ice Hogs" },
          });
          change.oncomplete = () => resolve(db.close());
        };
      }),
  );

/** Words that the page shows: the header's closed list holds the team's name too. */
const shown = (page, text) =>
  page.getByText(text).filter({ visible: true }).first();

/** The page, its worker, the saved answers and the queue together, for one person and then the next. */
async function people(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const signIn = (letter) =>
    context.addCookies([
      {
        name: "sharpen_marker",
        value: letter.repeat(22),
        url: at("stride"),
      },
    ]);
  // Notes every text of the first person that a page draws, however briefly.
  await context.addInitScript(() => {
    window.drawn = false;
    new MutationObserver(() => {
      window.drawn ||= /Ice Hogs|Blue Team/.test(
        document.body?.textContent ?? "",
      );
    }).observe(document, { childList: true, subtree: true });
  });
  // The phone app's side of the page: what it is told, and how many caches were left by then.
  const told = [];
  // How often it was told that the server has confirmed somebody.
  let confirmed = 0;
  await context.exposeFunction("phoneApp", (text) => {
    const message = JSON.parse(text);
    if (message.action === "confirmed") confirmed++;
    else told.push(message);
  });
  await context.addInitScript(() => {
    window.sharpenDevice = {
      async postMessage(message) {
        const { id, action, signedOut, otherPerson } = JSON.parse(message);
        const left = (await caches.keys()).length;
        await window.phoneApp(
          JSON.stringify({ action, signedOut, otherPerson, left }),
        );
        // Takes its time to empty the site for somebody else.
        if (otherPerson) await new Promise((done) => setTimeout(done, 4_000));
        this.onmessage({ data: JSON.stringify({ v: 1, id, ok: true }) });
      },
    };
  });
  const game = at("stride", `/apps/player/games/g1?guild=${guildId}`);
  const home = at("stride", `/?guild=${guildId}`);
  net.overrides.set("/blank", { type: "text/html", body: "<!doctype html>" });

  async function reads() {
    const page = await visit(context, home);
    await shown(page, "Ice Hogs").waitFor();
    await page.goto(game);
    await shown(page, "Ice Hogs").waitFor();
    const limit = Date.now() + 30_000;
    for (;;) {
      const saved = await keptReads(page);
      if (["self", "home", "g1", "me"].every((read) => saved.includes(read)))
        break;
      assert.ok(Date.now() < limit, `only ${saved} is kept`);
      await page.waitForTimeout(100);
    }
    await queueChange(page);
    return page;
  }
  /** Nothing of the first person, and no worker of theirs, on a page that starts nothing itself. */
  async function nothingLeft() {
    const page = await context.newPage();
    await page.goto(at("stride", "/blank"));
    await until(
      page,
      async () => !(await navigator.serviceWorker.getRegistrations()).length,
    );
    assert.deepEqual(await cacheNames(page), []);
    assert.deepEqual(await kept(page), { answers: [], holder: null });
    await page.close();
  }

  await signIn("a");
  net.api = await playerApi();
  const first = await reads();
  const before = await kept(first);
  await first.close();

  // Timed out in Discord: nothing is shown, nothing goes, and it all opens again.
  const usual = net.api;
  const wait = "You’re timed out in this server. Try again when it ends.";
  net.api = async (request) => {
    const { pathname } = new URL(request.url, "http://x");
    if (pathname.endsWith("servers"))
      return {
        json: {
          servers: [],
          paused: [guildId],
          installUrl: "https://discord.invalid/install",
        },
      };
    return pathname === "/api/session"
      ? usual(request)
      : { status: 403, json: { error: wait, code: "timed-out" } };
  };
  for (const url of [home, at("stride")]) {
    const paused = await context.newPage();
    await paused.goto(url);
    await paused.getByText(wait).waitFor();
    assert.equal(await paused.getByText("Add Sharpen").count(), 0);
    assert.equal(await paused.evaluate(() => window.drawn), false);
    const { answers } = await kept(paused);
    assert.deepEqual(
      answers.map(({ key, payload }) => key ?? payload).toSorted(),
      before.answers.map(({ key, payload }) => key ?? payload).toSorted(),
    );
    if (url !== home) {
      net.api = usual;
      await paused.getByRole("button", { name: "Try again" }).click();
      await shown(paused, "Ice Hogs").waitFor();
      // The list of servers is saved a moment after the game is drawn.
      const until = Date.now() + 30_000;
      while (
        !(await kept(paused)).answers.some(
          ({ key, kept: list }) =>
            key === '["servers",true]' &&
            list.servers.some(({ id }) => id === guildId),
        )
      ) {
        assert.ok(Date.now() < until, "the servers are saved again");
        await paused.waitForTimeout(100);
      }
    }
    await paused.close();
  }
  assert.deepEqual(told, [], "a time-out clears nothing on the phone");

  net.down = true;
  for (const url of [game, home]) {
    const page = await context.newPage();
    const response = await page.goto(url);
    assert.equal(response.fromServiceWorker(), true, "the page is saved");
    await shown(page, "Ice Hogs").waitFor();
    // The header names the team in view: a game's own team on its page.
    await page
      .getByRole("banner")
      .getByText(url === game ? "Blue Team" : "Ice Owls", { exact: true })
      .filter({ visible: true })
      .waitFor();
    assert.equal(await page.evaluate(() => window.drawn), true);
    await page.close();
  }
  net.down = false;
  assert.deepEqual(told, [], "a start without a network clears nothing");
  assert.ok(
    confirmed,
    "the phone app knows that the first person is confirmed",
  );

  const leaving = await context.newPage();
  await leaving.goto(
    at("stride", `/apps/player/settings?guild=${guildId}&tab=account`),
  );
  await leaving.evaluate(() => caches.open("elsewhere").then(() => {}));
  await leaving.getByRole("button", { name: "Sign out", exact: true }).click();
  await leaving.waitForURL(at("auth", "/**"));
  await leaving.close();
  await nothingLeft();
  assert.deepEqual(told.splice(0), [
    { action: "clear", signedOut: true, left: 0 },
  ]);

  await signIn("a");
  await (await reads()).close();
  await signIn("b");
  // Without a network nobody can say who this is, so nothing is shown.
  net.down = true;
  const early = await context.newPage();
  await early.goto(home);
  await early.getByRole("button", { name: "Try again" }).waitFor();
  assert.equal(await early.evaluate(() => window.drawn), false);
  await early.close();
  assert.deepEqual(told, [], "nobody else is confirmed yet");
  confirmed = 0;
  net.down = false;
  net.api = await playerApi((text) =>
    text
      .replaceAll("Ice Hogs", "Otters")
      .replaceAll("Blue Team", "Red Team")
      .replaceAll("200000000000000001", "200000000000000002"),
  );
  const next = await context.newPage();
  await next.goto(home);
  await next.locator(".app-start").waitFor();
  assert.equal((await next.locator("#root").textContent()).trim(), "");
  assert.deepEqual(await kept(next), { answers: [], holder: null });
  assert.equal(told.length, 1, "the picture stays until the phone app answers");
  assert.equal(
    confirmed,
    0,
    "nobody is confirmed before the phone app is empty",
  );
  await shown(next, "Otters").waitFor();
  assert.equal(await next.locator(".app-start").count(), 0);
  assert.equal(await next.evaluate(() => window.drawn), false);
  assert.doesNotMatch(JSON.stringify(await kept(next)), /Ice Hogs|Blue Team/);
  assert.deepEqual(told, [{ action: "clear", otherPerson: true, left: 0 }]);
  assert.equal(confirmed, 1, "then it is told once");
  net.api = null;
  net.overrides.clear();
  await context.close();
}

/** The trip and the bag, opened once with a signal, then reloaded without one. */
async function tripAndBag(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  await context.addCookies([
    { name: "sharpen_marker", value: "t".repeat(22), url: at("stride") },
  ]);
  const usual = await playerApi();
  const agenda = sample(Math.floor(Date.now() / 1000));
  net.api = async (request) =>
    new URL(request.url, "http://x").pathname === "/api/player/device"
      ? { json: agenda }
      : usual(request);
  const to = (query) =>
    at("stride", `/apps/player/schedule?guild=${guildId}&${query}`);
  const trip = to("preference=trips");
  const bag = to("kit=bag");
  const { place } = agenda.entries[0].plan;
  const slats = (page) =>
    page.getByRole("group", { name: "In the bag" }).getByRole("button");
  const packed = (page) =>
    slats(page).evaluateAll((all) =>
      all.map((slat) => slat.getAttribute("aria-pressed")),
    );
  /** The plan, its times, the address and the locker room. */
  async function night(page) {
    await page.getByRole("button", { name: "Details" }).click();
    await page.getByRole("heading", { name: "The night" }).waitFor();
    await shown(page, place).waitFor();
    await shown(page, "Locker room 3").waitFor();
    const times = await page
      .locator("time")
      .filter({ visible: true })
      .allTextContents();
    await page.keyboard.press("Escape");
    return times;
  }

  const page = await visit(context, trip);
  const times = await night(page);
  assert.ok(times.length >= 3, `times with a signal: ${times}`);
  await page.goto(bag);
  await slats(page).first().waitFor();
  const items = await slats(page).count();
  const limit = Date.now() + 30_000;
  for (;;) {
    const reads = await keptReads(page);
    if (["self", "g1", "me"].every((read) => reads.includes(read))) break;
    assert.ok(Date.now() < limit, `only ${reads} is kept`);
    await page.waitForTimeout(100);
  }

  net.down = true;
  await page.goto(trip);
  await shown(page, "No signal").waitFor();
  assert.deepEqual(await night(page), times, "the same times without a signal");
  await page.goto(bag);
  await slats(page).first().waitFor();
  assert.equal(await slats(page).count(), items, "the whole list");
  await slats(page).first().click();
  await page.reload();
  await slats(page).first().waitFor();
  assert.equal((await packed(page))[0], "true", "a tick stays on the phone");
  await page.getByRole("button", { name: "Pack the rest" }).click();
  await page.reload();
  await shown(page, "All in").waitFor();
  assert.deepEqual(await packed(page), Array(items).fill("true"));
  await shown(page, "No signal").waitFor();
  net.down = false;
  await page.reload();
  await shown(page, "All in").waitFor();
  assert.deepEqual(await packed(page), Array(items).fill("true"));
  net.api = null;
  await context.close();
}

/** How many answers still wait on the phone for the server's reply. */
const waitingAnswers = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open("sharpen-queue");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const count = db.transaction("ops").objectStore("ops").count();
          count.onerror = () => reject(count.error);
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
        };
      }),
  );

/** Stride's Next reloaded without a signal: the last visit, the strip, and an answer sent once. */
async function nextPage(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  await context.addCookies([
    { name: "sharpen_marker", value: "d".repeat(22), url: at("stride") },
  ]);
  const usual = await playerApi();
  const sent = [];
  net.api = async (request) => {
    if (request.method !== "POST") return usual(request);
    const body = await json(request);
    if (request.url.startsWith("/api/player/action")) sent.push(body);
    return usual(request, body);
  };
  const page = await visit(context, at("stride", `/?guild=${guildId}`));
  const main = page.getByRole("main");
  await main.getByText("Running late", { exact: true }).waitFor();
  const limit = Date.now() + 30_000;
  for (;;) {
    const saved = await keptReads(page);
    if (["self", "home", "me"].every((read) => saved.includes(read))) break;
    assert.ok(Date.now() < limit, `only ${saved} is kept`);
    await page.waitForTimeout(100);
  }
  await settled(page);

  net.down = true;
  await context.setOffline(true);
  const response = await page.reload();
  assert.equal(response.fromServiceWorker(), true, "the page is saved");
  await main.getByText("Running late", { exact: true }).waitFor();
  await main.getByText("Ice Hogs").first().waitFor();
  await page
    .getByText(/^No signal Saved at/)
    .first()
    .waitFor();
  assert.equal(await main.getByRole("alert").count(), 0, "no failure shown");
  await main.getByText("Maybe", { exact: true }).first().click();
  await page.getByRole("button", { name: "Maybe", exact: true }).click();
  await main
    .getByRole("button", { name: "Maybe", pressed: true })
    .first()
    .waitFor();
  // The answer waits through one more reload.
  await page.reload();
  await main
    .getByRole("button", { name: "Maybe", pressed: true })
    .first()
    .waitFor();
  assert.deepEqual(sent, [], "nothing is sent without a signal");

  net.down = false;
  await context.setOffline(false);
  const sentBy = Date.now() + 30_000;
  while (!sent.length) {
    assert.ok(Date.now() < sentBy, "the answer is sent");
    await page.waitForTimeout(100);
  }
  // Until the server's reply is in, a reload sends it again under the same id.
  while (await waitingAnswers(page)) {
    assert.ok(Date.now() < sentBy, "the reply takes it off the phone");
    await page.waitForTimeout(100);
  }
  await page.reload();
  await main
    .getByRole("button", { name: "Maybe", pressed: true })
    .first()
    .waitFor();
  await settled(page);
  assert.equal(sent.length, 1, "sent once");
  assert.equal(sent[0].status, "maybe");
  net.api = null;
  await context.close();
}

/** A page that somebody types in, while their session or the person changes in another tab. */
async function covered(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const signIn = (letter) =>
    context.addCookies([
      {
        name: "sharpen_marker",
        value: letter.repeat(22),
        url: at("stride"),
      },
    ]);
  await signIn("f");
  net.api = await playerApi();
  const page = await visit(context, at("stride", `/?guild=${guildId}`));
  await shown(page, "Ice Hogs").waitFor();
  // Goes with the page if the page is taken down.
  await page.evaluate(() => {
    const draft = document.createElement("textarea");
    document.querySelector("main").append(draft);
    draft.focus();
  });
  const draft = page.locator("textarea");
  await page.keyboard.type("Running late");
  const cover = page.locator(".session-cover");
  const back = () =>
    page.evaluate(() => window.dispatchEvent(new Event("focus")));

  net.down = true;
  await signIn("g");
  await back();
  await cover.waitFor();
  await cover.getByText(asSaid("You are offline.")).waitFor();
  assert.equal(await draft.isVisible(), false);
  assert.equal(await shown(page, "Ice Hogs").count(), 0);
  const folder = process.env.SCREENSHOTS;
  if (folder)
    for (const [name, width, height] of [
      ["phone", 390, 844],
      ["tablet", 820, 1180],
      ["desktop", 1440, 900],
    ]) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `${folder}/covered-${name}.png` });
    }

  net.down = false;
  await cover.waitFor({ state: "detached" });
  assert.equal(await draft.inputValue(), "Running late");
  await page.keyboard.type(", sorry");
  assert.equal(await draft.inputValue(), "Running late, sorry");

  net.api = await playerApi((text) =>
    text
      .replaceAll("Ice Hogs", "Otters")
      .replaceAll("200000000000000001", "200000000000000002"),
  );
  await signIn("h");
  await back();
  await shown(page, "Otters").waitFor();
  assert.equal(await cover.count(), 0);
  assert.equal(await page.getByText("Ice Hogs").count(), 0);
  net.api = null;
  await context.close();
}

/** The files of the theme that is about to come are fetched before its first day, so it comes on
 * without a signal too. */
async function themes(browser) {
  const files = JSON.parse(/"?pride"?:(\[[^\]]*\])/.exec(built("player"))[1]);
  const sheet = files.find((path) => path.endsWith(".css"));
  assert.ok(sheet && files.some((path) => path.endsWith(".js")), `${files}`);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: "America/Los_Angeles",
  });
  await context.clearCookies({ name: "sharpen_holiday" });
  // The preview dresses a page by the real day, not the browser's: a holiday
  // that is on today is turned off, so the saved page asks for Pride's files.
  const today = Temporal.Now.plainDateISO("America/Los_Angeles");
  if (holidayOn(today))
    await context.addCookies([
      {
        name: "sharpen_holiday",
        value: marked(null, today, "off"),
        url: at("stride"),
      },
    ]);
  await context.clock.install({ time: Date.parse("2027-05-30T19:00:00Z") });
  const page = await visit(context, at("stride"));
  assert.match(
    await page.evaluate(
      async (path) => (await fetch(path)).headers.get("content-type"),
      sheet,
    ),
    /^text\/css/,
  );
  await until(
    page,
    async (files) =>
      (await Promise.all(files.map((path) => caches.match(path)))).every(
        Boolean,
      ),
    files,
  );
  await context.clock.setSystemTime(Date.parse("2027-06-01T19:00:00Z"));
  await startsOffline(page, "Pride");
  await page.waitForFunction(() => {
    const root = document.documentElement;
    return (
      root.dataset.worn === "pride" &&
      getComputedStyle(root).getPropertyValue("--th-edge")
    );
  });
  const folder = process.env.SCREENSHOTS;
  if (folder) await page.screenshot({ path: `${folder}/pride-offline.png` });
  await context.close();
}

/** What the phone app is told when the read of its plan is refused. */
async function plans(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent: userAgent("Stride", "Android"),
  });
  await context.addCookies([
    { name: "sharpen_marker", value: "c".repeat(22), url: at("stride") },
  ]);
  const told = [];
  await context.exposeFunction("phoneApp", (message) => {
    const { action, revoked, scope } = JSON.parse(message);
    if (action === "clear") told.push({ revoked, scope: typeof scope });
  });
  await context.addInitScript(() => {
    window.sharpenDevice = {
      async postMessage(message) {
        await window.phoneApp(message);
        const { id } = JSON.parse(message);
        this.onmessage({
          data: JSON.stringify({ v: 1, id, ok: true, features: [] }),
        });
      },
    };
  });
  const usual = await playerApi();
  let refusal;
  net.api = (request) =>
    new URL(request.url, "http://x").pathname === "/api/player/device"
      ? { status: 403, json: refusal }
      : usual(request);
  const start = async (answer) => {
    refusal = answer;
    const page = await context.newPage();
    const refused = page.waitForResponse((r) =>
      r.url().includes("/api/player/device"),
    );
    await page.goto(at("stride", `/?guild=${guildId}`));
    await refused;
    await shown(page, "Ice Hogs").waitFor();
    await settled(page);
    await page.close();
  };
  await start({ error: "Teams are off", code: "teams-off" });
  await start({ error: "Calendar unavailable." });
  await start({});
  assert.deepEqual(told, [], "a refusal that may pass leaves the plan");
  await start({ error: "Calendar unavailable.", code: "not-yours" });
  assert.deepEqual(told, [{ revoked: true, scope: "string" }]);
  net.api = null;
  await context.close();
}

/** Registration waits for an idle moment after load; this waits for a later one. */
async function settled(page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(
    () => new Promise((resolve) => requestIdleCallback(() => resolve())),
  );
}

async function withoutWorkers(browser) {
  const context = await browser.newContext();
  const auth = await context.newPage();
  await auth.goto(at("auth"));
  await settled(auth);
  assert.equal(await registrations(auth), 0, "auth host");

  net.overrides.set("/frame-test", {
    type: "text/html",
    body: '<!doctype html><iframe src="/"></iframe>',
  });
  const page = await context.newPage();
  await page.goto(at("stride", "/frame-test"));
  const frame = page.frames()[1];
  await rendered(frame);
  await settled(page);
  await settled(frame);
  assert.equal(await registrations(page), 0, "framed page");
  net.overrides.clear();
  await context.close();
}

/** A page whose code was on its way when the signal went: it says so, and stands by itself once
 * the signal is back. */
async function lostCode(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    // On a first visit nothing is saved yet.
    serviceWorkers: "block",
  });
  net.api = await playerApi();
  const page = await context.newPage();
  await page.goto(at("stride", `/?guild=${guildId}`));
  await page
    .getByRole("main")
    .getByText("Running late", { exact: true })
    .waitFor();
  await settled(page);

  net.hang = (path) => path.startsWith("/assets/");
  await page.getByRole("link", { name: "Training", exact: true }).click();
  const limit = Date.now() + 30_000;
  while (![...net.unanswered].some(({ path }) => path.endsWith(".js"))) {
    assert.ok(Date.now() < limit, "the page asks for its code");
    await page.waitForTimeout(50);
  }
  net.down = true;
  await context.setOffline(true);
  server.closeAllConnections();
  await page.locator('[data-scene="offline"]').waitFor();
  assert.equal(await page.locator('[data-scene="broke"]').count(), 0);
  const folder = process.env.SCREENSHOTS;
  if (folder) {
    // The turn to this page has to end first.
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${folder}/lost-code.png` });
  }

  net.hang = null;
  net.down = false;
  await context.setOffline(false);
  await page.locator('[data-scene="offline"]').waitFor({ state: "detached" });
  await page.getByRole("main").getByRole("heading").first().waitFor();
  if (folder) await page.screenshot({ path: `${folder}/lost-code-back.png` });
  assert.deepEqual(
    await page
      .locator("[data-scene]")
      .evaluateAll((scenes) =>
        scenes.map(({ dataset, textContent }) => [dataset.scene, textContent]),
      ),
    [],
  );
  net.api = null;
  await context.close();
}

const sha256 = (content) => createHash("sha256").update(content).digest("hex");
const html = (body) => ({ type: "text/html; charset=utf-8", body });
const PORTAL = "<!doctype html><p>Sign in to this network</p>";
const BLANK = "<!doctype html>";

/** The version names the worker's code and everything its list says. */
async function names() {
  const list = {
    app: "player",
    version: "content",
    files: ["/a"],
    media: [],
    mediaVersion: "m",
    hashes: {},
    mark: "/a",
  };
  const named = async (config) => {
    const code = await bundleWorker(config);
    return { code, version: /version:"([^"]+)"/.exec(code)[1] };
  };
  const first = await named(list);
  assert.equal(
    first.version,
    sha256(first.code.replace(first.version, "content")).slice(0, 16),
    "the worker's code",
  );
  const pictures = await named({ ...list, media: ["/b"] });
  assert.notEqual(pictures.version, first.version, "the media list");
}

/** A player's worker with everything saved, and the list it installed from. */
async function installed(browser) {
  const context = await browser.newContext();
  const page = await visit(context, at("stride"));
  await settled(page);
  const source = built("player");
  const files = JSON.parse(/files:(\[[^\]]*\])/.exec(source)[1]);
  const [cache] = (await cacheNames(page)).filter((name) =>
    name.startsWith("sharpen-offline:player:v:"),
  );
  return { context, page, source, files, cache };
}

const update = (page) =>
  page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration()).update();
  });
const idle = (page) =>
  until(page, async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return (
      !registration.installing &&
      !registration.waiting &&
      registration.active.state === "activated"
    );
  });
/** What the version should hold and does not. The worn theme's files come and go beside them. */
const missing = (page, name, files) =>
  page.evaluate(
    async ([cache, listed]) => {
      const saved = await (await caches.open(cache)).keys();
      const paths = new Set(saved.map(({ url }) => new URL(url).pathname));
      return listed.filter((path) => !paths.has(path));
    },
    [name, ["/", ...files]],
  );

async function failedInstall(browser) {
  const { context, page, source, files, cache } = await installed(browser);
  net.overrides.set("/sw-player.js", {
    type: "text/javascript",
    // Another version, so its cache starts empty and the file has to be asked for.
    body: source.replace(/version:"[^"]+"/, 'version:"again"'),
  });
  net.overrides.set("/asset-guard.js", {
    status: 404,
    type: "text/plain",
    body: "",
  });
  // A file that is already saved and compares right is not asked for again.
  await page.evaluate(
    async (name) => (await caches.open(name)).delete("/asset-guard.js"),
    cache,
  );
  const states = page.evaluate(
    () =>
      new Promise((resolve) => {
        navigator.serviceWorker.getRegistration().then((registration) => {
          registration.addEventListener("updatefound", () => {
            const next = registration.installing;
            next.addEventListener("statechange", () => {
              if (next.state !== "installing") resolve(next.state);
            });
          });
          registration.update();
        });
      }),
  );
  assert.equal(await states, "redundant");
  net.overrides.clear();
  assert.deepEqual(
    await missing(page, cache, files),
    ["/asset-guard.js"],
    "a failed install keeps the files in use",
  );
  await context.close();
}

async function plantedFiles(browser) {
  const { context, page, source, files, cache } = await installed(browser);
  const path = files.find((file) => /^\/assets\/.*\.js$/.test(file));
  await page.evaluate(
    async ([current, listed]) => {
      const planted = () =>
        new Response("planted", {
          headers: { "Content-Type": "text/javascript" },
        });
      await (await caches.open(current)).put(listed, planted());
      await (await caches.open("elsewhere")).put(
        "/assets/elsewhere.js",
        planted(),
      );
    },
    [cache, path],
  );
  assert.notEqual(
    await page.evaluate(async () =>
      (await fetch("/assets/elsewhere.js")).text(),
    ),
    "planted",
    "another cache answers nothing",
  );
  net.overrides.set("/sw-player.js", {
    type: "text/javascript",
    body: source.replace(cache.split(":").at(-1), "next"),
  });
  await update(page);
  await until(page, async () =>
    (await caches.keys()).includes("sharpen-offline:player:v:next"),
  );
  await idle(page);
  const [kept, served] = await page.evaluate(async (listed) => {
    const next = await caches.open("sharpen-offline:player:v:next");
    return [
      await (await next.match(listed, { ignoreVary: true })).text(),
      await (await fetch(listed, { cache: "reload" })).text(),
    ];
  }, path);
  assert.notEqual(served, "planted");
  assert.equal(kept, served, "a changed file is fetched again");
  net.overrides.clear();
  await context.close();
}

/**
 * The browser stops the old worker for the new one, and a request that arrives meanwhile starts it
 * again. Chrome 160 then forgets that a new one waits, for as long as the page goes on asking.
 */
async function restartedWorker(browser) {
  const { context, page, source, cache } = await installed(browser);
  net.overrides.set("/sw-player.js", {
    type: "text/javascript",
    body: source.replace(cache.split(":").at(-1), "next"),
  });
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration.update();
    // One request after the other, from before the install ends to well after it. Chrome 161
    // fails the one that arrives while it stops the old worker, and answers the next.
    let refused = 0;
    for (let after = 0; after < 300; ) {
      try {
        await (await fetch("/asset-guard.js")).text();
      } catch (error) {
        if (!registration.waiting || refused++) throw error;
      }
      if (!registration.installing) after += 1;
    }
  });
  await idle(page);
  assert.ok(
    (await cacheNames(page)).includes("sharpen-offline:player:v:next"),
    "the new version was installed",
  );
  net.overrides.clear();
  await context.close();
}

/** A new version waits while the old one saves pictures, so one that never arrives must not hold it. */
async function stalledPicture(browser) {
  let stalled;
  net.hang = (path) => {
    if (!path.startsWith("/rink-media/")) return false;
    stalled ??= path;
    return path === stalled;
  };
  const { context, page, source, cache } = await installed(browser);
  const limit = Date.now() + 30_000;
  while (!stalled) {
    assert.ok(Date.now() < limit, "no rink picture was asked for");
    await page.waitForTimeout(50);
  }
  net.overrides.set("/sw-player.js", {
    type: "text/javascript",
    body: source.replace(cache.split(":").at(-1), "next"),
  });
  await update(page);
  await until(page, async () =>
    (await caches.keys()).includes("sharpen-offline:player:v:next"),
  );
  await idle(page);
  net.hang = null;
  net.overrides.clear();
  await context.close();
}

const save = (page, name, key, body, headers) =>
  page.evaluate(
    async ([cache, at, text, sent]) =>
      (await caches.open(cache)).put(at, new Response(text, { headers: sent })),
    [name, key, body, headers],
  );
const savedText = (page, name, key) =>
  page.evaluate(
    async ([cache, at]) =>
      (
        await (await caches.open(cache)).match(at, { ignoreVary: true })
      )?.text(),
    [name, key],
  );

/** A listed file is compared before every answer, whatever was compared before. */
async function changedCopies(browser) {
  const { context, page, files, cache } = await installed(browser);
  const path = files.find((file) => /^\/assets\/.*\.js$/.test(file));
  const right = readFileSync(`${assets}${path}`, "utf8");
  const changed = "window.changed = true;";
  const change = (name) =>
    save(page, name, path, changed, { "Content-Type": "text/javascript" });
  const served = () =>
    page.evaluate(
      (at) =>
        fetch(at).then(
          (response) => response.text(),
          () => "failed",
        ),
      path,
    );
  const restored = () =>
    until(
      page,
      async ([name, at, text]) =>
        (await (
          await (await caches.open(name)).match(at, { ignoreVary: true })
        )?.text()) === text,
      [cache, path, right],
    );
  for (const round of ["a changed copy", "one changed after it was compared"]) {
    await change(cache);
    assert.equal(await served(), right, round);
    await restored();
  }

  const earlier = "sharpen-offline:player:v:0";
  await page.evaluate(
    async ([name, at]) => (await caches.open(name)).delete(at),
    [cache, path],
  );
  await change(earlier);
  assert.equal(await served(), right, "a changed copy of an earlier version");
  assert.equal(await savedText(page, earlier, path), undefined);

  await change(cache);
  net.down = true;
  assert.notEqual(await served(), changed, "a changed copy with no network");
  net.down = false;
  await context.close();
}

/** The server's bytes under a listed name are not this build's: at install, and later. */
async function wrongBytes(browser) {
  const path = "/asset-guard.js";
  const other = { type: "text/javascript", body: "/* other */" };
  const context = await browser.newContext();
  const page = await context.newPage();
  net.overrides.set(path, other);
  await page.goto(at("stride"));
  // A cache and no registration: an install ran and was given up.
  await until(
    page,
    async () =>
      (await caches.keys()).length > 0 &&
      !(await navigator.serviceWorker.getRegistration()),
  );
  assert.equal(await registrations(page), 0, "nothing installs");
  const [partial] = await cacheNames(page);
  assert.equal(await savedText(page, partial, path), undefined);
  net.overrides.clear();
  await context.close();

  const later = await installed(browser);
  await later.page.evaluate(
    async ([name, at]) => (await caches.open(name)).delete(at),
    [later.cache, path],
  );
  net.overrides.set(path, other);
  assert.equal(
    await later.page.evaluate(async (at) => (await fetch(at)).text(), path),
    other.body,
    "the server's answer reaches the page",
  );
  await later.page.reload();
  await settled(later.page);
  assert.equal(
    await savedText(later.page, later.cache, path),
    undefined,
    "and is not saved",
  );
  net.overrides.clear();
  await later.context.close();
}

/** A wrong answer the browser itself holds for a year does not stop an install. */
async function staleBrowserCache(browser) {
  const first = await installed(browser);
  const loaded = await first.page.evaluate(() =>
    performance.getEntriesByType("resource").map((entry) => entry.name),
  );
  const path = first.files.find(
    (file) =>
      /^\/assets\/.*\.js$/.test(file) &&
      !loaded.some((name) => name.endsWith(file)),
  );
  await first.context.close();

  const context = await browser.newContext();
  const page = await context.newPage();
  net.overrides.set("/blank", html(BLANK));
  net.overrides.set(path, {
    type: "text/javascript",
    body: "/* earlier */",
    cacheControl: "public, max-age=31536000, immutable",
  });
  await page.goto(at("stride", "/blank"));
  await page.evaluate(async (at) => (await fetch(at)).text(), path);
  net.overrides.clear();
  await page.goto(at("stride"));
  await controlled(page);
  const [cache] = (await cacheNames(page)).filter((name) =>
    name.startsWith("sharpen-offline:player:v:"),
  );
  assert.equal(
    await savedText(page, cache, path),
    readFileSync(`${assets}${path}`, "utf8"),
  );
  await context.close();
}

/** Saved guides end with the version that saved them, and one without a date is never shown. */
async function oldPages(browser) {
  const context = await browser.newContext();
  const page = await visit(context, at("guides"));
  await settled(page);
  const pages = "sharpen-offline:docs:pages";
  const planted = "<body data-sharpen-ui>planted";
  await page.goto(at("guides", "/captain"));
  await until(page, async (name) => caches.has(name), pages);
  await save(page, pages, "/captain", planted, { "Content-Type": "text/html" });
  net.down = true;
  const offline = await context.newPage();
  const shown = await offline.goto(at("guides", "/captain")).then(
    () => offline.content(),
    () => "",
  );
  assert.doesNotMatch(shown, /planted/, "no date");
  await offline.close();
  net.down = false;

  await save(page, pages, "/captain", planted, {
    "Content-Type": "text/html",
    Date: new Date().toUTCString(),
  });
  const version = /version:"([^"]+)"/.exec(built("docs"))[1];
  net.overrides.set("/sw-docs.js", {
    type: "text/javascript",
    body: built("docs").replace(version, "next"),
  });
  await update(page);
  await until(page, async () =>
    (await caches.keys()).includes("sharpen-offline:docs:v:next"),
  );
  await idle(page);
  assert.equal(await savedText(page, pages, "/captain"), undefined);
  net.overrides.clear();
  await context.close();
}

/** A second tab leaves the worker with few files or none; the next load of the app fills it again. */
async function refilled(browser) {
  const { context, page, files, cache } = await installed(browser);
  await page.evaluate((name) => caches.delete(name), cache);
  await page.reload();
  await settled(page);
  await until(
    page,
    async ([name, listed]) => {
      const saved = await (await caches.open(name)).keys();
      const paths = new Set(saved.map(({ url }) => new URL(url).pathname));
      return listed.every((path) => paths.has(path));
    },
    [cache, ["/", ...files]],
  );
  await startsOffline(page, "filled again");
  await context.close();
}

async function foreignPages(browser) {
  for (const [host, path] of [
    ["stride", "/"],
    ["guides", "/"],
  ]) {
    const context = await browser.newContext();
    const page = await visit(context, at(host, path));
    await settled(page);
    net.overrides.set(new URL(page.url()).pathname, html(PORTAL));
    await page.reload();
    await page.getByText("Sign in to this network").waitFor();
    await settled(page);
    assert.equal(
      await page.evaluate(async () => {
        for (const name of await caches.keys()) {
          const cache = await caches.open(name);
          for (const request of await cache.keys())
            if (
              (await (await cache.match(request)).text()).includes(
                "Sign in to this network",
              )
            )
              return true;
        }
        return false;
      }),
      false,
      `${host}: another page is not kept`,
    );
    net.overrides.clear();
    await context.close();
  }
}

/** A saved page carries no address: not the query of the link that brought it. */
async function savedAddress(browser) {
  const { context, page } = await installed(browser);
  const address = () =>
    page.evaluate(async () => (await caches.match("/")).url);
  assert.equal(await address(), "", "saved at install");
  const body = await (await page.request.get(at("stride"))).text();
  net.overrides.set("/", html(`${body}<!--linked-->`));
  await page.goto(at("stride", "/?person=7&signature=abc"));
  await until(page, async () =>
    (await (await caches.match("/"))?.text())?.includes("<!--linked-->"),
  );
  assert.equal(await address(), "", "saved from a visit");
  net.overrides.clear();
  await context.close();
}

async function fullStorage(browser) {
  const context = await browser.newContext();
  const page = await visit(context, at("guides"));
  await settled(page);
  await page.goto(at("guides", "/captain"));
  const guide = () =>
    page.evaluate(async () => Boolean(await caches.match("/captain")));
  await until(page, async () => Boolean(await caches.match("/captain")));
  const session = await context.newCDPSession(page);
  await session.send("Storage.overrideQuotaForOrigin", {
    origin: new URL(at("guides")).origin,
    quotaSize: 1,
  });
  net.overrides.set("/docs/img/unsaved.png", {
    type: "image/png",
    body: "picture",
  });
  assert.equal(
    await page.evaluate(() =>
      fetch("/docs/img/unsaved.png").then(
        (response) => response.text(),
        () => "failed",
      ),
    ),
    "picture",
  );
  await page.reload();
  await settled(page);
  assert.equal(await guide(), true, "a visit keeps the saved guide");
  net.overrides.clear();
  await context.close();
}

/** Nothing is removed until the current page has come. */
async function unreachablePage(browser) {
  const { context, page, files, cache } = await installed(browser);
  let loads = 0;
  page.on("load", () => loads++);
  net.overrides.set(new URL(page.url()).pathname, {
    status: 503,
    type: "text/plain",
    body: "",
  });
  net.minimum = "99";
  const unreachable = page.waitForResponse(
    (response) =>
      response.status() === 503 &&
      response.request().resourceType() === "fetch",
  );
  await page.reload();
  await unreachable;
  await settled(page);
  assert.equal(loads, 1, "no reload without the current page");
  assert.deepEqual(await missing(page, cache, files), []);
  assert.equal(await registrations(page), 1);
  net.minimum = null;
  net.overrides.clear();
  await context.close();
}

/** A request for the page that never ends counts as no page: the answers are not held. */
async function hangingPage(browser) {
  const { context, page } = await installed(browser);
  net.minimum = "99";
  net.hang = (path, request) =>
    path === "/" && request.headers["sec-fetch-mode"] !== "navigate";
  await page.reload();
  await page
    .getByRole("button", { name: "Try again" })
    .first()
    .waitFor({ timeout: 15_000 });
  assert.equal(await registrations(page), 1);
  net.hang = null;
  net.minimum = null;
  await context.close();
}

/** What an address registered before its pages moved is replaced by a worker that removes itself. */
async function retired(browser) {
  for (const [host, app, scope] of [
    ["", "rinks", "/rinks"],
    ["docs", "docs", "/"],
  ]) {
    const context = await browser.newContext();
    net.overrides.set("/blank", html(BLANK));
    const page = await context.newPage();
    await page.goto(at(host, "/blank"));
    await page.evaluate(
      ([script, scope]) => navigator.serviceWorker.register(script, { scope }),
      [`/sw-${app}.js`, scope],
    );
    await until(
      page,
      async () =>
        !(await navigator.serviceWorker.getRegistrations()).length &&
        !(await caches.keys()).length,
    );
    net.overrides.clear();
    await context.close();
  }
}

/** Playwright's WebKit does not have workers on every platform. */
async function safari(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(at("stride"));
  if (!(await page.evaluate(() => "serviceWorker" in navigator))) {
    console.log("offline: this WebKit has no service workers; skipped");
  } else {
    await controlled(page);
    await startsOffline(page, "WebKit");
    await themes(browser);
  }
  await context.close();
}

try {
  const chrome = await chromium.launch();
  try {
    // One part alone: `CHECK=lostCode node scripts/offline-browser-check.mjs`.
    const only = process.env.CHECK;
    for (const check of [
      names,
      failedInstall,
      plantedFiles,
      restartedWorker,
      stalledPicture,
      changedCopies,
      wrongBytes,
      staleBrowserCache,
      oldPages,
      refilled,
      foreignPages,
      savedAddress,
      fullStorage,
      unreachablePage,
      hangingPage,
      retired,
      apps,
      network,
      updates,
      minimumBuild,
      withoutWorkers,
      lostCode,
      nextPage,
      tripAndBag,
      people,
      covered,
      themes,
      plans,
    ].filter(({ name }) => !only || name === only)) {
      await check(chrome);
      console.log(`offline: ${check.name} passed`);
    }
  } finally {
    await chrome.close();
  }
  if (!existsSync(webkit.executablePath())) {
    console.log("offline: WebKit is not installed; skipped");
  } else {
    const other = await webkit.launch();
    try {
      await safari(other);
      console.log("offline: safari finished");
    } finally {
      await other.close();
    }
  }
} finally {
  server.closeAllConnections();
  server.close();
  app.stop();
}
