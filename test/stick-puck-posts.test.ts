import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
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
import { setModule } from "../src/core/module-registry";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick, stickPuckWake } from "../src/stick-puck/tick";
import type { Session, WeekSnapshot } from "../src/stick-puck/types";
import { admin, nextId, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { arenaWeek } from "./stick-puck-fixtures";
import { swapModule } from "./team-stub";

const PAST = "2026-12-07";
const WEEK = "2026-12-14";
const CHANNEL = "100000000000000777";
const OTHER_CHANNEL = "100000000000000778";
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
const rinks = {
  feed: () => ({
    week: async (from: string) => {
      feed.asked.push(from);
      if (feed.fail) throw new Error("feed unreachable");
      return feed.weeks.get(from) ?? snapshotOf(from, [], "empty");
    },
  }),
};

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
      body: init?.body ? JSON.parse(String(init.body)) : {},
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

const configure = (patch: Parameters<typeof saveSpSettings>[1] = {}) =>
  runInDurableObject(workshop(), (_instance, state) => {
    saveSpSettings(
      state.storage.sql,
      { area: "seattle", channelId: CHANNEL, ...patch },
      admin.id,
      Date.now(),
    );
  });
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
/** Alarm passes: the tick pulls and writes the rows, the next pass publishes them. */
const pass = async (times = 2) => {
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
    expect(sent("POST")).toHaveLength(7);
    expect((await spPosts()).every((p) => p.id.startsWith(`sp:${PAST}:`))).toBe(
      true,
    );
    now("2026-12-14T01:59:00Z");
    await pass();
    expect(sent("POST")).toHaveLength(7);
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
    expect(ids.filter((id) => id.startsWith(`sp:${WEEK}:`))).toHaveLength(7);
    // The Worker restarts after the pull and before the rows are written: nothing is posted twice.
    calls.length = 0;
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec("DELETE FROM sp_arenas");
    });
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect(new Set((await spPosts()).map((p) => p.id)).size).toBe(14);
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
    now("2026-12-21T08:00:01Z");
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
    expect(sent("DELETE")).toHaveLength(0);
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
    await turnModule(true);
    await pass();
    expect(sent("PATCH").map(named)).toEqual(["kraken"]);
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
