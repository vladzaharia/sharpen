import { SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { readWorn } from "../src/core/theme";
import {
  accessError,
  barePage,
  emailLinkPage,
  errorPage,
  signInPage,
  updatePage,
} from "../src/web-routes";

const ORIGIN = "https://sharpen.here";
const request = new Request(`${ORIGIN}/`);
const browser = { Accept: "text/html", "Sec-Fetch-Mode": "navigate" };
const signIn = (step: Parameters<typeof signInPage>[4]) =>
  signInPage("/apps/player", undefined, ORIGIN, undefined, step);

const onePage = async (response: Response, status: number, scene: string) => {
  expect(response.status).toBe(status);
  expect(response.headers.get("Content-Type")).toContain("text/html");
  const html = await response.text();
  expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
  expect(html).toContain(`data-scene="${scene}"`);
  expect(html).toContain('<meta name="robots" content="noindex">');
  // Nothing inline: no style, no handler, and only these two scripts by their address.
  expect(html).not.toMatch(/<style|\sstyle=|\son[a-z]+=/);
  expect(html.match(/<script[^>]*>/g)).toEqual([
    '<script src="/text-size.js">',
    '<script defer src="/scenes.js">',
  ]);
  return html;
};

describe("error pages", () => {
  it.each([
    ["500", () => errorPage(ORIGIN), 500, "down"],
    ["404", () => accessError("missing", 404), 404, "missing"],
    // Only a link can expire: a session that ended asks for the sign-in again.
    ["expired", () => accessError("expired", 400), 400, "again"],
    ["stale", () => barePage("stale", 403, ORIGIN), 403, "old"],
    ["426", () => updatePage(request, "player"), 426, "old"],
    [
      "old link",
      () => emailLinkPage({ kind: "expired" }, ORIGIN),
      400,
      "expired",
    ],
  ])("draws the %s page as a scene", async (_, page, status, scene) => {
    await onePage(page(), status, scene);
  });

  it("counts down the one fixed wait, with a way on that keeps the address", async () => {
    const html = await onePage(
      signIn({
        kind: "email",
        error: "limited",
        typed: 'a"b@example.com',
      }),
      429,
      "limited",
    );
    expect(html).toContain('data-wait="900"');
    expect(html).toContain("Next try in 15:00");
    expect(html).toContain('value="a&#34;b@example.com"');
    expect(html).toContain("data-wait-for");
    await onePage(
      signIn({ kind: "password", address: "demo", error: "limited" }),
      429,
      "limited",
    );
  });

  it("keeps Sign out and its token, and escapes what came from outside", async () => {
    const html = await onePage(
      accessError("expired", 400, "/apps", 't"ok'),
      400,
      "again",
    );
    expect(html).toContain('name="csrf" value="t&#34;ok"');
    const old = await onePage(
      updatePage(request, "gameday", `${ORIGIN}/?a="b`),
      426,
      "old",
    );
    expect(old).toContain("?a=&#34;b");
  });

  it("escapes every address and destination it puts into a page", async () => {
    const hostile = `/apps/player?"'><b>x`;
    const typed = `"'><b>x@example.com`;
    const pages = [
      accessError("expired", 400, hostile),
      signInPage(hostile, undefined, ORIGIN, undefined, {
        kind: "email",
        error: "limited",
        typed,
      }),
      emailLinkPage(
        {
          kind: "out-of-date",
          status: 403,
          next: hostile,
          email: typed,
        },
        ORIGIN,
      ),
      emailLinkPage(
        { kind: "out-of-date", status: 403, next: hostile },
        ORIGIN,
      ),
      updatePage(request, "player", `${ORIGIN}/?${typed}`),
    ];
    for (const page of pages) {
      const html = await page.text();
      expect(html).toContain('class="er"');
      expect(html).not.toContain("<b>x");
      expect(html).not.toContain(`"'>`);
    }
  });

  it("wears the day's theme on every page that answers a request", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 11, 24, 20));
    try {
      const theme = { theme: readWorn(request) };
      const answers = [
        await SELF.fetch(`${ORIGIN}/nowhere`, { headers: browser }),
        await SELF.fetch("https://auth.sharpen.here/auth/email?token=gone", {
          headers: browser,
        }),
        // A sign-out from somewhere else is refused as out of date.
        await SELF.fetch("https://auth.sharpen.here/auth/logout", {
          method: "POST",
          headers: {
            Accept: "text/html",
            "Content-Type": "application/x-www-form-urlencoded",
            Origin: "https://elsewhere.example",
          },
          body: "csrf=x",
        }),
        updatePage(request, "player"),
        signInPage("/apps/player", undefined, ORIGIN, theme.theme, {
          kind: "email",
          error: "limited",
        }),
        errorPage(ORIGIN, theme),
      ];
      expect(answers.map((each) => each.status)).toEqual([
        404, 400, 403, 426, 429, 500,
      ]);
      for (const answer of answers) {
        const html = await answer.text();
        expect(html).toContain('data-worn="holidays"');
        expect(html).toMatch(
          /href="\/assets\/theme-holidays-\w+\.css" data-theme-sheet/,
        );
      }
      // Without a request to read, the page is plain.
      const plain = await errorPage(ORIGIN).text();
      expect(plain).not.toContain("data-worn");
      expect(plain).not.toContain("data-theme-sheet");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [`${ORIGIN}/nowhere`, "Page not", "https://sharpen.here/", "Home"],
    [
      "https://guides.sharpen.here/docs/nowhere",
      "Page not",
      "https://guides.sharpen.here/",
      "All guides",
    ],
    [
      "https://rinks.sharpen.here/nowhere",
      "Rink not",
      "https://rinks.sharpen.here/",
      "All rinks",
    ],
    [
      `${ORIGIN}/rinks/%3Cb%3Enowhere`,
      "Rink not",
      "https://rinks.sharpen.here/",
      "All rinks",
    ],
  ])(
    "leads a lost visitor of %s to the front of the host",
    async (url, title, href, label) => {
      const html = await onePage(
        await SELF.fetch(url, { headers: browser }),
        404,
        "missing",
      );
      expect(html).toContain(title);
      expect(html).toContain(`<a class="er__btn" href="${href}">${label}</a>`);
      // The home page's own bar.
      expect(html.match(/<header class="site-bar">/g)).toHaveLength(1);
      expect(html).toContain('href="https://discord.com/oauth2/authorize?');
      // Nothing from the address is in the page.
      expect(html).not.toContain("nowhere");
    },
  );

  it("offers an app's own front to somebody lost in it", async () => {
    const html = await accessError(
      "missing",
      404,
      undefined,
      undefined,
      "https://stride.sharpen.here",
    ).text();
    expect(html).toContain(
      '<a class="er__btn" href="https://stride.sharpen.here/">Next</a><div class="er__more"><a href="https://home.sharpen.here/">My apps</a>',
    );
    expect(html).not.toContain("site-bar");
  });

  it("leads somebody lost inside Stride to its Next", async () => {
    const html = await accessError(
      "missing",
      404,
      undefined,
      undefined,
      "https://sharpen.here",
      undefined,
      undefined,
      "Mozilla/5.0 SharpenNative/1 iOS Stride",
    ).text();
    expect(html).toContain(
      '<a class="er__btn" href="https://stride.sharpen.here/">Next</a>',
    );
    expect(html).not.toContain("site-bar");
  });

  it.each([
    [`${ORIGIN}/nowhere`, 404],
    ["https://guides.sharpen.here/docs/nowhere", 404],
    ["https://auth.sharpen.here/auth/email?token=gone", 400],
  ])("answers %s under the strict policy", async (url, status) => {
    const response = await SELF.fetch(url, { headers: browser });
    expect(response.status).toBe(status);
    const policy = response.headers.get("Content-Security-Policy") ?? "";
    expect(policy).toContain("script-src 'self'");
    expect(policy).not.toMatch(/sha256-|unsafe-inline|nonce-/);
    expect(await response.text()).toContain('class="er"');
  });
});
