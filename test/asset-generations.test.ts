import { describe, expect, it } from "vitest";
import guard from "../public/asset-guard.js?raw";
import {
  carryPrevious,
  type Fetch,
  type Generations,
  liveGenerations,
  MANIFEST,
} from "../scripts/asset-generations.ts";

const origin = "https://live.test";

/** A stand-in for the live site holding one build: its files and its list. */
function site(build: Generations, bodies: Record<string, string>): Fetch {
  return async (url) => {
    const path = url.slice(origin.length + 1);
    if (path === MANIFEST) return Response.json(build);
    const name = path.replace(/^assets\//, "");
    const names = [...build.current, ...build.previous];
    return name in bodies && names.includes(name)
      ? new Response(bodies[name], { headers: { "Content-Type": "text/css" } })
      : new Response("<!doctype html>", {
          headers: { "Content-Type": "text/html" },
        });
  };
}

/** One deploy: what the next build ships, given the live site. */
async function deploy(current: string[], live: Fetch) {
  const { files, generations } = await carryPrevious(
    current,
    await liveGenerations(origin, live),
    origin,
    live,
  );
  return {
    generations,
    served: new Set([...current, ...files.keys()]),
    fetch: site(generations, {
      ...Object.fromEntries(
        [...files].map(([n, b]) => [n, new TextDecoder().decode(b)]),
      ),
      ...Object.fromEntries(current.map((n) => [n, `new ${n}`])),
    }),
  };
}

describe("hashed assets across deploys", () => {
  it("serves the previous build's names after a new build and drops older ones", async () => {
    const first = await deploy(
      ["a-1.css", "shared.js"],
      site({ current: [], previous: [] }, {}),
    );
    expect(first.served).toEqual(new Set(["a-1.css", "shared.js"]));

    const second = await deploy(["b-2.css", "shared.js"], first.fetch);
    expect(second.served).toEqual(new Set(["b-2.css", "shared.js", "a-1.css"]));
    expect(second.generations).toEqual({
      current: ["b-2.css", "shared.js"],
      previous: ["a-1.css"],
    });

    const third = await deploy(["c-3.css"], second.fetch);
    expect(third.served).toEqual(new Set(["c-3.css", "b-2.css", "shared.js"]));
    expect(third.served.has("a-1.css")).toBe(false);
  });

  it("carries the bytes of the previous file", async () => {
    const live = site(
      { current: ["a-1.css"], previous: [] },
      { "a-1.css": "body{}" },
    );
    const { files } = await carryPrevious(
      ["b-2.css"],
      await liveGenerations(origin, live),
      origin,
      live,
    );
    expect(new TextDecoder().decode(files.get("a-1.css"))).toBe("body{}");
  });

  it.each([
    ["a missing list", async () => new Response("no", { status: 404 })],
    ["an unreadable list", async () => new Response("{")],
    ["a failed fetch", async () => Promise.reject(new Error("offline"))],
  ] as [string, Fetch][])(
    "ships this build alone with %s",
    async (_name, live) => {
      const result = await deploy(["b-2.css"], live);
      expect(result.served).toEqual(new Set(["b-2.css"]));
      expect(result.generations.previous).toEqual([]);
    },
  );

  it("skips a file that cannot be fetched and keeps the rest", async () => {
    const live: Fetch = async (url) =>
      url.endsWith("gone.css")
        ? new Response("no", { status: 404 })
        : url.endsWith(MANIFEST)
          ? Response.json({
              current: ["gone.css", "kept.css", "../x"],
              previous: [],
            })
          : new Response("ok", { headers: { "Content-Type": "text/css" } });
    const { generations } = await carryPrevious(
      ["n.css"],
      await liveGenerations(origin, live),
      origin,
      live,
    );
    expect(generations.previous).toEqual(["kept.css"]);
  });

  it("stops at the file and size caps", async () => {
    const names = ["a", "b", "c", "d"].map((n) => `${n}.js`);
    const live = site(
      { current: names, previous: [] },
      Object.fromEntries(names.map((n) => [n, "12345"])),
    );
    const byCount = await carryPrevious(
      [],
      { current: names, previous: [] },
      origin,
      live,
      { files: 2, bytes: 1000 },
    );
    expect([...byCount.files.keys()]).toEqual(["a.js", "b.js"]);
    const bySize = await carryPrevious(
      [],
      { current: names, previous: [] },
      origin,
      live,
      { files: 10, bytes: 12 },
    );
    expect([...bySize.files.keys()]).toEqual(["a.js", "b.js"]);
  });
});

describe("asset guard", () => {
  function run(stored?: string) {
    const listeners: Record<string, (event: unknown) => void> = {};
    const store: Record<string, string> = stored
      ? { "asset-reload": stored }
      : {};
    let reloads = 0;
    new Function(
      "addEventListener",
      "sessionStorage",
      "location",
      "Date",
      guard,
    )(
      (type: string, listener: (event: unknown) => void) =>
        (listeners[type] = listener),
      {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => (store[k] = v),
      },
      { href: "https://sharpen.test/", reload: () => reloads++ },
      Date,
    );
    return { listeners, reloads: () => reloads };
  }
  const failed = (src: string) => ({ target: { src } });

  it("reloads once when a hashed file fails to load", () => {
    const page = run();
    page.listeners.error?.(failed("/assets/index-x.js"));
    page.listeners.error?.(failed("/assets/index-x.js"));
    expect(page.reloads()).toBe(1);
  });

  it("ignores other failures and recent reloads", () => {
    const page = run();
    page.listeners.error?.(failed("https://cdn.test/pic.png"));
    expect(page.reloads()).toBe(0);
    const again = run(String(Date.now()));
    again.listeners.error?.(failed("/assets/index-x.js"));
    expect(again.reloads()).toBe(0);
  });

  it("reloads when a chunk import fails", () => {
    const page = run();
    page.listeners["vite:preloadError"]?.({ preventDefault() {} });
    expect(page.reloads()).toBe(1);
  });
});
