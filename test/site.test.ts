import {
  createExecutionContext,
  env,
  SELF,
  waitOnExecutionContext,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { signCookie } from "../src/auth";
import { installUrl } from "../src/channel-permissions";
import { APP_NAMES, appMarkPath } from "../src/core/app-names";
import type { Env } from "../src/env";
import worker from "../src/index";
import { sessionCookie, userId } from "./helpers";
import { outbound } from "./setup";

const origin = "https://sharpen.example";
const secret = "test-session-secret-at-least-32-characters";

describe("the marketing page at /", () => {
  it("is shown to a signed-out visitor with the install link and no third-party origin", async () => {
    const response = await SELF.fetch(`${origin}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/html");
    const html = await response.text();
    expect(html).toContain(
      "<title>Sharpen · Hockey team schedules, lineups and ice times</title>",
    );
    const install = installUrl("100000000000000001").replaceAll("&", "&amp;");
    expect(html.split(`href="${install}"`).length - 1).toBe(3);
    expect(html).not.toContain('href="#"');
    expect(html).not.toContain("{{");
    expect(html).toContain('href="/signin"');
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain("<h3>A teammate isn't on Discord?</h3>");
    expect(html).toContain("mailto:support@sharpen.here");
    const bench = html.match(
      /<figure [^>]*data-scene="bench"[\s\S]*?<\/figure>/,
    )?.[0];
    expect(bench).toContain('class="scene" data-scene="bench" data-once');
    expect(bench?.match(/class="s-bench-pl\b/g)).toHaveLength(12);
    expect(bench).toContain('id="sc-hero-count"');
    expect(html.match(/class="fig scene rinkside-art"/g)).toHaveLength(7);
    expect(html).toContain('class="quiet-reminder"');
    const external = [...html.matchAll(/\b(?:src|href)="(https?:\/\/[^"]+)"/g)]
      .map((match) => match[1] ?? "")
      .filter(
        (url) =>
          !url.startsWith("https://sharpen.here/") &&
          !url.startsWith("https://discord.com/oauth2/authorize?"),
      );
    expect(external).toEqual([]);
    expect(html).not.toContain("fonts.googleapis");
    expect(html).toContain("/fonts/jersey-93-latin.woff2");
    // The page's inline script runs by hash, so an injected script is blocked.
    const policy = response.headers.get("Content-Security-Policy") ?? "";
    expect(policy).not.toContain("nonce-");
    const scriptSrc = /script-src ([^;]+)/.exec(policy)?.[1] ?? "";
    const styleSrc = /style-src-elem ([^;]+)/.exec(policy)?.[1] ?? "";
    expect(scriptSrc).not.toContain("'self'");
    expect(
      scriptSrc.split(" ").filter((s) => !s.startsWith("'sha256-")),
    ).toEqual(["https://static.cloudflareinsights.com"]);
    expect(policy).toContain(
      "connect-src 'self' https://cloudflareinsights.com;",
    );
    expect(styleSrc).not.toContain("'self'");
    expect(policy).toContain("frame-src 'none'");
    const sha = async (body: string) => {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(body),
      );
      return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
    };
    for (const [tag, src] of [
      ["script", scriptSrc],
      ["style", styleSrc],
    ] as const) {
      const bodies = [
        ...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g")),
      ];
      expect(bodies.length).toBeGreaterThan(0);
      for (const [, body] of bodies)
        expect(src).toContain(await sha(body ?? ""));
    }
    expect(policy).toContain("frame-ancestors 'none'");
    expect(outbound).not.toHaveBeenCalled();
  });

  it("takes each opening mark to a public section and role guide", async () => {
    const base = "https://sharpen.here";
    const html = await (await SELF.fetch(base)).text();
    const nav = html.match(
      /<nav [^>]*aria-label="Explore the apps"[^>]*>([\s\S]*?)<\/nav>/,
    )?.[1];
    const guides = {
      player: "player/app",
      gameday: "captain/game-day",
      sharpening: "player/sharpeners",
      dashboard: "admin",
    } as const;
    for (const id of Object.keys(guides) as (keyof typeof guides)[]) {
      const name = APP_NAMES[id];
      const slug = name.toLowerCase().replaceAll(" ", "-");
      expect(nav).toContain(`href="#${slug}"><img src="${appMarkPath(id)}"`);
      const section = html.match(
        new RegExp(`<section [^>]*id="${slug}"[^>]*>[\\s\\S]*?</section>`),
      )?.[0];
      expect(section).toContain(`aria-labelledby="${slug}-h"`);
      expect(section).toContain(
        `<h2 id="${slug}-h"><img src="${appMarkPath(id)}"`,
      );
      expect(section).toContain(`>${name}</h2>`);
      expect(section?.match(/<dt>/g)).toHaveLength(3);
      expect(section).toContain(
        `href="https://docs.sharpen.here/${guides[id]}"`,
      );
    }
    const destinations = [...html.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)].map(
      ([, href]) => new URL(href ?? "", base).hostname,
    );
    expect([...new Set(destinations)].sort()).toEqual(
      [
        "",
        "auth.sharpen.here",
        "discord.com",
        "docs.sharpen.here",
        "sharpen.here",
      ].sort(),
    );
    for (const url of [
      "https://docs.sharpen.here/",
      "https://docs.sharpen.here/admin/ice-times",
      "https://docs.sharpen.here/player/team#duties",
      "https://docs.sharpen.here/start/apps#add-an-app-to-your-phone",
    ])
      expect(html).toContain(`href="${url}"`);
  });

  it.each([
    ["stack", "stack"],
    ["hone", "hone"],
    ["unknown", "hone"],
  ])(
    "serves the selected napkin for a direct %s link before scripts run",
    async (take, selected) => {
      const response = await SELF.fetch(`${origin}/motion/hone?take=${take}`);
      const html = await response.text();
      expect(
        [...html.matchAll(/name="napkin" value="([a-z]+)" checked/g)].map(
          (radio) => radio[1],
        ),
      ).toEqual([selected]);
    },
  );

  it.each([
    ["/motion", "Homepage motion review", 16],
    ["/motion/hone", "Unfold the draft", 8],
    ["/motion/current", "Who’s skating this week?", 8],
    ["/motion/rinkside", "Who’s skating this week?", 8],
    ["/motion/game-sheet", "Thursday’s game sheet", 8],
  ] as const)(
    "opens %s for signed-in reviewers with its own policy",
    async (path, title, scenes) => {
      const session = await signCookie(
        { id: userId, name: "Skater", csrf: "c", expires: Date.now() + 600000 },
        secret,
      );
      const response = await SELF.fetch(origin + path, {
        headers: { Cookie: sessionCookie(session) },
        redirect: "manual",
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
      const html = await response.text();
      expect(html).toContain(title);
      expect(html.match(/<figure [^>]*data-scene="/g)).toHaveLength(scenes);
      expect(html).not.toContain("{{");
      if (path === "/motion/current")
        expect(html.match(/class="fig scene rinkside-art"/g)).toHaveLength(7);
      if (path === "/motion/rinkside") expect(html).toContain("rinkside-art");
      const policy = response.headers.get("Content-Security-Policy");
      for (const [, , body] of html.matchAll(
        /<(script|style)>([\s\S]*?)<\/\1>/g,
      )) {
        const digest = await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(body),
        );
        expect(policy).toContain(
          `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`,
        );
      }
      expect(outbound).not.toHaveBeenCalled();
    },
  );

  it("shows the homepage and the launcher link to a signed-in person", async () => {
    const session = await signCookie(
      { id: userId, name: "Skater", csrf: "c", expires: Date.now() + 600000 },
      secret,
    );
    const response = await SELF.fetch(`${origin}/`, {
      redirect: "manual",
      headers: { Cookie: sessionCookie(session) },
    });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('href="/apps?from=app">My apps</a>');
    expect(html).toContain('id="rally"');
  });

  it("leaves the sign-in page and the Discord Activity path alone", async () => {
    const signin = await (await SELF.fetch(`${origin}/signin`)).text();
    expect(signin).toContain("Continue with Discord");
    expect(signin).not.toContain("hockey team");
    const framed = await SELF.fetch(`${origin}/?frame_id=1`);
    expect(framed.status).toBe(200);
    expect(await framed.text()).not.toContain("hockey team");
    expect(framed.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'self' https://discord.com",
    );
  });

  it("keeps the strict policy on every other route, whatever the request says", async () => {
    const strict =
      "script-src 'self' https://static.cloudflareinsights.com; style-src 'self'";
    for (const path of ["/signin", "/?guild=1", "/privacy", "/nowhere"]) {
      const response = await SELF.fetch(`${origin}${path}`, {
        headers: { "Content-Security-Policy": "default-src *" },
      });
      await response.arrayBuffer();
      const policy = response.headers.get("Content-Security-Policy") ?? "";
      expect(policy, path).toContain(strict);
      expect(policy, path).toContain(
        "connect-src 'self' https://cloudflareinsights.com;",
      );
      expect(policy, path).not.toMatch(/[*]|unsafe-inline|unsafe-eval/);
      expect(policy, path).not.toContain("nonce-");
    }
    const home = await SELF.fetch(`${origin}/`);
    await home.arrayBuffer();
    expect(home.headers.get("Content-Security-Policy")).toContain("sha256-");
  });

  it("replaces a policy a non-marketing response sets itself with the strict default", async () => {
    const session = await signCookie(
      { id: userId, name: "Operator", csrf: "c", expires: Date.now() + 600000 },
      secret,
    );
    const ctx = createExecutionContext();
    const page = await worker.fetch(
      new Request(`${origin}/platform`, {
        headers: { Cookie: sessionCookie(session) },
      }),
      {
        ...env,
        PLATFORM_OPERATORS: userId,
        ASSETS: {
          fetch: async () =>
            new Response("<html></html>", {
              headers: { "Content-Security-Policy": "default-src *" },
            }),
        },
      } as unknown as Env,
      ctx,
    );
    expect(page.status).toBe(200);
    await page.arrayBuffer();
    await waitOnExecutionContext(ctx);
    const policy = page.headers.get("Content-Security-Policy") ?? "";
    expect(policy).toContain(
      "script-src 'self' https://static.cloudflareinsights.com;",
    );
    expect(policy).not.toContain("default-src *");
  });
});
