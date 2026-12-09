import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { loginSession, safeReturnPath, signCookie, signIns } from "../src/auth";
import type { Env } from "../src/env";
import { outbound } from "./setup";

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

// A login cookie signed directly, as a stale or leaked one would be.
const forged = async (next: string, silent = false) =>
  `sharpen_login=${await signCookie({ verifier: "v".repeat(43), state: "s1", silent, next, expires: Date.now() + 600000 }, secret)}`;
const hostileNext = [
  "//evil.example",
  "/\\evil",
  "https://evil.example",
  "/dashboard#x",
];
const discordOk = () =>
  outbound.mockImplementation(async (input) =>
    String(input).endsWith("/oauth2/token")
      ? Response.json({ access_token: "t" })
      : Response.json({ id: "100000000000000041", username: "Skater" }),
  );

describe("callback re-validates the stored destination", () => {
  it("cancelled links to My profile", async () => {
    for (const next of hostileNext) {
      const response = await SELF.fetch(`${origin}/auth/callback?state=s1`, {
        headers: { Cookie: await forged(next) },
      });
      expect(await response.text(), next).toContain(
        'href="/auth/discord?next=%2Fprofile"',
      );
    }
  });
  it("silent retry goes back to My profile", async () => {
    for (const next of hostileNext) {
      const response = await SELF.fetch(
        `${origin}/auth/callback?state=s1&error=login_required`,
        { headers: { Cookie: await forged(next, true) }, redirect: "manual" },
      );
      expect(response.headers.get("Location"), next).toBe(
        `${origin}/auth/discord?interactive=1&next=%2Fprofile`,
      );
    }
  });
  it("success redirects to My profile", async () => {
    discordOk();
    for (const next of hostileNext) {
      const response = await SELF.fetch(
        `${origin}/auth/callback?state=s1&code=c`,
        { headers: { Cookie: await forged(next) }, redirect: "manual" },
      );
      expect(response.status, next).toBe(302);
      expect(response.headers.get("Location"), next).toBe("/profile");
    }
  });
  it("success redirects to a valid stored destination", async () => {
    discordOk();
    const response = await SELF.fetch(
      `${origin}/auth/callback?state=s1&code=c`,
      { headers: { Cookie: await forged("/apps?x=1") }, redirect: "manual" },
    );
    expect(response.headers.get("Location")).toBe("/apps?x=1");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
  it("clears the login cookie when sign-in fails or is cancelled", async () => {
    const cleared = (response: Response) =>
      expect(response.headers.get("Set-Cookie")).toContain(
        "sharpen_login=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
      );
    cleared(
      await SELF.fetch(`${origin}/auth/callback?state=s1`, {
        headers: { Cookie: await forged("/apps") },
      }),
    );
    outbound.mockResolvedValue(new Response("no", { status: 400 }));
    cleared(
      await SELF.fetch(`${origin}/auth/callback?state=s1&code=c`, {
        headers: { Cookie: await forged("/apps") },
      }),
    );
  });
});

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
  it("refuses activity parameters and sends / to My profile", () => {
    expect(safeReturnPath("/profile?frame_id=1")).toBe("/profile");
    expect(safeReturnPath("/apps?a=1&frame_id=1")).toBe("/profile");
    expect(safeReturnPath("/")).toBe("/profile");
    expect(safeReturnPath("/?a=1")).toBe("/profile?a=1");
    for (const value of [
      "/./profile",
      "/PROFILE",
      "/profile/",
      "/..;/x",
      "/profile@evil.example",
      "/%252F%252Fevil",
      "/auth/discord?next=/x",
      "/api/session",
      "/signin",
    ])
      expect(safeReturnPath(value), value).toBe("/profile");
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
      ...html.matchAll(
        /<a [^>]*href="([^"]+)"[^>]*>(?:<svg[\s\S]*?<\/svg>)?([^<]+)</g,
      ),
    ].map((match) => [match[2], match[1]]);
    expect(links).toEqual([
      ["Continue with Discord", "/auth/discord?next=%2Fprofile"],
      ["Apps", "/auth/discord?next=%2Fapps"],
      ["Dashboard", "/auth/discord?next=%2Fdashboard"],
      ["Privacy", "/privacy"],
      ["Terms", "/terms"],
    ]);
  });
  it("is not stored or framed", async () => {
    const response = await SELF.fetch(`${origin}/signin`);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
    const root = await SELF.fetch(`${origin}/`);
    expect(root.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
    const activity = await SELF.fetch(`${origin}/?frame_id=1`);
    expect(activity.headers.get("Content-Security-Policy")).toContain(
      "https://discord.com",
    );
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
    expect(html).toMatch(
      /href="\/auth\/discord\?next=%2Fapps"><svg[\s\S]*?<\/svg>Try again/,
    );
    expect(html).toContain("button--discord");
    expect(html).toContain('href="/auth/discord?next=%2Fdashboard">Dashboard');
  });
});

describe("signed-in visitors", () => {
  it("skip the sign-in screen", async () => {
    const headers = { Cookie: await session() };
    for (const [path, target] of [
      ["/", "/profile"],
      ["/signin", "/profile"],
      ["/signin?next=%2Fapps", "/apps"],
      ["/signin?next=%2F", "/profile"],
      ["/signin?next=%2F%2Fevil.example", "/profile"],
      ["/signin?next=%2Fprofile%3Fframe_id%3D1", "/profile"],
    ]) {
      const response = await SELF.fetch(`${origin}${path}`, {
        headers,
        redirect: "manual",
      });
      expect(response.status, path).toBe(302);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      const location = new URL(response.headers.get("Location") ?? "");
      expect(location.pathname + location.search, path).toBe(target);
    }
  });
  it("see the sign-in screen once the session is revoked, even if this isolate cached it", async () => {
    const headers = { Cookie: await session() };
    const signed = await loginSession(
      new Request(`${origin}/api/session`, { headers }),
      env as unknown as Env,
    );
    expect(signed).not.toBeNull();
    await signIns(env as unknown as Env, signed?.key ?? "").revokeSession(
      signed?.key ?? "",
      Date.now() + 600000,
    );
    const response = await SELF.fetch(`${origin}/signin`, {
      headers,
      redirect: "manual",
    });
    expect(response.status).toBe(200);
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

describe("a server named by the link", () => {
  const guild = "100000000000000555";
  const hostileGuilds = [
    "abc",
    "1234",
    "1".repeat(21),
    `${guild}%0d%0a`,
    `${guild}%20`,
    "-1",
    "1e17",
    "0x1000000000000000",
    "%EF%BC%91".repeat(18),
    "'%20or%201=1",
    "<script>",
  ];
  it("is kept by safeReturnPath only as one snowflake", () => {
    expect(safeReturnPath(`/profile?guild=${guild}`)).toBe(
      `/profile?guild=${guild}`,
    );
    expect(safeReturnPath(`/?guild=${guild}`)).toBe(`/profile?guild=${guild}`);
    for (const value of hostileGuilds)
      expect(safeReturnPath(`/dashboard?guild=${value}`), value).toBe(
        "/profile",
      );
    expect(safeReturnPath(`/apps?guild=${guild}&guild=${guild}`)).toBe(
      "/profile",
    );
    expect(safeReturnPath("/apps?guild=")).toBe("/profile");
  });
  it("travels with next through the login cookie and the callback", async () => {
    const { cookie, state } = await begin(
      encodeURIComponent(`/apps?guild=${guild}`),
    );
    discordOk();
    const response = await SELF.fetch(
      `${origin}/auth/callback?state=${state}&code=c`,
      { headers: { Cookie: cookie }, redirect: "manual" },
    );
    expect(response.headers.get("Location")).toBe(`/apps?guild=${guild}`);
  });
  it("is added to the destination by /auth/discord and ignored when hostile", async () => {
    for (const [query, expected] of [
      [`guild=${guild}`, `/profile?guild=${guild}`],
      [`guild=${guild}&next=%2Fdashboard`, `/dashboard?guild=${guild}`],
      ["guild=evil&next=%2Fdashboard", "/dashboard"],
      [`next=%2Fapps%3Fguild%3D${guild}`, `/apps?guild=${guild}`],
    ] as const) {
      const response = await SELF.fetch(`${origin}/auth/discord?${query}`, {
        redirect: "manual",
      });
      const login = response.headers.get("Set-Cookie")?.split(";")[0] ?? "";
      const state = new URL(
        response.headers.get("Location") ?? "",
      ).searchParams.get("state");
      discordOk();
      const done = await SELF.fetch(
        `${origin}/auth/callback?state=${state}&code=c`,
        { headers: { Cookie: login }, redirect: "manual" },
      );
      expect(done.headers.get("Location"), query).toBe(expected);
    }
  });
  it("re-validates a forged cookie in the callback", async () => {
    discordOk();
    for (const value of hostileGuilds) {
      const response = await SELF.fetch(
        `${origin}/auth/callback?state=s1&code=c`,
        {
          headers: { Cookie: await forged(`/profile?guild=${value}`) },
          redirect: "manual",
        },
      );
      expect(response.headers.get("Location"), value).toBe("/profile");
    }
  });
  it("is carried by every button of the sign-in screen without naming the server", async () => {
    for (const path of [
      `/signin?guild=${guild}`,
      `/?guild=${guild}`,
      `/signin?next=${encodeURIComponent(`/profile?guild=${guild}`)}`,
    ]) {
      const html = await (await SELF.fetch(`${origin}${path}`)).text();
      const next = (target: string) =>
        encodeURIComponent(`${target}?guild=${guild}`);
      expect(html, path).toContain(
        `href="/auth/discord?next=${next("/profile")}"`,
      );
      expect(html, path).toContain(
        `href="/auth/discord?next=${next("/apps")}"`,
      );
      expect(html, path).toContain(
        `href="/auth/discord?next=${next("/dashboard")}"`,
      );
      expect(html, path).not.toContain("Open ");
    }
  });
  it("reveals nothing about the server before sign-in", async () => {
    outbound.mockImplementation(async () => {
      throw new Error("Unexpected network request");
    });
    const html = await (
      await SELF.fetch(`${origin}/signin?guild=${guild}`)
    ).text();
    expect(outbound).not.toHaveBeenCalled();
    expect(html).not.toContain("guild-icons");
    expect(html).toContain("<h1>Sign in</h1>");
    const plain = await (await SELF.fetch(`${origin}/signin`)).text();
    expect(
      html.replaceAll(guild, "").replaceAll(encodeURIComponent(`?guild=`), ""),
    ).toBe(plain.replaceAll(encodeURIComponent(`?guild=`), ""));
  });
  it("ignores a hostile guild on the sign-in screen", async () => {
    for (const value of hostileGuilds) {
      const html = await (
        await SELF.fetch(`${origin}/signin?guild=${value}`)
      ).text();
      expect(html, value).toContain('href="/auth/discord?next=%2Fprofile"');
    }
  });
  it("sends a signed-in visitor to the server, and refuses a hostile one", async () => {
    const headers = { Cookie: await session() };
    for (const [path, target] of [
      [`/signin?guild=${guild}`, `/profile?guild=${guild}`],
      [`/?guild=${guild}`, `/profile?guild=${guild}`],
      [`/signin?next=%2Fapps&guild=${guild}`, `/apps?guild=${guild}`],
      ["/?guild=evil", "/profile"],
    ]) {
      const response = await SELF.fetch(`${origin}${path}`, {
        headers,
        redirect: "manual",
      });
      const location = new URL(response.headers.get("Location") ?? "");
      expect(location.pathname + location.search, path).toBe(target);
    }
  });
});
