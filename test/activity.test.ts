import { SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import {
  admin,
  guildId,
  interaction,
  sessionCookie,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

const appId = "100000000000000001";
const origin = `https://${appId}.discordsays.com`;
const secret = "test-session-secret-at-least-32-characters";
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
          headers: { Cookie: sessionCookie(auth.session) },
        })
      ).status,
    ).toBe(401);
    const web = await signCookie(
      { id: userId, csrf: "csrf", expires: Date.now() + 60000 },
      secret,
    );
    expect(
      (
        await SELF.fetch("https://sharpen.example/api/dashboard", {
          headers: { Authorization: `Bearer ${web}` },
        })
      ).status,
    ).toBe(401);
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
