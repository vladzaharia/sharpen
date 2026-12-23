import {
  createExecutionContext,
  env,
  SELF,
  waitOnExecutionContext,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { installUrl } from "../src/channel-permissions";
import { APP_NAMES } from "../src/core/app-names";
import type { Env } from "../src/env";
import { publicUrl } from "../src/hosts";
import worker from "../src/index";
import { CANONICAL_ORIGIN } from "../src/origin";
import { userId } from "./helpers";
import { signedIn } from "./session";
import { outbound } from "./setup";

const origin = "https://sharpen.example";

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
    expect(html.split(`href="${install}"`).length - 1).toBe(5);
    expect(html).not.toContain('href="#"');
    expect(html).not.toContain("{{");
    expect(html).toContain('href="/signin"');
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain("<summary>Can a teammate play without Discord?");
    expect(html).toContain("mailto:support@sharpen.here");
    // Every picture has words.
    const images = html.match(/<img\b[^>]*>/g) ?? [];
    expect(images.length).toBeGreaterThan(0);
    for (const img of images) expect(img).toMatch(/ alt="[^"]+"/);
    for (const [tag] of html.matchAll(/<[a-z-]+\b[^>]* role="img"[^>]*>/g))
      expect(tag).toMatch(/ aria-label="[^"]+"/);
    expect(html).toContain(
      'role="img" aria-label="The Ice Owls’ sweaters on their hooks. Number 27 is missing."',
    );
    expect(html.match(/class="h-hook[ "]/g)).toHaveLength(12);
    // Each scene stands as a still, with its own row to play it.
    expect(
      [...html.matchAll(/ data-scene="([a-z]+)"/g)].map(([, name]) => name),
    ).toEqual([
      ...["bench", "week", "phone", "bin", "locker", "board"],
      ...["net", "faceoff", "zam", "sharpener", "setup", "rink"],
    ]);
    expect(
      html.match(/class="moves" role="group" aria-label="[^"]+"/g),
    ).toHaveLength(12);
    expect(html).toContain('<span class="vh">10</span>');
    expect(html).toContain("<span>of 12 skaters</span>");
    // Old addresses still have somewhere to land.
    for (const id of [
      ...["top", "apps", "bench", "mobile-apps", "skater", "skater-h"],
      ...["hone", "net", "sharpening", "web"],
    ])
      expect(html.split(` id="${id}"`), id).toHaveLength(2);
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
    // Only the inline initializer and the exact same-origin bundle can run.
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
    expect(scriptSrc.match(/'sha256-/g)).toHaveLength(1);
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
      /<nav [^>]*aria-label="The apps"[^>]*>([\s\S]*?)<\/nav>/,
    )?.[1];
    const apps = {
      player: ["player/app", "Players"],
      gameday: ["captain", "Captains and Alternates"],
      sharpening: ["player/sharpeners", "Sharpeners"],
      dashboard: ["admin", "Managers"],
    } as const;
    for (const id of Object.keys(apps) as (keyof typeof apps)[]) {
      const name = APP_NAMES[id];
      const slug = name.toLowerCase().replaceAll(" ", "-");
      const [guide, role] = apps[id];
      const opening = nav?.match(
        new RegExp(`<a href="#${slug}"[^>]*>[\\s\\S]*?</a>`),
      )?.[0];
      expect(opening).toContain(`<use href="#mark-${slug}"/>`);
      expect(opening).toContain(`<b>${name}</b><em>${role}</em>`);
      const section = html.match(
        new RegExp(`<section [^>]*id="${slug}"[^>]*>[\\s\\S]*?</section>`),
      )?.[0];
      const heading = section?.match(/ aria-labelledby="([^"]+)"/)?.[1];
      expect(section).toMatch(
        new RegExp(`<h2 [^>]*id="${heading}"[^>]*><span>${name}</span></h2>`),
      );
      if (id === "player" || id === "gameday") {
        expect(section).toContain(`data-gets="${name}"`);
        const links = section?.match(/<a [^>]*>[\s\S]*?<\/a>/g);
        for (const [label, platform] of [
          ["TestFlight", "ios"],
          ["APK", "android"],
          ["F-Droid", "fdroid"],
        ] as const) {
          const link = links?.find((a) =>
            a.includes(`href="${downloads[id][label]}"`),
          );
          expect(link).toContain(`aria-label="${name} on ${label}"`);
          expect(link).toContain(`data-out="${label}"`);
          expect(link).toContain(`platform-mark--${platform}"`);
          expect(link).toMatch(/<svg [^>]*aria-hidden="true"/);
          expect(link?.replace(/<[^>]+>/g, "")).toBe(label);
        }
      }
      expect(section?.match(/<div><h3>/g)).toHaveLength(
        id === "dashboard" ? 4 : 3,
      );
      expect(section).toContain(`href="https://guides.sharpen.here/${guide}"`);
    }
    const lineup = html.match(
      /<section [^>]*id="lineup"[^>]*>[\s\S]*?<\/section>/,
    )?.[0];
    expect(lineup).toContain('id="hone"');
    expect(lineup).toContain(
      'href="https://guides.sharpen.here/captain/game-day">Hone can suggest a lineup</a>',
    );
    expect(html).not.toMatch(/Hone\s*(\+|Plus)|hone-plus/i);
    const destinations = [...html.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)].map(
      ([, href]) => new URL(href ?? "", base).hostname,
    );
    expect([...new Set(destinations)].sort()).toEqual(
      [
        "",
        "auth.sharpen.here",
        "discord.com",
        "guides.sharpen.here",
        "rinks.sharpen.here",
        "sharpen.here",
        "testflight.apple.com",
        "vladzaharia.github.io",
      ].sort(),
    );
    for (const url of [
      "https://guides.sharpen.here/",
      "https://guides.sharpen.here/admin/ice-times",
      "https://guides.sharpen.here/player/team#duties",
      "https://guides.sharpen.here/start/apps",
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
    ["/motion/current", "<span>Who’s skating</span><span>Thursday?</span>", 12],
    ["/motion/rinkside", "Who’s skating this week?", 8],
    ["/motion/game-sheet", "Thursday’s game sheet", 8],
  ] as const)(
    "opens %s for signed-in reviewers with its own policy",
    async (path, title, scenes) => {
      const session = await signedIn({ id: userId, name: "Skater" });
      const response = await SELF.fetch(origin + path, {
        headers: { Cookie: session.cookie },
        redirect: "manual",
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
      const html = await response.text();
      expect(html).toContain(title);
      expect(html).toContain("/fonts/archivo-latin.woff2");
      if (path !== "/motion/current")
        expect(html).toMatch(/--font-jersey:\s*Archivo,/);
      expect(
        html.match(
          path === "/motion/current"
            ? / data-scene="/g
            : /<figure [^>]*data-scene="/g,
        ),
      ).toHaveLength(scenes);
      expect(html).not.toContain("{{");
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
    const session = await signedIn({ id: userId, name: "Skater" });
    const response = await SELF.fetch(`${origin}/`, {
      redirect: "manual",
      headers: { Cookie: session.cookie },
    });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('href="/apps?from=app">My apps</a>');
    expect(html).toContain('href="/apps?from=app"><span>My apps</span></a>');
    expect(html).not.toContain("{{");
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
    for (const path of ["/signin", "/?guild=1", "/nowhere"]) {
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
    // These carry their own style and script, and admit those by hash only.
    for (const path of ["/terms", "/privacy", "/bot", "/emojis"]) {
      const response = await SELF.fetch(`${origin}${path}`, {
        headers: { "Content-Security-Policy": "default-src *" },
      });
      await response.arrayBuffer();
      const policy = response.headers.get("Content-Security-Policy") ?? "";
      expect(policy, path).toMatch(/script-src [^;]*'sha256-/);
      expect(policy, path).toMatch(/style-src-elem [^;]*'sha256-/);
      expect(policy, path).toContain("style-src-attr 'none'");
      expect(policy, path).not.toMatch(/[*]|unsafe-inline|unsafe-eval|nonce-/);
    }
  });

  it("replaces a policy a non-marketing response sets itself with the strict default", async () => {
    const session = await signedIn({ id: userId, name: "Operator" });
    const ctx = createExecutionContext();
    const page = await worker.fetch(
      new Request(`${origin}/platform`, {
        headers: { Cookie: session.cookie },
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
