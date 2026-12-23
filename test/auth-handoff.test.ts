import {
  env,
  evictDurableObject,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cuts } from "../packages/ui/src/numerals";
import {
  HANDOFF_PATH,
  handoffApproval,
  loginSession,
  revokeSession,
  signIns,
} from "../src/auth";
import { signInHandoff } from "../src/auth-handoff";
import type { Env } from "../src/env";
import { Profiles } from "../src/profiles";
import { BRAND_WAIT_MS } from "../src/server-name";
import { admin, guildId, namespace, userId } from "./helpers";
import { outbound } from "./setup";

const origin = "https://auth.sharpen.here";
const other = "100000000000000009";
const bindings = env as unknown as Env;
const authPage = (path: string, cookie = "") =>
  SELF.fetch(origin + path, {
    headers: {
      Cookie: cookie,
      "Sec-Fetch-Dest": "document",
      Accept: "text/html",
    },
    redirect: "manual",
  });

async function register(number: string, guild = guildId, name = "Kim & Lee") {
  const workshop = namespace().getByName(guild);
  await workshop.bootstrap(guild);
  await runInDurableObject(workshop, (_, state) => {
    const profiles = new Profiles(state.storage.sql);
    profiles.ensure(admin);
    profiles.register(userId, { name, number, team: "Owls" });
  });
}

const ipFor = (() => {
  let n = 0;
  return () => ({ "CF-Connecting-IP": `203.0.113.${++n % 250}` });
})();
/** A browser's jar: a cookie is kept by name and Domain, and Max-Age=0 removes it. */
const jarOf = (...responses: Response[]) => {
  const jar = new Map<string, string>();
  for (const response of responses)
    for (const line of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = line.split("; ");
      const at = pair.indexOf("=");
      const domain =
        attributes.find((a) => a.startsWith("Domain="))?.slice(7) ?? "";
      const key = `${pair.slice(0, at)};${domain}`;
      if (attributes.includes("Max-Age=0") || at === pair.length - 1)
        jar.delete(key);
      else jar.set(key, pair);
    }
  return [...jar.values()].join("; ");
};

/** Signs in through Discord and the finish route, as a browser would; the jersey is not shown until the handoff page is opened. */
async function callback(next: string, guilds = [guildId]) {
  const start = await SELF.fetch(
    `${origin}/auth/discord?next=${encodeURIComponent(next)}`,
    { headers: ipFor(), redirect: "manual" },
  );
  const state = new URL(start.headers.get("Location") ?? "").searchParams.get(
    "state",
  );
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/oauth2/token"))
      return Response.json({ access_token: "mock-exchange" });
    if (url.endsWith("/users/@me") || url.endsWith("/users/%40me"))
      return Response.json({ id: userId, username: "Skater", avatar: null });
    if (
      url.includes("/users/@me/guilds") ||
      url.includes("/users/%40me/guilds")
    )
      return Response.json(guilds.map((id) => ({ id, name: "Harbor" })));
    if (url.endsWith(`/members/${userId}`))
      return Response.json({ roles: [], user: { username: "Skater" } });
    if (url.endsWith("/roles")) return Response.json([]);
    if (guilds.some((id) => url.endsWith(`/guilds/${id}`)))
      return Response.json({ owner_id: other });
    throw new Error("Unexpected request");
  });
  const done = await SELF.fetch(
    `${origin}/auth/callback/discord?code=mock-code&state=${state}`,
    {
      headers: { ...ipFor(), Cookie: jarOf(start) },
      redirect: "manual",
    },
  );
  expect(done.headers.get("Location")).toBe("/auth/finish");
  const response = await authPage("/auth/finish", jarOf(start, done));
  expect(response.status).toBe(302);
  expect(response.headers.get("Location")).toBe(HANDOFF_PATH);
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  const headers = [
    ...done.headers.getSetCookie(),
    ...response.headers.getSetCookie(),
  ];
  const issued = (prefix: string) =>
    headers.find((value) => value.startsWith(prefix)) ?? "";
  expect(issued("__Host-sharpen_login=")).toContain("Max-Age=0");
  expect(issued("__Host-sharpen_handoff=")).toMatch(
    /; Path=\/; Max-Age=30; Secure; HttpOnly; SameSite=Lax$/,
  );
  const session = issued("__Secure-sharpen.session_token=").split(";")[0] ?? "";
  const approval = issued("__Host-sharpen_handoff=").split(";")[0] ?? "";
  expect(session).not.toBe("");
  return { session, approval, cookie: `${session}; ${approval}`, state };
}

// A day with no holiday on: pages are asserted in the chosen theme.
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: Date.parse("2027-04-15T20:00:00Z"),
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the browser sign-in handoff", () => {
  it("shows only the verified player's sweater and warms the workspace's ordinary first read", async () => {
    await register("00");
    const next = `/apps/gameday?team=3&guild=${guildId}`;
    const { cookie, state } = await callback(next);
    expect(outbound).toHaveBeenCalledTimes(2);
    const page = await authPage(HANDOFF_PATH, cookie);
    expect(page.status).toBe(200);
    expect(page.headers.get("Set-Cookie")).toContain(
      "__Host-sharpen_handoff=; Path=/; Max-Age=0",
    );
    expect(page.headers.get("Cache-Control")).toBe("private, no-store");
    expect(page.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(page.headers.get("Content-Security-Policy")).toBe(
      (await authPage("/")).headers.get("Content-Security-Policy"),
    );
    const html = await page.text();
    expect(html).toContain("Kim &#38; Lee");
    expect(html).toContain("#00");
    expect(html.split(`"twill-num" d="${cuts[0]}"`)).toHaveLength(3);
    expect(html).toContain("Opening Rally");
    const target = `https://rally.sharpen.here/?team=3&#38;guild=${guildId}`;
    expect(html).toContain(`content="0;url=${target}"`);
    expect(html).toContain(`href="${target}" rel="noreferrer"`);
    expect(html).not.toContain(state);
    expect(html).not.toMatch(
      /mock-code|mock-exchange|verifier|csrf|auth\/callback|sharpen_session/,
    );
    const count = outbound.mock.calls.length;
    const servers = await SELF.fetch("https://rally.sharpen.here/api/servers", {
      headers: { Cookie: cookie },
    });
    expect(servers.status).toBe(200);
    expect(outbound).toHaveBeenCalledTimes(count);
  });

  it("keeps an explicit club and legacy install even with another club remembered", async () => {
    await register("0");
    await register("77", other, "Different club");
    const { cookie } = await callback(
      `/apps/player?legacyInstall=1&guild=${guildId}`,
      [other, guildId],
    );
    const html = await (
      await authPage(
        HANDOFF_PATH,
        `${cookie}; sharpen_server=${other}; sharpen_theme=pride`,
      )
    ).text();
    expect(html).toContain(
      `href="https://player.sharpen.here/?guild=${guildId}"`,
    );
    expect(html).toContain('data-theme="pride"');
    expect(html).not.toContain("Different club");
    expect(html.split(`"twill-num" d="${cuts[0]}"`)).toHaveLength(2);
  });

  it("uses the existing /go decision without a second routing pass", async () => {
    await register("19");
    const { cookie } = await callback("/go");
    const page = await authPage(HANDOFF_PATH, cookie);
    expect(await page.text()).toContain(
      `href="https://stride.sharpen.here/?guild=${guildId}"`,
    );
    expect(
      outbound.mock.calls.filter(([url]) =>
        String(url).includes("/users/@me/guilds"),
      ),
    ).toHaveLength(1);
  });

  it("does not spend an approval on a frame, a prefetch, a HEAD request or a supplied next", async () => {
    await register("42");
    const { cookie } = await callback("/profile");
    outbound.mockClear();
    for (const [method, dest, purpose, search] of [
      ["GET", "iframe", "", ""],
      ["GET", "empty", "", ""],
      ["GET", "document", "prefetch", ""],
      ["HEAD", "document", "", ""],
      ["GET", "document", "", "?next=/games"],
    ] as const) {
      const attempt = await SELF.fetch(origin + HANDOFF_PATH + search, {
        method,
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Dest": dest,
          "Sec-Purpose": purpose,
        },
        redirect: "manual",
      });
      expect(attempt.status).toBe(404);
    }
    expect(outbound).not.toHaveBeenCalled();
    const page = await authPage(HANDOFF_PATH, cookie);
    expect(await page.text()).toContain("#42");
    const count = outbound.mock.calls.length;
    const response = await SELF.fetch(
      "https://stride.sharpen.here/api/profile-servers",
      {
        headers: { Cookie: cookie },
      },
    );
    expect(response.status).toBe(200);
    expect(outbound).toHaveBeenCalledTimes(count);
  });

  it("discards a jersey if the session is revoked during the membership read", async () => {
    await register("17");
    const { cookie } = await callback("/apps/player");
    const session = await loginSession(
      new Request(origin, { headers: { Cookie: cookie } }),
      bindings,
    );
    if (!session) throw new Error("Expected the callback session");
    outbound.mockImplementationOnce(async () => {
      await revokeSession(
        session,
        new Request(origin, { headers: { Cookie: cookie } }),
        bindings,
      );
      return Response.json([{ id: guildId, name: "Harbor" }]);
    });
    const page = await authPage(HANDOFF_PATH, cookie);
    expect(page.headers.get("Location")).toBe(`${origin}/`);
    expect(await page.text()).toBe("");
  });

  it("never substitutes a different registration for an ambiguous or inaccessible club", async () => {
    await register("19");
    await register("40", other);
    for (const [next, guilds, target] of [
      ["/apps/player", [guildId, other], "https://stride.sharpen.here/"],
      [
        `/apps/player?guild=${other}`,
        [guildId],
        `https://stride.sharpen.here/?guild=${other}`,
      ],
      [
        "/s/123456789ABC",
        [guildId],
        "https://grind.sharpen.here/s/123456789ABC",
      ],
    ] as const) {
      const { cookie } = await callback(next, [...guilds]);
      const page = await authPage(HANDOFF_PATH, cookie);
      expect(page.headers.get("Location")).toBe(target);
      expect(await page.text()).toBe("");
    }
  });

  it("opens the asked page for a skater without a number who signed in through a form", async () => {
    const asked = "/apps/player/profile";
    const { session } = await callback(asked);
    const read = await loginSession(
      new Request(origin, { headers: { Cookie: session } }),
      bindings,
    );
    if (!read) throw new Error("no session");
    const approval = await handoffApproval(bindings, read, asked, true);
    const page = await authPage(
      HANDOFF_PATH,
      `${session}; ${approval.split(";")[0]}`,
    );
    // A page, not a redirect: a posted form may not be redirected off its origin.
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain(
      `href="https://stride.sharpen.here/apps/player/profile"`,
    );
    expect(html).not.toContain(", #");
  });

  it("drops unapproved and expired visits, and a different session of the same account", async () => {
    const first = await callback("/games");
    const second = await callback("/dashboard");
    outbound.mockClear();
    for (const cookie of [
      "",
      `${second.session}; ${first.approval}`,
      `${first.cookie}x`,
      `${first.cookie}; ${first.session}`,
      `${first.cookie}; ${first.approval}`,
    ]) {
      expect(
        (await authPage(HANDOFF_PATH, cookie)).headers.get("Location"),
      ).toBe(`${origin}/`);
    }
    vi.setSystemTime(Date.now() + 31_000);
    expect(
      (await authPage(HANDOFF_PATH, first.cookie)).headers.get("Location"),
    ).toBe(`${origin}/`);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("consumes an approval once across concurrent requests and session directory restart", async () => {
    await register("19");
    const { cookie } = await callback("/apps/player");
    const session = await loginSession(
      new Request(origin, { headers: { Cookie: cookie } }),
      bindings,
    );
    const claims = await Promise.all([
      authPage(HANDOFF_PATH, cookie),
      authPage(HANDOFF_PATH, cookie),
    ]);
    expect(claims.map((r) => r.status).sort()).toEqual([200, 302]);
    await evictDurableObject(signIns(bindings, session?.key ?? ""));
    expect((await authPage(HANDOFF_PATH, cookie)).headers.get("Location")).toBe(
      `${origin}/`,
    );
  });

  it("keeps the approved destination when the session directory cannot answer", async () => {
    const { cookie } = await callback("/events/saturday");
    const response = await signInHandoff(
      new Request(origin + HANDOFF_PATH, { headers: { Cookie: cookie } }),
      {
        ...bindings,
        WORKSHOPS: {
          getByName: () => {
            throw new Error("Unavailable");
          },
        },
      } as unknown as Env,
    );
    expect(response.headers.get("Location")).toBe(
      "https://frontoffice.sharpen.here/events/saturday",
    );
    expect(await response.text()).toBe("");
  });

  it("keeps the asked page after a form sign-in when the server cannot answer", async () => {
    const asked = "/events/saturday";
    const { session } = await callback(asked);
    const read = await loginSession(
      new Request(origin, { headers: { Cookie: session } }),
      bindings,
    );
    if (!read) throw new Error("no session");
    const approval = await handoffApproval(bindings, read, asked, true);
    const response = await signInHandoff(
      new Request(origin + HANDOFF_PATH, {
        headers: { Cookie: `${session}; ${approval.split(";")[0]}` },
      }),
      {
        ...bindings,
        WORKSHOPS: {
          getByName: () => {
            throw new Error("Unavailable");
          },
        },
      } as unknown as Env,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(
      `href="https://frontoffice.sharpen.here/events/saturday"`,
    );
  });

  it("does not wait for a stalled session directory to open the original link", async () => {
    const { cookie } = await callback("/events/saturday");
    let begin = () => {};
    let release = () => {};
    const started = new Promise<void>((resolve) => {
      begin = resolve;
    });
    const lookup = new Promise<boolean>((resolve) => {
      release = () => resolve(true);
    });
    const page = signInHandoff(
      new Request(origin + HANDOFF_PATH, { headers: { Cookie: cookie } }),
      {
        ...bindings,
        WORKSHOPS: {
          getByName: () => ({
            claimSignInHandoff() {
              begin();
              return lookup;
            },
          }),
        },
      } as unknown as Env,
    );
    await started;
    await vi.advanceTimersByTimeAsync(BRAND_WAIT_MS);
    const response = await page;
    release();
    expect(response.headers.get("Location")).toBe(
      "https://frontoffice.sharpen.here/events/saturday",
    );
    expect(await response.text()).toBe("");
  });
});
