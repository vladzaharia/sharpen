import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  MODULE_TICK_INTERVAL_MS,
  moduleWake,
  postNonce,
  runModuleStep,
} from "../src/core/delivery";
import type { Core, Module, PostKind } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import {
  creation,
  deliveryMessage,
  due,
  nextId,
  registeredHandle,
  sentJson,
  verifyPosted,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

// A working team module whose hooks the tests steer; in broken mode the throwing stub steps aside for this file.
const control = {
  tick: vi.fn<(core: Core) => Promise<void>>(),
  wake: vi.fn<() => number[]>(),
  phase: "a",
  repost: false,
  mentions: undefined as string[] | undefined,
  words: "Card",
};
const kind: PostKind = {
  ring: "change.unreached",
  render: () => deliveryMessage(control.words),
  phase: () => control.phase,
  edges: () => [],
  mentions: () =>
    control.mentions
      ? { parse: [], roles: control.mentions }
      : (undefined as never),
  repost: () => control.repost,
};
const working: Module = {
  id: "team",
  migrations: [],
  enabled: () => true,
  owns: () => false,
  route: () => ({}),
  posts: { "test-card": kind },
  wake: () => control.wake(),
  tick: (core) => control.tick(core),
};
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(working);
});
afterAll(() => restore());
beforeEach(() => {
  control.tick.mockReset().mockResolvedValue(undefined);
  control.wake.mockReset().mockReturnValue([]);
  control.phase = "a";
  control.repost = false;
  control.mentions = undefined;
  control.words = "Card";
});

type Call = { method: string; url: string; body: Record<string, unknown> };
const calls: Call[] = [];
function discord(fail: (call: Call) => number | undefined = () => undefined) {
  calls.length = 0;
  outbound.mockImplementation(async (url, init) => {
    const call = {
      method: String(init?.method),
      url: String(url),
      body: init?.body ? sentJson(init.body) : {},
    };
    calls.push(call);
    const status = fail(call);
    if (status) return new Response("{}", { status });
    if (call.method === "DELETE") return new Response(null, { status: 204 });
    return Response.json({ id: nextId() });
  });
}
const insert = (
  overrides: Partial<{
    id: string;
    module: string;
    kind: string;
    channel: string;
    publishAt: number;
    messageId: string | null;
    phase: string;
    repost: number;
    generation: number;
  }> = {},
) => {
  const row = {
    id: nextId(),
    module: "team",
    kind: "test-card",
    channel: nextId(),
    publishAt: 0,
    messageId: null,
    phase: "",
    repost: 0,
    generation: 0,
    ...overrides,
  };
  return runInDurableObject(workshop(), (_instance, state) => {
    state.storage.sql.exec(
      "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, published_phase, repost, generation) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)",
      row.id,
      row.kind,
      row.channel,
      row.messageId,
      Date.now() + 86_400_000,
      row.publishAt,
      row.module,
      row.phase,
      row.repost,
      row.generation,
    );
    recordVerified(state.storage, [row.channel]);
    return row;
  });
};
const stored = (id: string) =>
  runInDurableObject(
    workshop(),
    (_instance, state) =>
      state.storage.sql
        .exec<{
          message_id: string | null;
          generation: number;
          repost: number;
          attempts: number;
        }>(
          "SELECT message_id, generation, repost, attempts FROM posts WHERE id = ?",
          id,
        )
        .toArray()[0],
  );
const alarmAt = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.getAlarm(),
  );
const backoff = (step: string) =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.kv.get<{ until: number; n: number }>(
      `module-backoff:team:${step}`,
    ),
  );
const run = async () => {
  await runInDurableObject(workshop(), (_instance, state) =>
    state.storage.setAlarm(Date.now()),
  );
  await runDurableObjectAlarm(workshop());
};

describe("module tick and wake", () => {
  it("runs the tick after the sharpening posts and notices", async () => {
    discord();
    const create = creation();
    await registeredHandle(create);
    await due();
    control.tick.mockImplementation(async () => {
      expect(calls.length).toBeGreaterThan(0);
    });
    await run();
    expect(control.tick).toHaveBeenCalledTimes(1);
  });

  it("a throwing tick is logged, backed off per step, and never delays sharpening or loops the alarm", async () => {
    expectLogs("module_tick_failed");
    discord();
    control.tick.mockRejectedValue(new Error("boom"));
    const create = creation();
    await registeredHandle(create);
    await due();
    await run();
    expect(calls).toHaveLength(1);
    const first = await backoff("tick");
    expect(first?.n).toBe(1);
    expect(first?.until).toBeGreaterThan(Date.now());
    // The alarm waits for the backoff; it does not spin.
    expect(await alarmAt()).toBeGreaterThanOrEqual(first?.until ?? Infinity);
    await run();
    expect(control.tick).toHaveBeenCalledTimes(1);
    vi.setSystemTime((first?.until ?? 0) + 1);
    await run();
    expect(control.tick).toHaveBeenCalledTimes(2);
    const second = await backoff("tick");
    expect(second?.n).toBe(2);
    expect((second?.until ?? 0) - Date.now()).toBeGreaterThan(60_000);
    // A tick that recovers clears its backoff.
    control.tick.mockResolvedValue(undefined);
    vi.setSystemTime((second?.until ?? 0) + 1);
    await run();
    expect(await backoff("tick")).toBeUndefined();
  });

  it("an overdue wake never pulls the alarm before the module's own tick backoff", async () => {
    expectLogs("module_tick_failed");
    discord();
    control.tick.mockRejectedValue(new Error("boom"));
    control.wake.mockReturnValue([1]);
    await run();
    const tick = await backoff("tick");
    expect(tick?.until).toBeGreaterThan(Date.now());
    expect(await alarmAt()).toBeGreaterThanOrEqual(tick?.until ?? Infinity);
  });

  it("a permanently failing step with an overdue wake yields a bounded number of alarms in an hour", async () => {
    expectLogs("module_tick_failed");
    discord();
    let runs = 0;
    control.tick.mockImplementation((core) =>
      runModuleStep(core.storage, "team", "tick:offers", async () => {
        runs++;
        throw new Error("boom");
      }),
    );
    // The step's work is always overdue, as an unplanned card or an expired offer is.
    control.wake.mockImplementation(() => [Date.now() - 1000]);
    const end = Date.now() + 3_600_000;
    let alarms = 0;
    while (Date.now() < end && alarms < 100) {
      await run();
      alarms++;
      const next = await alarmAt();
      if (next === null || next > end) break;
      vi.setSystemTime(Math.max(next, Date.now() + 1));
    }
    expect(alarms).toBeLessThan(15);
    expect(runs).toBeLessThan(10);
    expect(runs).toBeGreaterThan(1);
  });

  it("only the tick step records when it last ran", async () => {
    discord();
    control.tick.mockImplementation((core) =>
      runModuleStep(core.storage, "team", "tick:offers", async () => {}),
    );
    control.wake.mockImplementation(() => [Date.now() - 1000]);
    await run();
    const keys = await runInDurableObject(workshop(), (_, state) => [
      ...state.storage.kv.list({ prefix: "module-ran:" }),
    ]);
    expect(
      keys.map(([key]) => key).filter((key) => !key.endsWith(":tick")),
    ).toEqual([]);
  });

  it("a step that succeeds but leaves work overdue does not spin the alarm", async () => {
    discord();
    let runs = 0;
    control.tick.mockImplementation((core) =>
      runModuleStep(core.storage, "team", "tick:offers", async () => {
        runs++;
      }),
    );
    control.wake.mockImplementation(() => [Date.now() - 1000]);
    await run();
    const ranAt = Date.now();
    const next = await alarmAt();
    expect(next).toBeGreaterThanOrEqual(ranAt + MODULE_TICK_INTERVAL_MS);
    const end = ranAt + 3_600_000;
    let alarms = 1;
    let at = next;
    while (at !== null && at < end && alarms < 200) {
      vi.setSystemTime(Math.max(at, Date.now() + 1));
      await run();
      alarms++;
      at = await alarmAt();
    }
    expect(alarms).toBeLessThan(70);
    expect(runs).toBeGreaterThan(1);
  });

  const wakesWhileLogosWait = (due: number[], backedOff = true, ran?: number) =>
    runInDurableObject(workshop(), (_, { storage }) => {
      if (ran) storage.kv.put("module-ran:probe:tick", ran);
      if (backedOff)
        storage.kv.put("module-backoff:probe:tick:logos", {
          until: Date.now() + 3_600_000,
          n: 7,
        });
      return moduleWake(storage, { id: "probe", wake: () => due } as never);
    });

  it("a reminder due in ten minutes keeps its time while another step is backed off", async () => {
    const due = Date.now() + 600_000;
    expect(Math.min(...(await wakesWhileLogosWait([due])))).toBe(due);
  });

  it("a failed step's overdue work asks for one wake, at the end of its backoff", async () => {
    const wakes = await wakesWhileLogosWait(
      [Date.now() - 1000],
      true,
      Date.now(),
    );
    expect(new Set(wakes)).toEqual(new Set([Date.now() + 3_600_000]));
  });

  it("a reminder that came due since the last tick waits out its minute, not the backoff", async () => {
    const ran = Date.now() - 40_000;
    const wakes = await wakesWhileLogosWait([ran + 30_000], true, ran);
    expect(Math.min(...wakes)).toBe(ran + MODULE_TICK_INTERVAL_MS);
  });

  it("without a backoff, a time ahead is kept and overdue work is due now", async () => {
    const ahead = Date.now() + 1000;
    expect(await wakesWhileLogosWait([ahead, 1], false)).toEqual([
      ahead,
      Date.now(),
    ]);
  });

  it.each(["tick", "tick:logos"])(
    "a wake asked for in one second comes at most once a minute while %s is backed off",
    async (step) => {
      discord();
      await runInDurableObject(workshop(), (_, { storage }) =>
        storage.kv.put(`module-backoff:team:${step}`, {
          until: Date.now() + 3_600_000,
          n: 7,
        }),
      );
      control.wake.mockImplementation(() => [Date.now() + 1000]);
      await run();
      const end = Date.now() + 10 * MODULE_TICK_INTERVAL_MS;
      let alarms = 0;
      let at = await alarmAt();
      while (at !== null && at <= end && alarms < 50) {
        vi.setSystemTime(Math.max(at, Date.now() + 1));
        await run();
        alarms++;
        at = await alarmAt();
      }
      expect(alarms).toBeGreaterThan(5);
      expect(alarms).toBeLessThanOrEqual(10);
    },
  );

  it("a throwing tick survives a restart still backed off", async () => {
    expectLogs("module_tick_failed");
    discord();
    control.tick.mockRejectedValue(new Error("boom"));
    await run();
    await evictDurableObject(workshop());
    await run();
    expect(control.tick).toHaveBeenCalledTimes(1);
  });

  it("a wake time brings the alarm forward and a throwing wake backs off", async () => {
    discord();
    const at = Date.now() + 300;
    control.wake.mockReturnValue([at]);
    await workshop().handle(creation());
    expect(await alarmAt()).toBe(at);
    expectLogs("module_wake_failed");
    control.wake.mockImplementation(() => {
      throw new Error("boom");
    });
    await workshop().handle(creation());
    const wake = await backoff("wake");
    expect(wake?.until).toBeGreaterThan(Date.now());
    // While the backoff lasts, schedule() does not ask again.
    const asked = control.wake.mock.calls.length;
    await workshop().handle(creation());
    expect(control.wake).toHaveBeenCalledTimes(asked);
    expect((await alarmAt()) ?? 0).toBeLessThanOrEqual(wake?.until ?? 0);
  });
});

describe("repost", () => {
  it("deletes, then posts again with a new generation's nonce", async () => {
    discord();
    const post = await insert({ messageId: nextId(), phase: "a" });
    control.phase = "b";
    control.repost = true;
    await run();
    expect(calls.map((call) => call.method)).toEqual(["DELETE", "POST"]);
    const row = await stored(post.id);
    expect(row).toMatchObject({ generation: 1, repost: 0 });
    expect(row?.message_id).toBeTruthy();
    expect(calls[1]?.body.nonce).toBe(
      await postNonce(post.id, 1, post.channel),
    );
  });

  it("edits in place when repost() says no", async () => {
    discord();
    const post = await insert({ messageId: nextId(), phase: "a" });
    control.phase = "b";
    await run();
    expect(calls.map((call) => call.method)).toEqual(["PATCH"]);
    expect((await stored(post.id))?.generation).toBe(0);
  });

  it("survives a restart between the DELETE and the POST", async () => {
    expectLogs("discord_delivery_retry");
    const old = nextId();
    const post = await insert({ messageId: old, phase: "a" });
    control.phase = "b";
    control.repost = true;
    // The DELETE lands, the POST fails: the message is gone and the next attempt posts only.
    discord((call) => (call.method === "POST" ? 500 : undefined));
    await run();
    expect(await stored(post.id)).toMatchObject({
      message_id: null,
      generation: 1,
      repost: 0,
    });
    await evictDurableObject(workshop());
    discord();
    await due();
    await run();
    expect(calls.map((call) => call.method)).toEqual(["POST"]);
    expect(await stored(post.id)).toMatchObject({ generation: 1 });
  });

  it("repeats the DELETE after a restart before the write and counts 404 as done", async () => {
    // State a crash after the DELETE and before the write leaves: repost recorded, message id kept.
    const post = await insert({
      messageId: nextId(),
      phase: "a",
      repost: 1,
    });
    control.phase = "b";
    control.repost = false;
    discord((call) => (call.method === "DELETE" ? 404 : undefined));
    await run();
    expect(calls.map((call) => call.method)).toEqual(["DELETE", "POST"]);
    expect(await stored(post.id)).toMatchObject({ generation: 1, repost: 0 });
  });

  it("a failed DELETE keeps the repost pending and retries it", async () => {
    expectLogs("discord_delivery_retry");
    const post = await insert({ messageId: nextId(), phase: "a" });
    control.phase = "b";
    control.repost = true;
    discord((call) => (call.method === "DELETE" ? 500 : undefined));
    await run();
    expect(await stored(post.id)).toMatchObject({ generation: 0, repost: 1 });
    control.repost = false;
    discord();
    await due();
    await run();
    expect(calls.map((call) => call.method)).toEqual(["DELETE", "POST"]);
  });

  it("repeating the POST reuses the nonce, and each generation has its own", async () => {
    expectLogs("discord_delivery_retry");
    const post = await insert({ messageId: nextId(), phase: "a" });
    control.phase = "b";
    control.repost = true;
    discord((call) => (call.method === "POST" ? 500 : undefined));
    await run();
    discord((call) => (call.method === "POST" ? 500 : undefined));
    await due();
    await run();
    discord();
    await due();
    await run();
    const nonces = [
      await postNonce(post.id, 1, post.channel),
      await postNonce(post.id, 2, post.channel),
    ];
    expect(nonces[0]).toHaveLength(25);
    expect(nonces[0]).toMatch(/^[A-Za-z0-9_-]{25}$/);
    expect(nonces[0]).not.toBe(nonces[1]);
    expect(await postNonce(post.id, 1, post.channel)).toBe(nonces[0]);
    expect(calls[0]?.body.nonce).toBe(nonces[0]);
  });

  it("an isolated repost() throw backs the post off and never stops another post", async () => {
    expectLogs("post_render_failed");
    discord();
    const bad = await insert({ messageId: nextId(), phase: "a" });
    const good = await insert({ phase: "" });
    control.phase = "b";
    kind.repost = () => {
      throw new Error("boom");
    };
    try {
      await run();
    } finally {
      kind.repost = () => control.repost;
    }
    expect((await stored(bad.id))?.attempts).toBe(1);
    expect((await stored(good.id))?.message_id).toBeTruthy();
  });
});

describe("mentions", () => {
  it("only the first publish may mention", async () => {
    discord();
    control.mentions = ["100000000000000009"];
    const post = await insert({});
    await run();
    expect(calls[0]?.body.allowed_mentions).toEqual({
      parse: [],
      roles: ["100000000000000009"],
    });
    control.phase = "b";
    control.repost = true;
    discord();
    await due();
    await run();
    expect(calls.map((call) => call.method)).toEqual(["DELETE", "POST"]);
    expect(calls[1]?.body.allowed_mentions).toEqual({ parse: [] });
    expect((await stored(post.id))?.generation).toBe(1);
    // An edit that would change nothing is not sent, so this one has other words.
    control.words = "Card, later";
    control.phase = "c";
    control.repost = false;
    discord();
    await due();
    await run();
    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.body.allowed_mentions).toEqual({ parse: [] });
  });
});

describe("mentions without a mentions hook", () => {
  it("pings nobody even when render names a role", async () => {
    discord();
    const render = kind.render;
    kind.render = () => ({
      ...deliveryMessage("<@&100000000000000009>"),
      allowed_mentions: { parse: [], roles: ["100000000000000009"] },
    });
    try {
      await insert({});
      await run();
    } finally {
      kind.render = render;
    }
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.body.allowed_mentions).toEqual({ parse: [] });
  });

  it("a repost resets the attempt count", async () => {
    expectLogs("discord_delivery_retry");
    const post = await insert({ messageId: nextId(), phase: "a" });
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE posts SET attempts = 5 WHERE id = ?",
        post.id,
      );
    });
    control.phase = "b";
    control.repost = true;
    discord((call) => (call.method === "POST" ? 500 : undefined));
    await run();
    const row = await stored(post.id);
    expect(row).toMatchObject({ message_id: null, generation: 1, attempts: 1 });
  });
});

describe("delivery order", () => {
  it("publishes sharpening posts before team posts under the cap of 30", async () => {
    discord();
    const team = [
      await insert({ publishAt: 1 }),
      await insert({ publishAt: 1 }),
    ];
    for (let i = 0; i < 31; i++)
      await runInDurableObject(workshop(), (_instance, state) => {
        state.storage.sql.exec(
          "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt) VALUES (?, 'panel', ?, ?, 2, 0)",
          nextId(),
          nextId(),
          Date.now() + 86_400_000,
        );
        verifyPosted(state.storage);
      });
    await run();
    const posted = calls.filter((call) => call.method === "POST");
    expect(posted).toHaveLength(30);
    for (const row of team)
      expect((await stored(row.id))?.message_id).toBeNull();
    await due();
    await run();
    for (const row of team)
      expect((await stored(row.id))?.message_id).toBeTruthy();
  });
});
