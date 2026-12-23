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
import type { Core, Post } from "../src/core/module";
import { setModule } from "../src/core/module-registry";
import { recordVerified } from "../src/core/slots";
import { DEFAULT_SETTINGS } from "../src/settings";
import { CLEANUP_TRIES } from "../src/stick-puck/cleanup";
import { setPicks } from "../src/stick-puck/going";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs/index";
import { spWeek } from "../src/stick-puck/posts";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick, stickPuckWake } from "../src/stick-puck/tick";
import {
  type Session,
  sessionKey,
  type WeekSnapshot,
} from "../src/stick-puck/types";
import {
  admin,
  interaction,
  nextId,
  sentJson,
  verifyStored,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import {
  arenaWeek,
  dropInWeek,
  fakeRinks,
  seattleStatuses,
} from "./stick-puck-fixtures";
import { swapModule } from "./team-stub";

const PAST = "2026-12-07";
const WEEK = "2026-12-14";
const CHANNEL = "100000000000000777";
const OTHER_CHANNEL = "100000000000000778";
const MINUTE_MS = 60_000;
const at = (iso: string) => Date.parse(iso);
const RINKS = SEATTLE.rinks.map((r) => r.id);

/** The RinkFeed port, faked: the snapshots it serves per week and the weeks it was asked for. */
const feed = {
  weeks: new Map<string, WeekSnapshot>(),
  asked: [] as string[],
  fail: false,
};
const snapshotOf = (
  from: string,
  sessions: Session[],
  version: string,
): WeekSnapshot => ({
  from,
  sessions,
  version,
  rinks: RINKS.map((id) => ({
    id,
    fetchedAt: 1_700_000_000_000,
    stale: false,
  })),
});
const fixtureSessions = (skip: string[] = []) =>
  RINKS.filter((id) => !skip.includes(id)).flatMap(
    (id) => arenaWeek(id, 0).sessions,
  );
const rinks = fakeRinks({
  week: async (from: string) => {
    feed.asked.push(from);
    if (feed.fail) throw new Error("feed unreachable");
    return feed.weeks.get(from) ?? snapshotOf(from, [], "empty");
  },
});

let restore = () => {};
beforeAll(() => {
  restore = swapModule({
    ...stickPuckModule,
    tick: (core: Core) => stickPuckTick({ ...core, rinks }),
  });
});
afterAll(() => restore());
beforeEach(() => {
  feed.asked.length = 0;
  feed.fail = false;
  feed.weeks = new Map([
    [PAST, snapshotOf(PAST, [], "p1")],
    [WEEK, snapshotOf(WEEK, fixtureSessions(), "w1")],
  ]);
});

type Call = { method: string; url: string; body: Record<string, unknown> };
const calls: Call[] = [];
function discord() {
  calls.length = 0;
  outbound.mockImplementation(async (url, init) => {
    const call = {
      method: String(init?.method),
      url: String(url),
      body: init?.body ? sentJson(init.body) : {},
    };
    calls.push(call);
    if (call.method === "DELETE") return new Response(null, { status: 204 });
    return Response.json({ id: nextId() });
  });
}
const sent = (method: string) => calls.filter((c) => c.method === method);
const text = (call: Call | undefined) => JSON.stringify(call?.body ?? {});
const named = (call: Call) =>
  SEATTLE.rinks.find((r) => text(call).includes(r.name))?.id;

const configure = async (patch: Parameters<typeof saveSpSettings>[1] = {}) => {
  await runInDurableObject(workshop(), (_instance, state) => {
    saveSpSettings(
      state.storage.sql,
      { area: "seattle", channelId: CHANNEL, ...patch },
      admin.id,
      Date.now(),
    );
  });
  await verifyStored();
};
type Row = {
  id: string;
  channel_id: string;
  message_id: string | null;
  active: number;
};
const spPosts = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.sql
      .exec<Row>(
        "SELECT id, channel_id, message_id, active FROM posts WHERE module = 'stick-puck' ORDER BY publish_at, rowid",
      )
      .toArray(),
  );
const cleanupRows = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.sql
      .exec<{ channel_id: string; message_id: string }>(
        "SELECT channel_id, message_id FROM sp_cleanup",
      )
      .toArray(),
  );
const messagesOf = async (monday: string) =>
  (await spPosts())
    .filter((p) => p.id.startsWith(`sp:${monday}:`) && p.message_id)
    .map((p) => p.message_id as string)
    .sort();
const deletedIds = () =>
  sent("DELETE")
    .map((c) => c.url.split("/").pop() as string)
    .sort();
/** Alarm passes: the tick pulls and writes the rows, the next pass publishes them. */
// Eight pictures are drawn a pass: enough passes for both kinds of two weeks.
const pass = async (times = 5) => {
  for (let i = 0; i < times; i++) {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
  }
};
const now = (iso: string) => vi.setSystemTime(at(iso));
const turnModule = (on: boolean) =>
  runInDurableObject(workshop(), (_instance, state) =>
    setModule(state.storage, "stick-puck", on, "test", 0),
  );

describe("weekly posts", () => {
  beforeEach(async () => {
    discord();
    now("2026-12-10T20:00:00Z");
    await configure();
  });

  it("posts the current week at once and the next at the post time, in pack order, one per arena", async () => {
    await pass();
    expect(sent("POST")).toHaveLength(RINKS.length);
    expect((await spPosts()).every((p) => p.id.startsWith(`sp:${PAST}:`))).toBe(
      true,
    );
    now("2026-12-14T01:59:00Z");
    await pass();
    expect(sent("POST")).toHaveLength(RINKS.length);
    now("2026-12-14T02:00:00Z");
    calls.length = 0;
    await pass();
    expect(sent("POST").map(named)).toEqual(RINKS);
    expect(sent("POST").every((c) => c.url.includes(CHANNEL))).toBe(true);
    for (const call of calls)
      expect(call.body.allowed_mentions).toEqual({ parse: [] });
  });

  it("creates each post once under duplicate ticks and after a restart mid-tick", async () => {
    now("2026-12-14T02:00:00Z");
    await pass();
    for (let i = 0; i < 3; i++)
      await runInDurableObject(workshop(), (_instance, state) =>
        stickPuckTick({ storage: state.storage, rinks }),
      );
    const ids = (await spPosts()).map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id.startsWith(`sp:${WEEK}:`))).toHaveLength(
      RINKS.length,
    );
    // The Worker restarts after the pull and before the rows are written: nothing is posted twice.
    calls.length = 0;
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec("DELETE FROM sp_arenas");
    });
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect(new Set((await spPosts()).map((p) => p.id)).size).toBe(
      2 * RINKS.length,
    );
  });

  it("edits only the arena whose schedule changed", async () => {
    now("2026-12-14T02:00:00Z");
    await pass();
    calls.length = 0;
    feed.weeks.set(WEEK, snapshotOf(WEEK, fixtureSessions(["kraken"]), "w2"));
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(sent("PATCH").map(named)).toEqual(["kraken"]);
    expect(sent("POST")).toHaveLength(0);
  });

  it("edits only the arena whose spots changed", async () => {
    const spotted = (left: number) =>
      fixtureSessions().map((s) =>
        s.rinkId === "kraken" ? { ...s, spots: { left, capacity: 34 } } : s,
      );
    feed.weeks.set(WEEK, snapshotOf(WEEK, spotted(20), "s1"));
    now("2026-12-14T02:00:00Z");
    await pass();
    calls.length = 0;
    feed.weeks.set(WEEK, snapshotOf(WEEK, spotted(19), "s2"));
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(sent("PATCH").map(named)).toEqual(["kraken"]);
    expect(sent("POST")).toHaveLength(0);
  });

  it("shows no drop-in and no grouped session: a snapshot that carries them renders as it did", async () => {
    // As stored before drop-ins: no kind on sessions or statuses.
    const stored = snapshotOf(WEEK, fixtureSessions(), "w-old");
    stored.sessions = stored.sessions.map(
      ({ kind: _kind, ...rest }) => rest as Session,
    );
    feed.weeks.set(WEEK, stored);
    now("2026-12-14T02:00:00Z");
    await pass();
    calls.length = 0;
    const [plain] = fixtureSessions(RINKS.filter((id) => id !== "kraken"));
    if (!plain) throw new Error("fixture");
    const extra: Session[] = [
      {
        ...plain,
        ref: "d1",
        kind: "drop-in",
        name: "Novice",
        spots: { left: 3, capacity: 20 },
        goalies: { left: 1, capacity: 2 },
      },
      { ...plain, ref: "g1", startsAt: plain.startsAt + 60, group: "female" },
      { ...plain, ref: "g2", kind: "drop-in", group: "youth" },
    ];
    const withExtras = snapshotOf(
      WEEK,
      [...fixtureSessions(), ...extra],
      "w-extras",
    );
    withExtras.rinks.push({
      id: "kraken",
      kind: "drop-in",
      fetchedAt: null,
      stale: false,
    });
    feed.weeks.set(WEEK, withExtras);
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(sent("PATCH")).toHaveLength(0);
    expect(sent("POST")).toHaveLength(0);
  });

  it("edits the arena once when a session with spots starts, with no feed change", async () => {
    const sessions = fixtureSessions().map((s) =>
      s.rinkId === "kraken" ? { ...s, spots: { left: 9, capacity: 34 } } : s,
    );
    feed.weeks.set(WEEK, snapshotOf(WEEK, sessions, "s1"));
    now("2026-12-14T02:00:00Z");
    await pass();
    const first = sessions.find((s) => s.rinkId === "kraken") as Session;
    const count = (list: Call[]) =>
      (
        list
          .map(text)
          .join("")
          .match(/ 9 left/g) ?? []
      ).length;
    const before = count(sent("POST").filter((c) => named(c) === "kraken"));
    expect(before).toBeGreaterThan(0);
    calls.length = 0;
    vi.setSystemTime(first.startsAt * 1000 + MINUTE_MS);
    await pass();
    const edits = sent("PATCH");
    expect(edits.map(named)).toEqual(["kraken"]);
    expect(count(edits)).toBe(before - 1);
    calls.length = 0;
    await pass();
    expect(calls).toHaveLength(0);
  });

  it("makes no edit when a session with no published capacity starts", async () => {
    const sessions = fixtureSessions().map(
      ({ spots: _spots, goalies: _goalies, ...session }) => session,
    );
    feed.weeks.set(WEEK, snapshotOf(WEEK, sessions, "no-capacity"));
    now("2026-12-14T02:00:00Z");
    await pass();
    const first = sessions.find((s) => s.rinkId === "kraken") as Session;
    calls.length = 0;
    vi.setSystemTime(first.startsAt * 1000 + MINUTE_MS);
    await pass();
    expect(sent("PATCH")).toEqual([]);
  });

  it("keeps the posts as they were when the feed is unreachable", async () => {
    now("2026-12-14T02:00:00Z");
    await pass();
    calls.length = 0;
    feed.fail = true;
    expectLogs("module_tick_failed");
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(calls).toHaveLength(0);
    expect((await spPosts()).every((p) => p.message_id && p.active)).toBe(true);
  });

  it("drops past days at local midnight and retires the posts at the week's end", async () => {
    now("2026-12-14T02:00:00Z");
    await pass();
    const first = sent("POST")
      .filter((c) => named(c) === "kraken")
      .at(-1);
    expect(text(first)).toContain("Mon, Dec 14");
    calls.length = 0;
    now("2026-12-16T08:00:01Z");
    await pass();
    const edited = sent("PATCH").find((c) => named(c) === "kraken");
    expect(text(edited)).not.toContain("Mon, Dec 14");
    expect(text(edited)).toContain("Wed, Dec 16");
    // With no next week listed, the post says so for a week, then goes.
    calls.length = 0;
    now("2026-12-21T08:00:01Z");
    await pass();
    expect(text(sent("PATCH").find((c) => named(c) === "kraken"))).toContain(
      "is over for this week",
    );
    now("2026-12-28T08:00:01Z");
    await pass();
    expect(
      (await spPosts())
        .filter((p) => p.id.startsWith(`sp:${WEEK}:`))
        .every((p) => !p.active),
    ).toBe(true);
  });

  it("posts the current week in the new channel at once when the channel changes", async () => {
    now("2026-12-14T02:00:00Z");
    await pass();
    calls.length = 0;
    await configure({ channelId: OTHER_CHANNEL });
    await pass();
    const fresh = sent("POST").filter((c) => c.url.includes(OTHER_CHANNEL));
    expect(fresh.map(named).sort()).toEqual([...RINKS, ...RINKS].sort());
    // Retire both weeks in the old channel.
    const gone = sent("DELETE");
    expect(gone).toHaveLength(2 * RINKS.length);
    expect(
      gone.every((c) => c.url.includes(`/channels/${CHANNEL}/messages/`)),
    ).toBe(true);
    expect(await cleanupRows()).toEqual([]);
  });

  it("holds the posts while the module is off and resumes edits when it is on", async () => {
    now("2026-12-14T02:00:00Z");
    await pass();
    await turnModule(false);
    calls.length = 0;
    feed.asked.length = 0;
    feed.weeks.set(WEEK, snapshotOf(WEEK, fixtureSessions(["kraken"]), "w2"));
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(calls).toHaveLength(0);
    expect(feed.asked).toHaveLength(0);
    expect(await cleanupRows()).toEqual([]);
    await turnModule(true);
    await pass();
    expect(sent("PATCH").map(named)).toEqual(["kraken"]);
    expect(sent("DELETE")).toHaveLength(0);
  });

  it("publishes no due post while the module is off, and posts it when it is on", async () => {
    now("2026-12-10T20:00:00Z");
    // The tick lays the rows out; only the alarm publishes them.
    await runInDurableObject(workshop(), (_instance, state) =>
      stickPuckTick({ storage: state.storage, rinks }),
    );
    const unposted = () =>
      runInDurableObject(workshop(), (_instance, state) =>
        state.storage.sql
          .exec<{ id: string }>(
            "SELECT id FROM posts WHERE module = 'stick-puck' AND message_id IS NULL AND active = 1 AND publish_at <= ?",
            Date.now(),
          )
          .toArray(),
      );
    expect(await unposted()).toHaveLength(RINKS.length);
    await turnModule(false);
    calls.length = 0;
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect(await unposted()).toHaveLength(RINKS.length);
    await turnModule(true);
    await pass();
    expect(sent("POST")).toHaveLength(RINKS.length);
    expect(await unposted()).toEqual([]);
  });

  it("splits a long arena into a continuation message", async () => {
    const renton = fixtureSessions().filter(
      (s) => s.rinkId === "snoking-renton",
    );
    const extra = Array.from({ length: 70 }, (_, i): Session => {
      const base = renton[i % renton.length] as Session;
      return { ...base, ref: `extra-${i}`, startsAt: base.startsAt + 60 };
    });
    feed.weeks.set(
      WEEK,
      snapshotOf(WEEK, [...fixtureSessions(), ...extra], "w3"),
    );
    now("2026-12-14T02:00:00Z");
    await pass();
    const ids = (await spPosts()).map((p) => p.id);
    expect(ids).toContain(`sp:${WEEK}:snoking-renton:2`);
    expect(ids).not.toContain(`sp:${WEEK}:kraken:2`);
  });
});

describe("a server with nothing configured", () => {
  const fresh = async () => {
    discord();
    now("2026-12-14T02:00:00Z");
    await pass(3);
    expect(feed.asked).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(await spPosts()).toHaveLength(0);
  };

  it("does no work beyond a cheap check", async () => {
    await fresh();
    const wake = await runInDurableObject(workshop(), (_instance, state) =>
      stickPuckWake({ storage: state.storage }),
    );
    expect(wake).toEqual([]);
  });

  it("pulls and posts nothing without an area", async () => {
    await configure({ area: undefined });
    await fresh();
  });

  it("pulls and posts nothing without a channel", async () => {
    await configure({ channelId: undefined });
    await fresh();
  });
});

describe("retired posts", () => {
  beforeEach(async () => {
    discord();
    now("2026-12-14T02:00:00Z");
    await configure();
    await pass();
  });

  it("deletes both expired weeks once under duplicate ticks", async () => {
    const week = [
      ...(await messagesOf(PAST)),
      ...(await messagesOf(WEEK)),
    ].sort();
    expect(week).toHaveLength(2 * RINKS.length);
    now("2026-12-28T08:00:01Z");
    await pass();
    expect(deletedIds()).toEqual(week);
    expect(sent("DELETE").every((c) => c.url.includes(CHANNEL))).toBe(true);
    await Promise.all([
      runDurableObjectAlarm(workshop()),
      runDurableObjectAlarm(workshop()),
    ]);
    await pass(2);
    expect(sent("DELETE")).toHaveLength(2 * RINKS.length);
    expect(await cleanupRows()).toEqual([]);
  });

  it("counts a message Discord no longer has as deleted", async () => {
    outbound.mockImplementation(async (url, init) => {
      calls.push({
        method: String(init?.method),
        url: String(url),
        body: {},
      });
      return init?.method === "DELETE"
        ? new Response("{}", { status: 404 })
        : Response.json({ id: nextId() });
    });
    now("2026-12-28T08:00:01Z");
    await pass();
    const first = sent("DELETE").length;
    expect(first).toBeGreaterThanOrEqual(RINKS.length);
    expect(await cleanupRows()).toEqual([]);
    now("2026-12-28T12:00:00Z");
    await pass();
    expect(sent("DELETE")).toHaveLength(first);
  });

  it("retries another failure on later ticks and gives up at the cap", async () => {
    expectLogs("sp_cleanup_failed", "sp_cleanup_dropped");
    outbound.mockImplementation(async (url, init) => {
      calls.push({
        method: String(init?.method),
        url: String(url),
        body: {},
      });
      return init?.method === "DELETE"
        ? new Response("{}", { status: 500 })
        : Response.json({ id: nextId() });
    });
    const week = await messagesOf(WEEK);
    now("2026-12-28T08:00:01Z");
    await pass(2);
    const tries = () =>
      sent("DELETE").filter((c) => week.some((id) => c.url.endsWith(id)));
    expect(tries()).toHaveLength(RINKS.length);
    // Not again before the backoff.
    await pass();
    expect(tries()).toHaveLength(RINKS.length);
    for (let day = 1; day < 7; day++) {
      vi.setSystemTime(
        Date.parse("2026-12-28T08:00:00Z") + day * 24 * 3_600_000,
      );
      await pass(1);
    }
    expect(tries()).toHaveLength(RINKS.length * CLEANUP_TRIES);
    expect(await cleanupRows()).toEqual([]);
  });

  it("deletes a continuation message that is no longer needed, and posts it again when it is", async () => {
    const renton = fixtureSessions().filter(
      (s) => s.rinkId === "snoking-renton",
    );
    const extra = Array.from({ length: 70 }, (_, i): Session => {
      const base = renton[i % renton.length] as Session;
      return { ...base, ref: `extra-${i}`, startsAt: base.startsAt + 60 };
    });
    const long = snapshotOf(WEEK, [...renton, ...extra], "long");
    feed.weeks.set(WEEK, long);
    now("2026-12-14T02:05:00Z");
    await pass();
    const part2 = `sp:${WEEK}:snoking-renton:2`;
    const rowOf = async () => (await spPosts()).find((p) => p.id === part2);
    const message = (await rowOf())?.message_id;
    expect(message).toBeTruthy();
    // A pull that finds no sessions retires it.
    feed.weeks.set(WEEK, snapshotOf(WEEK, [], "none"));
    calls.length = 0;
    now("2026-12-14T02:10:00Z");
    await pass(3);
    expect(await rowOf()).toMatchObject({ active: 0, message_id: null });
    expect(deletedIds()).toEqual([message]);
    // The sessions come back: the part is active again and has a new message.
    feed.weeks.set(WEEK, snapshotOf(WEEK, [...renton, ...extra], "back"));
    calls.length = 0;
    now("2026-12-14T02:15:00Z");
    await pass(3);
    const back = await rowOf();
    expect(back?.active).toBe(1);
    expect(back?.message_id).toBeTruthy();
    expect(back?.message_id).not.toBe(message);
    expect(sent("DELETE")).toHaveLength(0);
  });

  it("deletes the message of a post retired on purpose even when its last edit had failed, and keeps one that gave up", async () => {
    const renton = fixtureSessions().filter(
      (s) => s.rinkId === "snoking-renton",
    );
    const extra = Array.from({ length: 70 }, (_, i): Session => {
      const base = renton[i % renton.length] as Session;
      return { ...base, ref: `extra-${i}`, startsAt: base.startsAt + 60 };
    });
    feed.weeks.set(WEEK, snapshotOf(WEEK, [...renton, ...extra], "long"));
    now("2026-12-14T02:05:00Z");
    await pass();
    const part2 = `sp:${WEEK}:snoking-renton:2`;
    const kraken = `sp:${WEEK}:kraken`;
    const rowOf = async (id: string) =>
      (await spPosts()).find((p) => p.id === id);
    const continuation = (await rowOf(part2))?.message_id;
    const failed = (await rowOf(kraken))?.message_id;
    expect(continuation).toBeTruthy();
    // The continuation's last edit failed in passing; the other post gave up (its message was deleted in Discord).
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE posts SET last_error = 'Discord kept failing. Repost to try again.' WHERE id = ?",
        part2,
      );
      state.storage.sql.exec(
        "UPDATE posts SET active = 0, last_error = 'Announcement was deleted.' WHERE id = ?",
        kraken,
      );
    });
    // The continuation is no longer needed.
    feed.weeks.set(
      WEEK,
      snapshotOf(WEEK, fixtureSessions(["snoking-renton"]), "short"),
    );
    calls.length = 0;
    now("2026-12-14T02:10:00Z");
    await pass(3);
    expect(await rowOf(part2)).toMatchObject({ active: 0, message_id: null });
    expect(deletedIds()).toEqual([continuation]);
    expect((await rowOf(kraken))?.message_id).toBe(failed);
  });

  it("deletes the messages when the area is cleared", async () => {
    const old = [
      ...(await messagesOf(PAST)),
      ...(await messagesOf(WEEK)),
    ].sort();
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec("UPDATE sp_settings SET area = NULL WHERE id = 1"),
    );
    await pass(3);
    expect(deletedIds()).toEqual(old);
  });
});

describe("a week the feed cannot give", () => {
  beforeEach(async () => {
    discord();
    now("2026-12-14T02:00:00Z");
    await configure();
  });

  it("posts from the stored snapshot while the feed is down", async () => {
    expectLogs("module_tick_failed");
    feed.fail = true;
    await runInDurableObject(workshop(), (_instance, state) => {
      const snapshot = snapshotOf(WEEK, fixtureSessions(), "stored");
      state.storage.sql.exec(
        "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', ?, ?, ?, 0)",
        WEEK,
        JSON.stringify(snapshot),
        snapshot.version,
      );
    });
    await pass();
    expect(sent("POST").map(named).sort()).toEqual([...RINKS].sort());
  });

  it("ends a tick that died between the feed and the write with one row per arena and the newer snapshot", async () => {
    expectLogs("module_tick_failed");
    // The second week's answer never comes: the tick dies before anything is written.
    feed.weeks.set(WEEK, snapshotOf(WEEK, fixtureSessions(), "old"));
    const failing = fakeRinks({
      week: async (from: string) => {
        if (from === WEEK) throw new Error("restart");
        return snapshotOf(from, [], "p1");
      },
    });
    await runInDurableObject(workshop(), (_instance, state) =>
      stickPuckTick({ storage: state.storage, rinks: failing }),
    );
    await evictDurableObject(workshop());
    expect(await spPosts()).toHaveLength(0);
    now("2026-12-14T03:30:00Z");
    feed.weeks.set(WEEK, snapshotOf(WEEK, fixtureSessions(["kraken"]), "new"));
    await pass(3);
    const rows = (await spPosts()).filter((p) =>
      p.id.startsWith(`sp:${WEEK}:`),
    );
    expect(rows.map((r) => r.id).sort()).toEqual(
      RINKS.map((id) => `sp:${WEEK}:${id}`).sort(),
    );
    const version = await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql
        .exec<{ version: string }>(
          "SELECT version FROM sp_weeks WHERE week_start = ?",
          WEEK,
        )
        .one(),
    );
    expect(version.version).toBe("new");
  });
});

describe("an arena that does not fit", () => {
  it("is logged with its rink and leaves the other arenas posted", async () => {
    expectLogs("sp_arena_sync_failed");
    discord();
    now("2026-12-14T02:00:00Z");
    await configure();
    const renton = fixtureSessions().filter(
      (s) => s.rinkId === "snoking-renton",
    );
    const base = renton[0] as Session;
    const huge = [
      { ...base, ref: "normal", surface: "East" },
      { ...base, ref: "unrenderable", surface: "x".repeat(4100) },
    ];
    feed.weeks.set(
      WEEK,
      snapshotOf(
        WEEK,
        [...fixtureSessions(["snoking-renton"]), ...huge],
        "huge",
      ),
    );
    const logged = vi.spyOn(console, "error");
    await pass(2);
    expect(
      sent("POST")
        .filter((c) => c.url.includes(CHANNEL))
        .map(named)
        .filter((id) => id !== "snoking-renton"),
    ).toHaveLength(2 * (RINKS.length - 1));
    expect(
      logged.mock.calls.some(([line]) =>
        String(line).includes('"rinkId":"snoking-renton"'),
      ),
    ).toBe(true);
  });
});

describe("the parsed snapshot", () => {
  it("is parsed once per version while the object lives", async () => {
    now("2026-12-14T02:00:00Z");
    const snapshot = snapshotOf(WEEK, fixtureSessions(), "memo");
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec(
        "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', ?, ?, ?, 0)",
        WEEK,
        JSON.stringify(snapshot),
        snapshot.version,
      );
      saveSpSettings(
        state.storage.sql,
        { area: "seattle", channelId: CHANNEL },
        admin.id,
        Date.now(),
      );
      recordVerified(state.storage, [CHANNEL]);
      const parse = vi.spyOn(JSON, "parse");
      const post = { id: `sp:${WEEK}:kraken`, channel_id: CHANNEL } as Post;
      const core = { storage: state.storage };
      for (let i = 0; i < 6; i++) spWeek.phase(core, post);
      const parsedSnapshots = parse.mock.calls.filter(([text]) =>
        String(text).includes('"sessions"'),
      );
      expect(parsedSnapshots).toHaveLength(1);
      state.storage.sql.exec(
        "UPDATE sp_weeks SET version = 'memo2', snapshot = ? WHERE week_start = ?",
        JSON.stringify({ ...snapshot, version: "memo2", sessions: [] }),
        WEEK,
      );
      spWeek.phase(core, post);
      expect(
        parse.mock.calls.filter(([text]) =>
          String(text).includes('"sessions"'),
        ),
      ).toHaveLength(2);
    });
  });
});

describe("Stick and Puck and Drop in, each in its own channel", () => {
  const DROP_RINKS = SEATTLE.rinks.filter((r) => r.dropIn).map((r) => r.id);
  const dropIns = (skip: string[] = []) =>
    DROP_RINKS.filter((id) => !skip.includes(id)).flatMap(
      (id) => dropInWeek(id, 0).sessions,
    );
  const both = (from: string, sessions: Session[], version: string) => {
    const snapshot = snapshotOf(from, sessions, version);
    snapshot.rinks = seattleStatuses();
    return snapshot;
  };
  const serve = (
    version: string,
    extra: Session[] = [],
    skip: string[] = [],
  ) => {
    for (const week of [PAST, WEEK])
      feed.weeks.set(
        week,
        both(
          week,
          week === WEEK
            ? [...fixtureSessions(skip), ...dropIns(skip), ...extra]
            : [],
          `${version}-${week}`,
        ),
      );
  };
  const urlOf = (id: string) =>
    runInDurableObject(workshop(), (_instance, state) => {
      const row = state.storage.sql
        .exec<{ channel_id: string; message_id: string | null }>(
          "SELECT channel_id, message_id FROM posts WHERE id = ?",
          id,
        )
        .toArray()[0];
      return `/channels/${row?.channel_id}/messages/${row?.message_id}`;
    });
  const idsOf = async (prefix: string) =>
    (await spPosts()).filter((p) => p.id.startsWith(prefix));
  const sql = <T>(run: (db: SqlStorage) => T) =>
    runInDurableObject(workshop(), (_instance, state) =>
      run(state.storage.sql),
    );

  beforeEach(async () => {
    discord();
    serve("a");
    await configure({ dropInChannelId: OTHER_CHANNEL });
  });

  // The phases the code before drop-ins stored for these posts, computed by that code at commit f83aa0d~1 for these fixtures at this time (kraken has one pick).
  const LEGACY_PHASES: Record<string, string> = {
    "sp:2026-12-07:everett": "940db740:0:1:2026-12-13:0",
    "sp:2026-12-07:kraken": "940db740:0:1:2026-12-13:0",
    "sp:2026-12-07:lynnwood": "940db740:0:1:2026-12-13:0",
    "sp:2026-12-07:olympicview": "940db740:0:1:2026-12-13:0",
    "sp:2026-12-07:snoking-kirkland": "940db740:0:1:2026-12-13:0",
    "sp:2026-12-07:snoking-renton": "940db740:0:1:2026-12-13:0",
    "sp:2026-12-07:snoking-snoqualmie": "940db740:0:1:2026-12-13:0",
    "sp:2026-12-14:everett": "a4c4d9b4:0:1:2026-12-14:0",
    "sp:2026-12-14:kraken": "fba608b1:1:1:2026-12-14:0",
    "sp:2026-12-14:lynnwood": "f2348bc6:0:1:2026-12-14:0",
    "sp:2026-12-14:olympicview": "e1136854:0:1:2026-12-14:0",
    "sp:2026-12-14:snoking-kirkland": "721104d7:0:1:2026-12-14:0",
    "sp:2026-12-14:snoking-renton": "bb26436f:0:1:2026-12-14:0",
    "sp:2026-12-14:snoking-snoqualmie": "bbe620de:0:1:2026-12-14:0",
  };

  it("an upgraded server keeps its messages when the feed already holds new-format weeks and serves a new version", async () => {
    await configure({ dropInChannelId: null });
    now("2026-12-14T02:00:00Z");
    await pass();
    const kraken = fixtureSessions().find(
      (s) => s.rinkId === "kraken",
    ) as Session;
    await runInDurableObject(workshop(), (_instance, state) =>
      setPicks(
        { storage: state.storage },
        WEEK,
        "kraken",
        "900000000000000001",
        [sessionKey(kraken)],
        [sessionKey(kraken)],
        Date.now(),
      ),
    );
    await pass();
    // Published by the code before drop-ins: its phases, the new-format week stored beside them.
    await sql((db) => {
      for (const [id, phase] of Object.entries(LEGACY_PHASES))
        db.exec("UPDATE posts SET published_phase = ? WHERE id = ?", phase, id);
    });
    const before = (await spPosts()).map((p) => [p.id, p.message_id]);
    const grouped: Session = {
      ...kraken,
      ref: "g-new",
      startsAt: kraken.startsAt + 60,
      endsAt: kraken.endsAt + 60,
      group: "female",
    };
    // A new feed version: drop-in sessions and rinks, a grouped session, the same plain Stick and Puck sessions.
    serve("new", [grouped]);
    await evictDurableObject(workshop());
    calls.length = 0;
    now("2026-12-14T02:05:00Z");
    await pass();
    await pass();
    expect(
      await sql((db) =>
        db
          .exec<{ version: string }>(
            "SELECT version FROM sp_weeks WHERE week_start = ?",
            WEEK,
          )
          .one(),
      ),
    ).toEqual({ version: `new-${WEEK}` });
    expect([
      sent("POST").length,
      sent("PATCH").length,
      sent("DELETE").length,
    ]).toEqual([0, 0, 0]);
    expect((await spPosts()).map((p) => [p.id, p.message_id])).toEqual(before);
    expect(
      await sql((db) => db.exec("SELECT user_id FROM sp_going").toArray()),
    ).toEqual([{ user_id: "900000000000000001" }]);
  });

  it("an upgraded server keeps its Stick and Puck messages and picks", async () => {
    await configure({ dropInChannelId: null });
    now("2026-12-14T02:00:00Z");
    await pass();
    const kraken = fixtureSessions().find(
      (s) => s.rinkId === "kraken",
    ) as Session;
    await runInDurableObject(workshop(), (_instance, state) =>
      setPicks(
        { storage: state.storage },
        WEEK,
        "kraken",
        "900000000000000001",
        [sessionKey(kraken)],
        [sessionKey(kraken)],
        Date.now(),
      ),
    );
    await pass();
    // The stored week as it was before drop-ins: no drop-in session, no drop-in-only rink, no kind anywhere.
    await sql((db) => {
      for (const week of [PAST, WEEK]) {
        const row = db
          .exec<{ snapshot: string }>(
            "SELECT snapshot FROM sp_weeks WHERE week_start = ?",
            week,
          )
          .one();
        const old = JSON.parse(row.snapshot) as WeekSnapshot;
        old.sessions = old.sessions
          .filter((s) => (s.kind ?? "stick-puck") === "stick-puck" && !s.group)
          .map(({ kind: _kind, ...rest }) => rest as Session);
        old.rinks = old.rinks
          .filter((r) => (r.kind ?? "stick-puck") === "stick-puck")
          .map(({ kind: _kind, ...rest }) => rest);
        db.exec(
          "UPDATE sp_weeks SET snapshot = ? WHERE week_start = ?",
          JSON.stringify(old),
          week,
        );
      }
      for (const [id, phase] of Object.entries(LEGACY_PHASES))
        db.exec("UPDATE posts SET published_phase = ? WHERE id = ?", phase, id);
    });
    await evictDurableObject(workshop());
    const before = (await spPosts()).map((p) => [p.id, p.message_id]);
    calls.length = 0;
    now("2026-12-14T02:05:00Z");
    await pass();
    await pass();
    expect([
      sent("POST").length,
      sent("PATCH").length,
      sent("DELETE").length,
    ]).toEqual([0, 0, 0]);
    expect((await spPosts()).map((p) => [p.id, p.message_id])).toEqual(before);
    expect((await spPosts()).map((p) => p.id)).toContain(`sp:${WEEK}:kraken`);
    expect(
      await sql((db) => db.exec("SELECT user_id FROM sp_going").toArray()),
    ).toEqual([{ user_id: "900000000000000001" }]);
    const rendered = await runInDurableObject(
      workshop(),
      (_instance, state) => {
        const post = state.storage.sql
          .exec<Post>("SELECT * FROM posts WHERE id = ?", `sp:${WEEK}:kraken`)
          .one();
        return JSON.stringify(spWeek.render({ storage: state.storage }, post));
      },
    );
    expect(rendered).toContain("<@900000000000000001>");
  });

  it("each kind goes to its own channel", async () => {
    now("2026-12-10T20:00:00Z");
    await pass();
    expect(sent("POST")).toHaveLength(RINKS.length + DROP_RINKS.length);
    const kinds = sent("POST").map((c) =>
      c.url.includes(OTHER_CHANNEL) ? "drop-in" : "stick-puck",
    );
    expect(kinds).toEqual([
      ...RINKS.map(() => "stick-puck"),
      ...DROP_RINKS.map(() => "drop-in"),
    ]);
    expect(sent("POST").slice(0, RINKS.length).map(named)).toEqual(RINKS);
    expect(sent("POST").slice(RINKS.length).map(named)).toEqual(DROP_RINKS);
    expect(
      sent("POST")
        .slice(0, RINKS.length)
        .every((c) => c.url.includes(CHANNEL)),
    ).toBe(true);
    const ids = (await spPosts()).map((p) => p.id);
    expect(ids.filter((id) => id.startsWith("di:"))).toEqual(
      DROP_RINKS.map((id) => `di:${PAST}:${id}`),
    );
    expect(ids.filter((id) => id.startsWith("sp:"))).toEqual(
      RINKS.map((id) => `sp:${PAST}:${id}`),
    );
  });

  it("creates each Drop in post once under duplicate ticks and after a restart mid-tick", async () => {
    // Two arenas are enough to tell a post made once from one made twice.
    const served = ["kraken", "everett"];
    serve(
      "once",
      [],
      RINKS.filter((id) => !served.includes(id)),
    );
    now("2026-12-14T02:00:00Z");
    await pass();
    for (let i = 0; i < 3; i++)
      await runInDurableObject(workshop(), (_instance, state) =>
        stickPuckTick({ storage: state.storage, rinks }),
      );
    await Promise.all([
      runDurableObjectAlarm(workshop()),
      runDurableObjectAlarm(workshop()),
    ]);
    const created = (await idsOf(`di:${WEEK}:`)).map((p) => p.id);
    expect(new Set(created).size).toBe(created.length);
    expect(created).toEqual(
      expect.arrayContaining(served.map((id) => `di:${WEEK}:${id}`)),
    );
    expect(sent("POST")).toHaveLength((await spPosts()).length);
    calls.length = 0;
    await sql((db) => db.exec("DELETE FROM sp_arenas WHERE kind = 'drop-in'"));
    await pass();
    await evictDurableObject(workshop());
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect(new Set((await spPosts()).map((p) => p.id)).size).toBe(
      (await spPosts()).length,
    );
  });

  // A split message puts these two weeks over the 30-send limit. Finish the
  // initial delivery before checking that a later edit never posts anew.
  const publishBothWeeks = async () => {
    await pass();
    if ((await spPosts()).some((row) => row.active && !row.message_id))
      await runDurableObjectAlarm(workshop());
    const rows = await spPosts();
    expect(rows.every((row) => row.message_id)).toBe(true);
    expect(sent("POST")).toHaveLength(rows.length);
  };

  it("a drop-in change edits only that message", async () => {
    now("2026-12-14T02:00:00Z");
    await publishBothWeeks();
    calls.length = 0;
    const target = await urlOf(`di:${WEEK}:kraken`);
    const changed = dropIns().map((d) =>
      d.rinkId === "kraken" && d.spots
        ? {
            ...d,
            spots: { left: d.spots.left - 1, capacity: d.spots.capacity },
          }
        : d,
    );
    feed.weeks.set(
      WEEK,
      both(WEEK, [...fixtureSessions(), ...changed], "changed"),
    );
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("PATCH")[0]?.url).toContain(target);
    expect(sent("POST")).toHaveLength(0);
    expect(sent("DELETE")).toHaveLength(0);
  });

  it("a drop-in pick edits only the drop-in message", async () => {
    now("2026-12-14T02:00:00Z");
    await publishBothWeeks();
    calls.length = 0;
    const target = await urlOf(`di:${WEEK}:kraken`);
    const session = dropIns().find((d) => d.rinkId === "kraken") as Session;
    const reply = (await workshop().handle(
      interaction({
        id: nextId(),
        type: 3,
        message: { id: nextId(), flags: 64 },
        member: {
          user: { id: "900000000000000002", username: "Skater" },
          roles: [],
          permissions: "0",
        },
        data: {
          custom_id: `sp:dropin-pick:${WEEK}:kraken`,
          values: [sessionKey(session)],
        },
      }),
    )) as unknown as { type: number };
    expect(reply.type).toBe(7);
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("PATCH")[0]?.url).toContain(target);
    expect(text(sent("PATCH")[0])).toContain("<@900000000000000002>");
    expect(sent("POST")).toHaveLength(0);
  });

  it("clearing the Drop in channel retires its messages", async () => {
    now("2026-12-10T20:00:00Z");
    await pass();
    const dropInMessages = (await idsOf("di:")).map((p) => p.message_id).sort();
    expect(dropInMessages).toHaveLength(DROP_RINKS.length);
    calls.length = 0;
    await configure({ dropInChannelId: null });
    await pass();
    expect(deletedIds()).toEqual(dropInMessages);
    expect(sent("DELETE").every((c) => c.url.includes(OTHER_CHANNEL))).toBe(
      true,
    );
    expect(sent("PATCH")).toHaveLength(0);
    expect(sent("POST")).toHaveLength(0);
    expect((await idsOf("sp:")).every((p) => p.active && p.message_id)).toBe(
      true,
    );
  });

  it("keeps only public schedules for eight past weeks even with no channels", async () => {
    await configure({ channelId: null, dropInChannelId: null });
    now("2026-12-14T02:00:00Z");
    await sql((db) => {
      db.exec(
        "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', '2026-11-30', '{}', 'old', 1)",
      );
      db.exec(
        "INSERT INTO sp_arenas (pack_id, week_start, rink_id, kind) VALUES ('seattle', '2026-11-30', 'kraken', 'stick-puck')",
      );
      db.exec(
        "INSERT INTO sp_going (pack_id, week_start, rink_id, session_key, user_id, joined_at) VALUES ('seattle', '2026-11-30', 'kraken', 'k', '900000000000000003', 1)",
      );
    });
    await pass();
    const left = () =>
      sql((db) =>
        ["sp_weeks", "sp_arenas", "sp_going"].map(
          (table) =>
            db
              .exec<{ n: number }>(
                `SELECT COUNT(*) AS n FROM ${table} WHERE week_start = '2026-11-30'`,
              )
              .one().n,
        ),
      );
    expect(await left()).toEqual([1, 0, 0]);
    // November 30 is still the eighth prior Monday until midnight in Seattle.
    now("2027-02-01T07:59:59Z");
    await pass();
    expect(await left()).toEqual([1, 0, 0]);
    now("2027-02-01T08:00:00Z");
    await pass();
    expect(await left()).toEqual([0, 0, 0]);
    expect(feed.asked).toEqual([]);
    expect(sent("POST")).toEqual([]);
    expect(sent("PATCH")).toEqual([]);
  });

  it("posts nowhere for a kind without a channel of its own, with Announcements set", async () => {
    await configure({ channelId: null, dropInChannelId: null });
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.kv.put("settings", {
        ...DEFAULT_SETTINGS,
        announcementsChannelId: OTHER_CHANNEL,
      }),
    );
    await verifyStored();
    now("2026-12-10T20:00:00Z");
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect(await spPosts()).toEqual([]);
  });

  it("a server that posted through Announcements retires those messages after the upgrade", async () => {
    await configure({ channelId: null, dropInChannelId: null });
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.kv.put("settings", {
        ...DEFAULT_SETTINGS,
        announcementsChannelId: OTHER_CHANNEL,
      }),
    );
    await verifyStored();
    now("2026-12-10T20:00:00Z");
    await sql((db) => {
      for (const [i, id] of RINKS.entries()) {
        db.exec(
          `INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, published_phase, revision, published_revision)
           VALUES (?, 'sp-week', ?, ?, ?, 0, 0, 'stick-puck', ?, 'f00:0:1:2026-12-10:0', 1, 1)`,
          `sp:${PAST}:${id}`,
          OTHER_CHANNEL,
          `5000000000000000${i}`,
          Date.parse("2026-12-14T08:00:00Z"),
          PAST,
        );
      }
      db.exec(
        "INSERT INTO sp_going (pack_id, week_start, rink_id, session_key, user_id, joined_at) VALUES ('seattle', ?, 'kraken', 'k', '900000000000000003', 1)",
        PAST,
      );
    });
    await pass();
    expect(sent("DELETE")).toHaveLength(RINKS.length);
    expect(sent("POST")).toHaveLength(0);
    expect(
      await sql((db) => db.exec("SELECT user_id FROM sp_going").toArray()),
    ).toHaveLength(1);
  });

  it("one channel for both: headings carry the kind", async () => {
    await configure({ dropInChannelId: CHANNEL });
    now("2026-12-10T20:00:00Z");
    await pass();
    const kraken = SEATTLE.rinks.find((r) => r.id === "kraken")?.name as string;
    const bodies = sent("POST").map(text);
    expect(
      bodies.some((b) => b.includes(`### Stick and Puck · ${kraken}`)),
    ).toBe(true);
    expect(bodies.some((b) => b.includes(`### Drop in · ${kraken}`))).toBe(
      true,
    );
    expect(sent("POST").every((c) => c.url.includes(CHANNEL))).toBe(true);
    const dropInMessages = (await idsOf("di:")).map((p) => p.message_id).sort();
    calls.length = 0;
    await configure({ dropInChannelId: OTHER_CHANNEL });
    await pass();
    const edits = sent("PATCH");
    expect(edits).toHaveLength(RINKS.length);
    expect(edits.every((c) => !text(c).includes("Stick and Puck ·"))).toBe(
      true,
    );
    expect(edits.every((c) => c.url.includes(CHANNEL))).toBe(true);
    expect(text(edits.find((c) => named(c) === "kraken"))).toContain(
      `### ${kraken}`,
    );
    expect(sent("POST").every((c) => c.url.includes(OTHER_CHANNEL))).toBe(true);
    expect(deletedIds()).toEqual(dropInMessages);
  });

  it("turning a group on edits, never reposts, and drops no pick", async () => {
    const base = fixtureSessions().find(
      (s) => s.rinkId === "kraken",
    ) as Session;
    const female: Session = {
      ...base,
      ref: "female-1",
      startsAt: base.startsAt + 3600,
      endsAt: base.endsAt + 3600,
      group: "female",
    };
    // One arena carries the group; the others add only render time.
    serve(
      "g",
      [female],
      RINKS.filter((id) => id !== "kraken"),
    );
    now("2026-12-14T02:00:00Z");
    await pass();
    calls.length = 0;
    const target = await urlOf(`sp:${WEEK}:kraken`);
    await configure({ groups: ["stick-puck:female"] });
    await pass();
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("PATCH")[0]?.url).toContain(target);
    expect(text(sent("PATCH")[0])).toContain("Female only");
    expect(sent("POST")).toHaveLength(0);
    expect(sent("DELETE")).toHaveLength(0);
    await runInDurableObject(workshop(), (_instance, state) =>
      setPicks(
        { storage: state.storage },
        WEEK,
        "kraken",
        "900000000000000004",
        [sessionKey(female)],
        [sessionKey(female)],
        Date.now(),
      ),
    );
    calls.length = 0;
    await pass();
    expect(text(sent("PATCH")[0])).toContain("<@900000000000000004>");
    calls.length = 0;
    await configure({ groups: [] });
    await pass();
    expect(sent("PATCH")).toHaveLength(1);
    expect(text(sent("PATCH")[0])).not.toContain("Female only");
    expect(sent("POST")).toHaveLength(0);
    expect(sent("DELETE")).toHaveLength(0);
    expect(
      await sql((db) => db.exec("SELECT user_id FROM sp_going").toArray()),
    ).toEqual([{ user_id: "900000000000000004" }]);
    calls.length = 0;
    await configure({ groups: ["stick-puck:female"] });
    await pass();
    expect(text(sent("PATCH")[0])).toContain("<@900000000000000004>");
  });

  it("turning one named drop-in on edits, never reposts, and leaves the other names out", async () => {
    const base = dropIns().find((d) => d.rinkId === "kraken") as Session;
    const chill: Session = {
      ...base,
      ref: "chill-1",
      startsAt: base.startsAt + 3600,
      endsAt: base.endsAt + 3600,
      name: "MH's chill",
      group: "named",
    };
    const skahl: Session = {
      ...chill,
      ref: "skahl-1",
      startsAt: base.startsAt + 7200,
      endsAt: base.endsAt + 7200,
      name: "SKAHL beginner",
    };
    serve("n", [chill, skahl]);
    now("2026-12-14T02:00:00Z");
    await publishBothWeeks();
    calls.length = 0;
    const target = await urlOf(`di:${WEEK}:kraken`);
    await configure({ groups: ["drop-in:named:mh's chill"] });
    await pass();
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("PATCH")[0]?.url).toContain(target);
    expect(text(sent("PATCH")[0])).toContain("MH's chill");
    expect(text(sent("PATCH")[0])).not.toContain("SKAHL beginner");
    expect(sent("POST")).toHaveLength(0);
    expect(sent("DELETE")).toHaveLength(0);
  });

  it("holds both kinds while the module is off and posts nothing", async () => {
    now("2026-12-10T20:00:00Z");
    await turnModule(false);
    await pass();
    expect(calls).toHaveLength(0);
    await turnModule(true);
    await pass();
    expect(sent("POST")).toHaveLength(RINKS.length + DROP_RINKS.length);
  });
});
