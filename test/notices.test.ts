import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { enqueueNotice, postNonce } from "../src/core/delivery";
import type { Module } from "../src/core/module";
import { deliveryMessage, nextId, workshop } from "./helpers";
import { partsOf } from "./message-aggregate";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const control = { on: true };
const working: Module = {
  id: "team",
  migrations: [],
  enabled: () => control.on,
  owns: () => false,
  route: () => ({}),
  posts: {},
  wake: () => [],
  tick: async () => {},
};
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(working);
});
afterAll(() => restore());
beforeEach(() => {
  control.on = true;
});

type Call = { method: string; url: string; body: Record<string, unknown> };
const calls: Call[] = [];
function discord(fail: (call: Call) => Response | undefined = () => undefined) {
  calls.length = 0;
  outbound.mockImplementation(async (url, init) => {
    const call = {
      method: String(init?.method),
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : {},
    };
    calls.push(call);
    return fail(call) ?? Response.json({ id: nextId() });
  });
}
const sends = () => calls.filter((c) => c.url.endsWith("/messages"));
const sentText = () => sends().map((c) => partsOf(c.body).lines[1]);
const channels = () =>
  calls.filter((c) => c.url.endsWith("/users/@me/channels"));
const enqueue = async (
  id: string,
  userId: string,
  module: string,
  content = id,
  extra: { replace?: boolean } = {},
) =>
  runInDurableObject(workshop(), async (instance, state) => {
    enqueueNotice(state.storage, {
      id,
      userId,
      ring: "dm.linked",
      startsAt: null,
      module,
      message: deliveryMessage(content),
      at: 0,
      ...extra,
    });
    await (instance as unknown as { schedule(): Promise<void> }).schedule();
  });
const alarm = () => runDurableObjectAlarm(workshop());
const pending = () =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql
      .exec<{
        id: string;
        module: string;
        next_attempt: number;
      }>("SELECT id, module, next_attempt FROM notices ORDER BY id")
      .toArray(),
  );
const dmRow = (user: string) =>
  runInDurableObject(
    workshop(),
    (_, state) =>
      state.storage.sql
        .exec<{ channel_id: string | null; blocked_at: number | null }>(
          "SELECT channel_id, blocked_at FROM dm_channels WHERE user_id = ?",
          user,
        )
        .toArray()[0],
  );
const wake = () =>
  runInDurableObject(workshop(), async (instance, state) => {
    await (instance as unknown as { schedule(): Promise<void> }).schedule();
    return state.storage.getAlarm();
  });

describe("notices", () => {
  it("keeps the sharpening DM exactly as before", async () => {
    discord();
    await enqueue(
      "sharpen:user:1234567890123456789012345678",
      "u1",
      "sharpening",
    );
    await alarm();
    expect(channels()).toHaveLength(1);
    expect(sends()[0]?.body).toEqual({
      ...deliveryMessage("sharpen:user:1234567890123456789012345678"),
      flags: 32768 | 4096,
      nonce: "1234567890123456789012345678".slice(-25),
      enforce_nonce: true,
    });
    expect(await dmRow("u1")).toBeUndefined();
    expect(await pending()).toEqual([]);
  });

  it("sends sharpening first, caps team at 10 a pass and opens each DM once", async () => {
    discord();
    for (let i = 0; i < 25; i++)
      await enqueue(
        `game:g:nudge:1:${String(i).padStart(2, "0")}`,
        `p${i % 3}`,
        "team",
      );
    await enqueue("sharpen:late", "s1", "sharpening");
    await alarm();
    expect(sentText()[0]).toBe("sharpen:late");
    expect(sends()).toHaveLength(11);
    expect(channels()).toHaveLength(4);
    expect(await pending()).toHaveLength(15);
    await alarm();
    await alarm();
    expect(await pending()).toEqual([]);
    expect(channels()).toHaveLength(4);
    expect(sends()[1]?.body.nonce).toBe(
      await postNonce("game:g:nudge:1:00", 0),
    );
  });

  it("records a 403 and skips later notices to that user", async () => {
    discord((c) =>
      c.url.endsWith("/messages")
        ? new Response("{}", { status: 403 })
        : undefined,
    );
    await enqueue("game:g:gameday:u9", "u9", "team");
    await alarm();
    expect((await dmRow("u9"))?.blocked_at).toBe(Date.now());
    expect(await pending()).toEqual([]);
    discord();
    await enqueue("ca:a1:u9", "u9", "team");
    await alarm();
    expect(calls).toEqual([]);
    expect(await pending()).toEqual([]);
  });

  it("forgets a cached channel Discord no longer knows and retries", async () => {
    discord();
    await enqueue("offer:s:u5", "u5", "team");
    await alarm();
    const cached = (await dmRow("u5"))?.channel_id;
    expect(cached).toBeTruthy();
    discord((c) =>
      c.url.includes(`/channels/${cached}/messages`)
        ? new Response("{}", { status: 404 })
        : undefined,
    );
    await enqueue("offer:s2:u5", "u5", "team");
    await alarm();
    expect((await dmRow("u5"))?.channel_id).toBeNull();
    discord();
    await alarm();
    expect(sends()).toHaveLength(1);
    expect(await pending()).toEqual([]);
  });

  it("holds every notice during a global rate limit", async () => {
    expectLogs("discord_delivery_retry");
    discord(
      () =>
        new Response(JSON.stringify({ retry_after: 30, global: true }), {
          status: 429,
          headers: { "retry-after": "30" },
        }),
    );
    await enqueue("sharpen:held", "h1", "sharpening");
    await enqueue("game:g:gameday:h2", "h2", "team");
    await alarm();
    const first = calls.length;
    expect(first).toBe(1);
    expect(await pending()).toHaveLength(2);
    expect(await wake()).toBeGreaterThanOrEqual(Date.now() + 30_000);
    discord();
    await alarm();
    expect(calls).toEqual([]);
    expect(await pending()).toHaveLength(2);
  });

  it("ignores a duplicate notice and replaces an undelivered one on request", async () => {
    await enqueue("lineup:g:u7", "u7", "team", "first");
    await enqueue("lineup:g:u7", "u7", "team", "second");
    discord();
    await alarm();
    expect(sentText()).toEqual(["first"]);
    await enqueue("lineup:g:u8", "u8", "team", "first");
    await enqueue("lineup:g:u8", "u8", "team", "second", { replace: true });
    await alarm();
    expect(sentText()).toEqual(["first", "second"]);
  });

  it("keeps ids distinct per recipient", async () => {
    await enqueue("game:g:gameday:a", "a", "team");
    await enqueue("game:g:gameday:b", "b", "team");
    expect(await pending()).toHaveLength(2);
  });

  it("delivers what was queued before a restart", async () => {
    await enqueue("game:g:gameday:r1", "r1", "team");
    await evictDurableObject(workshop());
    discord();
    await alarm();
    expect(sends()).toHaveLength(1);
    expect(await pending()).toEqual([]);
  });

  it("runs the previous Worker version's notice insert on the new schema", async () => {
    await runInDurableObject(workshop(), async (instance, state) => {
      state.storage.sql.exec(
        "INSERT OR IGNORE INTO notices (id, user_id, message, next_attempt) VALUES (?, ?, ?, ?)",
        "old:1",
        "o1",
        JSON.stringify(deliveryMessage("old")),
        0,
      );
      await (instance as unknown as { schedule(): Promise<void> }).schedule();
    });
    expect((await pending())[0]).toMatchObject({
      id: "old:1",
      module: "sharpening",
    });
    discord();
    await alarm();
    expect(sends()).toHaveLength(1);
  });

  it("leaves team notices alone while teams are off", async () => {
    await enqueue("game:g:gameday:z", "z", "team");
    await enqueue("sharpen:z", "z", "sharpening");
    control.on = false;
    discord();
    await alarm();
    expect(sentText()).toEqual(["sharpen:z"]);
    expect(await pending()).toHaveLength(1);
  });
});
