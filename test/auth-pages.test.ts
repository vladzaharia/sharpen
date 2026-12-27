import { describe, expect, it } from "vitest";
import { afterPost, leavesHost } from "../src/accounts/moving";
import { SIGN_IN_AGAIN, USE_ANOTHER_WAY } from "../src/copy";
import {
  accessError,
  barePage,
  emailLinkPage,
  linkNoticePage,
  signInPage,
  unknownProviderPage,
} from "../src/web-routes";

const ORIGIN = "https://auth.sharpen.here";
const NEXT = "/apps/player";
const step = (at: Parameters<typeof signInPage>[4], next = NEXT) =>
  signInPage(next, undefined, ORIGIN, undefined, at).text();
/** A page's words the way they are read: no tags, single spaces. */
const read = (html: string) =>
  html
    .replace(/<head>.*?<\/head>/s, "")
    .replace(/<wbr>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const REQUEST = "a".repeat(22);
const code = {
  kind: "code",
  address: "sam@example.com",
  request: REQUEST,
} as const;

describe("the page after a posted form", () => {
  const moved = (
    path: string,
    location = "https://stride.sharpen.here/?a=1&b=2",
  ) => {
    const response = leavesHost(new Response(null, { status: 303 }));
    return afterPost(
      new Request(`${ORIGIN}${path}`, { method: "POST" }),
      response,
      new Response(null, {
        status: 303,
        headers: { Location: location },
      }),
    );
  };
  it("stands on the stage, moves on by itself and has one way on", async () => {
    const page = moved("/signin");
    expect(page.headers.get("Refresh")).toBe(
      "0;url=https://stride.sharpen.here/?a=1&b=2",
    );
    expect(page.headers.has("Location")).toBe(false);
    const html = await page.text();
    expect(html).toContain('class="auth-panel"');
    expect(html).not.toContain("wardrobe");
    expect(html).toContain("<title>Signing you in · Sharpen</title>");
    expect(html.match(/class="button/g)).toHaveLength(1);
    expect(html).toContain(
      'href="https://stride.sharpen.here/?a=1&#38;b=2">Continue</a>',
    );
  });
  it.each([
    ["Signing you out", "/auth/logout"],
    ["Linking your account", "/auth/link/google"],
    ["Saving your theme", "/signin?next=%2Fgo", `${ORIGIN}/signin?next=%2Fgo`],
  ])("says %s", async (said, path, location?) => {
    expect(await moved(path, location).text()).toContain(
      `<title>${said} · Sharpen</title>`,
    );
  });
});

describe("what a refusal says, and its way on", () => {
  it("keeps the horn's line for a link that expired", async () => {
    const link = await emailLinkPage({ kind: "expired" }, ORIGIN).text();
    expect(link).toContain("The horn has gone.");
    for (const [page, words, way] of [
      [
        accessError("expired", 400, NEXT, undefined, ORIGIN),
        SIGN_IN_AGAIN,
        "Sign in",
      ],
      [
        emailLinkPage({ kind: "sign-in-again" }, ORIGIN),
        SIGN_IN_AGAIN,
        "Sign in",
      ],
      [barePage("stale", 403, ORIGIN), "This page is out of date", "Reload"],
      [
        accessError("link", 400, NEXT, undefined, ORIGIN, undefined, "apple"),
        "Couldn’t link Apple",
        "Back to account",
      ],
    ] as const) {
      const html = await page.text();
      expect(html).not.toContain("The horn has gone.");
      expect(html).toContain(`<title>${words} · Sharpen</title>`);
      expect(html).toMatch(new RegExp(`class="er__btn" [^>]*>${way}<`));
    }
  });
  it("draws each cause its own picture", async () => {
    const drawn = async (page: Response) =>
      (await page.text()).match(/data-scene="([^"]+)"/)?.[1];
    expect(
      await Promise.all([
        drawn(emailLinkPage({ kind: "expired" }, ORIGIN)),
        drawn(emailLinkPage({ kind: "sign-in-again" }, ORIGIN)),
        drawn(accessError("expired", 400, NEXT, undefined, ORIGIN)),
        drawn(barePage("stale", 403, ORIGIN)),
        drawn(
          accessError("link", 400, NEXT, undefined, ORIGIN, undefined, "apple"),
        ),
        drawn(accessError("missing", 404, NEXT, undefined, ORIGIN)),
      ]),
    ).toEqual(["expired", "again", "again", "old", "link", "missing"]);
  });
  it("names a sign-out that failed and tries it again", async () => {
    const html = await barePage("signout", 503, ORIGIN, "token").text();
    expect(html).toContain("<title>Couldn’t sign out · Sharpen</title>");
    expect(html).toMatch(/action="\/auth\/logout".*Try again<\/button>/s);
  });
  it("keeps the theme they wear on a check that failed", async () => {
    for (const kind of ["session", "signout"] as const)
      expect(
        await barePage(kind, 503, ORIGIN, undefined, {
          theme: { theme: "holidays", scheme: "dark", tell: false },
        }).text(),
      ).toContain('data-theme="holidays"');
  });
  it("offers every way to sign in after one was cancelled or failed", async () => {
    for (const kind of ["cancelled", "discord"] as const) {
      const html = await accessError(kind, 400, NEXT, undefined, ORIGIN).text();
      expect(html).toMatch(
        new RegExp(
          `Try again</a><a class="button button--secondary" [^>]*>${USE_ANOTHER_WAY}</a>`,
        ),
      );
    }
  });
  it("leads on from an email no account holds", async () => {
    const html = await emailLinkPage({ kind: "not-linked" }, ORIGIN).text();
    expect(html).toMatch(
      /Open the link where you asked to sign in\.<\/p><a class="button button--primary" href="[^"]*">Use another way</,
    );
  });
  it("closes an app's sheet that can still be handed back, and only that", async () => {
    const sheet = { kind: "out-of-date", status: 400, sheet: true } as const;
    const close = "/auth/finish?sheet=a&error=failed";
    const live = await emailLinkPage({ ...sheet, close }, ORIGIN).text();
    expect(live).toContain(
      `href="/auth/finish?sheet=a&#38;error=failed">Close</a>`,
    );
    const gone = await emailLinkPage(sheet, ORIGIN).text();
    expect(gone).not.toContain('class="er__btn"');
    expect(gone).toContain("Close this and sign in again in the app.");
  });
  it("puts a kept address above the button", async () => {
    const html = await emailLinkPage(
      { kind: "out-of-date", status: 400, email: "sam@example.com" },
      ORIGIN,
    ).text();
    expect(html).toContain('<p class="er__line">sam@example.com</p>');
    expect(html).not.toContain("er__more");
  });
  it("goes back to the account after a link it could not make", async () => {
    const html = await linkNoticePage(
      "This email is on another account",
      NEXT,
      ORIGIN,
      409,
    ).text();
    expect(html).toContain(">Back to account</a>");
    expect(html).not.toContain(">Continue</a>");
  });
  it("says the same for Apple and Google in an app's sheet", async () => {
    const [apple, google] = await Promise.all(
      ["Apple", "Google"].map(async (label) =>
        read(
          await unknownProviderPage(label, NEXT, ORIGIN, undefined, "s").text(),
        ).replaceAll(label, "X"),
      ),
    );
    expect(apple).toBe(google);
    expect(apple).toContain("Sign in with Discord, then link X in Account.");
  });
});

describe("the code page", () => {
  it("keeps the address in sight when a code was wrong", async () => {
    const html = await step({ ...code, error: "wrong", code: "12345678" });
    expect(read(html)).toMatch(
      /Sent to sam@example\.com.*That code didn’t work/,
    );
    expect(html.indexOf("auth-said")).toBeLessThan(html.indexOf("auth-code"));
    expect(html.indexOf("auth-code")).toBeLessThan(html.indexOf("field-error"));
  });
  it("says a new code was sent after Send again", async () => {
    expect(read(await step(code))).toContain("Sent to sam@example.com");
    const again = await step({ ...code, again: true });
    expect(read(again)).toContain("New code sent to sam@example.com");
  });
  it("asks for a new code after one expired", async () => {
    expect(await step({ kind: "email", error: "expired" })).toMatch(
      /<button type="submit"[^>]*>Send code<\/button>/,
    );
  });
});

it("signs in to Grind from a skate label", async () => {
  const words = read(await step({ kind: "email" }, "/s/abc"));
  expect(words).toContain("Sign in to Grind");
  expect(words).not.toContain("scan");
});
