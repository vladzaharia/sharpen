// Built once per app by scripts/offline-worker.mjs, which puts the app's list in __OFFLINE__.
import {
  CACHE_PREFIX,
  complete,
  decide,
  IMAGE_LIMIT,
  PAGE_LIMIT,
  retiredCaches,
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
const ANY_VARIANT = { ignoreVary: true };

async function save(cache: Cache, path: string) {
  const hashed = path.startsWith("/assets/");
  const earlier = hashed ? await caches.match(path, ANY_VARIANT) : undefined;
  const response =
    earlier ?? (await fetch(path, hashed ? {} : { cache: "no-cache" }));
  if (!storable(response, "file")) throw new Error(path);
  await cache.put(path, response);
}

async function install() {
  const cache = await caches.open(VERSION);
  try {
    await Promise.all(config.files.map((path) => save(cache, path)));
    const shell = await fetch(SHELL, { cache: "no-cache" });
    if (
      !storable(shell, "page") ||
      !complete(await shell.clone().text(), config.files)
    )
      throw new Error(SHELL);
    await cache.put(SHELL, shell);
  } catch (error) {
    await caches.delete(VERSION);
    throw error;
  }
  await worker.skipWaiting();
}

async function tidy() {
  const open = await worker.clients.matchAll({ type: "window" });
  const names = await caches.keys();
  await Promise.all(
    retiredCaches(names, config.app, config.version, open.length).map((name) =>
      caches.delete(name),
    ),
  );
}

async function activate() {
  // A saved page naming files this version does not keep would not start.
  const pages = await caches.open(PAGES);
  for (const request of await pages.keys()) {
    const page = await pages.match(request, ANY_VARIANT);
    if (page && !complete(await page.text(), config.files))
      await pages.delete(request);
  }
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
  if (!complete(await response.clone().text(), config.files)) return;
  if (key === SHELL) {
    await (await caches.open(VERSION)).put(SHELL, response);
  } else {
    const pages = await caches.open(PAGES);
    await pages.delete(key, ANY_VARIANT);
    await pages.put(key, response);
    await trim(PAGES, PAGE_LIMIT);
  }
}

async function savedPage(key: string) {
  const version = await caches.open(VERSION);
  if (key !== SHELL) {
    const page = await (await caches.open(PAGES)).match(key, ANY_VARIANT);
    if (page && !tooOld(page.headers.get("Date"), Date.now())) return page;
    // The public rink page can show any rink from its own shell; a docs page is its own file.
    if (config.app !== "rinks") return undefined;
  }
  return version.match(SHELL, ANY_VARIANT);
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
    const saved = await savedPage(key);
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

/** Saved first; an answer is kept only in the cache named, under the same limits as at install. */
async function savedFirst(request: Request, name: string | null) {
  // An earlier version kept for an open page may hold the same unhashed name.
  const saved =
    (name &&
      (await caches.match(request.url, {
        ...ANY_VARIANT,
        cacheName: name,
      }))) ||
    (await caches.match(request.url, ANY_VARIANT));
  if (saved) return saved;
  const response = await fetch(request);
  if (name && storable(response, "file"))
    await (await caches.open(name)).put(request.url, response.clone());
  return response;
}

async function media() {
  const cache = await caches.open(MEDIA);
  for (const path of config.media) {
    if (await cache.match(path, ANY_VARIANT)) continue;
    await save(cache, path).catch(() => {});
  }
  for (const name of await caches.keys())
    if (name.startsWith(`${own}media:`) && name !== MEDIA)
      await caches.delete(name);
}

worker.addEventListener("install", (event) => event.waitUntil(install()));
worker.addEventListener("activate", (event) => event.waitUntil(activate()));
worker.addEventListener("message", (event) => {
  if (event.data === "media") event.waitUntil(media());
});
worker.addEventListener("fetch", (event) => {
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
        savedFirst(
          request,
          config.files.includes(decision.path) ? VERSION : null,
        ),
      );
    case "file":
      return event.respondWith(savedFirst(request, VERSION));
    case "media":
      return event.respondWith(savedFirst(request, MEDIA));
    case "image":
      return event.respondWith(
        savedFirst(request, IMAGES).finally(() => trim(IMAGES, IMAGE_LIMIT)),
      );
  }
});
