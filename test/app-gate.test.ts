import { createExecutionContext, env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeClient } from "../src/core/native-client";
import { oldestBuild } from "../src/core/oldest-build";
import { classifyGameday, classifyTeamWrite } from "../web/apps/gameday/ops";
import { classify } from "../web/apps/player/answers";
import { ApiError } from "../web/client";
import type { Env } from "../src/env";
import { signedIn } from "./session";
import { outbound } from "./setup";

vi.mock("../src/core/oldest-build", () => ({ oldestBuild: vi.fn() }));

const OLDEST = 424242;
// The worker is loaded again so that it reads the oldest build from here.
let worker: typeof import("../src/index").default;
beforeAll(async () => {
  vi.resetModules();
  worker = (await import("../src/index")).default;
});
beforeEach(() => vi.mocked(oldestBuild).mockReset().mockResolvedValue(OLDEST));

const APPS = [
  { product: "Stride", host: "stride", path: "player" },
  { product: "Rally", host: "rally", path: "gameday" },
] as const;
const SYSTEMS = [
  { platform: "iOS", tail: "" },
  { platform: "Android", tail: " direct" },
] as const;
const agent = (
  product: string,
  { platform, tail }: { platform: string; tail: string },
  build?: string,
) =>
  `Mozilla/5.0${build === undefined ? "" : ` SharpenBuild/${build}`} SharpenAuth/2 SharpenNative/1 ${platform} ${product}${tail}`;
const OLD = agent("Stride", SYSTEMS[0], "424241");

const send = (url: string, ua: string, init: RequestInit = {}) =>
  worker.fetch(
    new Request(url, {
      ...init,
      redirect: "manual",
      headers: { "User-Agent": ua, ...(init.headers as object) },
    }),
    env as Env,
    createExecutionContext(),
  );
const gated = async (response: Response) =>
  response.status === 426 ||
  response.status === 303 ||
  (response.status === 503 &&
    (await response.clone().text()).includes("update-app"));

describe("the build an app states", () => {
  it("is read only in front of the app's name, without a leading zero", () => {
    expect(nativeClient(agent("Stride", SYSTEMS[0], "1042"))).toMatchObject({
      build: 1042,
      multipleMethods: true,
    });
    for (const ua of [
      agent("Stride", SYSTEMS[0]),
      agent("Stride", SYSTEMS[0], "0100"),
      agent("Stride", SYSTEMS[0], "0"),
      agent("Stride", SYSTEMS[0], "1234567890"),
      agent("Stride", SYSTEMS[0], "100.1"),
      agent("Stride", SYSTEMS[0], "-100"),
      `SharpenBuild/500 ${agent("Stride", SYSTEMS[0])}`,
    ])
      expect(nativeClient(ua)?.build, ua).toBeNull();
  });
});

for (const app of APPS)
  for (const system of SYSTEMS)
    describe(`${app.product} on ${system.platform}`, () => {
      const own = `https://${app.host}.sharpen.here/`;
      const old = agent(app.product, system, "424241");

      it("is stopped below the oldest build and without one", async () => {
        for (const build of [undefined, "424241", "0100", "x"]) {
          const ua = agent(app.product, system, build);
          expect((await send(own, ua)).status, ua).toBe(426);
        }
        for (const build of ["424242", "424243"]) {
          const ua = agent(app.product, system, build);
          expect(await gated(await send(own, ua)), ua).toBe(false);
        }
        expect(oldestBuild).toHaveBeenCalledWith(
          expect.anything(),
          app.product,
          system.platform,
        );
      });

      it("gets the Update page on its own address", async () => {
        const response = await send(own, old);
        expect(response.status).toBe(426);
        expect(response.headers.get("Content-Type")).toContain("text/html");
        expect(response.headers.get("Set-Cookie")).toBeNull();
        const page = await response.text();
        expect(page).toContain(`Update ${app.product}`);
        expect(page).not.toContain("424241");
      });

      it("is sent there from anywhere else, carrying nothing", async () => {
        for (const [url, method] of [
          ["https://auth.sharpen.here/signin?next=%2Fprofile", "GET"],
          ["https://auth.sharpen.here/signin", "POST"],
          ["https://auth.sharpen.here/auth/discord/callback?code=a", "GET"],
          ["https://auth.sharpen.here/auth/apple/callback", "POST"],
          ["https://auth.sharpen.here/auth/google/callback?code=a", "GET"],
          [`https://${app.path}.sharpen.here/?x=1`, "GET"],
          ["https://grind.sharpen.here/", "GET"],
          ["https://auth.sharpen.here/", "GET"],
        ] as const) {
          const response = await send(url, old, { method });
          // A form's answer to another host is a page that moves there at once.
          if (response.headers.has("Refresh")) {
            expect(method, url).toBe("POST");
            expect(response.headers.get("Refresh"), url).toBe(`0;url=${own}`);
          } else {
            expect(response.status, `${method} ${url}`).toBe(303);
            expect(response.headers.get("Location"), url).toBe(own);
          }
          expect(response.headers.get("Set-Cookie"), url).toBeNull();
        }
      });

      it("has its API refused, and queued writes kept", async () => {
        const read = await send(`${own}api/${app.path}/home`, old);
        expect(read.status).toBe(426);
        expect(await read.json()).toEqual({
          error: `Update ${app.product}`,
          code: "update-app",
        });
        for (const path of [
          "api/player/action",
          "api/gameday/action",
          "api/gameday/bench/action",
        ]) {
          const write = await send(`${own}${path}`, old, { method: "POST" });
          expect(write.status, path).toBe(503);
          expect(await write.json()).toMatchObject({ code: "update-app" });
        }
      });
    });

describe("the Update page", () => {
  it("leads to where each app is updated", async () => {
    for (const [product, host, system, href] of [
      ["Stride", "stride", "iOS", "testflight.apple.com/join/kBH7vWuW"],
      ["Rally", "rally", "iOS", "testflight.apple.com/join/5sNtjwdU"],
      ["Stride", "stride", "Android play", "id=here.sharpen.stride"],
      ["Rally", "rally", "Android play", "id=here.sharpen.rally"],
      ["Stride", "stride", "Android fdroid", "/fdroid/repo/"],
      ["Rally", "rally", "Android direct", "sharpen.here/native/updates"],
    ] as const) {
      const [platform = "", tail] = system.split(" ");
      const ua = agent(product, {
        platform,
        tail: tail ? ` ${tail}` : "",
      });
      const page = await (
        await send(`https://${host}.sharpen.here/`, ua)
      ).text();
      expect(page, `${product} ${system}`).toContain(href);
      expect(page).not.toContain("Sign out");
      expect(page).toContain('href="mailto:support@sharpen.here"');
    }
  });

  it("offers Sign out to a signed-in person, on the account page", async () => {
    const { cookie } = await signedIn({ id: "100000000000000097" });
    const response = await send("https://stride.sharpen.here/", OLD, {
      headers: { Cookie: cookie },
    });
    expect(await response.text()).toContain(
      '<a href="https://auth.sharpen.here/">',
    );
  });
});

describe("what stays open", () => {
  it("never checks a browser or Discord", async () => {
    for (const ua of ["Mozilla/5.0 Safari/605.1.15", "Discordbot/2.0", ""]) {
      const response = await send("https://stride.sharpen.here/", ua);
      expect(await gated(response), ua).toBe(false);
    }
    expect(oldestBuild).not.toHaveBeenCalled();
  });

  it("lets everyone in while nothing is set", async () => {
    vi.mocked(oldestBuild).mockResolvedValue(null);
    const response = await send("https://stride.sharpen.here/", OLD);
    expect(await gated(response)).toBe(false);
  });

  it("leaves sign-out, deletion and what a phone needs", async () => {
    for (const [url, method] of [
      ["https://auth.sharpen.here/api/session", "GET"],
      ["https://auth.sharpen.here/api/logout", "POST"],
      ["https://auth.sharpen.here/auth/logout", "POST"],
      ["https://auth.sharpen.here/signin?delete=account", "GET"],
      ["https://auth.sharpen.here/signin?delete=account", "POST"],
      ["https://auth.sharpen.here/signin?report=abuse", "GET"],
      ["https://auth.sharpen.here/signin?report=abuse", "POST"],
      ["https://stride.sharpen.here/health", "GET"],
      ["https://stride.sharpen.here/.well-known/assetlinks.json", "GET"],
      ["https://stride.sharpen.here/native/callback", "GET"],
      ["https://stride.sharpen.here/native/updates", "GET"],
      ["https://stride.sharpen.here/api/player/device", "POST"],
      ["https://rally.sharpen.here/api/gameday/device", "GET"],
      ["https://stride.sharpen.here/privacy", "GET"],
      ["https://stride.sharpen.here/terms", "GET"],
      ["https://guides.sharpen.here/", "GET"],
      ["https://stride.sharpen.here/access.css", "GET"],
    ] as const)
      expect(await gated(await send(url, OLD, { method })), url).toBe(false);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("opens nothing beside them", async () => {
    for (const [url, method] of [
      ["https://auth.sharpen.here/api/session", "POST"],
      ["https://stride.sharpen.here/api/session", "GET"],
      ["https://auth.sharpen.here/signin?delete=account&next=%2F", "GET"],
      ["https://auth.sharpen.here/signin?next=%2F&delete=account", "GET"],
      ["https://auth.sharpen.here/signin?report=abuse&next=%2F", "GET"],
    ] as const)
      expect(await gated(await send(url, OLD, { method })), url).toBe(true);
  });

  it("gives a stopped app no live connection", async () => {
    const response = await send(
      "https://rally.sharpen.here/api/gameday",
      agent("Rally", SYSTEMS[0], "424241"),
      { headers: { Upgrade: "websocket", Connection: "Upgrade" } },
    );
    expect(response.status).toBe(426);
    expect(response.webSocket).toBeFalsy();
  });

  it("opens the account page only to a signed-in person", async () => {
    const url = "https://auth.sharpen.here/";
    expect((await send(url, OLD)).status).toBe(303);
    const { cookie } = await signedIn(
      { id: "100000000000000099" },
      { origin: "https://auth.sharpen.here" },
    );
    const account = await send(url, OLD, { headers: { Cookie: cookie } });
    expect(account.status).toBe(200);
    const posted = await send(url, OLD, {
      method: "POST",
      headers: { Cookie: cookie },
    });
    expect(posted.headers.get("Refresh")).toBe(
      "0;url=https://stride.sharpen.here/",
    );
  });

  it("answers the same signed in or not, and clears nothing", async () => {
    const { cookie } = await signedIn({ id: "100000000000000098" });
    const response = await send("https://stride.sharpen.here/", OLD, {
      headers: { Cookie: cookie },
    });
    expect(response.status).toBe(426);
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(response.headers.get("Clear-Site-Data")).toBeNull();
  });

  it("keeps a single host to the app's own paths", async () => {
    const own = await send("https://sharpen.example/apps/player", OLD);
    expect(own.status).toBe(426);
    const away = await send("https://sharpen.example/signin", OLD);
    expect(away.status).toBe(303);
    expect(away.headers.get("Location")).toBe(
      "https://sharpen.example/apps/player",
    );
  });
});

// Every file that keeps writes to send later, with each address it names. Reads are marked.
const KEEPS: Record<string, { sends: string[]; reads?: string[] }> = {
  "player/answers.ts": { sends: ["/api/player/action"] },
  "gameday/game-queue.ts": {
    sends: ["/api/gameday/action", "/api/gameday/bench/action"],
  },
  "gameday/duties.tsx": {
    sends: ["/api/gameday/bench/action"],
    reads: ["/api/gameday/bench/duties", "/api/gameday/bench/reliability"],
  },
  "gameday/sub-queue.ts": { sends: ["/api/gameday/bench/subs"] },
  "gameday/team-ops.tsx": {
    sends: ["/api/gameday/bench/people", "/api/gameday/bench/league"],
  },
  "gameday/announcement-queue.ts": { sends: ["/api/gameday/bench/events"] },
  "gameday/events.tsx": { sends: ["/api/gameday/bench/events"] },
};
// Everything written by hand under web/; web/generated is left out by its first letter.
const sources = {
  ...import.meta.glob<string>("../web/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob<string>("../web/[!g]*/**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
};
/** The queue itself. */
const OWN = /\/apps\/queue(-store)?\.ts$|\.test\./;

describe("writes a page keeps for later", () => {
  it("are all listed here, so that a new queue gets its line", () => {
    const found = Object.entries(sources).filter(
      ([path, source]) =>
        !OWN.test(path) &&
        /\b(useOfflineQueue|indexedDbStore)(<[^()]*>)?\(/.test(source),
    );
    const files: string[] = found.map(([path]) =>
      path.replace("../web/apps/", ""),
    );
    // A new queue without a line here fails.
    expect(files.sort()).toEqual<string[]>(Object.keys(KEEPS).sort());
    for (const [path, source] of found) {
      const { sends, reads = [] } = KEEPS[path.replace("../web/apps/", "")]!;
      const named = new Set(source.match(/\/api\/[a-z/-]+[a-z]/g));
      expect([...named].sort(), path).toEqual(
        [...new Set([...sends, ...reads])].sort(),
      );
    }
  });

  it("are told to wait, never refused", async () => {
    for (const path of new Set(Object.values(KEEPS).flatMap((k) => k.sends))) {
      const app = path.includes("/player/") ? "Stride" : "Rally";
      const host = app.toLowerCase();
      const response = await send(
        `https://${host}.sharpen.here${path}`,
        agent(app, SYSTEMS[0], "424241"),
        { method: "POST", body: "{}" },
      );
      expect(response.status, path).toBe(503);
    }
  });

  it("are not given up by any queue", async () => {
    const response = await send(
      "https://rally.sharpen.here/api/gameday/bench/events",
      agent("Rally", SYSTEMS[0], "424241"),
      { method: "POST", body: "{}" },
    );
    const { error, code } = await response.json<{
      error: string;
      code: string;
    }>();
    const refusal = new ApiError(
      error,
      response.status,
      undefined,
      undefined,
      code,
    );
    for (const sort of [classify, classifyGameday, classifyTeamWrite])
      expect(sort(refusal), sort.name).not.toBe("drop");
  });
});
