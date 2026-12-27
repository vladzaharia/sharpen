import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import guard from "../public/asset-guard.js?raw";
import {
  carryPrevious,
  type Fetch,
  type Generations,
  liveGenerations,
  MANIFEST,
  MAX_FILES,
} from "../scripts/asset-generations.ts";
import { carryInto } from "../scripts/carry-assets.ts";
import { SCENES } from "../src/copy";
import { sceneMarkup } from "../src/scene-page";

const origin = "https://live.test";
const open = () => new AbortController().signal;
const limits = (
  over: Partial<{ files: number; bytes: number; signal: AbortSignal }> = {},
) => ({
  files: 400,
  bytes: 1000,
  signal: open(),
  ...over,
});
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

// Names shaped like Vite's: name, dash, eight characters, extension.
const A = "index-aaaaaaaa.css";
const B = "index-bbbbbbbb.css";
const C = "index-cccccccc.css";
const S = "react-ssssssss.js";

/** A stand-in for the live site holding one build: its files and its list. */
function site(build: Generations, bodies: Record<string, string>): Fetch {
  return async (url, init) => {
    expect(init.redirect).toBe("error");
    const path = url.slice(origin.length + 1);
    if (path === MANIFEST) return Response.json(build);
    const name = path.replace(/^assets\//, "");
    return name in bodies &&
      [...build.current, ...build.previous].includes(name)
      ? new Response(bodies[name], { headers: { "Content-Type": "text/css" } })
      : new Response("<!doctype html>", {
          headers: { "Content-Type": "text/html" },
        });
  };
}

/** One deploy: what the next build ships, given the live site. */
async function deploy(current: string[], live: Fetch) {
  const files = await carryPrevious(
    current,
    await liveGenerations(origin, live, open()),
    origin,
    live,
    limits(),
  );
  const generations = { current, previous: [...files.keys()] };
  return {
    generations,
    served: new Set([...current, ...files.keys()]),
    fetch: site(generations, {
      ...Object.fromEntries([...files].map(([n, b]) => [n, text(b)])),
      ...Object.fromEntries(current.map((n) => [n, `new ${n}`])),
    }),
  };
}

describe("hashed assets across deploys", () => {
  it("serves the previous build's names after a new build and drops older ones", async () => {
    const first = await deploy([A, S], site({ current: [], previous: [] }, {}));
    expect(first.served).toEqual(new Set([A, S]));

    const second = await deploy([B, S], first.fetch);
    expect(second.served).toEqual(new Set([B, S, A]));
    expect(second.generations).toEqual({ current: [B, S], previous: [A] });

    const third = await deploy([C], second.fetch);
    expect(third.served).toEqual(new Set([C, B, S]));
    expect(third.served.has(A)).toBe(false);
  });

  it.each([
    ["a missing list", async () => new Response("no", { status: 404 })],
    ["an unreadable list", async () => new Response("{")],
    ["a failed fetch", async () => Promise.reject(new Error("offline"))],
    [
      "a redirected list",
      async () =>
        Object.defineProperty(Response.json({ current: [A] }), "redirected", {
          value: true,
        }),
    ],
  ] as [string, Fetch][])(
    "ships this build alone with %s",
    async (_name, live) => {
      const result = await deploy([B], live);
      expect(result.served).toEqual(new Set([B]));
    },
  );

  it("skips a file that cannot be fetched and names that are not Vite's", async () => {
    const live: Fetch = async (url) =>
      url.endsWith("gone-gggggggg.css")
        ? new Response("no", { status: 404 })
        : url.endsWith(MANIFEST)
          ? Response.json({
              current: [
                "gone-gggggggg.css",
                A,
                "../x-xxxxxxxx.js",
                "plain.js",
                "sub/y-yyyyyyyy.js",
              ],
              previous: [],
            })
          : new Response("ok", { headers: { "Content-Type": "text/css" } });
    const files = await carryPrevious(
      [B],
      await liveGenerations(origin, live, open()),
      origin,
      live,
      limits(),
    );
    expect([...files.keys()]).toEqual([A]);
  });

  it("refuses a plain http origin", async () => {
    const live = site({ current: [A], previous: [] }, { [A]: "x" });
    const http = "http://live.test";
    expect(await liveGenerations(http, live, open())).toBeNull();
    expect(
      (
        await carryPrevious(
          [],
          { current: [A], previous: [] },
          http,
          live,
          limits(),
        )
      ).size,
    ).toBe(0);
  });

  it("refuses a redirected file", async () => {
    const live: Fetch = async () =>
      Object.defineProperty(new Response("x"), "redirected", { value: true });
    const files = await carryPrevious(
      [],
      { current: [A], previous: [] },
      origin,
      live,
      limits(),
    );
    expect(files.size).toBe(0);
  });

  it("counts every attempt toward the file cap", async () => {
    const names = [A, B, C, S];
    let attempts = 0;
    const live: Fetch = async () => {
      attempts++;
      return new Response("no", { status: 404 });
    };
    await carryPrevious(
      [],
      { current: names, previous: [] },
      origin,
      live,
      limits({ files: 2 }),
    );
    expect(attempts).toBe(2);
  });

  it("carries every file of a build many times today's size", async () => {
    const names = Array.from(
      { length: 2500 },
      (_, index) => `part-${String(index).padStart(8, "0")}.js`,
    );
    const live = await liveGenerations(
      origin,
      site(
        { current: names, previous: [] },
        Object.fromEntries(names.map((name) => [name, "1"])),
      ),
      AbortSignal.timeout(20000),
    );
    expect(live?.current).toHaveLength(names.length);
    expect(MAX_FILES).toBeGreaterThan(names.length);
  });

  it("stops at the byte cap while reading, and rejects a declared oversize", async () => {
    const live = site(
      { current: [A, B, C], previous: [] },
      { [A]: "12345", [B]: "12345", [C]: "12345" },
    );
    const files = await carryPrevious(
      [],
      { current: [A, B, C], previous: [] },
      origin,
      live,
      limits({ bytes: 12 }),
    );
    expect([...files.keys()]).toEqual([A, B]);

    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(10));
      },
    });
    const big: Fetch = async () =>
      new Response(endless, { headers: { "Content-Type": "text/css" } });
    const none = await carryPrevious(
      [],
      { current: [A], previous: [] },
      origin,
      big,
      limits({ bytes: 50 }),
    );
    expect(none.size).toBe(0);
    expect(pulled).toBeLessThan(20);

    const declared: Fetch = async () =>
      new Response("x", {
        headers: { "Content-Length": "9999", "Content-Type": "text/css" },
      });
    expect(
      (
        await carryPrevious(
          [],
          { current: [A], previous: [] },
          origin,
          declared,
          limits(),
        )
      ).size,
    ).toBe(0);
  });

  it("ends at the shared deadline when a response never finishes", async () => {
    const deadline = new AbortController();
    const stalled: Fetch = async () =>
      new Response(new ReadableStream({ start() {} }), {
        headers: { "Content-Type": "text/css" },
      });
    const pending = carryPrevious(
      [],
      { current: [A, B], previous: [] },
      origin,
      stalled,
      limits({ signal: deadline.signal }),
    );
    deadline.abort();
    expect((await pending).size).toBe(0);
  });
});

describe("carrying into a build directory", () => {
  async function build(names: Record<string, string>) {
    const directory = await mkdtemp(path.join(tmpdir(), "carry-"));
    await mkdir(path.join(directory, "assets"));
    for (const [name, body] of Object.entries(names))
      await writeFile(path.join(directory, "assets", name), body);
    return directory;
  }

  it("adds the previous files and never overwrites one of this build", async () => {
    const directory = await build({ [B]: "new b" });
    const live = site(
      { current: [A, B], previous: [] },
      { [A]: "old a", [B]: "old b" },
    );
    const result = await carryInto(directory, origin, live, open());
    expect(result).toEqual({ current: [B], previous: [A] });
    expect(await readFile(path.join(directory, "assets", B), "utf8")).toBe(
      "new b",
    );
    expect((await readdir(path.join(directory, "assets"))).sort()).toEqual([
      A,
      B,
    ]);
  });

  it("does not replace a file that already exists when it is written", async () => {
    const directory = await build({});
    const racing: Fetch = async (url, init) => {
      if (url.endsWith(`/${A}`))
        await writeFile(path.join(directory, "assets", A), "built");
      return site({ current: [A], previous: [] }, { [A]: "carried" })(
        url,
        init,
      );
    };
    const result = await carryInto(directory, origin, racing, open());
    expect(result.previous).toEqual([]);
    expect(await readFile(path.join(directory, "assets", A), "utf8")).toBe(
      "built",
    );
  });
});

describe("asset guard", () => {
  function run(
    stored?: string,
    {
      app = "player",
      theme = "team",
      cloth = null as string | null,
      training = null as string | null,
      refused = false,
      onLine = true,
      readyState = "loading",
    } = {},
  ) {
    const kept: Record<string, string> = {};
    const dataset: Record<string, string> = { app, theme };
    const listeners: Record<string, (event: unknown) => void> = {};
    const store: Record<string, string> = stored
      ? { "asset-reload": stored }
      : {};
    let reloads = 0;
    const timers: { run: () => void; ms: number }[] = [];
    const added: Record<string, string>[] = [];
    new Function(
      "addEventListener",
      "sessionStorage",
      "location",
      "Date",
      "document",
      "localStorage",
      "setTimeout",
      "navigator",
      guard,
    )(
      (type: string, listener: (event: unknown) => void) =>
        (listeners[type] = listener),
      {
        getItem: (k: string) => {
          if (refused) throw new Error("refused");
          return store[k] ?? null;
        },
        setItem: (k: string, v: string) => (store[k] = v),
      },
      {
        href: "https://sharpen.test/",
        origin: "https://sharpen.test",
        reload: () => reloads++,
      },
      { now: () => 1_000_000 },
      {
        readyState,
        createElement: () => ({}),
        head: {
          appendChild: (one: Record<string, string>) => added.push(one),
        },
        body: {},
        documentElement: {
          dataset,
          style: {
            setProperty: (name: string, value: string) => (kept[name] = value),
          },
        },
      },
      {
        getItem: (key: string) =>
          ({ "sharpen-cloth": cloth, "sharpen-training": training })[key] ??
          null,
      },
      (run: () => void, ms: number) => timers.push({ run, ms }),
      { onLine },
    );
    const scripts = () => added.map((one) => one.src ?? one.href);
    return {
      listeners,
      reloads: () => reloads,
      kept,
      dataset,
      timers,
      scripts,
      store,
    };
  }
  const failed = (tagName: string, src: string) => ({
    target: { tagName, src },
  });

  it("reloads once when a hashed script or stylesheet fails to load", () => {
    const page = run();
    page.listeners.error?.(failed("SCRIPT", "/assets/index-x.js"));
    page.listeners.error?.(failed("SCRIPT", "/assets/index-x.js"));
    expect(page.reloads()).toBe(1);
  });

  const chunk = failed("SCRIPT", "/assets/index-x.js");

  it("waits 4 and then 12 seconds under the update scene, then gives up", () => {
    for (const [had, ms] of [
      [1, 4000],
      [2, 12000],
    ]) {
      const page = run(`${had} 999000`);
      page.listeners.error?.(chunk);
      page.listeners.error?.(chunk);
      expect(page.reloads()).toBe(0);
      expect(page.scripts()).toEqual([
        "/scenes.css",
        "/scenes.js",
        "/asset-scenes.js",
      ]);
      expect(page.timers.map((timer) => timer.ms)).toEqual([ms]);
      page.timers[0]?.run();
      expect(page.reloads()).toBe(1);
    }
    const last = run("3 999000");
    last.listeners.error?.(chunk);
    expect([last.reloads(), last.timers.length]).toEqual([0, 0]);
    expect(last.scripts()).toHaveLength(3);
    expect(last.store["asset-reload"]).toBe("3 999000");
  });

  it("asks for nothing without a signal, and begins once it is back", () => {
    const page = run(undefined, { onLine: false });
    page.listeners.error?.(chunk);
    expect([page.reloads(), page.scripts()]).toEqual([0, []]);
    expect(page.store["asset-reload"]).toBeUndefined();
    page.listeners.online?.({});
    expect(page.reloads()).toBe(1);

    // A page that stands says itself that it is out, so its import has to fail.
    const standing = run(undefined, { onLine: false, readyState: "complete" });
    const lost = { prevented: false, preventDefault: () => {} };
    lost.preventDefault = () => (lost.prevented = true);
    standing.listeners["vite:preloadError"]?.(lost);
    expect(lost.prevented).toBe(false);
    expect(standing.reloads()).toBe(0);
    expect(standing.listeners.online).toBeUndefined();
  });

  it("forgets the count after two minutes", () => {
    const page = run("3 1000");
    page.listeners.error?.(chunk);
    expect(page.reloads()).toBe(1);
    expect(page.store["asset-reload"]).toBe("1 1000000");
  });

  it("waits for a press where nothing can be counted or typing would be lost", () => {
    const refused = run(undefined, { refused: true });
    refused.listeners.error?.(chunk);
    const typing = run();
    typing.listeners.input?.({ target: { isConnected: true, value: "Ana" } });
    typing.listeners.error?.(chunk);
    for (const page of [refused, typing]) {
      expect([page.reloads(), page.timers.length]).toEqual([0, 0]);
      expect(page.scripts()).toHaveLength(3);
    }
  });

  it("keeps the two scenes it raises equal to the shared ones", async () => {
    const stills = Object.fromEntries(
      (["update", "broke"] as const).map((scene) => [
        scene,
        sceneMarkup({
          scene,
          words: SCENES[scene],
          acts: `<button type="button" class="er__btn" data-reload>${scene === "update" ? SCENES.update.action : SCENES.broke.action}</button>`,
        }),
      ]),
    );
    await expect(
      `// Written by "vitest -u" on test/asset-generations.test.ts; asset-guard.js raises these.\nglobalThis.GuardScenes = ${JSON.stringify(stills)};\n`,
    ).toMatchFileSnapshot("../public/asset-scenes.js");
  });

  it("hangs up the kept sweater of My apps, and takes nothing but colors", () => {
    const colors = {
      cloth: "#07463a",
      yoke: "#052a24",
      pipe: "#ffd970",
      "plate-ink": "#fff",
    };
    const cloth = JSON.stringify({ theme: "team", ...colors });
    expect(run(undefined, { app: "launcher", cloth }).kept).toEqual({
      "--kept-cloth": "#07463a",
      "--kept-yoke": "#052a24",
      "--kept-pipe": "#ffd970",
      "--kept-plate-ink": "#fff",
    });
    // Another app, another theme, and a visit that kept nothing.
    expect(run(undefined, { cloth }).kept).toEqual({});
    expect(
      run(undefined, { app: "launcher", theme: "lime", cloth }).kept,
    ).toEqual({});
    expect(run(undefined, { app: "launcher" }).kept).toEqual({});
    expect(run(undefined, { app: "launcher", cloth: "{" }).kept).toEqual({});
    const odd = JSON.stringify({
      ...colors,
      theme: "team",
      cloth: "url(https://a.test)",
      yoke: "#fff;}",
    });
    expect(run(undefined, { app: "launcher", cloth: odd }).kept).toEqual({
      "--kept-pipe": "#ffd970",
      "--kept-plate-ink": "#fff",
    });
  });

  it.each([
    ["player", "plus", "plus"],
    ["gameday", "training", "training"],
    ["player", null, undefined],
    ["player", "<b>plus</b>", undefined],
    ["dashboard", "plus", undefined],
  ])("tells %s of the training place kept as %s", (app, training, told) => {
    expect(run(undefined, { app, training }).dataset.training).toBe(told);
  });

  it("ignores images, other origins and other paths", () => {
    const page = run();
    page.listeners.error?.(failed("IMG", "/assets/pic.png"));
    page.listeners.error?.(failed("SCRIPT", "https://cdn.test/assets/x.js"));
    page.listeners.error?.(failed("SCRIPT", "/other/x.js"));
    expect(page.reloads()).toBe(0);
  });

  it("does not reload after the third try", () => {
    const page = run("3 999000");
    page.listeners.error?.(failed("LINK", "/assets/index-x.css"));
    expect(page.reloads()).toBe(0);
  });

  it("prevents the default of a failed import only when it reloads", () => {
    let prevented = 0;
    const event = { preventDefault: () => prevented++ };
    const page = run();
    page.listeners["vite:preloadError"]?.(event);
    expect([page.reloads(), prevented]).toEqual([1, 1]);
    const limited = run("3 999000");
    limited.listeners["vite:preloadError"]?.(event);
    expect([limited.reloads(), prevented]).toEqual([0, 1]);
  });
});
