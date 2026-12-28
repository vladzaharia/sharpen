import {
  env,
  evictDurableObject,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { endSession } from "../src/accounts/session";
import { SCHEDULE_REFUSED } from "../src/copy";
import { COMPONENTS_V2 } from "../src/discord-layout";
import type { Env } from "../src/env";
import { dashboardPage } from "../src/web-routes";
import {
  admin,
  channelId,
  creation,
  guildId,
  interaction,
  namespace,
  nextId,
  registerPlayer,
  userId,
  workshop,
} from "./helpers";
import { signedIn, type TestSession } from "./session";
import { expectLogs, outbound } from "./setup";

let operator: TestSession;
const bytes = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (part) => Number.parseInt(part, 16));
async function signed(payload: object, age = 0) {
  // RFC 8032 test vector. This key is used only by the isolated test Worker.
  const key = await crypto.subtle.importKey(
    "pkcs8",
    bytes(
      "302e020100300506032b6570042204209d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
    ),
    "Ed25519",
    false,
    ["sign"],
  );
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000) - age);
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "Ed25519",
      key,
      new TextEncoder().encode(timestamp + body),
    ),
  );
  return new Request("https://sharpen.example/interactions", {
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/json",
      "X-Signature-Timestamp": timestamp,
      "X-Signature-Ed25519": Array.from(signature, (n) =>
        n.toString(16).padStart(2, "0"),
      ).join(""),
    },
  });
}
async function operatorCookie() {
  operator = await signedIn({ id: userId, name: "Operator" });
  return operator.cookie;
}
function membership(
  roles: string[] = [],
  manager = true,
  member: Record<string, unknown> = {},
) {
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/users/@me/guilds"))
      return Response.json([{ id: guildId, name: "First team" }]);
    if (url.endsWith(`/members/${userId}`))
      return Response.json({
        roles,
        user: { username: "Operator" },
        ...member,
      });
    if (url.endsWith("/roles"))
      return Response.json([
        {
          id: guildId,
          name: "everyone",
          permissions: manager ? "3104" : "3072",
        },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    if (url.endsWith("/channels"))
      return Response.json([{ id: channelId, name: "team", type: 0 }]);
    if (url.endsWith(`/channels/${channelId}`))
      return Response.json({ guild_id: guildId, type: 0 });
    throw new Error("Unexpected network request");
  });
}
const memberLookups = () =>
  outbound.mock.calls.filter(([input]) =>
    String(input).endsWith(`/members/${userId}`),
  ).length;
const dashboard = (headers: Record<string, string>) =>
  SELF.fetch("https://sharpen.example/api/dashboard", {
    headers: { "X-Sharpen-Guild": guildId, ...headers },
  });
const write = (headers: Record<string, string>, body: object) =>
  SELF.fetch("https://sharpen.example/api/action", {
    method: "POST",
    headers: {
      "X-Sharpen-Guild": guildId,
      ...headers,
      Origin: "https://sharpen.example",
      "X-CSRF-Token": operator.csrf,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ requestId: crypto.randomUUID(), ...body }),
  });

describe("signed Discord HTTP interactions", () => {
  it("honors membership screening on signed guild commands and autocomplete", async () => {
    const member = {
      user: { id: userId, username: "Skater" },
      roles: [],
      permissions: "32",
      pending: true,
    };
    const send = async (type: number) =>
      (
        await SELF.fetch(
          await signed(
            interaction({ type, data: { name: "sharpen" }, member }),
          ),
        )
      ).json();
    expect(JSON.stringify(await send(2))).toContain(
      "Discord server access required",
    );
    expect(await send(4)).toEqual({ type: 8, data: { choices: [] } });
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(0);
  });
  it("opens /sharpen privately without creating a session, then validates and schedules the form submission", async () => {
    const member = {
      user: { id: userId, username: "Skater" },
      roles: [],
      permissions: "32",
    };
    const command = interaction({ data: { name: "sharpen" }, member });
    const response = await (await SELF.fetch(await signed(command))).json();
    expect(response).toMatchObject({
      type: 9,
      data: { custom_id: "sharpen:create", components: expect.any(Array) },
    });
    expect(
      (response as { data: { components: unknown[] } }).data.components,
    ).toHaveLength(5);
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(0);
    expect(outbound).not.toHaveBeenCalled();
    const form = (slots: string) =>
      interaction({
        type: 5,
        member,
        data: {
          custom_id: "sharpen:create",
          components: [
            ...[
              ["date", "2030-01-08"],
              ["time", "18:00"],
              ["description", "Team game"],
            ].map(([custom_id, value]) => ({
              type: 18,
              component: { type: 4, custom_id, value },
            })),
            {
              type: 18,
              component: { type: 3, custom_id: "slots", values: [slots] },
            },
            {
              type: 18,
              component: {
                type: 3,
                custom_id: "post_days_before",
                values: ["3"],
              },
            },
          ],
        },
      });
    expect(
      await (await SELF.fetch(await signed(form("99")))).json(),
    ).toMatchObject({ type: 4, data: { flags: COMPONENTS_V2 | 64 } });
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(0);
    const submit = form("5");
    const submitRequest = await signed(submit);
    expect(await (await SELF.fetch(submitRequest)).json()).toEqual({
      type: 5,
      data: { flags: 64 },
    });
    await SELF.fetch(await signed(submit));
    const sessions = (await workshop().dashboard(admin)).sessions;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      description: "Team game",
      capacity: 5,
      publishAt: Date.parse("2030-01-06T02:00:00Z") / 1000,
    });
  });
  it("answers a genuine ping and rejects altered or stale signed requests", async () => {
    const ping = await SELF.fetch(await signed({ type: 1 }));
    expect(await ping.json()).toEqual({ type: 1 });
    const stale = await SELF.fetch(await signed({ type: 1 }, 301));
    expect(stale.status).toBe(401);
    const valid = await signed({ type: 1 });
    const headers = new Headers(valid.headers);
    const altered = await SELF.fetch("https://sharpen.example/interactions", {
      method: "POST",
      headers,
      body: '{"type":2}',
    });
    expect(altered.status).toBe(401);
  });
  it("accepts a command, opens a native hollow modal, and persists the submitted booking", async () => {
    const create = creation();
    expect(await (await SELF.fetch(await signed(create))).json()).toEqual({
      type: 5,
    });
    await registerPlayer(userId, "fire-3_8");
    const reserve = interaction({
      type: 3,
      data: { custom_id: `sharpen:reserve:${create.id}` },
    });
    const modal = await (await SELF.fetch(await signed(reserve))).json();
    expect(modal).toMatchObject({ type: 9, data: { title: "Reserve a slot" } });
    const submit = interaction({
      type: 5,
      data: {
        custom_id: `sharpen:book:${create.id}`,
        components: [
          {
            type: 18,
            component: { type: 3, custom_id: "hollow", values: ["fire-3_8"] },
          },
        ],
      },
    });
    expect(await (await SELF.fetch(await signed(submit))).json()).toEqual({
      type: 5,
      data: { flags: 64 },
    });
    expect(
      (await workshop().dashboard(admin)).sessions[0]?.reservations[0]
        ?.hollow_id,
    ).toBe("fire-3_8");
  });
  it("accepts installation in another server and caps unsigned bodies", async () => {
    const cross = creation();
    cross.guild_id = nextId();
    expect(await (await SELF.fetch(await signed(cross))).json()).toMatchObject({
      type: 5,
    });
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(0);
    expect(
      (
        await SELF.fetch("https://sharpen.example/interactions", {
          method: "POST",
          body: "x".repeat(65537),
        })
      ).status,
    ).toBe(413);
  });
});

describe("dashboard authentication", () => {
  it("lists managed servers and scopes every dashboard and mutation to the selected server", async () => {
    const second = nextId();
    const outsider = nextId();
    const cookie = await operatorCookie();
    outbound.mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/api/v10/users/@me/guilds")
        return Response.json([
          { id: guildId, name: "First team" },
          { id: second, name: "Second team" },
          { id: outsider, name: "Other team" },
        ]);
      if (path.includes(`/guilds/${outsider}`))
        return new Response(null, { status: 404 });
      const guild = path.includes(`/guilds/${second}`) ? second : guildId;
      if (path.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Manager" } });
      if (path.endsWith("/roles"))
        return Response.json([
          { id: guild, name: "everyone", permissions: "32" },
        ]);
      if (path.endsWith("/channels")) return Response.json([]);
      if (path.endsWith(`/guilds/${guild}`))
        return Response.json({ owner_id: outsider });
      throw new Error("Unexpected network request");
    });
    const servers = await (
      await SELF.fetch("https://sharpen.example/api/servers", {
        headers: { Cookie: cookie },
      })
    ).json<{ servers: { id: string }[] }>();
    expect(servers.servers.map((server) => server.id)).toEqual([
      guildId,
      second,
    ]);
    const response = await SELF.fetch("https://sharpen.example/api/action", {
      method: "POST",
      headers: {
        Cookie: cookie,
        "X-Sharpen-Guild": second,
        Origin: "https://sharpen.example",
        "X-CSRF-Token": operator.csrf,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        requestId: crypto.randomUUID(),
        action: "usage",
        hollow: "radius-1_2",
        uses: 2,
      }),
    });
    expect(response.status).toBe(200);
    expect(
      (await namespace().getByName(second).dashboard(admin)).stats.ringUses,
    ).toBe(2);
    expect((await workshop().dashboard(admin)).stats.ringUses).toBe(0);
    const denied = await SELF.fetch("https://sharpen.example/api/dashboard", {
      headers: { Cookie: cookie, "X-Sharpen-Guild": outsider },
    });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({
      error:
        "You don’t have access to this server. Check your Discord account or ask a server admin.",
      code: "not-member",
    });
  });
  it("revokes dashboard access when an operator loses their Discord role", async () => {
    const role = nextId();
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { operatorRoleId: role },
    });
    const cookie = await operatorCookie();
    membership([role], false);
    expect(
      (
        await SELF.fetch("https://sharpen.example/api/dashboard", {
          headers: { Cookie: cookie, "X-Sharpen-Guild": guildId },
        })
      ).status,
    ).toBe(200);
    membership([], false);
    expect(
      (
        await SELF.fetch("https://sharpen.example/api/dashboard", {
          headers: { Cookie: cookie, "X-Sharpen-Guild": guildId },
        })
      ).status,
    ).toBe(403);
  });
  it("keeps an unacknowledged ring adjustment retryable but refuses an outdated form", async () => {
    membership();
    const headers = { Cookie: await operatorCookie() };
    const { id, epoch } = await workshop().equipmentDescriptor(admin, guildId);
    const form = {
      requestId: crypto.randomUUID(),
      action: "ring-remaining",
      hollow: "radius-1_2",
      remaining: 80,
      generation: 1,
      equipmentEpoch: epoch,
    };
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec(
        "INSERT INTO equipment_jobs(id,pool_id,kind,payload,next_attempt) VALUES(?,?,'usage',?,?)",
        "held",
        id,
        JSON.stringify({
          hollow: form.hollow,
          uses: 1,
          cycles: 8,
          generation: 1,
        }),
        Date.now() + 1000,
      );
    });
    const pending = await write(headers, form);
    expect(pending.status).toBe(503);
    expect(await pending.json()).toMatchObject({
      error: expect.stringContaining("still saving"),
      code: "still-saving",
    });
    vi.setSystemTime(Date.now() + 2000);
    expect((await write(headers, form)).status).toBe(200);
    expectLogs("request_failed:input");
    expect(
      (
        await write(headers, {
          ...form,
          requestId: crypto.randomUUID(),
          equipmentEpoch: epoch + 1,
        })
      ).status,
    ).toBe(400);
  });
  it("rejects invalid mutation data without changing stored usage", async () => {
    expectLogs("request_failed:input");
    membership();
    const cookie = await operatorCookie();
    const response = await SELF.fetch("https://sharpen.example/api/action", {
      method: "POST",
      headers: {
        Cookie: cookie,
        "X-Sharpen-Guild": guildId,
        "Content-Type": "application/json",
        Origin: "https://sharpen.example",
        "X-CSRF-Token": operator.csrf,
      },
      body: JSON.stringify({
        requestId: crypto.randomUUID(),
        action: "usage",
        hollow: "invalid",
        uses: 1,
      }),
    });
    expect(response.status).toBe(400);
    expect((await workshop().dashboard(admin)).stats.ringUses).toBe(0);
  });
  it("serves the Sharpening app and label links, and answers /scan with 404", async () => {
    for (const path of ["/apps/sharpening", "/s/0123456789AB"]) {
      const page = await SELF.fetch(`https://sharpen.example${path}`);
      expect(page.status, path).toBe(200);
      expect(page.headers.get("Content-Security-Policy"), path).toContain(
        "frame-ancestors 'self' https://discord.com",
      );
    }
    for (const path of [
      "/apps",
      "/apps/gameday",
      "/apps/gameday/abc_123",
      "/apps/gameday/team/players",
      "/apps/gameday/team/add-player",
    ]) {
      // A framed My apps is served; an unframed signed-out one goes to sign-in.
      const page = await SELF.fetch(`https://sharpen.example${path}`, {
        headers: { "Sec-Fetch-Dest": "iframe" },
      });
      expect(page.status, path).toBe(200);
      expect(page.headers.get("Content-Security-Policy"), path).toContain(
        "frame-ancestors 'self' https://discord.com",
      );
    }
    for (const path of [
      "/apps/gameday/team/players",
      "/apps/gameday/team/add-player",
    ])
      expect(dashboardPage(path), path).toBe(true);
    for (const path of [
      "/apps/gameday/team/",
      "/apps/gameday/team/players/x/y",
      "/apps/gameday/team/play.ers",
    ])
      expect(dashboardPage(path), path).toBe(false);
    const scan = await SELF.fetch("https://sharpen.example/scan?guild=1", {
      redirect: "manual",
    });
    expect(scan.status).toBe(404);
    expect(scan.headers.get("Location")).toBeNull();
  });
  it("keeps statistics private and applies restrictive browser headers", async () => {
    const response = await SELF.fetch("https://sharpen.example/api/dashboard");
    expect(response.status).toBe(401);
    expect(outbound).not.toHaveBeenCalled();
    const page = await SELF.fetch("https://sharpen.example/?frame_id=1");
    expect(page.status).toBe(200);
    expect(page.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'self' https://discord.com",
    );
    for (const headers of [page.headers, response.headers])
      expect(headers.get("Strict-Transport-Security")).toBe(
        "max-age=31536000; includeSubDomains",
      );
  });
  it("requires same-origin requests and the signed session's CSRF token for writes", async () => {
    membership();
    const cookie = await operatorCookie();
    const payload = JSON.stringify({
      requestId: crypto.randomUUID(),
      action: "usage",
      hollow: "radius-1_2",
      uses: 2,
    });
    const post = (origin: string, type: string, token = operator.csrf) =>
      SELF.fetch("https://sharpen.example/api/action", {
        method: "POST",
        headers: {
          Cookie: cookie,
          "X-Sharpen-Guild": guildId,
          "Content-Type": type,
          Origin: origin,
          "X-CSRF-Token": token,
        },
        body: payload,
      });
    const origin = "https://sharpen.example";
    expect(
      (await post("https://attacker.example", "application/json")).status,
    ).toBe(403);
    expect((await post(origin, "application/json", "wrong")).status).toBe(403);
    expect((await post(origin, "application/jsonx")).status).toBe(403);
    expect((await post(origin, "Application/JSON; charset=utf-8")).status).toBe(
      200,
    );
    expect((await workshop().dashboard(admin)).stats.ringUses).toBe(2);
  });
  it("asks for identify only and rejects a callback with a different state", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Failed to parse state",
    );
    const login = await SELF.fetch("https://sharpen.example/auth/discord", {
      headers: { "CF-Connecting-IP": "203.0.113.7" },
      redirect: "manual",
    });
    expect(login.status).toBe(302);
    const target = new URL(login.headers.get("Location") ?? "");
    expect(target.searchParams.get("scope")).toBe("identify");
    expect(target.searchParams.get("state")).toBeTruthy();
    const callback = await SELF.fetch(
      "https://sharpen.example/auth/callback/discord?code=test&state=wrong",
      {
        headers: {
          "CF-Connecting-IP": "203.0.113.7",
          Cookie: login.headers
            .getSetCookie()
            .map((line) => line.split(";")[0])
            .join("; "),
        },
        redirect: "manual",
      },
    );
    expect(callback.headers.get("Location")).toMatch(/^\/auth\/finish\?error=/);
    expect(outbound).not.toHaveBeenCalled();
  });
  it("rejects a tampered login cookie before making any Discord requests", async () => {
    const cookie = await operatorCookie();
    const bad = await SELF.fetch("https://sharpen.example/api/dashboard", {
      headers: { Cookie: `${cookie}tampered` },
    });
    expect(bad.status).toBe(401);
    expect(outbound).not.toHaveBeenCalled();
  });
});

describe("dashboard access control", () => {
  const listing = async (cookie: string) => {
    const response = await SELF.fetch("https://sharpen.example/api/servers", {
      headers: { Cookie: cookie },
    });
    return response.status === 200
      ? (await response.json<{ servers: { id: string }[] }>()).servers.map(
          (server) => server.id,
        )
      : response;
  };
  it("opens setup after Discord briefly rate limits membership", async () => {
    membership();
    outbound.mockResolvedValueOnce(
      Response.json({ retry_after: 0.001 }, { status: 429 }),
    );
    const response = await SELF.fetch("https://sharpen.example/api/setup", {
      headers: { Cookie: await operatorCookie(), "X-Sharpen-Guild": guildId },
    });
    expect(response.status).toBe(200);
    expect(memberLookups()).toBe(2);
  });
  it("denies timed-out and pending members until Discord lets them back in", async () => {
    const cookie = await operatorCookie();
    const profile = () =>
      SELF.fetch(`https://sharpen.example/api/profile?guild=${guildId}`, {
        headers: { Cookie: cookie },
      });
    membership([], true, {
      communication_disabled_until: new Date(Date.now() + 60_000).toISOString(),
    });
    const timedOut = await dashboard({ Cookie: cookie });
    expect(timedOut.status).toBe(403);
    const muted = {
      error: "You’re timed out in this server. Try again when it ends.",
      code: "timed-out",
    };
    expect(await timedOut.json()).toEqual(muted);
    const own = await profile();
    expect(own.status).toBe(403);
    expect(await own.json()).toEqual(muted);
    membership([], true, { pending: true });
    for (const response of [
      await dashboard({ Cookie: cookie }),
      await profile(),
    ]) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        error: "Finish joining this server in Discord, then try again.",
        code: "screening",
      });
    }
    // A bot, and somebody who is gone, have no way back in.
    membership([], true, { pending: true, user: { username: "A", bot: true } });
    expect(await (await profile()).json()).toMatchObject({
      code: "not-member",
    });
    membership([], true, {
      pending: false,
      communication_disabled_until: new Date(Date.now() - 1000).toISOString(),
    });
    expect((await dashboard({ Cookie: cookie })).status).toBe(200);
  });
  it.each([
    [
      "timed-out",
      () => ({
        communication_disabled_until: new Date(
          Date.now() + 60_000,
        ).toISOString(),
      }),
    ],
    ["screening", () => ({ pending: true })],
  ])(
    "keeps a %s member out of every list and write, and says the server is still theirs",
    async (code, member) => {
      const cookie = await operatorCookie();
      membership([], true, member());
      const list = async (path: string) =>
        (
          await SELF.fetch(`https://sharpen.example${path}`, {
            headers: { Cookie: cookie },
          })
        ).json();
      // The second answer comes from the list the session keeps for a moment.
      for (const _ of [1, 2])
        expect(await list("/api/profile-servers")).toEqual({
          servers: [],
          paused: [guildId],
          installUrl: expect.any(String),
        });
      expect(await list("/api/servers")).toMatchObject({ servers: [] });
      expect(await list("/api/apps")).not.toMatchObject({
        apps: expect.arrayContaining([
          expect.objectContaining({
            servers: [expect.objectContaining({ guildId })],
          }),
        ]),
      });
      const response = await write(
        { Cookie: cookie },
        { action: "usage", hollow: "radius-1_2", uses: 1 },
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code });
      expect((await workshop().dashboard(admin)).stats.ringUses).toBe(0);
      membership([], true);
      expect(await list("/api/profile-servers?refresh=1")).toEqual({
        servers: [{ id: guildId, name: "First team", icon: null }],
        installUrl: expect.any(String),
      });
    },
  );
  it("rechecks Discord role permissions before recording equipment usage", async () => {
    const cookie = await operatorCookie();
    membership([], true);
    expect((await dashboard({ Cookie: cookie })).status).toBe(200);
    membership([], false);
    const response = await write(
      { Cookie: cookie },
      { action: "usage", hollow: "radius-1_2", uses: 1 },
    );
    expect(response.ok).toBe(false);
    expect((await workshop().dashboard(admin)).stats.ringUses).toBe(0);
    membership([], true);
    expect(
      (
        await write(
          { Cookie: cookie },
          { action: "usage", hollow: "radius-1_2", uses: 1 },
        )
      ).status,
    ).toBe(200);
    expect((await workshop().dashboard(admin)).stats.ringUses).toBe(1);
  });
  it("applies the /sharpen organizer gate to dashboard scheduling", async () => {
    expectLogs("request_failed:input");
    const organizer = nextId();
    const operatorRole = nextId();
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { organizerRoleId: organizer, operatorRoleId: operatorRole },
    });
    const cookie = await operatorCookie();
    const schedule = {
      action: "schedule",
      channelId,
      daysBefore: 3,
      sessions: [
        {
          date: "2030-01-08",
          time: "18:00",
          description: "Team game",
          slots: 5,
        },
      ],
    };
    membership([operatorRole], false);
    const blocked = await write({ Cookie: cookie }, schedule);
    expect(blocked.status).toBe(400);
    expect(await blocked.json()).toEqual({
      error: SCHEDULE_REFUSED,
    });
    membership([organizer], false);
    const submission = { ...schedule, requestId: crypto.randomUUID() };
    const first = await write({ Cookie: cookie }, submission);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ created: 1 });
    await evictDurableObject(workshop());
    const replay = await write({ Cookie: cookie }, submission);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ created: 1 });
    expect(
      (
        await write(
          { Cookie: cookie },
          { action: "usage", hollow: "radius-1_2", uses: 1 },
        )
      ).status,
    ).toBe(403);
    const beforeListing = outbound.mock.calls.length;
    const view = await dashboard({ Cookie: cookie });
    expect(view.status).toBe(200);
    // One Discord role snapshot serves both channel visibility and the role picker.
    expect(
      outbound.mock.calls
        .slice(beforeListing)
        .filter(([url]) => String(url).endsWith(`/guilds/${guildId}/roles`)),
    ).toHaveLength(1);
    const form = await view.json<Record<string, Record<string, unknown>>>();
    expect(form).toMatchObject({
      schedulingOnly: true,
      sessions: [],
      people: [],
      requests: [],
      channels: [{ id: channelId, name: "team" }],
      settings: { announcementDaysBefore: 3, maxSlots: 20 },
    });
    expect(form).not.toHaveProperty("equipment");
    expect(form.settings).not.toHaveProperty("operatorRoleId");
    expect(await listing(cookie)).toEqual([guildId]);
    const listed = await (
      await SELF.fetch("https://sharpen.example/api/servers", {
        headers: { Cookie: cookie },
      })
    ).json<{ servers: object[] }>();
    expect(listed.servers).toEqual([
      expect.objectContaining({ id: guildId, manager: false, scheduler: true }),
    ]);
    membership([], false);
    expect((await dashboard({ Cookie: cookie })).status).toBe(403);
    expect((await write({ Cookie: cookie }, schedule)).status).toBe(403);
    const { sessions, stats } = await workshop().dashboard(admin);
    expect(sessions).toHaveLength(1);
    expect(stats.ringUses).toBe(0);
  });
  it("revokes cookie and Activity sessions on logout, across restarts, without ending other sessions", async () => {
    membership();
    const cookie = await operatorCookie();
    // A browser holds the cache cookie too; a write served from it would outlive the sign-out.
    const other = (await signedIn({ id: userId, name: "Operator" })).browser;
    const activity = await signedIn(
      { id: userId, name: "Operator" },
      { audience: "activity" },
    );
    const bearer = activity.authorization as string;
    const logout = (headers: Record<string, string>) =>
      SELF.fetch("https://sharpen.example/api/logout", {
        method: "POST",
        headers: {
          ...headers,
          Origin: "https://sharpen.example",
          "X-CSRF-Token": headers.Authorization ? activity.csrf : operator.csrf,
          "Content-Type": "application/json",
        },
      });
    // Signing out deletes only that session's row in the accounts database.
    const rows = async () =>
      (
        await env.ACCOUNTS.prepare(
          'SELECT count(*) AS n FROM "session" WHERE "userId" = ?',
        )
          .bind(operator.accountId)
          .first<{ n: number }>()
      )?.n;
    expect(await rows()).toBe(3);
    expect((await dashboard({ Cookie: cookie })).status).toBe(200);
    expect((await logout({ Cookie: cookie })).status).toBe(200);
    expect(await rows()).toBe(2);
    const lookups = memberLookups();
    expect((await dashboard({ Cookie: cookie })).status).toBe(401);
    expect((await listing(cookie)) as Response).toHaveProperty("status", 401);
    expect((await logout({ Cookie: cookie })).status).toBe(401);
    expect(memberLookups()).toBe(lookups);
    expect((await dashboard({ Cookie: other })).status).toBe(200);
    expect((await dashboard({ Authorization: bearer })).status).toBe(200);
    expect((await logout({ Authorization: bearer })).status).toBe(200);
    expect((await dashboard({ Authorization: bearer })).status).toBe(401);
    // A sign-out handled elsewhere deletes the row, so the next read refuses at once.
    await endSession(
      new Request("https://sharpen.example/api/logout", {
        headers: { Cookie: other },
      }),
      env as unknown as Env,
    );
    expect(
      (
        await write(
          { Cookie: other },
          { action: "usage", hollow: "radius-1_2", uses: 1 },
        )
      ).status,
    ).toBe(401);
    // A page read may trust the 30-second cache; the token alone has none to trust.
    expect(
      (await dashboard({ Cookie: other.split("; ")[0] as string })).status,
    ).toBe(401);
  });
  it("tells a signed-in browser its CSRF token, and a signed-out one to sign in", async () => {
    membership();
    const session = (headers: Record<string, string> = {}) =>
      SELF.fetch("https://sharpen.example/api/session", { headers });
    expect((await session()).status).toBe(401);
    const response = await session({ Cookie: await operatorCookie() });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ csrf: operator.csrf });
  });
  it("refuses an oversized sign-out form without revoking the session", async () => {
    const cookie = await operatorCookie();
    const request = (form: FormData) =>
      SELF.fetch("https://sharpen.example/auth/logout", {
        method: "POST",
        headers: { Origin: "https://sharpen.example", Cookie: cookie },
        body: form,
        redirect: "manual",
      });
    const form = new FormData();
    form.set("csrf", operator.csrf);
    form.set("padding", "x".repeat(8192));
    expect((await request(form)).status).toBe(403);
    form.delete("padding");
    expect((await request(form)).status).toBe(303);
  });
  it("signs out from a server-rendered access page with a per-session form token", async () => {
    membership();
    const cookie = await operatorCookie();
    const page = (headers: Record<string, string> = {}) =>
      SELF.fetch("https://sharpen.example/nowhere", {
        headers: { Accept: "text/html", ...headers },
      });
    const post = (
      body: Record<string, string>,
      headers: Record<string, string> = {},
    ) =>
      SELF.fetch("https://sharpen.example/auth/logout", {
        method: "POST",
        redirect: "manual",
        headers: {
          Origin: "https://sharpen.example",
          "Content-Type": "application/x-www-form-urlencoded",
          ...headers,
        },
        body: new URLSearchParams(body),
      });
    expect(await (await page()).text()).not.toContain("/auth/logout");
    const html = await (await page({ Cookie: cookie })).text();
    expect(html).toContain('action="/auth/logout"');
    expect(html).toContain(`name="csrf" value="${operator.csrf}"`);
    // Wrong token, missing token and a foreign origin are refused and keep the session.
    expect(
      (await post({ csrf: "wrong-token!!!!" }, { Cookie: cookie })).status,
    ).toBe(403);
    expect((await post({}, { Cookie: cookie })).status).toBe(403);
    expect(
      (
        await post(
          { csrf: operator.csrf },
          { Cookie: cookie, Origin: "https://evil.example" },
        )
      ).status,
    ).toBe(403);
    expect((await post({ csrf: operator.csrf })).status).toBe(403);
    expect((await dashboard({ Cookie: cookie })).status).toBe(200);
    const done = await post({ csrf: operator.csrf }, { Cookie: cookie });
    expect(done.status).toBe(303);
    expect(done.headers.get("Location")).toBe("/");
    expect(done.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect((await dashboard({ Cookie: cookie })).status).toBe(401);
    expect(
      (await post({ csrf: operator.csrf }, { Cookie: cookie })).status,
    ).toBe(403);
    expect(await (await page({ Cookie: cookie })).text()).not.toContain(
      "/auth/logout",
    );
  });
  it("serves each session's server list from a short cache while every server request rechecks Discord", async () => {
    const cookie = await operatorCookie();
    // A browser holds the cache cookie too; a write served from it would outlive the sign-out.
    const other = (await signedIn({ id: userId, name: "Operator" })).browser;
    membership();
    expect(await listing(cookie)).toEqual([guildId]);
    expect(await listing(cookie)).toEqual([guildId]);
    expect(memberLookups()).toBe(1);
    expect(await listing(other)).toEqual([guildId]);
    expect(memberLookups()).toBe(2);
    membership([], false);
    // Role permission bits are cached for a minute.
    vi.setSystemTime(Date.now() + 61_000);
    expect((await dashboard({ Cookie: cookie })).status).toBe(403);
    expect(memberLookups()).toBe(3);
    expect(await listing(cookie)).toEqual([]);
    expect(memberLookups()).toBe(4);
    membership();
    expect(await listing(cookie)).toEqual([]);
    expect(memberLookups()).toBe(4);
    vi.setSystemTime(Date.now() + 61_000);
    expect(await listing(cookie)).toEqual([guildId]);
    expect(memberLookups()).toBe(5);
  });
  it("removes a revoked membership from the server picker after a Game Day read", async () => {
    const cookie = await operatorCookie();
    membership();
    expect(await listing(cookie)).toEqual([guildId]);
    membership([], true, { pending: true });
    const bench = await SELF.fetch(
      `https://sharpen.example/api/gameday/bench/subs?guild=${guildId}`,
      {
        headers: { Cookie: cookie },
      },
    );
    expect(bench.status).toBe(403);
    expect(await listing(cookie)).toEqual([]);
  });
  it("rate-limits uncached server lookups per session", async () => {
    const cookie = await operatorCookie();
    membership([], false);
    for (let i = 0; i < 10; i++) {
      expect(await listing(cookie)).toEqual([]);
      expect((await dashboard({ Cookie: cookie })).status).toBe(403);
    }
    const lookups = memberLookups();
    const limited = (await listing(cookie)) as Response;
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
    expect(memberLookups()).toBe(lookups);
    vi.setSystemTime(Date.now() + 60_000);
    expect(await listing(cookie)).toEqual([]);
  });
  it("distinguishes a temporary access check failure from denied access", async () => {
    outbound.mockImplementation(
      async () => new Response(null, { status: 502 }),
    );
    const response = await dashboard({ Cookie: await operatorCookie() });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "We couldn’t check your Discord access. Try again in a moment.",
    });
  });
  it("answers 503 when the server list cannot be checked", async () => {
    const cookie = await operatorCookie();
    outbound.mockResolvedValue(new Response("Unavailable", { status: 502 }));
    for (const path of ["/api/servers", "/api/profile-servers"]) {
      const response = await SELF.fetch(`https://sharpen.example${path}`, {
        headers: { Cookie: cookie },
      });
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: "We couldn’t load your Discord servers. Try again in a moment.",
      });
    }
  });
});
