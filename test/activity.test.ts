import { env, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { fakeDiscord } from "./fakes/discord";
import { admin, guildId, interaction, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { outbound } from "./setup";

const appId = "100000000000000001";
const origin = `https://${appId}.discordsays.com`;
const cookieName = "__Secure-sharpen.session_token";
const activity = (body: unknown) =>
  SELF.fetch("https://sharpen.example/auth/activity", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const accountsOf = async (discordId: string) =>
  (
    await env.ACCOUNTS.prepare("SELECT id FROM user WHERE discordId = ?")
      .bind(discordId)
      .all<{ id: string }>()
  ).results;
describe("Discord Activities", () => {
  it("exchanges PKCE, verifies identity, and authorizes the shared dashboard with a distinct bearer audience", async () => {
    let manager = true;
    outbound.mockImplementation(async (input, options) => {
      const url = String(input);
      if (url.endsWith("/oauth2/token")) {
        expect(options?.body).toBeInstanceOf(URLSearchParams);
        expect(String(options?.body)).toContain(
          `code_verifier=${"v".repeat(43)}`,
        );
        expect(String(options?.body)).not.toContain("client_secret");
        return Response.json({ access_token: "test-access", expires_in: 3600 });
      }
      if (url.endsWith("/users/@me"))
        return Response.json({ id: userId, username: "Operator" });
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Operator" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, permissions: manager ? "32" : "0" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      if (url.endsWith("/channels")) return Response.json([]);
      throw new Error("Unexpected network request");
    });
    const response = await SELF.fetch("https://sharpen.example/auth/activity", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ code: "test-code", verifier: "v".repeat(43) }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.has("Set-Cookie")).toBe(false);
    const auth = (await response.json()) as {
      session: string;
      csrf: string;
      access_token: string;
    };
    expect(auth.access_token).toBe("test-access");
    const headers = {
      Authorization: `Bearer ${auth.session}`,
      "X-Sharpen-Guild": guildId,
    };
    expect(
      (await SELF.fetch("https://sharpen.example/api/dashboard", { headers }))
        .status,
    ).toBe(200);
    // The settings read answers the Activity bearer as it does the cookie.
    const settings = await SELF.fetch("https://sharpen.example/api/settings", {
      headers,
    });
    expect(settings.status).toBe(200);
    expect(await settings.json()).toMatchObject({
      scope: "manager",
      csrf: auth.csrf,
    });
    expect(
      (
        await SELF.fetch("https://sharpen.example/api/action", {
          method: "POST",
          headers: {
            ...headers,
            Origin: origin,
            "Content-Type": "application/json",
            "X-CSRF-Token": auth.csrf,
          },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            action: "settings",
            settings: { slotMinutes: 7 },
          }),
        })
      ).status,
    ).toBe(200);
    manager = false;
    // Role permission bits are cached for a minute.
    vi.setSystemTime(Date.now() + 61_000);
    expect(
      (await SELF.fetch("https://sharpen.example/api/dashboard", { headers }))
        .status,
    ).toBe(403);
    const own = await SELF.fetch(
      `https://sharpen.example/api/profile?guild=${guildId}`,
      { headers },
    );
    expect(own.status).toBe(200);
    expect(await own.json()).toMatchObject({
      operator: false,
      profile: { discord_id: userId, codes: [] },
    });
    expect(
      (
        await SELF.fetch(
          `https://sharpen.example/api/profile?guild=${guildId}&id=100000000000000098`,
          { headers },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await SELF.fetch(
          `https://sharpen.example/api/profile-action?guild=${guildId}`,
          {
            method: "POST",
            headers: {
              ...headers,
              Origin: origin,
              "Content-Type": "application/json",
              "X-CSRF-Token": auth.csrf,
            },
            body: JSON.stringify({
              action: "profile-save",
              requestId: crypto.randomUUID(),
              name: "Alex",
              number: "87",
              team: "Ice Owls",
              preferredHollow: "radius-5_8",
            }),
          },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await SELF.fetch(
          `https://sharpen.example/api/profile?guild=${guildId}`,
          { headers },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await SELF.fetch("https://sharpen.example/api/dashboard", {
          headers: {
            Cookie: `${cookieName}=${encodeURIComponent(auth.session)}`,
          },
        })
      ).status,
    ).toBe(401);
    const web = await signedIn({ id: userId, name: "Operator" });
    expect(
      (
        await SELF.fetch("https://sharpen.example/api/dashboard", {
          headers: { Authorization: `Bearer ${web.cookie.split("=")[1]}` },
        })
      ).status,
    ).toBe(401);
  });
  it("exchanges the Activity code without a client secret and returns a 1-hour bearer", async () => {
    const calls = fakeDiscord(outbound, {
      id: "100000000000000041",
      username: "skater",
    });
    const r = await activity({ code: "c", verifier: "v".repeat(43) });
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      session: string;
      csrf: string;
      expires: number;
      access_token: string;
    };
    expect(calls.calls[0]?.body?.has("client_secret")).toBe(false);
    expect(calls.calls[0]?.body?.get("code_verifier")).toBe("v".repeat(43));
    expect(body.expires).toBe(Date.parse("2030-01-01T13:00:00Z"));
    expect(body.access_token).toBe("discord-access-token");
    const api = await SELF.fetch("https://sharpen.example/api/session", {
      headers: { Authorization: `Bearer ${body.session}` },
    });
    expect(await api.json()).toEqual({ csrf: body.csrf });
    expect(
      (
        await SELF.fetch("https://sharpen.example/api/session", {
          headers: {
            Cookie: `${cookieName}=${encodeURIComponent(body.session)}`,
          },
        })
      ).status,
    ).toBe(401);
  });
  it("creates the account on first contact and answers a failed exchange without a session", async () => {
    fakeDiscord(outbound, { id: "100000000000000042", username: "rookie" });
    expect(await accountsOf("100000000000000042")).toHaveLength(0);
    expect(
      (await activity({ code: "c", verifier: "v".repeat(43) })).status,
    ).toBe(200);
    expect(await accountsOf("100000000000000042")).toHaveLength(1);
    fakeDiscord(
      outbound,
      { id: "100000000000000043", username: "x" },
      { token: "fail" },
    );
    const failed = await activity({ code: "c", verifier: "v".repeat(43) });
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({
      error: "Discord sign-in failed. Reopen the Activity.",
    });
    expect(await accountsOf("100000000000000043")).toHaveLength(0);
  });
  it("the Activity finds the account the web created", async () => {
    const web = await signedIn({ id: "100000000000000041", name: "skater" });
    fakeDiscord(outbound, { id: "100000000000000041", username: "skater" });
    const r = await activity({ code: "c", verifier: "v".repeat(43) });
    const body = (await r.json()) as { session: string };
    expect(await accountsOf("100000000000000041")).toEqual([
      { id: web.accountId },
    ]);
    const count = await env.ACCOUNTS.prepare(
      "SELECT count(*) AS n FROM user",
    ).first<{ n: number }>();
    expect(count?.n).toBe(1);
    const { readSession } = await import("../src/accounts/session");
    const found = await readSession(
      new Request("https://sharpen.example/api/session", {
        headers: { Authorization: `Bearer ${body.session}` },
      }),
      env as never,
      true,
    );
    expect(found).toMatchObject({
      accountId: web.accountId,
      id: "100000000000000041",
      audience: "activity",
    });
  });
  it("adds the account row a half-finished first sign-in left out, and never touches another person", async () => {
    const half = async (id: string, discordId: string, name: string) => {
      const now = Date.now();
      await env.ACCOUNTS.prepare(
        'INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt, discordId, kind) VALUES (?, ?, ?, 0, ?, ?, ?, ?)',
      )
        .bind(
          id,
          name,
          `${discordId}@discord.placeholder.invalid`,
          now,
          now,
          discordId,
          "person",
        )
        .run();
    };
    const rows = async () =>
      (
        await env.ACCOUNTS.prepare(
          "SELECT userId, accountId FROM account ORDER BY id",
        ).all()
      ).results;
    await half("half", "100000000000000042", "rookie");
    await half("bystander", "100000000000000044", "bystander");
    fakeDiscord(outbound, { id: "100000000000000042", username: "rookie" });
    const r = await activity({ code: "c", verifier: "v".repeat(43) });
    expect(r.status).toBe(200);
    expect(await rows()).toEqual([
      { userId: "half", accountId: "100000000000000042" },
    ]);
    fakeDiscord(outbound, { id: "100000000000000042", username: "rookie" });
    expect(
      (await activity({ code: "c", verifier: "v".repeat(43) })).status,
    ).toBe(200);
    expect(await rows()).toHaveLength(1);
    expect(await accountsOf("100000000000000044")).toEqual([
      { id: "bystander" },
    ]);
  });
  it("lets a whole team sign in from one address, and refuses an address after 100 refused codes for ten minutes", async () => {
    const from = (ip: string) =>
      SELF.fetch("https://sharpen.example/auth/activity", {
        method: "POST",
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          "CF-Connecting-IP": ip,
        },
        body: JSON.stringify({ code: "c", verifier: "v".repeat(43) }),
      });
    fakeDiscord(outbound, { id: userId, username: "Skater" });
    for (let i = 0; i < 40; i++)
      expect((await from("2001:db8:1:2::1")).status).toBe(200);
    outbound.mockImplementation(async () => new Response("", { status: 400 }));
    for (let i = 0; i < 100; i++)
      expect((await from(`2001:db8:1:2::${i + 1}`)).status).toBe(502);
    outbound.mockClear();
    const refused = await from("2001:db8:1:2::ffff");
    expect(refused.status).toBe(429);
    expect(refused.headers.get("Retry-After")).toBe("600");
    expect(outbound).not.toHaveBeenCalled();
    fakeDiscord(outbound, { id: userId, username: "Skater" });
    expect((await from("2001:db8:1:3::1")).status).toBe(200);
    vi.setSystemTime(Date.now() + 601_000);
    expect((await from("2001:db8:1:2::1")).status).toBe(200);
  });
  const fromAddress = (ip: string) =>
    SELF.fetch("https://sharpen.example/auth/activity", {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "CF-Connecting-IP": ip,
      },
      body: JSON.stringify({ code: "c", verifier: "v".repeat(43) }),
    });
  const answer = (status: number) =>
    outbound.mockImplementation(async () => new Response("", { status }));
  it("never refuses the address every Activity request arrives from", async () => {
    answer(400);
    for (let i = 0; i < 101; i++)
      expect((await fromAddress("2a06:98c0:3600::103")).status).toBe(502);
    fakeDiscord(outbound, { id: userId, username: "Skater" });
    expect((await fromAddress("2a06:98c0:3600::103")).status).toBe(200);
  });
  it("waits out the time Discord asks for, from every address, at most ten minutes", async () => {
    const limited = (retryAfter: string) =>
      outbound.mockImplementation(
        async () =>
          new Response("", {
            status: 429,
            headers: { "Retry-After": retryAfter },
          }),
      );
    for (const [asked, held] of [
      [30, 30],
      [3600, 600],
    ] as const) {
      limited(String(asked));
      const first = await fromAddress("192.0.2.7");
      expect(first.status).toBe(429);
      expect(first.headers.get("Retry-After")).toBe(String(held));
      outbound.mockClear();
      for (const ip of ["192.0.2.8", "2a06:98c0:3600::103"])
        expect((await fromAddress(ip)).status).toBe(429);
      expect(outbound).not.toHaveBeenCalled();
      vi.setSystemTime(Date.now() + held * 1000 + 1000);
      fakeDiscord(outbound, { id: userId, username: "Skater" });
      expect((await fromAddress("2a06:98c0:3600::103")).status).toBe(200);
    }
  });
  it("counts only refused codes, and only those of the last ten minutes", async () => {
    for (const status of [429, 500]) {
      answer(status);
      for (let i = 0; i < 51; i++)
        expect((await fromAddress("192.0.2.7")).status).toBe(502);
    }
    answer(400);
    for (let i = 0; i < 99; i++) await fromAddress("192.0.2.7");
    vi.setSystemTime(Date.now() + 9 * 60_000);
    await fromAddress("192.0.2.7");
    expect((await fromAddress("192.0.2.7")).status).toBe(429);
    // The window began with the first refusal, so the later one did not extend it.
    vi.setSystemTime(Date.now() + 61_000);
    expect((await fromAddress("192.0.2.7")).status).toBe(502);
  });
  it("rejects foreign Activity origins, malformed PKCE, and unsafe image paths before any network access", async () => {
    const login = (value: string, verifier = "v".repeat(43)) =>
      SELF.fetch("https://sharpen.example/auth/activity", {
        method: "POST",
        headers: { Origin: value, "Content-Type": "application/json" },
        body: JSON.stringify({ code: "test-code", verifier }),
      });
    for (const value of [
      "null",
      "https://other.discordsays.com",
      `${origin}.attacker.example`,
      "https://attacker.example",
    ])
      expect((await login(value)).status).toBe(403);
    expect((await login(origin, "short")).status).toBe(400);
    expect(
      (await SELF.fetch("https://sharpen.example/hollow-images/https:evil"))
        .status,
    ).toBe(404);
    expect(outbound).not.toHaveBeenCalled();
    const csp = (
      await SELF.fetch("https://sharpen.example/?frame_id=1")
    ).headers.get("Content-Security-Policy");
    expect(csp).toContain("frame-ancestors 'self' https://discord.com");
    expect(csp).not.toContain("https://*.discord");
    expect(
      (await SELF.fetch("https://sharpen.example/terms")).headers.get(
        "Content-Security-Policy",
      ),
    ).toContain("frame-ancestors 'none'");
  });
  it("gates the operator Activity while allowing members to launch their own profile", async () => {
    const component = interaction({
      type: 3,
      data: { custom_id: "sharpen:activity" },
    });
    expect(await workshop().handle(component)).toMatchObject({ type: 4 });
    expect(
      await workshop().handle({
        ...component,
        id: "100000000000009998",
        data: { custom_id: "profile:activity" },
      }),
    ).toEqual({ type: 12 });
    if (component.member) component.member.permissions = admin.permissions;
    component.id = "100000000000009999";
    expect(await workshop().handle(component)).toEqual({ type: 12 });
  });
});
