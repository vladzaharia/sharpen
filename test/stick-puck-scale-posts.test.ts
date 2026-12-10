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
import type { Core } from "../src/core/module";
import { stickPuckModule } from "../src/stick-puck/module";
import { PACKS } from "../src/stick-puck/packs/index";
import { snapshotIndexBuilds } from "../src/stick-puck/posts";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import { addDays, zonedEpoch } from "../src/stick-puck/time";
import {
  SESSION_KINDS,
  type Session,
  type SessionKind,
  type WeekSnapshot,
} from "../src/stick-puck/types";
import { admin, nextId, verifyStored, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { fakeRinks } from "./stick-puck-fixtures";
import { SCALE, useScale } from "./support/rink-scale";
import { swapModule } from "./team-stub";

const WEEK = "2026-12-07";
const CHANNELS: Record<SessionKind, string> = {
  "stick-puck": "100000000000000777",
  "drop-in": "100000000000000778",
};
const BUCKET = 5;
const QUIET_MS = 30_000;
const WINDOW_MS = 5000;
const PER_PASS = 30;
const RINK_IDS = SCALE.rinks.map((r) => r.id);

const sessionsOf = (spots: Record<string, number> = {}): Session[] =>
  SCALE.rinks.flatMap((rink) =>
    SESSION_KINDS.flatMap((kind) =>
      [1, 2, 3].map((day) => {
        const startsAt = zonedEpoch(
          addDays(WEEK, day),
          "19:00:00",
          SCALE.timeZone,
        ) as number;
        return {
          rinkId: rink.id,
          ref: `${rink.id}-${kind}-${day}`,
          kind,
          startsAt,
          endsAt: startsAt + 90 * 60,
          ...(kind === "drop-in" && { name: "Adult drop-in" }),
          spots: {
            left: spots[`${rink.id}:${kind}`] ?? 10,
            capacity: 20,
          },
        } as Session;
      }),
    ),
  );
const snapshotOf = (version: string, spots?: Record<string, number>) =>
  ({
    from: WEEK,
    version,
    sessions: sessionsOf(spots),
    rinks: SCALE.rinks.flatMap((rink) =>
      SESSION_KINDS.map((kind) => ({
        id: rink.id,
        kind,
        fetchedAt: 1_700_000_000_000,
        stale: false,
      })),
    ),
  }) satisfies WeekSnapshot;

const feed = { snapshot: snapshotOf("v1") };
const rinks = fakeRinks({
  week: async (from: string) =>
    from === WEEK
      ? feed.snapshot
      : { from, sessions: [], rinks: [], version: "none" },
});

type Call = {
  method: string;
  channel: string;
  at: number;
  rink: string;
  id: string;
  status: number;
  pass: number;
};
const calls: Call[] = [];
/** The fake Discord: five messages per five seconds per channel, as `X-RateLimit-*` headers say. */
const bucket = new Map<string, { start: number; count: number }>();
const discord = {
  limit: true,
  /** The next request to this channel answers 429 with this Retry-After (seconds). */
  retry: new Map<string, number>(),
  pass: 0,
  rinkOf: new Map<string, string>(),
};
const reset = () => {
  calls.length = 0;
  bucket.clear();
  discord.limit = true;
  discord.retry.clear();
  discord.pass = 0;
  discord.rinkOf.clear();
};
function installDiscord() {
  outbound.mockImplementation(async (url, init) => {
    const method = String(init?.method);
    const path = new URL(String(url)).pathname;
    const channel = /channels\/(\d+)\/messages/.exec(path)?.[1] ?? "";
    if (!channel || (method !== "POST" && method !== "PATCH"))
      return method === "DELETE"
        ? new Response(null, { status: 204 })
        : Response.json({ id: nextId() });
    const now = Date.now();
    const call = (status: number, id = ""): Call => {
      const made = {
        method,
        channel,
        at: now,
        status,
        id,
        pass: discord.pass,
        rink:
          /Scale rink (\d+)\b/.exec(String(init?.body))?.[1] ??
          discord.rinkOf.get(path.split("/").pop() ?? "") ??
          "",
      };
      calls.push(made);
      return made;
    };
    const wait = discord.retry.get(channel);
    if (wait !== undefined) {
      discord.retry.delete(channel);
      call(429);
      return Response.json(
        { retry_after: wait, global: false },
        { status: 429, headers: { "Retry-After": String(wait) } },
      );
    }
    let state = bucket.get(channel);
    if (!state || now >= state.start + WINDOW_MS) {
      state = { start: now, count: 0 };
      bucket.set(channel, state);
    }
    if (discord.limit && state.count >= BUCKET) {
      call(429);
      const wait = (state.start + WINDOW_MS - now) / 1000;
      return Response.json(
        { retry_after: wait, global: false },
        { status: 429, headers: { "Retry-After": String(wait) } },
      );
    }
    state.count++;
    const id =
      method === "PATCH" ? (path.split("/").pop() as string) : nextId();
    const made = call(200, id);
    discord.rinkOf.set(id, made.rink);
    return Response.json(
      { id },
      discord.limit
        ? {
            headers: {
              "X-RateLimit-Remaining": String(BUCKET - state.count),
              "X-RateLimit-Reset-After": String(
                (state.start + WINDOW_MS - now) / 1000,
              ),
            },
          }
        : {},
    );
  });
}

const configure = async () => {
  await runInDurableObject(workshop(), (_instance, state) => {
    saveSpSettings(
      state.storage.sql,
      {
        area: "scale" as never,
        channelId: CHANNELS["stick-puck"],
        dropInChannelId: CHANNELS["drop-in"],
        follow: { all: true, regions: [], rinks: [] },
      },
      admin.id,
      Date.now(),
    );
  });
  await verifyStored();
};
const alarmAt = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.getAlarm(),
  );
/** One alarm pass at the time the object asked for; false when it asked for none. */
const pass = async (): Promise<boolean> => {
  const at = await alarmAt();
  if (at === null) return false;
  if (at > Date.now()) vi.setSystemTime(at);
  discord.pass++;
  await runDurableObjectAlarm(workshop());
  return true;
};
/** Passes until the next wake is not a send waiting on a hold or backoff: the feed's own wake is far off. */
const settle = async (max = 80) => {
  for (let i = 0; i < max; i++) {
    const at = await alarmAt();
    if (at === null || at - Date.now() > QUIET_MS) return;
    await pass();
  }
  throw new Error("The Workshop never settled");
};
const start = async () => {
  await runInDurableObject(workshop(), (_instance, state) =>
    state.storage.setAlarm(Date.now()),
  );
};
const posted = () =>
  calls.filter((c) => c.method === "POST" && c.status === 200);
const edited = () =>
  calls.filter((c) => c.method === "PATCH" && c.status === 200);
const rejected = () => calls.filter((c) => c.status === 429);
const perPass = () => {
  const counts = new Map<number, number>();
  for (const c of calls) counts.set(c.pass, (counts.get(c.pass) ?? 0) + 1);
  return [...counts.values()];
};
const rinkNumbers = (channel: string) =>
  posted()
    .filter((c) => c.channel === channel)
    .map((c) => Number(c.rink));
const PACK_ORDER = RINK_IDS.map((_, i) => i + 1);
const holdOf = (channel: string) =>
  runInDurableObject(
    workshop(),
    (_instance, state) =>
      state.storage.kv.get<number>(`channelHold:${channel}`) ?? 0,
  );

let restore = () => {};
let removeKit = () => {};
beforeAll(() => {
  restore = swapModule({
    ...stickPuckModule,
    tick: (core: Core) => stickPuckTick({ ...core, rinks }),
  });
});
afterAll(() => restore());

describe("a server following 50 rinks", () => {
  useScale();
  // The kit registers the pack for the feed; the Workshop reads areas from PACKS, so the file adds it there too.
  beforeAll(() => {
    Object.assign(PACKS, { scale: SCALE });
    removeKit = () => {
      delete (PACKS as Record<string, unknown>).scale;
    };
  });
  afterAll(() => removeKit());
  beforeEach(async () => {
    reset();
    feed.snapshot = snapshotOf("v1");
    vi.setSystemTime(Date.parse("2026-12-10T20:00:00Z"));
    installDiscord();
    await configure();
  });

  it("posts every message once, in pack order, with no 429 and no channel over five sends in five seconds", async () => {
    await start();
    await settle();
    expect(posted()).toHaveLength(100);
    expect(rejected()).toHaveLength(0);
    for (const channel of Object.values(CHANNELS))
      expect(rinkNumbers(channel)).toEqual(PACK_ORDER);
    for (const channel of Object.values(CHANNELS)) {
      const times = calls.filter((c) => c.channel === channel).map((c) => c.at);
      for (const at of times)
        expect(
          times.filter((t) => t >= at && t < at + WINDOW_MS).length,
        ).toBeLessThanOrEqual(BUCKET);
    }
    expect(Math.max(...perPass())).toBeLessThanOrEqual(PER_PASS);
    // Nothing is waiting for a later pass.
    const next = await alarmAt();
    expect(next === null || next - Date.now() > QUIET_MS).toBe(true);
  });

  it("does not hold another channel behind a full one", async () => {
    await start();
    await pass();
    await pass();
    const first = calls.filter((c) => c.pass === 2);
    expect(first.some((c) => c.channel === CHANNELS["stick-puck"])).toBe(true);
    expect(first.some((c) => c.channel === CHANNELS["drop-in"])).toBe(true);
  });

  it("holds a channel whose bucket is empty past the pass, and wakes the alarm when the hold ends", async () => {
    await start();
    await pass();
    await pass();
    const sent = calls.length;
    expect(sent).toBeLessThanOrEqual(2 * BUCKET);
    const hold = await holdOf(CHANNELS["stick-puck"]);
    expect(hold).toBeGreaterThan(Date.now());
    // The pass did not wait: the clock is where it was, and the alarm is at the hold's end.
    expect(await alarmAt()).toBe(hold);
    await settle();
    expect(posted()).toHaveLength(100);
    expect(rejected()).toHaveLength(0);
  });

  it("drops a hold once it has passed", async () => {
    await start();
    await settle();
    vi.setSystemTime(Date.now() + 60_000);
    await start();
    await pass();
    const left = await runInDurableObject(workshop(), (_instance, state) => [
      ...state.storage.kv.list({ prefix: "channelHold:" }),
    ]);
    expect(left).toEqual([]);
  });

  it("spreads a burst over passes of at most 30 when Discord reports no limit", async () => {
    discord.limit = false;
    await start();
    await settle();
    expect(posted()).toHaveLength(100);
    expect(perPass().every((n) => n <= PER_PASS)).toBe(true);
    expect(Math.max(...perPass())).toBe(PER_PASS);
    for (const channel of Object.values(CHANNELS))
      expect(rinkNumbers(channel)).toEqual(PACK_ORDER);
  });

  it("holds a channel on a 429 with Retry-After and sends nothing behind the failed post meanwhile", async () => {
    expectLogs("discord_delivery_retry");
    discord.limit = false;
    discord.retry.set(CHANNELS["stick-puck"], 7);
    await start();
    await settle();
    const failed = rejected();
    expect(failed).toHaveLength(1);
    const at = failed[0] as Call;
    // Nothing later in that channel went out before the retry time; the other channel was not held.
    const later = calls.filter(
      (c) => c.channel === at.channel && c.at > at.at && c.status === 200,
    );
    expect(Math.min(...later.map((c) => c.at))).toBeGreaterThanOrEqual(
      at.at + 7000,
    );
    expect(
      calls.some((c) => c.channel === CHANNELS["drop-in"] && c.at === at.at),
    ).toBe(true);
    expect(posted()).toHaveLength(100);
    expect(rinkNumbers(CHANNELS["stick-puck"])).toEqual(PACK_ORDER);
  });

  it("posts nothing twice after a restart in the middle of the burst", async () => {
    await start();
    await pass();
    await pass();
    await pass();
    await evictDurableObject(workshop());
    installDiscord();
    await settle();
    expect(posted()).toHaveLength(100);
    expect(new Set(posted().map((c) => c.id)).size).toBe(100);
    for (const channel of Object.values(CHANNELS))
      expect(rinkNumbers(channel)).toEqual(PACK_ORDER);
    expect(rejected()).toHaveLength(0);
  });

  it("posts nothing twice when an alarm is delivered twice at once", async () => {
    discord.limit = false;
    await start();
    for (let i = 0; i < 6; i++)
      await Promise.all([
        runDurableObjectAlarm(workshop()),
        runDurableObjectAlarm(workshop()),
      ]);
    await settle();
    expect(posted()).toHaveLength(100);
    expect(new Set(posted().map((c) => `${c.channel}:${c.rink}`)).size).toBe(
      100,
    );
  });

  it("indexes each parse once, and a spots change edits only the messages it touches", async () => {
    await start();
    await settle();
    const builds = snapshotIndexBuilds.count;
    expect(builds).toBeGreaterThan(0);
    const before = calls.length;
    // Nothing changed: another pass sends nothing, and the index is not built again.
    await start();
    await settle();
    expect(calls.length).toBe(before);
    expect(snapshotIndexBuilds.count).toBe(builds);

    feed.snapshot = snapshotOf("v2", {
      "r07:stick-puck": 3,
      "r31:drop-in": 4,
    });
    vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
    await start();
    await settle();
    expect(posted()).toHaveLength(100);
    const changed = edited();
    expect(changed.map((c) => `${c.channel}:${Number(c.rink)}`).sort()).toEqual(
      [`${CHANNELS["stick-puck"]}:7`, `${CHANNELS["drop-in"]}:31`].sort(),
    );
    expect(rejected()).toHaveLength(0);
  });
});
