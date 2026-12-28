// Built once per app by scripts/offline-worker.mjs, which puts the app's list in __OFFLINE__.

import { runStep } from "../../packages/ui/src/poster-shape.ts";
import {
  CONTENT_POLICY,
  DOCS_EXTRA,
  hashedPolicy,
  PAGE_HEADERS,
} from "../../src/core/content-policy.ts";
import { internalPath } from "../../src/hosts.ts";
import {
  namedFrame,
  placeBeside,
  waitHead,
} from "../../src/shell/place-names.ts";
import {
  CACHE_PREFIX,
  complete,
  decide,
  IMAGE_LIMIT,
  madeBefore,
  PAGE_LIMIT,
  retiredCaches,
  scopeOf,
  shellOf,
  storable,
  surplus,
  tooOld,
  type WorkerConfig,
} from "./files.ts";

declare const __OFFLINE__: WorkerConfig;

// The DOM and Workers type libraries both clash with the service worker's own.
type Waiting = Event & { waitUntil(promise: Promise<unknown>): void };
type Fetching = Waiting & {
  request: Request;
  respondWith(response: Promise<Response>): void;
};
type Scope = {
  location: Location;
  registration: {
    scope: string;
    installing?: unknown;
    waiting?: { postMessage(message: string): void } | null;
  };
  clients: {
    claim(): Promise<void>;
    matchAll(options: { type: "window" }): Promise<unknown[]>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(
    type: "install" | "activate",
    on: (e: Waiting) => void,
  ): void;
  addEventListener(type: "fetch", on: (e: Fetching) => void): void;
  addEventListener(
    type: "message",
    on: (e: Waiting & { data: unknown }) => void,
  ): void;
};

const worker = self as unknown as Scope;
const config = __OFFLINE__;
const own = `${CACHE_PREFIX}${config.app}:`;
const VERSION = `${own}v:${config.version}`;
const PAGES = `${own}pages`;
const IMAGES = `${own}images`;
const MEDIA = `${own}media:${config.mediaVersion}`;
const SHELL = shellOf(config.app);
const SLOW_MS = 1500;
/** How long one file may take after the install: a new version waits while this one still saves. */
const FILE_MS = 20_000;
/** How long the pages ask for nothing before a waiting version is told to go on. */
const QUIET_MS = 1000;
const INSTALL_AT_ONCE = 6;
const ANY_VARIANT = { ignoreVary: true };

const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

/**
 * A listed file made again from the bytes that were hashed, so what is served is what was compared,
 * under the status and type of the build and none of a saved copy's headers. Nothing when the bytes are not this build's. Nothing is remembered: a saved copy can be replaced.
 */
async function checked(response: Response, path: string) {
  const body = await response.arrayBuffer();
  if (hex(await crypto.subtle.digest("SHA-256", body)) !== config.hashes[path])
    return;
  return new Response(body, {
    headers: {
      "Content-Type": config.types[path] ?? "",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * A saved answer from the cache named, or from this app's versions, newest first. A listed file is
 * compared before it is given out, and a wrong copy is deleted. A built file this build does not list
 * has nothing to be compared with, so no cache answers for it.
 */
async function kept(url: string, first: string | null) {
  const path = new URL(url, worker.location.origin).pathname;
  if (path.startsWith("/assets/") && !config.hashes[path]) return;
  const versions = (await caches.keys())
    .filter((name) => name.startsWith(`${own}v:`))
    .reverse();
  for (const cacheName of first ? [first, ...versions] : versions) {
    const response = await caches.match(url, { ...ANY_VARIANT, cacheName });
    if (!response) continue;
    if (!config.hashes[path]) return response;
    const good = await checked(response, path);
    if (good) return good;
    // An earlier version's file without a hash in its name differs rightly.
    if (cacheName === first || path.startsWith("/assets/"))
      await (await caches.open(cacheName)).delete(url, ANY_VARIANT);
  }
}

const within = (limit?: number) =>
  limit ? { signal: AbortSignal.timeout(limit) } : {};

/**
 * A listed file from the server, asked for once more past the browser's own copy when the bytes
 * are wrong. `good` is there only for the right bytes.
 */
async function fetched(
  input: Request | string,
  path: string,
  init?: RequestInit,
  limit?: number,
) {
  const ask = async (options?: RequestInit) => {
    const response = await fetch(input, { ...options, ...within(limit) });
    const good = storable(response, "file")
      ? await checked(response.clone(), path)
      : undefined;
    return { response, good };
  };
  const answer = await ask(init);
  return answer.good ? answer : ask({ cache: "reload" });
}

/** A page is saved without the address it came from, which can carry a person's link. */
const unaddressed = (response: Response) =>
  new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });

async function save(cache: Cache, path: string, limit?: number) {
  // What an install that failed had compared is not asked for again.
  const there = await cache.match(path, ANY_VARIANT);
  if (there && (await checked(there, path))) return;
  const hashed = path.startsWith("/assets/");
  const file =
    (hashed ? await kept(path, null) : undefined) ??
    (await fetched(path, path, hashed ? {} : { cache: "no-cache" }, limit))
      .good;
  if (!file) throw new Error(path);
  await cache.put(path, file);
}

async function saveShell(cache: Cache, limit?: number) {
  const shell = await fetch(SHELL, { cache: "no-cache", ...within(limit) });
  if (!storable(shell, "page") || !complete(await shell.clone().text(), config))
    throw new Error(SHELL);
  await cache.put(SHELL, unaddressed(shell));
}

async function install() {
  // A script can ask for a wider scope than the pages do.
  if (new URL(worker.registration.scope).pathname !== scopeOf(config.app))
    throw new Error(worker.registration.scope);
  const cache = await caches.open(VERSION);
  // Every file that can be had is kept, so the next attempt goes on from there.
  // A few at a time: the page that is loading shares the line with this.
  let failed: { reason: unknown } | undefined;
  const waiting = [...config.files];
  const take = async () => {
    for (let path = waiting.shift(); path; path = waiting.shift())
      await save(cache, path).catch((reason) => {
        failed ??= { reason };
      });
  };
  await Promise.all(Array.from({ length: INSTALL_AT_ONCE }, take));
  if (failed) throw failed.reason;
  await saveShell(cache);
  await worker.skipWaiting();
}

/** Saves again whatever of this version has gone since it was installed: one at a time, so a slow line still gets further with each. */
async function refill() {
  const cache = await caches.open(VERSION);
  for (const path of config.files) {
    if (worker.registration.waiting) return;
    if (!(await cache.match(path, ANY_VARIANT)))
      await save(cache, path, FILE_MS).catch(() => {});
  }
  if (!(await cache.match(SHELL, ANY_VARIANT)))
    await saveShell(cache, FILE_MS).catch(() => {});
}

/** An install is over once it has saved the app's page. */
async function unfinished(names: string[]) {
  const found = new Set<string>();
  for (const name of names)
    if (
      name.startsWith(`${own}v:`) &&
      !(await caches.match(SHELL, { ...ANY_VARIANT, cacheName: name }))
    )
      found.add(name);
  return found;
}

async function tidy() {
  // One that installs may be an earlier build coming back, in the cache it had.
  if (worker.registration.installing || worker.registration.waiting) return;
  const open = await worker.clients.matchAll({ type: "window" });
  const names = await caches.keys();
  const gone = retiredCaches(
    names,
    config.app,
    config.version,
    open.length,
    await unfinished(names),
  );
  await Promise.all(gone.map((name) => caches.delete(name)));
}

async function activate() {
  // Saved pages go with the version that saved them; the next visit saves them again.
  await caches.delete(PAGES);
  await worker.clients.claim();
  await tidy();
}

async function trim(name: string, limit: number) {
  const cache = await caches.open(name);
  const entries = await Promise.all(
    (await cache.keys()).map(async (request) => ({
      url: request.url,
      date:
        (await cache.match(request, ANY_VARIANT))?.headers.get("Date") ?? null,
    })),
  );
  await Promise.all(
    surplus(entries, limit, Date.now()).map((url) => cache.delete(url)),
  );
}

async function keepPage(key: string, response: Response) {
  if (!storable(response, "page")) return;
  if (!complete(await response.clone().text(), config)) return;
  if (key === SHELL) {
    await (await caches.open(VERSION)).put(SHELL, unaddressed(response));
  } else {
    const pages = await caches.open(PAGES);
    await pages.put(key, unaddressed(response));
    await trim(PAGES, PAGE_LIMIT);
  }
}

/**
 * A saved page is compared with nothing, so none of its saved headers go out with it: it gets the
 * ones the server would send. A guide without hashes of its own has no policy and is not used.
 */
function guarded(key: string, saved: Response) {
  let policy = CONTENT_POLICY;
  if (config.app === "docs") {
    const path = internalPath(new URL(key, worker.location.origin));
    const hashes = config.pages?.[path.replace(/\/+$/, "")];
    if (!hashes) return undefined;
    policy = hashedPolicy(hashes, worker.location.origin, DOCS_EXTRA);
  }
  return new Response(saved.body, {
    headers: {
      ...PAGE_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": policy,
    },
  });
}

async function findPage(key: string) {
  const version = await caches.open(VERSION);
  if (key !== SHELL) {
    const page = await (await caches.open(PAGES)).match(key, ANY_VARIANT);
    if (page && !tooOld(page.headers.get("Date"), Date.now())) return page;
    // The public rink page can show any rink from its own shell; a docs page is its own file.
    if (config.app !== "rinks") return undefined;
  }
  return version.match(SHELL, ANY_VARIANT);
}

async function savedPage(key: string, address: string) {
  const found = await findPage(key);
  return found && guarded(key, await named(found, address));
}

/** An app is one saved page, so the place it waits for is written into it here. */
async function named(page: Response, address: string) {
  const { app } = config;
  if (app === "docs" || app === "rinks") return page;
  const url = new URL(address);
  const id = app === "admin" ? "dashboard" : app;
  const path = internalPath(url) + url.search;
  const [name, paint] = waitHead(id, path);
  return new Response(
    namedFrame(
      await page.text(),
      name,
      runStep(name),
      placeBeside(id, path),
      paint,
    ),
  );
}

/** Network first; the saved page after a short wait, with the late answer still kept. */
function page(event: Fetching, key: string) {
  const network = fetch(event.request);
  event.waitUntil(
    network
      .then((response) => keepPage(key, response.clone()))
      .catch(() => {})
      .then(tidy),
  );
  return (async () => {
    const saved = await savedPage(key, event.request.url).catch(
      () => undefined,
    );
    if (!saved) return network;
    let timer = 0;
    const slow = new Promise<Response>((resolve) => {
      timer = setTimeout(() => resolve(saved), SLOW_MS) as unknown as number;
    });
    const answer = network.then(
      (response) => (response.status >= 500 ? saved : response),
      () => saved,
    );
    return Promise.race([answer, slow]).finally(() => clearTimeout(timer));
  })();
}

/**
 * Saved first; an answer is kept only in the cache named, under the same limits as at install.
 * A cache that cannot be read or written never keeps the answer from the page.
 */
async function savedFirst(event: Fetching, name: string | null) {
  const { url } = event.request;
  const path = new URL(url).pathname;
  // An earlier version kept for an open page may hold the same unhashed name.
  let response = await kept(url, name).catch(() => undefined);
  let copy: Response | undefined;
  if (!response && config.hashes[path]) {
    const answer = await fetched(event.request, path);
    response = answer.good ?? answer.response;
    if (name) copy = answer.good?.clone();
  } else if (!response) {
    response = await fetch(event.request);
    if (name && storable(response, "file")) copy = response.clone();
  }
  const keep = async () => {
    if (copy && name) await (await caches.open(name)).put(url, copy);
    if (name === IMAGES) await trim(IMAGES, IMAGE_LIMIT);
  };
  event.waitUntil(keep().catch(() => {}));
  return response;
}

async function media() {
  const cache = await caches.open(MEDIA);
  for (const path of config.media) {
    if (worker.registration.waiting) return;
    if (await cache.match(path, ANY_VARIANT)) continue;
    await save(cache, path, FILE_MS).catch(() => {});
  }
  for (const name of madeBefore(await caches.keys(), MEDIA))
    await caches.delete(name);
}

/**
 * The browser stops the old worker once a new version waits. A request that arrives while it stops
 * starts it again, and Chrome 160 then forgets the new one until nothing was asked for 30 seconds,
 * 5 minutes at most. So a worker started that late has the new one ask again. Chrome hears that only
 * once, and a request could undo it the same way, so it is sent when the pages are quiet.
 */
const late = Boolean(worker.registration.waiting);
let quiet: ReturnType<typeof setTimeout> | undefined;
function handOver() {
  if (!late) return;
  clearTimeout(quiet);
  quiet = setTimeout(
    () => worker.registration.waiting?.postMessage("activate"),
    QUIET_MS,
  );
}

worker.addEventListener("install", (event) => event.waitUntil(install()));
worker.addEventListener("activate", (event) => event.waitUntil(activate()));
const ofVersion = (path: string) =>
  (!!config.hashes[path] && path.endsWith(".bin")) ||
  [config.files, ...Object.values(config.themes ?? {})].some((list) =>
    list.includes(path),
  );
/** The worn theme and the next one: a page names them each time it opens. */
async function keepThemes(ids: unknown[]) {
  const cache = await caches.open(VERSION);
  for (const [id, files] of Object.entries(config.themes ?? {}))
    if (ids.includes(id))
      for (const path of files)
        if (!(await cache.match(path, ANY_VARIANT)))
          await save(cache, path, FILE_MS).catch(() => {});
}

worker.addEventListener("message", (event) => {
  // Not waited for: it settles only once this version is the active one.
  if (event.data === "activate") void worker.skipWaiting().catch(() => {});
  if (event.data === "files") event.waitUntil(refill());
  const themes = (event.data as { themes?: unknown } | null)?.themes;
  if (Array.isArray(themes)) event.waitUntil(keepThemes(themes));
  if (event.data === "media") event.waitUntil(refill().then(media));
});
worker.addEventListener("fetch", (event) => {
  handOver();
  const { request } = event;
  const decision = decide(
    {
      url: request.url,
      method: request.method,
      mode: request.mode,
      destination: request.destination,
      range: request.headers.has("Range"),
    },
    config,
    worker.location.origin,
  );
  switch (decision.kind) {
    case "network":
      return;
    case "page":
      return event.respondWith(page(event, decision.key));
    case "asset":
      return event.respondWith(
        savedFirst(event, ofVersion(decision.path) ? VERSION : null),
      );
    case "file":
      return event.respondWith(savedFirst(event, VERSION));
    case "media":
      return event.respondWith(savedFirst(event, MEDIA));
    case "image":
      return event.respondWith(savedFirst(event, IMAGES));
  }
});
