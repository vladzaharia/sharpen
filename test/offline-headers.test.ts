import {
  createExecutionContext,
  SELF,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { MINIMUM_BUILD, MINIMUM_BUILD_HEADER } from "../src/core/minimum-build";
import type { Env } from "../src/env";
import worker from "../src/index";

const get = (url: string) => SELF.fetch(url);

describe("offline worker files", () => {
  it.each([
    ["stride.", "player"],
    ["rally.", "gameday"],
    ["grind.", "sharpening"],
    ["frontoffice.", "admin"],
    ["guides.", "docs"],
    ["rinks.", "rinks"],
  ])("serves %ssharpen.here its own worker, revalidated", async (host, app) => {
    const response = await get(`https://${host}sharpen.here/sw-${app}.js`);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/javascript; charset=utf-8",
    );
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "default-src 'self'",
    );
    expect(response.headers.has("Service-Worker-Allowed")).toBe(false);
  });

  it.each([
    "https://auth.sharpen.here/sw-player.js",
    "https://go.sharpen.here/sw-player.js",
    "https://rally.sharpen.here/sw-player.js",
    "https://sharpen.here/sw-player.js",
    "https://example.com/sw-rinks.js",
    "https://123.discordsays.com/sw-player.js",
  ])("has none at %s", async (url) => {
    expect((await get(url)).status).toBe(404);
  });

  it.each([
    "https://docs.sharpen.here/sw-docs.js",
    "https://sharpen.here/sw-rinks.js",
  ])(
    "answers the old worker at %s with the one that removes it",
    async (url) => {
      const asked: string[] = [];
      const ctx = createExecutionContext();
      const response = await worker.fetch(
        new Request(url, { redirect: "manual" }),
        {
          ...env,
          ASSETS: {
            fetch: async (request: Request | URL) => {
              asked.push(new URL(new Request(request).url).pathname);
              return new Response("unregister", {
                headers: { "Content-Type": "text/javascript" },
              });
            },
          },
        } as unknown as Env,
        ctx,
      );
      await waitOnExecutionContext(ctx);
      expect(response.status).toBe(200);
      expect(asked).toEqual(["/sw-retire.js"]);
      expect(response.headers.get("Cache-Control")).toBe("no-cache");
      expect(response.headers.get("Content-Type")).toBe(
        "text/javascript; charset=utf-8",
      );
    },
  );

  it("keeps no-cache on no other answer", async () => {
    const ctx = createExecutionContext();
    const response = await worker.fetch(
      new Request("https://sharpen.here/robots.txt"),
      {
        ...env,
        ASSETS: {
          fetch: async () =>
            new Response("", { headers: { "Cache-Control": "no-cache" } }),
        },
      } as unknown as Env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("lets only the docs' hashed page start a worker", async () => {
    const policy = async (url: string) =>
      (await get(url)).headers.get("Content-Security-Policy");
    const docs = await policy("https://guides.sharpen.here/");
    expect(docs).toContain("script-src 'sha256-");
    expect(docs).toContain("worker-src 'self'");
    expect(await policy("https://sharpen.here/")).not.toContain("worker-src");
  });

  it("names the minimum build on API answers only", async () => {
    const api = await get("https://stride.sharpen.here/api/config");
    expect(api.headers.get(MINIMUM_BUILD_HEADER)).toBe(String(MINIMUM_BUILD));
    expect(api.headers.get("Cache-Control")).toBe("no-store");
    const page = await get("https://stride.sharpen.here/");
    expect(page.headers.has(MINIMUM_BUILD_HEADER)).toBe(false);
    expect(page.headers.get("Cache-Control")).toBe("no-store");
  });
});
