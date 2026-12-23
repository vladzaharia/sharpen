import { describe, expect, it } from "vitest";
import {
  AGE_LIMIT_MS,
  complete,
  decide,
  hostApp,
  type OfflineApp,
  pageApp,
  type RequestFacts,
  retiredCaches,
  storable,
  surplus,
  tooOld,
  type WorkerConfig,
} from "../web/offline/files";

const origins: Record<OfflineApp, string> = {
  player: "https://stride.sharpen.here",
  gameday: "https://rally.sharpen.here",
  sharpening: "https://grind.sharpen.here",
  admin: "https://frontoffice.sharpen.here",
  rinks: "https://sharpen.here",
  docs: "https://docs.sharpen.here",
};
const config = (app: OfflineApp): WorkerConfig => ({
  app,
  version: "v",
  mediaVersion: "m",
  files: ["/assets/index-abc.js", "/fonts/inter-latin.woff2"],
  media: ["/rink-media/everett.jpg"],
  hashes: {},
  types: {},
  mark: "/assets/index-abc.js",
});
const answer = (
  app: OfflineApp,
  path: string,
  facts: Partial<RequestFacts> = {},
) =>
  decide(
    {
      url: new URL(path, origins[app]).href,
      method: "GET",
      mode: "cors",
      destination: "",
      range: false,
      ...facts,
    },
    config(app),
    origins[app],
  );
const open = (app: OfflineApp, path: string) =>
  answer(app, path, { mode: "navigate", destination: "document" });
const network = { kind: "network" };

describe("what the worker answers", () => {
  it.each<[OfflineApp, string, string]>([
    ["player", "/", "/"],
    ["player", "/profile", "/"],
    ["player", "/apps/player/schedule?week=2", "/"],
    ["gameday", "/", "/"],
    ["gameday", "/0123abcd-0123-4abc-8abc-0123456789ab", "/"],
    ["sharpening", "/apps/sharpening/queue", "/"],
    ["admin", "/", "/"],
    ["admin", "/settings/modules", "/"],
    ["admin", "/profile?id=42", "/"],
    ["rinks", "/", "/"],
    ["rinks", "/everett?from=a", "/everett"],
    ["docs", "/", "/"],
    ["docs", "/stride/tags", "/stride/tags"],
  ])("answers a %s page at %s", (app, path, key) => {
    expect(open(app, path)).toEqual({ kind: "page", key });
  });

  it.each([
    "/api",
    "/api/config",
    "/api/player/hone/stills?ids=a.0.s",
    "/API/config",
    "/auth/callback",
    "/go",
    "/signin",
    "/s/abc123",
    "/replay/clip",
    "/%61pi/config",
    "/%2Fapi/config",
    "/assets/%2e%2e%2fapi",
    "//api/config",
    "/fonts//inter-latin.woff2",
    "/\\api\\config",
    "/?frame_id=1",
    "/settings?frame_id=",
    "/assets/index-abc.js?frame_id=1",
    "https://cdn.discordapp.com/assets/index-abc.js",
    "https://rally.sharpen.here/assets/index-abc.js",
    "http://stride.sharpen.here/assets/index-abc.js",
  ])("leaves %s alone, as a file or a page", (path) => {
    for (const app of ["player", "admin", "docs"] as const) {
      expect(answer(app, path)).toEqual(network);
      expect(open(app, path)).toEqual(network);
    }
  });

  it("only reads", () => {
    for (const method of ["POST", "PUT", "DELETE", "HEAD", "OPTIONS"])
      expect(answer("player", "/assets/index-abc.js", { method })).toEqual(
        network,
      );
  });

  it("leaves parts of a film or file to the network", () => {
    expect(answer("player", "/assets/index-abc.js", { range: true })).toEqual(
      network,
    );
    expect(answer("player", "/films/game.mp4", { range: true })).toEqual(
      network,
    );
    expect(answer("player", "/films/game.mp4")).toEqual(network);
  });

  it("answers no framed page and no file opened as a page", () => {
    for (const destination of ["iframe", "frame", "embed", "object"])
      expect(answer("player", "/", { mode: "navigate", destination })).toEqual(
        network,
      );
    expect(open("player", "/assets/index-abc.js")).toEqual(network);
    expect(open("docs", "/img/stride.webp")).toEqual(network);
  });

  it("answers no page that belongs to another host", () => {
    expect(open("player", "/privacy")).toEqual(network);
    expect(open("player", "/settings")).toEqual(network);
    expect(open("rinks", "/rinks")).toEqual(network);
    expect(open("rinks", "/unknown")).toEqual(network);
    expect(open("rinks", "/docs")).toEqual(network);
  });

  it("answers built files, listed files and pictures", () => {
    expect(answer("player", "/assets/old-123.js")).toEqual({
      kind: "asset",
      path: "/assets/old-123.js",
    });
    expect(answer("player", "/fonts/inter-latin.woff2")).toEqual({
      kind: "file",
    });
    expect(answer("player", "/rink-media/everett.jpg")).toEqual({
      kind: "media",
    });
    expect(answer("docs", "/docs/img/stride.webp")).toEqual({ kind: "image" });
    expect(answer("player", "/docs/img/stride.webp")).toEqual(network);
    expect(answer("player", "/app-icons/auth/mark.svg")).toEqual(network);
    expect(answer("player", "/manifest.webmanifest")).toEqual(network);
  });
});

describe("which hosts have a worker", () => {
  it.each<[string, OfflineApp | null]>([
    ["https://stride.sharpen.here/", "player"],
    ["https://rally.sharpen.localhost/", "gameday"],
    ["https://grind.sharpen.here/", "sharpening"],
    ["https://frontoffice.sharpen.here/", "admin"],
    ["https://guides.sharpen.here/", "docs"],
    ["https://docs.sharpen.here/", null],
    ["https://rinks.sharpen.here/", "rinks"],
    ["https://rinks.sharpen.localhost/everett", "rinks"],
    ["https://sharpen.here/rinks", null],
    ["https://sharpen.here/", null],
    ["https://auth.sharpen.here/", null],
    ["https://go.sharpen.here/", null],
    ["https://apps.sharpen.here/", null],
    ["https://stride.sharpen.here/?frame_id=1", null],
    ["https://123.discordsays.com/", null],
    ["http://localhost:5173/", null],
    ["https://sharpen.example.workers.dev/rinks", null],
  ])("%s", (url, app) => {
    expect(pageApp(new URL(url))).toBe(app);
  });

  it("serves no worker to the auth host", () => {
    expect(hostApp("auth.sharpen.here")).toBeNull();
  });
});

describe("what is stored", () => {
  const response = (
    headers: Record<string, string>,
    over: Partial<{ status: number; redirected: boolean; type: string }> = {},
  ) => ({
    status: 200,
    redirected: false,
    type: "basic",
    headers: new Headers(headers),
    ...over,
  });
  const html = { "Content-Type": "text/html; charset=utf-8" };
  const script = { "Content-Type": "text/javascript" };

  it("never stores a page as a file or a file as a page", () => {
    expect(storable(response(html), "page")).toBe(true);
    expect(storable(response(script), "file")).toBe(true);
    expect(storable(response(html), "file")).toBe(false);
    expect(storable(response(script), "page")).toBe(false);
  });

  it.each([
    { status: 206 },
    { status: 304 },
    { status: 404 },
    { redirected: true },
    { type: "opaque" },
    { type: "opaqueredirect" },
  ])("refuses %o", (over) => {
    expect(storable(response(script, over), "file")).toBe(false);
  });

  it("refuses an answer that sets a cookie", () => {
    // A browser hides this header from a worker; the rule holds wherever it shows.
    const headers = { get: () => "text/javascript", has: () => true };
    expect(storable({ ...response(script), headers }, "file")).toBe(false);
  });

  const page = {
    app: "player" as const,
    files: ["/assets/index-abc.js", "/assets/index-abc.css"],
    mark: "/assets/index-abc.js",
  };

  it("saves a page only when every built file it names is listed", () => {
    expect(
      complete(
        '<script src="/assets/index-abc.js"></script><link href="/assets/index-abc.css">',
        page,
      ),
    ).toBe(true);
    expect(
      complete(
        '<script src="/assets/index-abc.js"></script><script src="/assets/index-new.js">',
        page,
      ),
    ).toBe(false);
  });

  it("saves a guide whatever built files it names", () => {
    const guide = { app: "docs" as const, files: [], mark: "data-sharpen-ui" };
    const picture = '<use href="/assets/sharpen-home-abc.svg#draw"/>';
    expect(complete(`<body data-sharpen-ui>${picture}`, guide)).toBe(true);
    expect(complete(picture, guide)).toBe(false);
  });

  it("saves a page only when it names the app's start file", () => {
    expect(complete("<p>Sign in to this network</p>", page)).toBe(false);
    expect(complete('<link href="/assets/index-abc.css">', page)).toBe(false);
  });
});

describe("limits", () => {
  const now = Date.parse("2026-06-01T00:00:00Z");
  const at = (url: string, age: number) => ({
    url,
    date: new Date(now - age).toUTCString(),
  });

  it("drops the old and then the earliest beyond the count", () => {
    expect(
      surplus(
        [
          at("a", AGE_LIMIT_MS + 1000),
          at("b", 3000),
          at("c", 2000),
          at("d", 1),
        ],
        2,
        now,
      ),
    ).toEqual(["a", "b"]);
  });

  it.each([
    ["has no date", null],
    ["has a date that cannot be read", "soon"],
    ["is dated ahead", new Date(now + 60 * 60 * 1000).toUTCString()],
    ["is past the limit", new Date(now - AGE_LIMIT_MS - 1000).toUTCString()],
  ])("is too old when it %s", (_, date) => {
    expect(tooOld(date, now)).toBe(true);
  });

  it("allows for clocks a little apart", () => {
    expect(tooOld(new Date(now + 60_000).toUTCString(), now)).toBe(false);
    expect(tooOld(new Date(now - 60_000).toUTCString(), now)).toBe(false);
  });

  it("keeps two earlier versions while a page is open and none after", () => {
    const names = ["1", "2", "3", "4"].map(
      (version) => `sharpen-offline:player:v:${version}`,
    );
    const others = [
      "sharpen-offline:player:pages",
      "sharpen-offline:rinks:v:1",
    ];
    expect(retiredCaches([...names, ...others], "player", "4", 1)).toEqual(
      names.slice(0, 1),
    );
    expect(retiredCaches([...names, ...others], "player", "4", 0)).toEqual(
      names.slice(0, 3),
    );
  });
});
