import {
  createExecutionContext,
  env,
  SELF,
  waitOnExecutionContext,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { signCookie } from "../src/auth";
import { installUrl } from "../src/channel-permissions";
import { APP_NAMES, interfaceMarkPath } from "../src/core/app-names";
import type { Env } from "../src/env";
import { publicUrl } from "../src/hosts";
import worker from "../src/index";
import { CANONICAL_ORIGIN } from "../src/origin";
import { sessionCookie, userId } from "./helpers";
import { outbound } from "./setup";

const origin = "https://sharpen.example";
const secret = "test-session-secret-at-least-32-characters";

const downloads = {
  player: {
    TestFlight: "https://testflight.apple.com/join/kBH7vWuW",
    APK: "https://vladzaharia.github.io/sharpen/#stride",
    "F-Droid": "https://vladzaharia.github.io/sharpen/fdroid/repo/",
  },
  gameday: {
    TestFlight: "https://testflight.apple.com/join/5sNtjwdU",
    APK: "https://vladzaharia.github.io/sharpen/#rally",
    "F-Droid": "https://vladzaharia.github.io/sharpen/fdroid/repo/",
  },
};

describe("the marketing page at /", () => {
  it("offers signed-out visitors the install links without loading third-party content", async () => {
    const response = await SELF.fetch(`${origin}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/html");
    const html = await response.text();
    expect(html).toContain(
      "<title>Sharpen · Hockey team schedules, lineups and ice times</title>",
    );
    const share = publicUrl("/brand/sharpen-og.png", CANONICAL_ORIGIN);
    for (const key of ["og", "twitter"]) {
      expect(html).toContain(`"${key}:image" content="${share}"`);
      expect(html).toContain(`"${key}:image:alt" content="Sharpen asks`);
    }
    expect(html).toContain(
      `rel="canonical" href="${publicUrl("/", CANONICAL_ORIGIN)}"`,
    );
    const install = installUrl("100000000000000001").replaceAll("&", "&amp;");
    expect(html.split(`href="${install}"`).length - 1).toBe(3);
    expect(html).not.toContain('href="#"');
    expect(html).not.toContain("{{");
    expect(html).toContain('href="/signin"');
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain("<summary>Can a teammate play without Discord?");
    expect(html).toContain("mailto:support@sharpen.here");
    const bench = html.match(
      /<figure [^>]*data-scene="bench"[\s\S]*?<\/figure>/,
    )?.[0];
    expect(bench).toContain('data-scene="bench" data-once');
    expect(bench).toContain(
      'aria-label="The Ice Owls bench with 10 skaters and 1 goalie. Seat 27 is open."',
    );
    expect(bench?.match(/class="s-bench-pl\b/g)).toHaveLength(12);
    expect(bench).toMatch(/class="arena-digit"[^>]*>11<\/text>/);
    expect(html.match(/<figure class="ice-art" data-scene=/g)).toHaveLength(8);
    expect(html).toContain('href="/docs/admin/messages#quiet-hours"');
    expect(html).not.toContain('href="/motion');
    const external = [...html.matchAll(/\b(?:src|href)="(https?:\/\/[^"]+)"/g)]
      .map((match) => match[1] ?? "")
      .filter(
        (url) =>
          !url.startsWith("https://sharpen.here/") &&
          !url.startsWith("https://discord.com/oauth2/authorize?"),
      );
    expect(external).toEqual(
      Object.values(downloads).flatMap((links) => Object.values(links)),
    );
    expect(html).not.toContain("fonts.googleapis");
    for (const face of [
      "archivo-latin",
      "inter-latin",
      "sharpen-clock",
      "sharpen-clock-blade",
    ])
      expect(html).toContain(`/fonts/${face}.woff2`);
    // Only the two inline initializers and the exact same-origin bundle can run.
    const policy = response.headers.get("Content-Security-Policy") ?? "";
    expect(policy).not.toContain("nonce-");
    const scriptSrc = /script-src ([^;]+)/.exec(policy)?.[1] ?? "";
    const styleSrc = /style-src-elem ([^;]+)/.exec(policy)?.[1] ?? "";
    expect(scriptSrc).not.toContain("'self'");
    const bundle = html.match(
      /<script defer src="\/assets\/sharpen-home-[a-f0-9]+\.js" integrity="(sha384-[A-Za-z0-9+/=]+)"><\/script>/,
    )?.[1];
    expect(bundle).toBeDefined();
    expect(
      scriptSrc.split(" ").filter((source) => !source.startsWith("'sha256-")),
    ).toEqual([`'${bundle}'`, "https://static.cloudflareinsights.com"]);
    expect(scriptSrc.match(/'sha256-/g)).toHaveLength(2);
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
      const mark = interfaceMarkPath(id, "snow");
      expect(nav).toContain(
        `href="#${slug}" aria-label="${name}" aria-describedby="${slug}-role"><img src="${mark}"`,
      );
      const section = html.match(
        new RegExp(`<section [^>]*id="${slug}"[^>]*>[\\s\\S]*?</section>`),
      )?.[0];
      expect(section).toContain(`aria-labelledby="${slug}-h"`);
      expect(section).toContain(
        `<h2 id="${slug}-h" class="product-name"><img src="${mark}"`,
      );
      expect(section).toContain(`>${name}</h2>`);
      if (id === "player" || id === "gameday") {
        expect(section).toContain(`aria-label="${name} downloads"`);
        const links = section?.match(/<a [^>]*>[\s\S]*?<\/a>/g);
        for (const [label, platform] of [
          ["TestFlight", "ios"],
          ["APK", "android"],
          ["F-Droid", "fdroid"],
        ] as const) {
          const link = links?.find((a) =>
            a.includes(`href="${downloads[id][label]}"`),
          );
          expect(link).toContain(`aria-label="${label} for ${name}"`);
          expect(link).toContain(
            `aria-description="${platform === "ios" ? "iPhone and iPad" : "Android"}"`,
          );
          expect(link).toContain(`data-platform="${platform}"`);
          expect(link).toContain(`platform-mark--${platform}"`);
          expect(link).toMatch(/<svg [^>]*aria-hidden="true"/);
          expect(link?.replace(/<[^>]+>/g, "")).toBe(label);
        }
      }
      expect(section?.match(/<dt>/g)).toHaveLength(id === "dashboard" ? 4 : 3);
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
        "testflight.apple.com",
        "vladzaharia.github.io",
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
    ["/motion/current", "Who’s</span> <span>skating</span> <em>Thursday?", 8],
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
      expect(html).toContain("/fonts/archivo-latin.woff2");
      if (path !== "/motion/current")
        expect(html).toMatch(/--font-jersey:\s*Archivo,/);
      expect(html.match(/<figure [^>]*data-scene="/g)).toHaveLength(scenes);
      expect(html).not.toContain("{{");
      if (path === "/motion/current")
        expect(html.match(/<figure class="ice-art" data-scene=/g)).toHaveLength(
          8,
        );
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
