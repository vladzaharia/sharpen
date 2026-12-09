import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { safeReturnPath, signCookie } from "../src/auth";
import { admin, guildId, registerPlayer, userId, workshop } from "./helpers";
import { outbound } from "./setup";

const csrf = "test-profile-csrf";
async function login(operator = true) {
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/members/${userId}`))
      return Response.json({ roles: [], user: { username: "Skater" } });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: operator ? "32" : "0" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request");
  });
  return `sharpen_session=${await signCookie({ id: userId, name: "Skater", csrf, expires: Date.now() + 600000 }, "test-session-secret-at-least-32-characters")}`;
}
async function inventory() {
  await workshop().bootstrap(guildId);
  await workshop().profileMutation(admin, {
    action: "label-create",
    count: 1,
    requestId: crypto.randomUUID(),
  });
  return (await workshop().labelInventory(admin)).labels[0]?.code ?? "";
}
describe("profile and label HTTP boundaries", () => {
  it("does not send a signed-in nonmember into a sign-in loop", async () => {
    const cookie = await login(false);
    outbound.mockImplementation(async (input) =>
      String(input).endsWith(`/members/${userId}`)
        ? new Response(null, { status: 404 })
        : Response.json([]),
    );
    const response = await SELF.fetch(
      `https://sharpen.example/api/profile?guild=${guildId}`,
      { headers: { Cookie: cookie } },
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Discord server access required.",
    });
  });
  it("tries automatic Discord authorization and falls back once when consent is required", async () => {
    const next = `/profile?guild=${guildId}`;
    const begin = await SELF.fetch(
      `https://sharpen.example/auth/discord?next=${encodeURIComponent(next)}`,
      { redirect: "manual" },
    );
    const authorize = new URL(begin.headers.get("Location") ?? "");
    expect(authorize.searchParams.get("prompt")).toBe("none");
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    const cookie = begin.headers.get("Set-Cookie")?.split(";")[0] ?? "";
    const callback = `https://sharpen.example/auth/callback?state=${authorize.searchParams.get("state")}`;
    const fallback = await SELF.fetch(`${callback}&error=consent_required`, {
      headers: { Cookie: cookie },
      redirect: "manual",
    });
    expect(fallback.status).toBe(302);
    const retryUrl = new URL(fallback.headers.get("Location") ?? "");
    expect(retryUrl.searchParams.get("next")).toBe(next);
    const retry = await SELF.fetch(retryUrl, { redirect: "manual" });
    expect(
      new URL(retry.headers.get("Location") ?? "").searchParams.get("prompt"),
    ).toBe("consent");
    expect(
      (
        await SELF.fetch(`${callback}&error=access_denied`, {
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await SELF.fetch(
          "https://sharpen.example/auth/callback?state=wrong&error=consent_required",
          {
            headers: { Cookie: cookie },
          },
        )
      ).status,
    ).toBe(400);
    outbound.mockImplementation(async (input) =>
      String(input).endsWith("/oauth2/token")
        ? Response.json({ access_token: "test-only" })
        : Response.json({ id: userId, username: "Skater" }),
    );
    const complete = await SELF.fetch(`${callback}&code=test-only`, {
      headers: { Cookie: cookie },
      redirect: "manual",
    });
    expect(complete.status).toBe(302);
    expect(complete.headers.get("Location")).toBe(next);
    expect(complete.headers.get("Set-Cookie")).toContain("sharpen_session=");
  });
  it.each([false, true])(
    "opens a new member's own profile without a target ID (operator: %s)",
    async (operator) => {
      const cookie = await login(operator);
      const response = await SELF.fetch(
        `https://sharpen.example/api/profile?guild=${guildId}`,
        { headers: { Cookie: cookie } },
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        operator,
        guildId,
        profile: { discord_id: userId, registered_at: null },
      });
    },
  );
  it("requires operator access for QR workflows even when scanning one's own sticker", async () => {
    await registerPlayer();
    const code = await inventory();
    await workshop().profileMutation(admin, {
      action: "label-assign",
      code,
      profileId: userId,
      expectedProfileId: null,
      label: "Left skate",
      requestId: crypto.randomUUID(),
    });
    const cookie = await login(false);
    const own = await SELF.fetch(
      `https://sharpen.example/api/profile?guild=${guildId}`,
      { headers: { Cookie: cookie } },
    );
    expect(own.status).toBe(200);
    expect(
      ((await own.json()) as { profile: { codes: unknown[] } }).profile.codes,
    ).toEqual([]);
    for (const path of [
      `/api/labels`,
      `/api/label-details?code=${code}`,
      `/api/profile-label?code=${code}`,
    ]) {
      const u = new URL(path, "https://sharpen.example");
      u.searchParams.set("guild", guildId);
      expect(
        (await SELF.fetch(u, { headers: { Cookie: cookie } })).status,
      ).toBe(403);
    }
    const response = await SELF.fetch(
      `https://sharpen.example/api/profile-action?guild=${guildId}`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify({
          action: "label-create",
          count: 20,
          requestId: crypto.randomUUID(),
        }),
      },
    );
    expect(response.status).toBe(403);
  });
  it("prints unassigned square labels but requires a linked registered player for personalized labels", async () => {
    const code = await inventory();
    const cookie = await login();
    const square = await SELF.fetch(
      `https://sharpen.example/api/profile-label?guild=${guildId}&code=${code}&size=1.25`,
      { headers: { Cookie: cookie } },
    );
    expect(square.status).toBe(200);
    expect(square.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(await square.text()).toContain('width="31.75mm" height="31.75mm"');
    const personalized = await SELF.fetch(
      `https://sharpen.example/api/profile-label?guild=${guildId}&code=${code}&variant=player`,
      { headers: { Cookie: cookie } },
    );
    expect(personalized.status).toBe(400);
    const publicRoute = await SELF.fetch(
      `https://sharpen.example/api/label?code=${code}`,
    );
    expect(await publicRoute.json()).toEqual({ guildId });
  });
  it("requires CSRF protection for assignment and preserves safe QR return paths through OAuth", async () => {
    const code = await inventory();
    const cookie = await login();
    const blocked = await SELF.fetch(
      `https://sharpen.example/api/profile-action?guild=${guildId}`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://wrong.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify({
          action: "label-revoke",
          code,
          requestId: crypto.randomUUID(),
        }),
      },
    );
    expect(blocked.status).toBe(403);
    expect(
      (await workshop().labelDetails(admin, code)).label.revoked_at,
    ).toBeNull();
    expect(safeReturnPath(`/s/${code}`)).toBe(`/s/${code}`);
    for (const unsafe of [
      "//evil.example",
      "https://evil.example",
      "/\\evil.example",
      "/s/code\r\nLocation:x",
    ])
      expect(safeReturnPath(unsafe)).toBe("/");
  });
});
