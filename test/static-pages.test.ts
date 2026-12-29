import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import index from "../index.html?raw";
import { stageMarkup } from "../src/accounts/pages";
import { HOLLOW_CATALOG } from "../src/hollows";
import { barePage, errorPage, signInPage } from "../src/web-routes";
import teamText from "../web/apps/team-text.tsx?raw";
import bot from "../web/generated/bot.html?raw";
import emojis from "../web/generated/emojis.html?raw";
import privacy from "../web/generated/privacy.html?raw";
import terms from "../web/generated/terms.html?raw";
import styles from "../web/static-pages.css?raw";
import { ENTRY_SCRIPTS } from "./helpers";
import { expectLogs, outbound } from "./setup";

const origin = "https://sharpen.example";
const operator = "Operated by Polaris Key LLC";
const footerOf = (html: string) =>
  html.slice(html.indexOf("<footer"), html.indexOf("</footer>"));

const headlineOf = (html: string) =>
  html.match(/<h1[^>]*>(.*?)<\/h1>/)?.[1]?.replace(/<[^>]+>/g, "");

describe("static and access pages", () => {
  it("asks for a yes to the terms of the day both pages name", () => {
    const day = (html: string) => html.match(/<time datetime="([^"]+)"/)?.[1];
    expect(day(terms)).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(day(privacy)).toBe(day(terms));
    expect(teamText.match(/`terms\.([\d-]+)\./)?.[1]).toBe(day(terms));
  });
  it("serves the not-found page in the brand with its ways on", async () => {
    const response = await SELF.fetch(`${origin}/no-such-page`, {
      headers: { Accept: "text/html" },
    });
    expect(response.status).toBe(404);
    const html = await response.text();
    const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    expect(main).toContain("<b>Page</b> <b>not</b>");
    expect(main.match(/<a /g)).toHaveLength(2);
    expect(main).toContain('<a class="er__btn" href="/">');
    expect(main).toContain('href="/apps"');
  });
  it("gives the app without scripts the same sign-in page with one way on", () => {
    const tags = (html: string) => html.replace(/\s+|\//g, "");
    const noscript = index.slice(
      index.indexOf("<noscript>"),
      index.indexOf("</noscript>"),
    );
    expect(noscript).toContain('href="/access.css"');
    expect(tags(noscript)).toContain(
      tags(
        stageMarkup({
          step: "say",
          lines: ["JavaScript", "required"],
          emblem: { app: "auth", state: "bare" },
        }),
      ),
    );
    expect(headlineOf(noscript)).toBe("JavaScript required");
    const panel = noscript.slice(noscript.indexOf("auth-panel"));
    expect(panel.match(/<a /g)).toHaveLength(1);
    expect(panel).toContain('href=""');
  });
  it("serves a generic error page that names what happened", async () => {
    const response = errorPage();
    expect(response.status).toBe(500);
    const html = await response.text();
    expect(html).toContain("<title>Something went wrong · Sharpen</title>");
    const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    expect(main.match(/<a /g)).toHaveLength(2);
    expect(main).toContain('href=""');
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
    expect(await failed.text()).toContain("Something went wrong");
    const api = await SELF.fetch(`${origin}/hollow-images/${hollow}`);
    expect(api.status).toBe(500);
    expect(await api.json()).toEqual({
      error: "Couldn’t complete the request.",
    });
  });
  it("re-posts a sign-out that could not finish with its token", async () => {
    const response = barePage("signout", 503, origin, 't"ok');
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const html = await response.text();
    expect(html).toContain('action="/auth/logout"');
    expect(html).toContain('value="t&#34;ok"');
    // The form posts by itself; the scripts only add to it.
    expect(html.match(/<script[^>]*>/g)).toEqual(ENTRY_SCRIPTS);
  });
  it("shares one header and footer across the static pages and sign-in", async () => {
    const signIn = await signInPage().text();
    for (const html of [terms, privacy, bot, emojis, signIn]) {
      expect(html).not.toMatch(
        /\bHone\s*(?:\+|plus\b|&plus;|&#(?:43|x2b);)|\bLiveBarn\b/i,
      );
      const entry = html === signIn;
      const header = entry ? "site-top" : "h-bar";
      expect(html).toContain(`<header class="${header}">`);
      // The sign-in lock is drawn in the page, so it can take the cloth's colour.
      if (entry)
        expect(html).toContain(
          'href="/"><svg viewBox="0 0 16 16" width="30" height="30" aria-hidden="true">',
        );
      else {
        expect(html).toContain('href="/docs"');
        expect(html).toMatch(/<title>[^<]+ · Sharpen<\/title>/);
      }
      const footer = footerOf(html);
      expect(footer).toContain('href="/terms"');
      expect(footer).toContain('href="/privacy"');
      expect(footer).toContain('href="mailto:support@sharpen.here"');
      expect(footer.toLowerCase()).not.toContain("operated by");
      expect(footer).not.toContain("<p>");
      expect(footer).not.toMatch(/site-lockup|h-logo/);
      expect(
        html.match(/class="(?:site-lockup(?: display)?|h-logo)"/g),
      ).toHaveLength(1);
    }
    expect(terms).toContain(operator);
    expect(privacy).toContain(operator);
    expect(signIn).toContain("button--discord");
  });
  it("adds no colour or font of its own to the shared styles", () => {
    const block = styles.slice(styles.indexOf(".site-top"));
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(block).not.toMatch(/font-family:(?!\s*var\()/);
  });
});

describe("who will come", () => {
  it("says what is counted to estimate it", () => {
    expect(privacy).toContain(
      "To estimate how many will come to a game, we count how many who answered In, Maybe or Out came, over all teams, without names.",
    );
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
  it("shows no demo wording and no disclosure on any destination", async () => {
    for (const path of ["/apps/player", "/apps/gameday", "/go", "/dashboard"])
      expect(await signInPage(path, undefined, auth).text()).not.toMatch(
        /demo|<details/i,
      );
  });
  it.each([
    ["/apps/player", origin, "/signin"],
    ["/apps/gameday", auth, `${auth}/signin`],
  ])(
    "keeps Discord first and posts %s to Auth without a script",
    async (path, host, action) => {
      const next = `${path}?view=all&filter=">`;
      const html = await signInPage(next, undefined, host).text();
      // The form posts by itself; the scripts only add to it.
      expect(html.match(/<script[^>]*>/g)).toEqual(ENTRY_SCRIPTS);
      expect(html).toMatch(
        /Continue with Discord[\s\S]+<form class="stack sign-in-form"/,
      );
      expect(html).toContain(`method="post" action="${action}"`);
      expect(html).toContain(
        `type="hidden" name="next" value="${path}?view=all&#38;filter=&#34;&#62;"`,
      );
      expect(html).toMatch(
        /type="email" name="email" autocomplete="username"[^>]* required/,
      );
      expect(html).not.toContain("sign-in-error");
    },
  );
  it("keeps the destination and the typed address on the password step", async () => {
    const next = "/apps/gameday?guild=111111111111111111";
    const html = await signInPage(next, undefined, auth, undefined, {
      kind: "password",
      address: "a@example.invalid",
      error: "wrong",
    }).text();
    expect(html).toMatch(
      /type="password" name="password" autocomplete="current-password"[^>]* required/,
    );
    expect(html).toMatch(
      /id="sign-in-error" role="alert">(<svg[\s\S]*?<\/svg>)?<span>Incorrect email or password\./,
    );
    expect(html).not.toMatch(/<input [^>]*type="password"[^>]*value=/);
    expect(html).toContain(`action="${auth}/signin"`);
    expect(html).toContain(`name="next" value="${next}"`);
  });
});
