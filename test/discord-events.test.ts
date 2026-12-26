import {
  env,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { discordEvent } from "../src/discord/events";
import type { Env } from "../src/env";
import { registerEvents } from "../src/registration";
import { nextId } from "./helpers";
import { partsOf } from "./message-aggregate";
import { expectLogs, outbound } from "./setup";

const applicationId = "100000000000000001";
const address = "https://sharpen.example/discord/events";

const bytes = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (part) => Number.parseInt(part, 16));
async function signed(
  payload: unknown,
  { age = 0, to = address, forged = false } = {},
) {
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
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000) - age);
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "Ed25519",
      key,
      new TextEncoder().encode(timestamp + body + (forged ? " " : "")),
    ),
  );
  return new Request(to, {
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

const authorized = (
  guild: string,
  user = nextId(),
  data: object = {},
  event: object = {},
) => ({
  version: 1,
  application_id: applicationId,
  type: 1,
  event: {
    type: "APPLICATION_AUTHORIZED",
    // Discord's own form: UTC with microseconds and no zone.
    timestamp: new Date().toISOString().replace("Z", "000"),
    data: {
      integration_type: 0,
      scopes: ["bot", "applications.commands"],
      user: { id: user, username: "shoresy" },
      guild: { id: guild, name: "Ice Owls" },
      ...data,
    },
    ...event,
  },
});
const post = async (payload: unknown, options?: Parameters<typeof signed>[1]) =>
  SELF.fetch(await signed(payload, options));
const workshop = (guild: string) => env.WORKSHOPS.getByName(guild);
const inside = <T>(guild: string, read: (state: DurableObjectState) => T) =>
  runInDurableObject(workshop(guild), (_, state) => read(state));
const queued = (guild: string) =>
  inside(guild, (state) =>
    state.storage.sql
      .exec<{ id: string; module: string; ring: string; user_id: string }>(
        "SELECT id, module, ring, user_id FROM notices",
      )
      .toArray(),
  );
const stored = (guild: string) =>
  inside(guild, (state) => ({
    guild: state.storage.kv.get("guild-id"),
    notices: state.storage.sql.exec("SELECT 1 FROM notices").toArray().length,
    receipts: state.storage.sql
      .exec("SELECT 1 FROM mutations WHERE id = 'installed'")
      .toArray().length,
  }));
const nothing = { guild: undefined, notices: 0, receipts: 0 };

type Call = { url: string; body: Record<string, unknown> };
function discord(refuse = false) {
  const calls: Call[] = [];
  outbound.mockImplementation(async (url, init) => {
    calls.push({
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : {},
    });
    return refuse && String(url).endsWith("/messages")
      ? new Response("{}", { status: 403 })
      : Response.json({ id: nextId() });
  });
  return () => calls.filter((call) => call.url.endsWith("/messages"));
}
const deliver = (guild: string) => runDurableObjectAlarm(workshop(guild));

describe("the event that Sharpen was added", () => {
  it("answers in order: method, size, keys, signature, ping, application", async () => {
    const guild = nextId();
    expect((await SELF.fetch(address)).status).toBe(405);
    expect((await post(" ".repeat(70_000))).status).toBe(413);
    const bare = { ...env, DISCORD_PUBLIC_KEY: "" } as unknown as Env;
    expect(
      (await discordEvent(await signed(authorized(guild)), bare)).status,
    ).toBe(503);
    expect((await post(authorized(guild), { forged: true })).status).toBe(401);
    expect((await post("not json", { forged: true })).status).toBe(401);
    expect((await post({ type: 0 })).status).toBe(204);
    expect(
      (await post({ ...authorized(guild), application_id: nextId() })).status,
    ).toBe(403);
    expect(await stored(guild)).toEqual(nothing);
  });

  it("is served only where interactions are", async () => {
    const guild = nextId();
    const to = "https://go.sharpen.here/discord/events";
    expect((await post(authorized(guild), { to })).status).toBe(404);
    expect(await stored(guild)).toEqual(nothing);
  });

  it("takes a signature up to 15 minutes old, here only", async () => {
    const guild = nextId();
    expect((await post(authorized(guild), { age: 16 * 60 })).status).toBe(401);
    expect(await stored(guild)).toEqual(nothing);
    expect((await post(authorized(guild), { age: 14 * 60 })).status).toBe(204);
    expect(await queued(guild)).toHaveLength(1);
    const to = "https://sharpen.example/interactions";
    expect((await post({ type: 1 }, { to, age: 6 * 60 })).status).toBe(401);
  });

  it("queues one message to the adder, once, also twice at once", async () => {
    const [first, second] = [nextId(), nextId()];
    const adder = nextId();
    const event = authorized(first, adder);
    expect((await post(event)).status).toBe(204);
    expect((await post(event)).status).toBe(204);
    expect(await queued(first)).toEqual([
      {
        id: `welcome:${first}`,
        module: "core",
        ring: "setup.welcome",
        user_id: adder,
      },
    ]);
    const both = authorized(second);
    await Promise.all([post(both), post(both)]);
    expect(await queued(second)).toHaveLength(1);
    expect(await stored(second)).toEqual({
      guild: second,
      notices: 1,
      receipts: 1,
    });
  });

  it("sends the message with every module off and keeps the channel", async () => {
    const guild = nextId();
    const adder = nextId();
    await inside(guild, (state) =>
      state.storage.kv.put("modules", {
        sharpening: { on: false, at: 0, by: "test" },
        team: { on: false, at: 0, by: "test" },
        "stick-puck": { on: false, at: 0, by: "test" },
      }),
    );
    const sends = discord();
    await post(authorized(guild, adder));
    await deliver(guild);
    expect(sends()).toHaveLength(1);
    const { lines, controls } = partsOf(sends()[0]?.body);
    expect(lines.join("\n")).toContain(
      "Ice Owls: Sharpen is in. Which club plays here?",
    );
    expect(JSON.stringify(controls)).toContain(
      `https://sharpen.example/setup?guild=${guild}"`,
    );
    expect(sends()[0]?.body.allowed_mentions).toEqual({ parse: [] });
    expect(await queued(guild)).toEqual([]);
    expect(
      await inside(guild, (state) =>
        state.storage.sql
          .exec("SELECT user_id FROM dm_channels WHERE channel_id IS NOT NULL")
          .toArray(),
      ),
    ).toEqual([{ user_id: adder }]);
  });

  it("drops the message when direct messages are closed, with set-up still offered", async () => {
    const guild = nextId();
    const sends = discord(true);
    await post(authorized(guild));
    await deliver(guild);
    expect(sends()).toHaveLength(1);
    expect(await queued(guild)).toEqual([]);
    await deliver(guild);
    expect(sends()).toHaveLength(1);
    expect(
      await inside(guild, (state) => [
        state.storage.kv.get("settings"),
        state.storage.kv.get("onboarding"),
      ]),
    ).toEqual([undefined, undefined]);
  });

  it("says nothing once the set-up is done, also to a message still waiting", async () => {
    const [done, meanwhile] = [nextId(), nextId()];
    const finish = (guild: string) =>
      inside(guild, (state) =>
        state.storage.kv.put("onboarding", { finished_at: 1, owners: {} }),
      );
    await finish(done);
    expect((await post(authorized(done))).status).toBe(204);
    expect(await queued(done)).toEqual([]);
    const sends = discord();
    await post(authorized(meanwhile));
    await finish(meanwhile);
    await deliver(meanwhile);
    expect(sends()).toEqual([]);
    expect(await queued(meanwhile)).toEqual([]);
  });

  it("does nothing for a paused or a review server", async () => {
    const paused = nextId();
    await inside(paused, (state) =>
      state.storage.kv.put("suspended", { at: 0, by: "test" }),
    );
    expect((await post(authorized(paused))).status).toBe(204);
    expect(await stored(paused)).toEqual(nothing);
    const review = `9${"0".repeat(19)}`;
    expect((await post(authorized(review))).status).toBe(204);
    expect(await stored(review)).toEqual(nothing);
  });

  it.each([
    ["a user install", { integration_type: 1 }, {}],
    ["no server", { guild: undefined }, {}],
    ["no bot scope", { scopes: ["applications.commands"] }, {}],
    ["an adder that is a bot", { user: { id: "1".repeat(18), bot: true } }, {}],
    ["an id that is no snowflake", { user: { id: "@me" } }, {}],
    ["a day old", {}, { timestamp: "2020-01-01T00:00:00.000000" }],
    ["no time", {}, { timestamp: undefined }],
    ["another event", {}, { type: "APPLICATION_DEAUTHORIZED" }],
  ])("does nothing for %s", async (_, data, event) => {
    const guild = nextId();
    const sent = authorized(guild, nextId(), data, event);
    expect((await post(sent)).status).toBe(204);
    expect(await stored(guild)).toEqual(nothing);
  });

  it("does nothing for an interaction here, or for an event at the other address", async () => {
    const guild = nextId();
    for (const type of [1, 2, 3])
      expect(
        (
          await post({
            type,
            application_id: applicationId,
            guild_id: guild,
            member: { user: { id: nextId() } },
          })
        ).status,
      ).toBe(204);
    const to = "https://sharpen.example/interactions";
    const answer = await post(authorized(guild), { to });
    expect(await answer.json()).toEqual({ type: 1 });
    expect(await stored(guild)).toEqual(nothing);
  });

  const failing = (sharpenAdded: () => Promise<unknown>) =>
    ({
      ...env,
      WORKSHOPS: { getByName: () => ({ sharpenAdded }) },
    }) as unknown as Env;

  it("answers 503 when the server cannot take it, and takes the next delivery", async () => {
    expectLogs("discord_welcome_failed");
    const guild = nextId();
    const event = authorized(guild);
    const broken = failing(() => Promise.reject(new Error("unavailable")));
    expect((await discordEvent(await signed(event), broken)).status).toBe(503);
    expect((await post(event)).status).toBe(204);
    expect(await queued(guild)).toHaveLength(1);
  });

  it("answers 503 when the server takes longer than two seconds", async () => {
    expectLogs("discord_welcome_failed");
    let asked = () => {};
    const called = new Promise<void>((resolve) => {
      asked = resolve;
    });
    const silent = failing(() => {
      asked();
      return new Promise(() => {});
    });
    const request = await signed(authorized(nextId()));
    const answer = discordEvent(request, silent);
    await called;
    await vi.advanceTimersByTimeAsync(2000);
    expect((await answer).status).toBe(503);
  });

  it("keeps a server's name plain", async () => {
    const guild = nextId();
    const sends = discord();
    await post(
      authorized(guild, nextId(), {
        guild: { id: guild, name: "**@everyone** [x](y)" },
      }),
    );
    await deliver(guild);
    const text = partsOf(sends()[0]?.body).lines.join("\n");
    expect(text).toContain("everyone x \\(y\\): Sharpen is in");
    expect(text).not.toContain("@everyone");
    expect(text).not.toContain("](");
    expect(sends()[0]?.body.allowed_mentions).toEqual({ parse: [] });
  });
});

describe("registering the event", () => {
  it("sets the address, the event and the install set, and reads the status back", async () => {
    const sent: { method: string; url: string; body?: unknown }[] = [];
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async (url, init) => {
        sent.push({
          method: String(init?.method),
          url: String(url),
          ...(init?.body && { body: JSON.parse(String(init.body)) }),
        });
        return Response.json({
          event_webhooks_status: init?.method === "PATCH" ? 2 : 1,
          integration_types_config: { "1": { oauth2_install_params: null } },
        });
      });
    expect(await registerEvents("test-only", address, 68608n, request)).toBe(2);
    const url = "https://discord.com/api/v10/applications/@me";
    const install = {
      scopes: ["bot", "applications.commands"],
      permissions: "68608",
    };
    expect(sent).toEqual([
      { method: "GET", url },
      {
        method: "PATCH",
        url,
        body: {
          event_webhooks_url: address,
          event_webhooks_status: 2,
          event_webhooks_types: ["APPLICATION_AUTHORIZED"],
          integration_types_config: {
            "0": { oauth2_install_params: install },
            "1": { oauth2_install_params: null },
          },
          install_params: install,
        },
      },
    ]);
  });
});
