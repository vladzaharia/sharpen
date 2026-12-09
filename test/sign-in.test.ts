import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { safeReturnPath, signCookie } from "../src/auth";

const secret = "test-session-secret-at-least-32-characters";
const origin = "https://sharpen.example";
const session = async () =>
  `sharpen_session=${await signCookie({ id: "100000000000000041", name: "Skater", csrf: "c", expires: Date.now() + 600000 }, secret)}`;
const begin = async (next: string) => {
  const response = await SELF.fetch(`${origin}/auth/discord?next=${next}`, {
    redirect: "manual",
  });
  return {
    cookie: response.headers.get("Set-Cookie")?.split(";")[0] ?? "",
    state: new URL(response.headers.get("Location") ?? "").searchParams.get(
      "state",
    ),
  };
};
// A cancelled callback renders the validated destination the cookie carried.
const carried = async (next: string) => {
  const { cookie, state } = await begin(next);
  const response = await SELF.fetch(`${origin}/auth/callback?state=${state}`, {
    headers: { Cookie: cookie },
  });
  return response.text();
};

describe("return destination", () => {
  it("keeps in-app paths", () => {
    for (const path of [
      "/profile",
      "/apps",
      "/apps?from=app",
      "/dashboard",
      "/events/abc_1?guild=100000000000000001",
    ])
      expect(safeReturnPath(path)).toBe(path);
  });
  it("falls back to My profile for anything else", () => {
    const hostile = [
      undefined,
      null,
      42,
      "",
      "profile",
      "//evil.example",
      "///evil.example/apps",
      "/\\evil.example",
      "\\\\evil.example",
      "\\/evil.example",
      "https://evil.example",
      "javascript:alert(1)",
      "http:/evil.example",
      "/dashboard#x",
      "/dashboard\r\nSet-Cookie: a=b",
      "/dashboard\nx",
      "/dashboard\tx",
      "/dashboard\u0000",
      "/dashboard\u007f",
      "/dashboard ",
      "/dashboard?a=é",
      "/dashboard?a=b c",
      " /dashboard",
      "/dashboard\\x",
      "/unknown",
      "/profile/../../evil",
      "/%2f%2fevil.example",
      "/%5cevil.example",
      "/apps%0d%0aX:y",
      `/dashboard?${"a".repeat(300)}`,
    ];
    for (const value of hostile)
      expect(safeReturnPath(value), String(value)).toBe("/profile");
  });
  it("rejects encoded variants at the start of the flow", async () => {
    for (const next of [
      "%2F%2Fevil.example",
      "%5Cevil.example",
      "https%3A%2F%2Fevil.example",
      "%2Fdashboard%0D%0Ax",
      "%2Fdashboard%23x",
    ])
      expect(await carried(next), next).toContain(
        'href="/auth/discord?next=%2Fprofile"',
      );
  });
  it("passes a valid destination through", async () => {
    expect(await carried(encodeURIComponent("/apps"))).toContain(
      'href="/auth/discord?next=%2Fapps"',
    );
  });
});

describe("sign-in screen", () => {
  it("offers the primary action and two direct links in focus order", async () => {
    const response = await SELF.fetch(`${origin}/signin`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("<h1>Sign in</h1>");
    expect(html).not.toContain("Sign in to Sharpen");
    const links = [
      ...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)</g),
    ].map((match) => [match[2], match[1]]);
    expect(links).toEqual([
      ["Sign in with Discord", "/auth/discord?next=%2Fprofile"],
      ["Apps", "/auth/discord?next=%2Fapps"],
      ["Dashboard", "/auth/discord?next=%2Fdashboard"],
      ["Privacy", "/privacy"],
      ["Terms", "/terms"],
    ]);
  });
  it("is the landing for a signed-out visit to the root", async () => {
    expect(await (await SELF.fetch(`${origin}/`)).text()).toContain(
      "<h1>Sign in</h1>",
    );
  });
  it("returns to the requested in-app URL", async () => {
    const html = await (
      await SELF.fetch(
        `${origin}/signin?next=${encodeURIComponent("/hollows")}`,
      )
    ).text();
    expect(html).toContain('href="/auth/discord?next=%2Fhollows"');
  });
  it("ignores a hostile destination", async () => {
    const html = await (
      await SELF.fetch(
        `${origin}/signin?next=${encodeURIComponent("//evil.example")}`,
      )
    ).text();
    expect(html).toContain('href="/auth/discord?next=%2Fprofile"');
    expect(html).not.toContain("evil.example");
  });
  it("keeps the same layout for the recovery state", async () => {
    const recovery = await SELF.fetch(`${origin}/auth/callback`);
    expect(recovery.status).toBe(400);
    const html = await recovery.text();
    expect(html).toContain("Sign in again");
    expect(html).toContain('href="/auth/discord?next=%2Fapps"');
    expect(html).toContain('href="/auth/discord?next=%2Fdashboard"');
  });
  it("keeps the same layout for the cancelled state", async () => {
    const { cookie, state } = await begin("%2Fapps");
    const cancelled = await SELF.fetch(
      `${origin}/auth/callback?error=access_denied&state=${state}`,
      { headers: { Cookie: cookie } },
    );
    const html = await cancelled.text();
    expect(html).toContain("Discord sign-in cancelled");
    expect(html).toContain('href="/auth/discord?next=%2Fapps">Try again');
    expect(html).toContain('href="/auth/discord?next=%2Fdashboard">Dashboard');
  });
});

describe("signed-in visitors", () => {
  it("skip the sign-in screen", async () => {
    const headers = { Cookie: await session() };
    for (const path of ["/", "/signin", "/signin?next=%2Fapps"]) {
      const response = await SELF.fetch(`${origin}${path}`, {
        headers,
        redirect: "manual",
      });
      expect(response.status, path).toBe(302);
      expect(new URL(response.headers.get("Location") ?? "").pathname).toBe(
        "/profile",
      );
    }
  });
  it("keep direct access to the dashboard pages", async () => {
    const headers = { Cookie: await session() };
    for (const path of ["/dashboard", "/profile"]) {
      const response = await SELF.fetch(`${origin}${path}`, {
        headers,
        redirect: "manual",
      });
      expect(response.status, path).toBe(200);
    }
  });
  it("leave the Discord activity root to the app", async () => {
    const response = await SELF.fetch(`${origin}/?frame_id=1`, {
      redirect: "manual",
    });
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain("<h1>Sign in</h1>");
  });
});
