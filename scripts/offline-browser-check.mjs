import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { chromium, webkit } from "playwright";
import { bundleWorker } from "./offline-worker.mjs";

// The offline workers in a real browser, against one build of the app served by `vite preview`.
// A small proxy stands between them, so the check can hold an answer, take the network away and serve a changed or retiring worker without building again. API answers are stubbed there: a signed-out app would otherwise leave for the sign-in host.
execFileSync("npm", ["run", "build"], { stdio: "inherit" });

const built = (app) =>
  readFileSync(`.cloudflare/output/v1/workers/default/assets/sw-${app}.js`, {
    encoding: "utf8",
  });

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
  minimum: null,
  overrides: new Map(),
  asked: [],
};

function proxy(upstream) {
  const server = http.createServer(async (request, response) => {
    const path = new URL(request.url, "http://x").pathname;
    net.asked.push(path);
    if (net.down) return request.socket.destroy();
    if (net.held && request.headers.accept?.includes("text/html"))
      await net.held.promise;
    const override = net.overrides.get(path);
    if (override) {
      response.writeHead(override.status ?? 200, {
        "Content-Type": override.type,
        "Cache-Control": "no-store",
      });
      return response.end(override.body);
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
    assert.ok(Date.now() < limit, `still waiting for ${check}`);
    await page.waitForTimeout(100);
  }
}

async function visit(context, url) {
  const page = await context.newPage();
  await page.goto(url);
  await controlled(page);
  return page;
}

/** Reload with no network: the page and every built file it asks for must come from the worker. */
async function startsOffline(page, label) {
  const failed = [];
  const note = (request) => {
    if (new URL(request.url()).pathname.startsWith("/assets/"))
      failed.push(request.url());
  };
  page.on("requestfailed", note);
  net.down = true;
  try {
    const response = await page.reload();
    assert.equal(response.fromServiceWorker(), true, `${label}: saved page`);
    await rendered(page);
    assert.deepEqual(failed, [], `${label}: built files`);
  } finally {
    net.down = false;
    page.off("requestfailed", note);
  }
}

async function apps(browser) {
  for (const host of ["stride", "rally", "grind", "frontoffice", "docs"]) {
    const context = await browser.newContext();
    await startsOffline(await visit(context, at(host)), host);
    await context.close();
  }

  const context = await browser.newContext();
  const page = await visit(context, at("", "/rinks"));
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
  // The scope is a prefix: neighbours of /rinks must still come from the network.
  for (const path of ["/rinks-something", "/"]) {
    const response = await page.goto(at("", path));
    assert.equal(response.fromServiceWorker(), false, path);
  }
  await page.goto(at("", "/rinks/everett"));
  await startsOffline(page, "rink guide");
  net.down = true;
  await page.goto(at("", "/rinks/kent-valley"));
  await rendered(page);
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
    body: source.replace(version, "next").replace(`"${chunk}",`, ""),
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
      },
      { retire: true },
    ),
  });
  await page.evaluate(async () => {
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
  }
  await context.close();
}

try {
  const chrome = await chromium.launch();
  try {
    for (const check of [
      apps,
      network,
      updates,
      minimumBuild,
      withoutWorkers,
    ]) {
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
