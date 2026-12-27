import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core, Post, PostKind } from "../src/core/module";
import { stickPuckModule } from "../src/stick-puck/module";
import { PACKS } from "../src/stick-puck/packs/index";
import { DI_KIND, SP_KIND, snapshotIndexBuilds } from "../src/stick-puck/posts";
import { iceMessage } from "../src/stick-puck/render";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import { addDays, localDate, zonedEpoch } from "../src/stick-puck/time";
import {
  type Rink,
  type RinkStatus,
  SESSION_KINDS,
  type Session,
  type SessionKind,
  type WeekSnapshot,
} from "../src/stick-puck/types";
import {
  admin,
  guildId,
  nextId,
  sentJson,
  verifyStored,
  workshop,
} from "./helpers";
import { messageViolations } from "./message-rules";
import { expectLogs, outbound } from "./setup";
import { fakeRinks } from "./stick-puck-fixtures";
import { fakeDrawing } from "./support/drawing";
import { SCALE, useScale } from "./support/rink-scale";
import { swapModule } from "./team-stub";

/** A Thursday evening: the week it lies in starts on the Monday three days before. */
const PINNED = "2027-03-04T20:00:00Z";
const TODAY = PINNED.slice(0, 10);
const WEEK = addDays(TODAY, -3);
const CHANNELS: Record<SessionKind, string> = {
  "stick-puck": "100000000000000777",
  "drop-in": "100000000000000778",
};
const BUCKET = 5;
const QUIET_MS = 30_000;
const WINDOW_MS = 5000;
const PER_PASS = 30;
const RINK_IDS = SCALE.rinks.map((r) => r.id);
/** The rinks the server follows: each test says how many. */
let followed: string[] = RINK_IDS;
/** Enough for a channel to exceed its bucket of five. */
const FEW = 6;
/** Two messages a rink: more than one pass sends at most. */
const MANY = 16;
const firstRinks = (n: number) => RINK_IDS.slice(0, n);
/** Messages a burst makes: one per followed rink and kind. */
const total = () => followed.length * SESSION_KINDS.length;
const packOrder = () => followed.map((id) => Number(id.slice(1)));

const followedRinks = () => SCALE.rinks.filter((r) => followed.includes(r.id));
/** Three days with one time each: few enough for a post without a picture. */
const TIMES = [1, 2, 3].map((day) => ({ day, clock: "19:00:00" }));
/** Enough times ahead for the week's own picture. */
const FULL = [3, 4, 5, 6].flatMap((day) =>
  ["18:00:00", "20:00:00"].map((clock) => ({ day, clock })),
);
const sessionsOf = (
  spots: Record<string, number> = {},
  times = TIMES,
): Session[] =>
  followedRinks().flatMap((rink) =>
    SESSION_KINDS.flatMap((kind) =>
      times.map(({ day, clock }) => {
        const startsAt = zonedEpoch(
          addDays(WEEK, day),
          clock,
          SCALE.timeZone,
        ) as number;
        return {
          rinkId: rink.id,
          ref: `${rink.id}-${kind}-${day}-${clock.slice(0, 2)}`,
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
const snapshotOf = (
  version: string,
  spots?: Record<string, number>,
  times = TIMES,
) =>
  ({
    from: WEEK,
    version,
    sessions: sessionsOf(spots, times),
    rinks: followedRinks().flatMap((rink) =>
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
  body: Record<string, unknown>;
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
  /** The next pin in any channel answers 429 with this Retry-After (seconds). */
  pinRetry: undefined as number | undefined,
  /** Successful writes report an empty bucket that refills after this many seconds. */
  emptyFor: undefined as number | undefined,
  pass: 0,
  rinkOf: new Map<string, string>(),
};
const reset = () => {
  calls.length = 0;
  bucket.clear();
  discord.limit = true;
  discord.retry.clear();
  discord.pinRetry = undefined;
  discord.emptyFor = undefined;
  discord.pass = 0;
  discord.rinkOf.clear();
};
function installDiscord() {
  outbound.mockImplementation(async (url, init) => {
    const method = String(init?.method);
    const path = new URL(String(url)).pathname;
    const channel = /channels\/(\d+)\/messages/.exec(path)?.[1] ?? "";
    if (method === "GET")
      return Response.json({ id: nextId(), guild_id: guildId, type: 0 });
    if (method === "PUT" && discord.pinRetry !== undefined) {
      const wait = discord.pinRetry;
      discord.pinRetry = undefined;
      calls.push({
        method,
        channel,
        at: Date.now(),
        status: 429,
        id: "",
        pass: discord.pass,
        rink: "",
        body: {},
      });
      return Response.json(
        { retry_after: wait, global: false },
        { status: 429, headers: { "Retry-After": String(wait) } },
      );
    }
    if (!channel || (method !== "POST" && method !== "PATCH"))
      return method === "DELETE"
        ? new Response(null, { status: 204 })
        : Response.json({ id: nextId() });
    const now = Date.now();
    const body = sentJson(init?.body) as Record<string, unknown>;
    const call = (status: number, id = ""): Call => {
      const made = {
        body,
        method,
        channel,
        at: now,
        status,
        id,
        pass: discord.pass,
        rink:
          /Scale rink (\d+)\b/.exec(JSON.stringify(body))?.[1] ??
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
      discord.emptyFor !== undefined
        ? {
            headers: {
              "X-RateLimit-Remaining": "0",
              "X-RateLimit-Reset-After": String(discord.emptyFor),
            },
          }
        : discord.limit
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
        follow: { all: false, regions: [], rinks: followed },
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
type Inside = { alarm(): Promise<void> };
/** When the Workshop's own records say the next send may happen: null when no post is waiting. */
const pendingIn = (state: DurableObjectState) => {
  const holds = new Map<string, number>();
  const hold = (channel: string, until: number) =>
    holds.set(channel, Math.max(holds.get(channel) ?? 0, until));
  for (const [key, until] of state.storage.kv.list<number>({
    prefix: "channelHold:",
  }))
    hold(key.slice("channelHold:".length), until);
  for (const [key, refusal] of state.storage.kv.list<{ until: number }>({
    prefix: "channelRefusal:",
  }))
    hold(key.slice("channelRefusal:".length), refusal.until);
  const waiting = state.storage.sql
    .exec<{ channel_id: string; at: number }>(
      "SELECT channel_id, MAX(next_attempt, publish_at) AS at FROM posts WHERE active = 1 AND (message_id IS NULL OR revision != published_revision)",
    )
    .toArray()
    .map((p) => Math.max(p.at, holds.get(p.channel_id) ?? 0));
  return waiting.length ? Math.min(...waiting) : null;
};
/** Runs `count` alarm passes in one visit to the Workshop, each at the time its own records say a send may happen (or now). The fake clock owns time: the stored alarm is on the real clock, so it is never read to move the clock. */
const passes = (count: number, wait = true) =>
  runInDurableObject(workshop(), async (instance, state) => {
    for (let i = 0; i < count; i++) {
      const at = wait ? pendingIn(state) : null;
      if (at !== null && at > Date.now()) vi.setSystemTime(at);
      discord.pass++;
      await (instance as unknown as Inside).alarm();
    }
  });
/** One alarm pass right now, wherever the clock is. */
const alarm = () => passes(1, false);
/** When the Workshop's own records say the next send may happen: null when no post is waiting. */
const pendingAt = () => runInDurableObject(workshop(), (_i, s) => pendingIn(s));
/** One alarm pass at the time the stored records say a send may happen next. */
const pass = () => passes(1);
/** Passes until nothing is waiting on a hold or backoff: the feed's own wake is far off. */
const settle = (max = 80) =>
  runInDurableObject(workshop(), async (instance, state) => {
    let quiet = 0;
    for (let i = 0; i < max; i++) {
      const at = pendingIn(state);
      if (at !== null && at > Date.now()) vi.setSystemTime(at);
      const before = calls.length;
      discord.pass++;
      await (instance as unknown as Inside).alarm();
      const next = pendingIn(state);
      // A pass that sent nothing may only have fetched the feed: one more shows whether it queued work.
      quiet =
        (next === null || next - Date.now() > QUIET_MS) &&
        calls.length === before
          ? quiet + 1
          : 0;
      if (quiet === 2) return;
    }
    throw new Error("The Workshop never settled");
  });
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
const holdOf = (channel: string) =>
  runInDurableObject(
    workshop(),
    (_instance, state) =>
      state.storage.kv.get<number>(`channelHold:${channel}`) ?? 0,
  );

/** The week of the rink and kind that a post of the burst is about, from the feed. */
const weekOf = (post: Post) => {
  const [rinkId, kind] = post.id.split(":") as [string, SessionKind];
  const { sessions, rinks } = feed.snapshot;
  const now = Date.now();
  return {
    pack: SCALE,
    rink: SCALE.rinks.find((r) => r.id === rinkId) as Rink,
    kind,
    monday: WEEK,
    today: localDate(Math.floor(now / 1000), SCALE.timeZone),
    now,
    sessions: sessions.filter((s) => s.rinkId === rinkId && s.kind === kind),
    status: rinks.find((r) => r.id === rinkId && r.kind === kind) as RinkStatus,
    going: new Map(),
    goalies: new Map(),
  };
};
let ownPictures = false;
const burstKind: PostKind = {
  ring: "ice.week",
  render: (_core, post) => {
    const message = iceMessage([weekOf(post)], { people: new Map() });
    return ownPictures
      ? {
          ...message,
          pictures: message.pictures?.map((spec) =>
            spec.face === "week"
              ? {
                  ...spec,
                  data: {
                    ...spec.data,
                    days: spec.data.days.map((day) => ({
                      ...day,
                      date: post.id,
                    })),
                  },
                }
              : spec,
          ),
        }
      : message;
  },
  phase: () => "week",
  edges: () => [],
};
/** Many posts at once in two channels, one for each rink and kind: ice times themselves need one a channel. */
const burst = async ({ storage }: Core) => {
  storage.transactionSync(() => {
    for (const rink of followed)
      for (const kind of SESSION_KINDS)
        storage.sql.exec(
          `INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject)
           VALUES (?, ?, ?, ?, ?, 0, 'stick-puck', ?) ON CONFLICT(id) DO NOTHING`,
          `${rink}:${kind}`,
          kind === "drop-in" ? DI_KIND : SP_KIND,
          CHANNELS[kind],
          Date.now() + 30 * 86_400_000,
          Date.now(),
          WEEK,
        );
  });
};

let restore = () => {};
let removeKit = () => {};
afterEach(() => restore());

describe("a server following many rinks", () => {
  useScale();
  // The kit registers the pack for the feed; the Workshop reads areas from PACKS, so the file adds it there too.
  beforeAll(() => {
    Object.assign(PACKS, { scale: SCALE });
    removeKit = () => {
      delete (PACKS as Record<string, unknown>).scale;
    };
  });
  afterAll(() => removeKit());
  beforeEach(() => {
    fakeDrawing();
    ownPictures = false;
    reset();
    vi.setSystemTime(Date.parse(PINNED));
    installDiscord();
    restore = swapModule({
      ...stickPuckModule,
      posts: { [SP_KIND]: burstKind, [DI_KIND]: burstKind },
      tick: burst,
    });
  });
  /** The module as it is, with one post for all rinks of a kind. */
  const real = () => {
    restore();
    restore = swapModule({
      ...stickPuckModule,
      tick: (core: Core) => stickPuckTick({ ...core, rinks }),
    });
  };
  /** The server follows these rinks, with the first week of them in the feed. */
  const follow = async (rinkIds: string[]) => {
    followed = rinkIds;
    feed.snapshot = snapshotOf("v1");
    await configure();
  };

  it("posts every message once, in pack order, with no 429 and no channel over five sends in five seconds", async () => {
    await follow(firstRinks(MANY));
    expect(total()).toBeGreaterThan(PER_PASS);
    await start();
    await settle();
    expect(posted()).toHaveLength(total());
    expect(rejected()).toHaveLength(0);
    for (const channel of Object.values(CHANNELS))
      expect(rinkNumbers(channel)).toEqual(packOrder());
    for (const channel of Object.values(CHANNELS)) {
      const times = calls.filter((c) => c.channel === channel).map((c) => c.at);
      for (const at of times)
        expect(
          times.filter((t) => t >= at && t < at + WINDOW_MS).length,
        ).toBeLessThanOrEqual(BUCKET);
    }
    expect(Math.max(...perPass())).toBeLessThanOrEqual(PER_PASS);
    // Nothing is waiting for a later pass.
    const next = await pendingAt();
    expect(next === null || next - Date.now() > QUIET_MS).toBe(true);
  });

  it("does not hold another channel behind a full one", async () => {
    await follow(firstRinks(FEW));
    await start();
    await pass();
    await pass();
    const first = calls.filter((c) => c.pass === 2);
    expect(first.some((c) => c.channel === CHANNELS["stick-puck"])).toBe(true);
    expect(first.some((c) => c.channel === CHANNELS["drop-in"])).toBe(true);
  });

  it("holds a channel whose bucket is empty past the pass, and wakes the alarm when the hold ends", async () => {
    await follow(firstRinks(FEW));
    await start();
    await pass();
    await pass();
    const sent = calls.length;
    expect(sent).toBeLessThanOrEqual(2 * BUCKET);
    const hold = await holdOf(CHANNELS["stick-puck"]);
    expect(hold).toBeGreaterThan(Date.now());
    // The pass did not wait: the clock is where it was, and the Workshop has asked to wake.
    expect(await alarmAt()).not.toBeNull();
    const held = () =>
      calls.filter((c) => c.channel === CHANNELS["stick-puck"]).length;
    const before = held();
    // A pass just before the hold ends sends nothing to the channel; one at its end does.
    vi.setSystemTime(hold - 1);
    await alarm();
    expect(held()).toBe(before);
    vi.setSystemTime(hold);
    await alarm();
    expect(held()).toBeGreaterThan(before);
    await settle();
    expect(posted()).toHaveLength(total());
    expect(rejected()).toHaveLength(0);
  });

  it("drops a hold once it has passed", async () => {
    await follow(firstRinks(FEW));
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

  it("draws at most eight pictures a pass", async () => {
    await follow(firstRinks(MANY));
    // The same week looks the same at every rink and is drawn once: here each has its own.
    ownPictures = true;
    feed.snapshot = snapshotOf("v1", undefined, FULL);
    discord.limit = false;
    await start();
    await settle();
    expect(posted()).toHaveLength(total());
    expect(Math.max(...perPass())).toBe(8);
  });

  it("spreads a burst over passes of at most 30 when Discord reports no limit", async () => {
    await follow(firstRinks(MANY));
    // Channels that take no pictures: nothing is drawn, so only the pass itself is bounded.
    await runInDurableObject(workshop(), (_instance, state) => {
      for (const channel of Object.values(CHANNELS))
        state.storage.kv.put(
          `picture-refused:${channel}`,
          Date.now() + 365 * 86_400_000,
        );
    });
    discord.limit = false;
    await start();
    await settle();
    expect(posted()).toHaveLength(total());
    expect(perPass().every((n) => n <= PER_PASS)).toBe(true);
    expect(Math.max(...perPass())).toBe(PER_PASS);
    for (const channel of Object.values(CHANNELS))
      expect(rinkNumbers(channel)).toEqual(packOrder());
  });

  it("holds a channel on a 429 with Retry-After and sends nothing behind the failed post meanwhile", async () => {
    await follow(firstRinks(FEW));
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
    expect(posted()).toHaveLength(total());
    expect(rinkNumbers(CHANNELS["stick-puck"])).toEqual(packOrder());
  });

  /** A Game post due `after` ms from now in the stick-puck channel, from another module. */
  const gamePostDue = async (after: number) => {
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "schedule",
      channelId: CHANNELS["stick-puck"],
      daysBefore: 0,
      sessions: [
        {
          date: addDays(TODAY, 365),
          time: "18:00",
          description: "Game",
          slots: 3,
        },
      ],
    });
    await verifyStored();
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec(
        "UPDATE posts SET publish_at = ? WHERE module = 'sharpening'",
        Date.now() + after,
      ),
    );
  };
  const gameCalls = () =>
    calls.filter(
      (c) => c.method === "POST" && c.rink === "" && c.status === 200,
    );

  it("holds a channel for Discord's wait alone on a 429, whatever the failed post's own backoff, and lets another module's post through right after", async () => {
    await follow(firstRinks(FEW));
    expectLogs("discord_delivery_retry");
    discord.limit = false;
    await gamePostDue(1000);
    await start();
    await alarm();
    // The posts of the channel have failed many times already.
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec(
        "UPDATE posts SET attempts = 12, next_attempt = 0 WHERE module = 'stick-puck'",
      ),
    );
    discord.retry.set(CHANNELS["stick-puck"], 2);
    await start();
    await pass();
    const failed = rejected().at(-1) as Call;
    const own = await runInDurableObject(
      workshop(),
      (_instance, state) =>
        state.storage.sql
          .exec<{ next_attempt: number }>(
            "SELECT MAX(next_attempt) AS next_attempt FROM posts WHERE attempts = 13",
          )
          .one().next_attempt,
    );
    // The failed post keeps its own backoff; the channel does not.
    expect(own).toBeGreaterThanOrEqual(failed.at + 60_000);
    // The error text is not what holds the channel.
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec("UPDATE posts SET last_error = 'Try again later'"),
    );
    for (let i = 0; i < 6 && !gameCalls().length; i++) await pass();
    const game = gameCalls()[0] as Call;
    expect(game.at).toBe(failed.at + 2000);
    expect(
      calls.filter(
        (c) =>
          c.channel === failed.channel &&
          c.status === 200 &&
          c.at > failed.at &&
          c.at < failed.at + 2000,
      ),
    ).toEqual([]);
  });

  it("holds a channel no longer than a minute, whatever the reset header says", async () => {
    await follow(firstRinks(FEW));
    discord.emptyFor = 3600;
    await start();
    await pass();
    await pass();
    const hold = await holdOf(CHANNELS["stick-puck"]);
    expect(hold).toBe(Date.now() + 60_000);
  });

  it("does not hold message creates after a 429 on a pin", async () => {
    await follow(firstRinks(FEW));
    expectLogs("discord_delivery_retry");
    discord.limit = false;
    await start();
    await pass();
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec(
        "UPDATE posts SET pin = 1 WHERE id = (SELECT id FROM posts WHERE message_id IS NULL AND channel_id = ? ORDER BY rowid LIMIT 1)",
        CHANNELS["stick-puck"],
      ),
    );
    discord.pinRetry = 30;
    await start();
    await pass();
    const at = rejected().at(-1) as Call;
    expect(at.method).toBe("PUT");
    expect(
      calls.some(
        (c) =>
          c.method === "POST" &&
          c.channel === at.channel &&
          c.status === 200 &&
          c.at >= at.at &&
          c.at < at.at + 30_000 &&
          calls.indexOf(c) > calls.indexOf(at),
      ),
    ).toBe(true);
  });

  it("posts nothing twice after a restart in the middle of the burst", async () => {
    await follow(firstRinks(8));
    await start();
    await passes(2);
    // The restart lands mid-burst: some messages are out, some are still waiting.
    expect(posted().length).toBeGreaterThan(0);
    expect(posted().length).toBeLessThan(total());
    await evictDurableObject(workshop());
    installDiscord();
    await settle();
    expect(posted()).toHaveLength(total());
    expect(new Set(posted().map((c) => c.id)).size).toBe(total());
    for (const channel of Object.values(CHANNELS))
      expect(rinkNumbers(channel)).toEqual(packOrder());
    expect(rejected()).toHaveLength(0);
  });

  it("posts nothing twice when an alarm is delivered twice at once", async () => {
    await follow(firstRinks(MANY));
    discord.limit = false;
    await start();
    for (let i = 0; i < 6; i++)
      await Promise.all([
        runDurableObjectAlarm(workshop()),
        runDurableObjectAlarm(workshop()),
      ]);
    await settle();
    expect(posted()).toHaveLength(total());
    expect(new Set(posted().map((c) => `${c.channel}:${c.rink}`)).size).toBe(
      total(),
    );
  });

  it("puts nine rinks in one message a kind, within Discord's limits, and posts it once through two alarms and a restart", async () => {
    real();
    await follow(firstRinks(9));
    feed.snapshot = snapshotOf("v1", undefined, FULL);
    await start();
    await Promise.all([
      runDurableObjectAlarm(workshop()),
      runDurableObjectAlarm(workshop()),
    ]);
    await evictDurableObject(workshop());
    installDiscord();
    await settle();
    expect(posted().map((c) => c.channel)).toEqual(Object.values(CHANNELS));
    for (const { body } of posted()) {
      expect(messageViolations(body as never)).toEqual([]);
      const files = (body.attachments ?? []) as { filename: string }[];
      expect(files).toHaveLength(9);
      const said = JSON.stringify(body);
      for (const { filename } of files)
        expect(said).toContain(`attachment://${filename}`);
      for (const rink of followedRinks()) expect(said).toContain(rink.name);
    }
  });

  it("indexes each parse once, and a spots change edits only the message of its kind", async () => {
    real();
    await follow([...firstRinks(4), "r07", "r31"]);
    await start();
    await settle();
    expect(posted()).toHaveLength(2);
    const builds = snapshotIndexBuilds.count;
    expect(builds).toBeGreaterThan(0);
    const before = calls.length;
    // Nothing changed: another pass sends nothing, and the index is not built again.
    await start();
    await settle();
    expect(calls.length).toBe(before);
    expect(snapshotIndexBuilds.count).toBe(builds);

    feed.snapshot = snapshotOf("v2", { "r31:drop-in": 0 });
    vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
    await start();
    await settle();
    expect(posted()).toHaveLength(2);
    expect(edited().map((c) => c.channel)).toEqual([CHANNELS["drop-in"]]);
    expect(rejected()).toHaveLength(0);
  });
});
