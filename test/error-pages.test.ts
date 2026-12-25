import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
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
const signIn = (step: Parameters<typeof signInPage>[4]) =>
  signInPage("/apps/player", undefined, ORIGIN, undefined, step);

const onePage = async (response: Response, status: number, scene: string) => {
  expect(response.status).toBe(status);
  expect(response.headers.get("Content-Type")).toContain("text/html");
  const html = await response.text();
  expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
  expect(html).toContain(`data-scene="${scene}"`);
  expect(html).toContain('<meta name="robots" content="noindex">');
  // Nothing inline: no style, no handler, and only the one script by its address.
  expect(html).not.toMatch(/<style|\sstyle=|\son[a-z]+=/);
  expect(html.match(/<script[^>]*>/g)).toEqual([
    '<script defer src="/scenes.js">',
  ]);
  return html;
};

describe("error pages", () => {
  it.each([
    ["500", () => errorPage(ORIGIN), 500, "down"],
    ["404", () => accessError("missing", 404), 404, "missing"],
    ["expired", () => accessError("expired", 400), 400, "expired"],
    ["stale", () => barePage("stale", 403, ORIGIN), 403, "expired"],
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
      "expired",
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

  it.each([
    [`${ORIGIN}/nowhere`, 404],
    ["https://guides.sharpen.here/docs/nowhere", 404],
    ["https://auth.sharpen.here/auth/email?token=gone", 400],
  ])("answers %s under the strict policy", async (url, status) => {
    const response = await SELF.fetch(url, {
      headers: { Accept: "text/html", "Sec-Fetch-Mode": "navigate" },
    });
    expect(response.status).toBe(status);
    const policy = response.headers.get("Content-Security-Policy") ?? "";
    expect(policy).toContain("script-src 'self'");
    expect(policy).not.toMatch(/sha256-|unsafe-inline|nonce-/);
    expect(await response.text()).toContain('class="er"');
  });
});
