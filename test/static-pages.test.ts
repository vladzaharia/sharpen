import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { HOLLOW_CATALOG } from "../src/hollows";
import { errorPage, signInPage } from "../src/web-routes";
import bot from "../web/generated/bot.html?raw";
import emojis from "../web/generated/emojis.html?raw";
import privacy from "../web/generated/privacy.html?raw";
import terms from "../web/generated/terms.html?raw";
import styles from "../web/styles.css?raw";
import { expectLogs, outbound } from "./setup";

const origin = "https://sharpen.example";
const operator = "Operated by Polaris Key LLC";
const footerOf = (html: string) =>
  html.slice(html.indexOf("<footer"), html.indexOf("</footer>"));

describe("static and access pages", () => {
  it("serves the not-found page in the brand with one link home", async () => {
    const response = await SELF.fetch(`${origin}/no-such-page`, {
      headers: { Accept: "text/html" },
    });
    expect(response.status).toBe(404);
    const html = await response.text();
    expect(html).toContain("<h1>Page not found</h1>");
    const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    expect(main.match(/<a /g)).toHaveLength(1);
    expect(main).toContain('href="/"');
    expect(html).toContain('class="site-top"');
    expect(footerOf(html)).toContain('href="/terms"');
    expect(footerOf(html).toLowerCase()).not.toContain("operated by");
  });
  it("serves a generic error page that names what happened", async () => {
    const response = errorPage();
    expect(response.status).toBe(500);
    const html = await response.text();
    expect(html).toContain("<h1>Something went wrong</h1>");
    const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    expect(main.match(/<a /g)).toHaveLength(1);
    expect(main).toContain('href="/"');
  });
  it("serves the error page for an unhandled failure on a page request only", async () => {
    expectLogs("request_failed:internal");
    outbound.mockRejectedValue(new Error("down"));
    const page = await SELF.fetch(`${origin}/hollow-images/anything`, {
      headers: { Accept: "text/html" },
    });
    expect(page.status).toBe(404);
    const hollow = HOLLOW_CATALOG[0]?.id;
    const failed = await SELF.fetch(`${origin}/hollow-images/${hollow}`, {
      headers: { Accept: "text/html" },
    });
    expect(failed.status).toBe(500);
    expect(await failed.text()).toContain("<h1>Something went wrong</h1>");
    const api = await SELF.fetch(`${origin}/hollow-images/${hollow}`);
    expect(api.status).toBe(500);
    expect(await api.json()).toEqual({
      error: "Couldn’t complete the request.",
    });
  });
  it("shares one header and footer across the static pages and sign-in", async () => {
    const signIn = await signInPage().text();
    for (const html of [terms, privacy, bot, emojis, signIn]) {
      const entry = html === signIn;
      const header = entry ? "site-top" : "app-header";
      const mark = entry ? "auth" : "launcher";
      expect(html).toContain(`<header class="${header}">`);
      expect(html).toContain(`href="/"><img src="/app-icons/${mark}/snow.svg"`);
      if (!entry) {
        expect(html).toContain('href="/docs"');
        expect(html).toMatch(/<title>[^<]+ · Sharpen<\/title>/);
      }
      const footer = footerOf(html);
      expect(footer).toContain('href="/terms"');
      expect(footer).toContain('href="/privacy"');
      expect(footer).toContain('href="mailto:support@sharpen.here"');
      expect(footer.toLowerCase()).not.toContain("operated by");
      expect(footer).not.toContain("<p>");
      expect(footer).not.toContain("site-lockup");
      expect(html.match(/class="site-lockup(?: display)?"/g)).toHaveLength(1);
    }
    expect(terms).toContain(operator);
    expect(privacy).toContain(operator);
    expect(signIn).toContain("button--discord");
  });
  it("adds no colour or font of its own to the shared styles", () => {
    const block = styles.slice(styles.indexOf("/* Static and access pages"));
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(block).not.toMatch(/font-family:\s*(?!var\()/);
  });
});

describe("demo account sign-in", () => {
  it("discloses the separate sample team, credential check and lifetime", () => {
    expect(privacy).toContain("private sample team");
    expect(privacy).toContain("stored hash");
    expect(privacy).toContain("12 hours after creation");
    expect(privacy).toContain("send no messages to Discord");
  });
  const auth = "https://auth.sharpen.here";
  it("is opt-in and limited to Stride and Rally", async () => {
    for (const path of ["/apps/player", "/apps/gameday"])
      expect(await signInPage(path).text()).not.toContain("Demo account");
    for (const path of [
      "/go",
      "/apps",
      "/dashboard",
      "/profile?id=1",
      "/apps/sharpening",
      "//example.org/",
    ])
      expect(
        await signInPage(path, undefined, auth, undefined, true).text(),
      ).not.toContain("Demo account");
  });
  it.each([
    ["/apps/player", origin, "/signin"],
    ["/apps/gameday", auth, `${auth}/signin`],
  ])(
    "keeps Discord first and posts %s to Auth without a script",
    async (path, host, action) => {
      const next = `${path}?view=all&filter=">`;
      const html = await signInPage(
        next,
        undefined,
        host,
        undefined,
        true,
      ).text();
      expect(html).not.toContain("<script");
      expect(html).toMatch(
        /Continue with Discord[\s\S]+<details class="demo-account">/,
      );
      expect(html).toContain(`method="post" action="${action}"`);
      expect(html).toContain(
        `type="hidden" name="next" value="${path}?view=all&#38;filter=&#34;&#62;"`,
      );
      expect(html).toMatch(
        /type="email" name="username" autocomplete="username"[^>]* required/,
      );
      expect(html).toMatch(
        /type="password" name="password" autocomplete="current-password"[^>]* required/,
      );
      expect(html).toContain('for="demo-email">Demo email</label>');
      expect(html).toContain('for="demo-password">Demo password</label>');
      expect(html).not.toContain("demo-error");
    },
  );
  it("reopens on failure and keeps the destination when changing theme", async () => {
    const next = "/apps/gameday?guild=111111111111111111";
    const html = await signInPage(
      next,
      undefined,
      auth,
      undefined,
      "error",
    ).text();
    expect(html).toContain('<details class="demo-account" open>');
    expect(html).toMatch(
      /<summary [^>]*aria-describedby="demo-error" autofocus>Demo account/,
    );
    expect(html).toContain(
      'id="demo-error" role="alert">Incorrect email or password.',
    );
    expect(html).not.toMatch(
      /<input [^>]*type="(?:email|password)"[^>]*value=/,
    );
    expect(html).toContain(
      `action="${auth}/?next=${encodeURIComponent(next)}"`,
    );
  });
});
