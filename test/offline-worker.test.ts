import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTENT_POLICY, hashedPolicy } from "../src/core/content-policy";
import { sha256Hex } from "../src/sha256";

const ORIGIN = "https://stride.sharpen.here";
const PREFIX = "sharpen-offline:player:";
const version = (name: string) => `${PREFIX}v:${name}`;

const FILES: Record<string, string> = {
  "/assets/app-1.js": "app",
  "/assets/page-2.js": "page",
  "/fonts/inter.woff2": "font",
};
const SHELL =
  '<!doctype html><script src="/assets/app-1.js"></script><span class="pending__name" data-run="4"></span>';

/** Caches that list their names in the order they were made, as a browser's do. */
function cacheStorage() {
  const all = new Map<string, Map<string, Response>>();
  const path = (key: string | Request) =>
    new URL(typeof key === "string" ? key : key.url, ORIGIN).pathname;
  const open = async (name: string) => {
    const entries = all.get(name) ?? new Map<string, Response>();
    all.set(name, entries);
    return {
      match: async (key: string | Request) => entries.get(path(key))?.clone(),
      put: async (key: string | Request, response: Response) =>
        void entries.set(path(key), response),
      delete: async (key: string | Request) => entries.delete(path(key)),
      keys: async () => [...entries.keys()].map((key) => ({ url: key })),
    };
  };
  return {
    all,
    open,
    keys: async () => [...all.keys()],
    has: async (name: string) => all.has(name),
    delete: async (name: string) => all.delete(name),
    match: async (
      key: string | Request,
      { cacheName }: { cacheName: string },
    ) => all.get(cacheName)?.get(path(key))?.clone(),
  };
}

let store: ReturnType<typeof cacheStorage>;
let asked: string[];
let failing: Set<string>;

/** One version's worker, started on the shared caches. */
async function start(
  name: string,
  windows = 0,
  extra: object = {},
  origin = ORIGIN,
  waiting: object | null = null,
) {
  const listeners = new Map<string, (event: unknown) => void>();
  const registration: {
    scope: string;
    installing?: object | null;
    waiting?: object | null;
  } = { scope: `${ORIGIN}/`, waiting };
  const skipWaiting = vi.fn(async () => {});
  const hashes = Object.fromEntries(
    Object.entries(FILES).map(([path, body]) => [
      path,
      sha256Hex(new TextEncoder().encode(body)),
    ]),
  );
  vi.stubGlobal("self", {
    location: new URL(origin),
    registration,
    clients: {
      claim: async () => {},
      matchAll: async () => Array(windows).fill({}),
    },
    skipWaiting,
    addEventListener: (type: string, on: (event: unknown) => void) =>
      listeners.set(type, on),
  });
  vi.stubGlobal("__OFFLINE__", {
    app: "player",
    version: name,
    files: Object.keys(FILES),
    media: [],
    mediaVersion: name,
    hashes,
    types: Object.fromEntries(
      Object.keys(FILES).map((path) => [path, "text/javascript"]),
    ),
    mark: "/assets/app-1.js",
    ...extra,
  });
  vi.resetModules();
  await import("../web/offline/worker");
  const run = async (type: string, data?: unknown) => {
    let work: Promise<unknown> = Promise.resolve();
    listeners.get(type)?.({
      data,
      waitUntil: (promise: Promise<unknown>) => {
        work = promise;
      },
    });
    await work;
  };
  const get = async (path: string, mode = "no-cors") => {
    let answer: Promise<Response> | undefined;
    let work: Promise<unknown> = Promise.resolve();
    listeners.get("fetch")?.({
      request: {
        url: `${origin}${path}`,
        method: "GET",
        mode,
        destination: mode === "navigate" ? "document" : "script",
        headers: new Headers(),
      },
      respondWith: (response: Promise<Response>) => {
        answer = response;
      },
      waitUntil: (promise: Promise<unknown>) => {
        work = promise;
      },
    });
    const response = await answer;
    await work;
    return response;
  };
  return { run, get, registration, skipWaiting };
}

beforeEach(() => {
  store = cacheStorage();
  asked = [];
  failing = new Set();
  vi.stubGlobal("caches", store);
  vi.stubGlobal("fetch", async (input: string | Request) => {
    const path = new URL(typeof input === "string" ? input : input.url, ORIGIN)
      .pathname;
    asked.push(path);
    if (failing.has(path)) throw new TypeError("Failed to fetch");
    const page = path === "/";
    return new Response(page ? SHELL : FILES[path], {
      headers: { "Content-Type": page ? "text/html" : "text/plain" },
    });
  });
});
afterEach(() => vi.unstubAllGlobals());

const versions = () =>
  [...store.all.keys()].filter((name) => name.startsWith(`${PREFIX}v:`));

describe("the frame of a saved page", () => {
  it("is given out with the name of the place it waits for", async () => {
    const current = await start("1");
    await current.run("install");
    failing.add("/apps/player/schedule");
    const page = await current.get("/apps/player/schedule", "navigate");
    expect(await page?.text()).toMatch(
      /<span class="pending__name" data-run="\d">Calendar<\/span>/,
    );
  });
});

describe("tidying", () => {
  it("leaves a version that came after the worker's own", async () => {
    const old = await start("1");
    await old.run("install");
    await (await start("2")).run("install");
    await (await start("1")).run("activate");
    expect(versions()).toEqual([version("1"), version("2")]);
  });

  it("leaves the pictures of a later version", async () => {
    const old = await start("1");
    await old.run("install");
    await old.run("message", "media");
    await store.open(`${PREFIX}media:2`);
    await old.run("message", "media");
    expect(store.all.has(`${PREFIX}media:2`)).toBe(true);
  });

  it("deletes nothing while another version installs", async () => {
    await (await start("1")).run("install");
    const current = await start("2");
    await current.run("install");
    current.registration.installing = {};
    await current.run("activate");
    expect(versions()).toEqual([version("1"), version("2")]);
    current.registration.installing = null;
    await current.run("activate");
    expect(versions()).toEqual([version("2")]);
  });
});

describe("a new version that waits", () => {
  afterEach(() => vi.useRealTimers());

  it("is told to go on by a worker started after it, once the pages are quiet", async () => {
    vi.useFakeTimers();
    const postMessage = vi.fn();
    const old = await start("1", 0, {}, ORIGIN, { postMessage });
    await old.get("/assets/app-1.js");
    vi.advanceTimersByTime(900);
    await old.get("/assets/app-1.js");
    vi.advanceTimersByTime(900);
    expect(postMessage).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(postMessage.mock.calls).toEqual([["activate"]]);
  });

  it("is left to the browser by a worker that ran before it", async () => {
    vi.useFakeTimers();
    const postMessage = vi.fn();
    const old = await start("1");
    old.registration.waiting = { postMessage };
    await old.get("/assets/app-1.js");
    vi.runAllTimers();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("asks to take over when it is told", async () => {
    const next = await start("2");
    await next.run("message", "activate");
    expect(next.skipWaiting).toHaveBeenCalledOnce();
  });
});

describe("an install", () => {
  it("never has more than six files in flight", async () => {
    const paths = Array.from({ length: 20 }, (_, at) => `/assets/f-${at}.js`);
    const body = (path: string) => (path === "/" ? SHELL : path);
    let open = 0;
    let most = 0;
    vi.stubGlobal("fetch", async (input: string | Request) => {
      const { pathname } = new URL(
        typeof input === "string" ? input : input.url,
        ORIGIN,
      );
      most = Math.max(most, ++open);
      console.log("IN", pathname, open);
      // Long enough for every other download that may start to have started.
      for (let turn = 0; turn < 100; turn++) await null;
      open--;
      console.log("OUT", pathname);
      return new Response(body(pathname), {
        headers: {
          "Content-Type": pathname === "/" ? "text/html" : "text/javascript",
          "Content-Security-Policy": CONTENT_POLICY,
        },
      });
    });
    const worker = await start("1", 0, {
      files: paths,
      hashes: Object.fromEntries(
        [...paths, "/assets/app-1.js"].map((path) => [
          path,
          sha256Hex(new TextEncoder().encode(path)),
        ]),
      ),
      types: Object.fromEntries(paths.map((path) => [path, "text/javascript"])),
      mark: paths[0],
    });
    await worker.run("install").catch(() => {});
    expect(most).toBe(6);
  });
});

describe("an install that fails", () => {
  it("keeps what was compared and goes on from there", async () => {
    failing.add("/assets/page-2.js");
    await expect((await start("1")).run("install")).rejects.toThrow();
    expect([...(store.all.get(version("1"))?.keys() ?? [])].sort()).toEqual([
      "/assets/app-1.js",
      "/fonts/inter.woff2",
    ]);
    failing.clear();
    asked = [];
    await (await start("1")).run("install");
    expect(asked.sort()).toEqual(["/", "/assets/page-2.js"]);
  });

  it("is made up by a page that asks for the files alone", async () => {
    const current = await start("1");
    await current.run("install");
    store.all.get(version("1"))?.delete("/fonts/inter.woff2");
    await current.run("message", "files");
    expect(store.all.get(version("1"))?.has("/fonts/inter.woff2")).toBe(true);
    expect(store.all.has(`${PREFIX}media:1`)).toBe(false);
  });

  it("asks again for a kept file that is no longer this build's", async () => {
    await (await start("1")).run("install");
    store.all
      .get(version("1"))
      ?.set("/fonts/inter.woff2", new Response("other"));
    asked = [];
    await (await start("1")).run("install");
    expect(asked.sort()).toEqual(["/", "/fonts/inter.woff2"]);
  });

  it("leaves the versions that are whole for the pages that run them", async () => {
    await (await start("1")).run("install");
    await (await start("2")).run("install");
    failing.add("/");
    await expect((await start("half")).run("install")).rejects.toThrow();
    failing.clear();
    await (await start("3")).run("install");
    await (await start("3", 1)).run("activate");
    // Two whole ones before the new one; the unfinished one does not count.
    expect(versions()).toEqual([version("1"), version("2"), version("3")]);
  });
});

describe("a built file the version does not list", () => {
  it.each(["current", "0"])(
    "is never answered from the cache of version %s",
    async (name) => {
      const current = await start("current");
      await current.run("install");
      const path = "/assets/other-3.js";
      await (await store.open(version(name))).put(path, new Response("saved"));
      asked = [];
      failing.add(path);
      await expect(current.get(path)).rejects.toThrow("Failed to fetch");
      expect(asked).toEqual([path]);
    },
  );

  it("is not written to a cache", async () => {
    const current = await start("1");
    await current.run("install");
    await current.get("/assets/other-3.js");
    expect(store.all.get(version("1"))?.has("/assets/other-3.js")).toBe(false);
  });
});

describe("a saved page", () => {
  const planted = () =>
    new Response("<script>planted()</script>", {
      status: 203,
      headers: {
        "Content-Type": "text/html",
        "Content-Security-Policy": "default-src *",
        Refresh: "0;url=/elsewhere",
        Date: new Date().toUTCString(),
      },
    });

  it("goes out with the server's policy, not with what was saved", async () => {
    const current = await start("1");
    await current.run("install");
    await (await store.open(version("1"))).put("/", planted());
    failing.add("/");
    const page = await current.get("/", "navigate");
    expect(page?.status).toBe(200);
    expect(page?.headers.get("Content-Security-Policy")).toBe(CONTENT_POLICY);
    expect(page?.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(page?.headers.has("Refresh")).toBe(false);
  });

  it("of a guide goes out with that guide's hashes, or not at all", async () => {
    const hashes = {
      script: "'sha256-a'",
      style: "'sha256-b'",
      sheet: "/assets/sharpen-ui-1.css",
    };
    const docs = await start(
      "1",
      0,
      { app: "docs", mark: "<script", pages: { "/docs/player": hashes } },
      "https://guides.sharpen.here",
    );
    const pages = await store.open("sharpen-offline:docs:pages");
    await pages.put("/player", planted());
    await pages.put("/unknown", planted());
    failing.add("/player");
    failing.add("/unknown");
    const page = await docs.get("/player", "navigate");
    expect(page?.headers.get("Content-Security-Policy")).toBe(
      hashedPolicy(
        hashes,
        "https://guides.sharpen.here",
        "; worker-src 'self'",
      ),
    );
    expect(page?.headers.get("Content-Security-Policy")).toContain(
      "style-src-elem 'sha256-b' https://guides.sharpen.here/assets/sharpen-ui-1.css;",
    );
    await expect(docs.get("/unknown", "navigate")).rejects.toThrow();
  });
});

describe("a listed file", () => {
  it("goes out as the build has it, not as it was saved", async () => {
    const current = await start("1");
    await current.run("install");
    await (await store.open(version("1"))).put(
      "/assets/page-2.js",
      new Response("page", {
        status: 404,
        headers: { "Content-Type": "text/plain", "Content-Encoding": "gzip" },
      }),
    );
    const file = await current.get("/assets/page-2.js");
    expect(file?.status).toBe(200);
    expect(file?.headers.get("Content-Type")).toBe("text/javascript");
    expect(file?.headers.has("Content-Encoding")).toBe(false);
    expect(await file?.text()).toBe("page");
  });
});
