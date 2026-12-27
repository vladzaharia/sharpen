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
import { POST_DENIED } from "../src/copy";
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
import { messageViolations } from "./message-rules";
import { expectLogs, outbound } from "./setup";
import {
  arenaWeek,
  dropInWeek,
  fakeRinks,
  seattleStatuses,
} from "./stick-puck-fixtures";
import { fakeDrawing } from "./support/drawing";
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
  fakeDrawing();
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
    // An edited message keeps its id.
    return Response.json({
      id: call.method === "PATCH" ? call.url.split("/").pop() : nextId(),
    });
  });
}
const sent = (method: string) => calls.filter((c) => c.method === method);
// Clocks and counts are tied with hard spaces.
const text = (call: Call | undefined) =>
  JSON.stringify(call?.body ?? {}).replaceAll("\u00a0", " ");
/** How many times the post says: the ones it names and the ones it counts. */
const open = (call: Call | undefined) => {
  const words = [...text(call).matchAll(/"content":"(.*?)(?<!\\)"/g)]
    .map((found) => found[1])
    .join("\n");
  return (
    (words.match(/\d{1,2}:\d{2} [AP]M/g)?.length ?? 0) +
    Number(words.match(/(\d+) more time/)?.[1] ?? 0)
  );
};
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
    // Last week's messages go once the new ones stand.
    expect(calls.map((c) => c.method)).toEqual([
      ...RINKS.map(() => "POST"),
      ...RINKS.map(() => "DELETE"),
    ]);
    for (const call of sent("POST"))
      expect(call.body.allowed_mentions).toEqual({ parse: [] });
  });

  // Sunday 6:00 PM in Los Angeles, a week before each switch of the clocks and on its day.
  it.each([
    ["2027-03-08", "2027-03-08T02:00:00Z"],
    ["2027-03-15", "2027-03-15T01:00:00Z"],
    ["2027-11-01", "2027-11-01T01:00:00Z"],
    ["2027-11-08", "2027-11-08T02:00:00Z"],
  ])(
    "posts the week of %s on Sunday at 6:00 PM by the clock on the wall",
    async (monday, sunday) => {
      vi.setSystemTime(at(sunday) - 2 * 24 * 60 * MINUTE_MS);
      await pass();
      vi.setSystemTime(at(sunday) - MINUTE_MS);
      await pass();
      expect(await messagesOf(monday)).toEqual([]);
      const wakes = await runInDurableObject(workshop(), (_instance, state) =>
        stickPuckWake({ storage: state.storage, rinks }),
      );
      expect(Math.min(...wakes)).toBe(at(sunday));
      now(sunday);
      await pass();
      expect(await messagesOf(monday)).toHaveLength(RINKS.length);
    },
  );

  // Sunday 6:00 PM and the Monday midnight after it, on both sides of the switches.
  it.each([
    ["2027-03-15", "2027-03-15T01:00:00Z", "2027-03-15T07:00:00Z"],
    ["2027-11-08", "2027-11-08T02:00:00Z", "2027-11-08T08:00:00Z"],
  ])(
    "says today, not tomorrow, once Monday %s starts",
    async (monday, sunday, midnight) => {
      const noon = at(midnight) / 1000 + 12 * 3600;
      feed.weeks.set(
        monday,
        snapshotOf(
          monday,
          [
            {
              rinkId: "kraken",
              kind: "stick-puck",
              ref: "1",
              startsAt: noon,
              endsAt: noon + 3600,
            },
          ],
          monday,
        ),
      );
      now(sunday);
      await pass();
      const posted = sent("POST").find((c) => named(c) === "kraken");
      expect(text(posted)).toContain("tomorrow");
      const next = await runInDurableObject(workshop(), (_instance, state) => {
        const core = { storage: state.storage };
        const post = state.storage.sql
          .exec<Post>("SELECT * FROM posts WHERE id = ?", `sp:${monday}:kraken`)
          .one();
        return Math.min(
          ...spWeek.edges(core, post).filter((time) => time > Date.now()),
        );
      });
      expect(next).toBe(at(midnight));
      calls.length = 0;
      vi.setSystemTime(at(midnight) + 1000);
      await pass();
      const edited = sent("PATCH").find((c) => named(c) === "kraken");
      expect(text(edited)).toContain("today");
      expect(text(edited)).not.toContain("tomorrow");
    },
  );

  it("keeps this week's post beside the next one until no time of it is left to start, across a restart", async () => {
    await configure({ postDay: 4 });
    feed.weeks.set(PAST, snapshotOf(PAST, [], "p1"));
    now("2026-12-16T20:00:00Z");
    await pass();
    const old = await messagesOf(WEEK);
    expect(old).toHaveLength(RINKS.length);
    // Thursday 6:00 PM.
    now("2026-12-18T02:00:00Z");
    calls.length = 0;
    const lastStart = (id: string) =>
      Math.max(...arenaWeek(id, 0).sessions.map((s) => s.startsAt)) * 1000;
    const waiting = RINKS.filter((id) => lastStart(id) > Date.now());
    expect(waiting.length).toBeGreaterThan(0);
    await pass();
    expect(sent("POST")).toHaveLength(RINKS.length);
    expect(sent("DELETE")).toHaveLength(RINKS.length - waiting.length);
    await evictDurableObject(workshop());
    fakeDrawing();
    calls.length = 0;
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect(sent("DELETE")).toHaveLength(0);
    vi.setSystemTime(Math.max(...waiting.map(lastStart)) + 1000);
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect(sent("DELETE")).toHaveLength(waiting.length);
    expect(old).toEqual(expect.arrayContaining(deletedIds()));
    expect(
      (await spPosts()).filter((p) => p.active).map((p) => p.id.split(":")[1]),
    ).toEqual(RINKS.map(() => "2026-12-21"));
  });

  it("shows a week half listed through its last listed day, and all of it once the rest is listed", async () => {
    const statuses = (listedTo: string) =>
      seattleStatuses().map((status) =>
        status.id === "kraken" ? { ...status, listedTo } : status,
      );
    const listed = (listedTo: string) => ({
      ...snapshotOf(WEEK, fixtureSessions(), listedTo),
      rinks: statuses(listedTo),
    });
    feed.weeks.set(WEEK, listed("2026-12-16"));
    now("2026-12-14T02:00:00Z");
    await pass();
    const half = sent("POST").filter((c) => text(c).includes("Listed through"));
    expect(half.map(named)).toEqual(["kraken"]);
    expect(text(half[0])).toContain("Listed through Wed Dec 16");
    const some = open(half[0]);
    expect(some).toBeGreaterThan(0);
    calls.length = 0;
    feed.weeks.set(WEEK, listed("2026-12-20"));
    now("2026-12-14T03:00:00Z");
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect(sent("PATCH").map(named)).toEqual(["kraken"]);
    expect(open(sent("PATCH")[0])).toBeGreaterThan(some);
    expect(text(sent("PATCH")[0])).not.toContain("Listed through");
  });

  it("posts only the week that is coming when first set up on a Sunday after the post time", async () => {
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(sent("POST").map(named)).toEqual(RINKS);
    expect((await spPosts()).map((p) => p.id)).toEqual(
      RINKS.map((id) => `sp:${WEEK}:${id}`),
    );
    expect(sent("DELETE")).toHaveLength(0);
    // The week that is over waits for nothing: the next wake is not now.
    const wake = await runInDurableObject(workshop(), (_instance, state) =>
      Math.min(...stickPuckWake({ storage: state.storage, rinks })),
    );
    expect(wake).toBeGreaterThan(Date.now());
  });

  it("moves only the week that is coming when the channel changes on a Sunday after the post time", async () => {
    await pass();
    now("2026-12-14T02:05:00Z");
    await pass();
    const old = await messagesOf(WEEK);
    calls.length = 0;
    await configure({ channelId: OTHER_CHANNEL });
    await pass();
    expect(sent("POST").map(named)).toEqual(RINKS);
    expect(sent("POST").every((c) => c.url.includes(OTHER_CHANNEL))).toBe(true);
    expect(deletedIds()).toEqual(old);
  });

  it("posts a message deleted in Discord again once, and stops the second time", async () => {
    expectLogs("post_unavailable");
    // An edit that would say the same is not sent, so each step changes what Kraken's post shows.
    const spotted = async (left: number, time: string) => {
      const sessions = fixtureSessions().map((s) =>
        s.rinkId === "kraken" ? { ...s, spots: { left, capacity: 34 } } : s,
      );
      feed.weeks.set(WEEK, snapshotOf(WEEK, sessions, `spots-${left}`));
      now(time);
      await pass();
    };
    await spotted(20, "2026-12-14T02:00:00Z");
    const usual = outbound.getMockImplementation() as typeof fetch;
    outbound.mockImplementation(async (url, init) => {
      const answer = await usual(url, init);
      return init?.method === "PATCH"
        ? Response.json({ code: 10008 }, { status: 404 })
        : answer;
    });
    calls.length = 0;
    await spotted(0, "2026-12-14T02:05:00Z");
    expect(sent("POST").map(named)).toEqual(["kraken"]);
    calls.length = 0;
    await spotted(20, "2026-12-14T02:10:00Z");
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("POST")).toHaveLength(0);
    const kraken = `sp:${WEEK}:kraken`;
    expect((await spPosts()).find((p) => p.id === kraken)?.active).toBe(0);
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
    expect(new Set((await spPosts()).map((p) => p.id)).size).toBe(RINKS.length);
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
    feed.weeks.set(WEEK, snapshotOf(WEEK, spotted(0), "s2"));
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
    // A week of few times says each one's spots.
    const sessions = [
      ...fixtureSessions(["kraken"]),
      ...fixtureSessions()
        .filter((s) => s.rinkId === "kraken")
        .slice(0, 3)
        .map((s) => ({ ...s, spots: { left: 9, capacity: 34 } })),
    ];
    feed.weeks.set(WEEK, snapshotOf(WEEK, sessions, "s1"));
    now("2026-12-14T02:00:00Z");
    await pass();
    const first = sessions.find((s) => s.rinkId === "kraken") as Session;
    const count = (list: Call[]) => open(list.at(-1));
    const before = count(
      sent("POST")
        .filter((c) => named(c) === "kraken")
        .slice(-1),
    );
    expect(before).toBeGreaterThan(0);
    calls.length = 0;
    vi.setSystemTime(first.startsAt * 1000 + MINUTE_MS);
    await pass();
    // Each arena whose time started is edited once.
    const all = sent("PATCH").map(named);
    expect(new Set(all).size).toBe(all.length);
    const edits = sent("PATCH").filter((c) => named(c) === "kraken");
    expect(edits).toHaveLength(1);
    expect(count(edits)).toBe(before - 1);
    calls.length = 0;
    await pass();
    expect(calls).toHaveLength(0);
  });

  it("takes a time off the post when it starts, with no published capacity", async () => {
    const sessions = fixtureSessions().map(
      ({ spots: _spots, goalies: _goalies, ...session }) => session,
    );
    feed.weeks.set(WEEK, snapshotOf(WEEK, sessions, "no-capacity"));
    now("2026-12-14T02:00:00Z");
    await pass();
    const first = sessions.find((s) => s.rinkId === "kraken") as Session;
    const before = sent("POST")
      .filter((c) => named(c) === "kraken")
      .at(-1);
    calls.length = 0;
    vi.setSystemTime(first.startsAt * 1000 + MINUTE_MS);
    await pass();
    const edit = sent("PATCH").find((c) => named(c) === "kraken");
    expect(open(edit)).toBe(open(before) - 1);
    calls.length = 0;
    await pass();
    expect(calls).toHaveLength(0);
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
    const standing = (await spPosts()).filter((p) =>
      p.id.startsWith(`sp:${WEEK}:`),
    );
    expect(standing.every((p) => p.message_id && p.active)).toBe(true);
  });

  it("drops past days at local midnight and retires the posts at the week's end", async () => {
    now("2026-12-14T02:00:00Z");
    await pass();
    const first = sent("POST")
      .filter((c) => named(c) === "kraken")
      .at(-1);
    expect(text(first)).toContain("Stick and Puck tomorrow at 5:00 AM");
    calls.length = 0;
    now("2026-12-16T08:00:01Z");
    await pass();
    const edited = sent("PATCH").find((c) => named(c) === "kraken");
    expect(open(edited)).toBeLessThan(open(first));
    expect(text(edited)).toContain("Stick and Puck today at 5:00 AM");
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

  it.each(["the channel changes", "its message is deleted"])(
    "brings back this week's post, with times left to start, when %s after the next post day",
    async (why) => {
      await configure({ postDay: 4 });
      const spotted = (left: number) =>
        feed.weeks.set(
          WEEK,
          snapshotOf(
            WEEK,
            fixtureSessions().map((s) => ({
              ...s,
              spots: { left, capacity: 34 },
            })),
            `spots-${left}`,
          ),
        );
      spotted(20);
      now("2026-12-16T20:00:00Z");
      await pass();
      // Thursday 6:00 PM: next week's post goes out.
      now("2026-12-18T02:00:00Z");
      await pass();
      const waiting = RINKS.filter((id) =>
        arenaWeek(id, 0).sessions.some((s) => s.startsAt * 1000 > Date.now()),
      );
      expect(waiting.length).toBeGreaterThan(0);
      calls.length = 0;
      if (why === "the channel changes") {
        await configure({ channelId: OTHER_CHANNEL });
      } else {
        expectLogs("post_unavailable");
        const usual = outbound.getMockImplementation() as typeof fetch;
        outbound.mockImplementation(async (url, init) => {
          const answer = await usual(url, init);
          return init?.method === "PATCH"
            ? Response.json({ code: 10008 }, { status: 404 })
            : answer;
        });
        spotted(0);
        now("2026-12-18T02:05:00Z");
      }
      await pass();
      const standing = (await spPosts())
        .filter((p) => p.active && p.message_id)
        .filter((p) => p.id.startsWith(`sp:${WEEK}:`));
      expect(standing.map((p) => p.id).sort()).toEqual(
        waiting.map((id) => `sp:${WEEK}:${id}`).sort(),
      );
      expect(sent("POST").length).toBeGreaterThanOrEqual(waiting.length);
    },
  );
  it("posts the current week in the new channel at once when the channel changes", async () => {
    now("2026-12-14T02:00:00Z");
    await pass();
    calls.length = 0;
    await configure({ channelId: OTHER_CHANNEL });
    await pass();
    const fresh = sent("POST").filter((c) => c.url.includes(OTHER_CHANNEL));
    const standing = (await spPosts()).filter(
      (p) => p.active && p.message_id && p.channel_id === OTHER_CHANNEL,
    );
    expect(standing.map((p) => p.id).sort()).toEqual(
      RINKS.map((id) => `sp:${WEEK}:${id}`).sort(),
    );
    expect(new Set(fresh.map(named))).toEqual(new Set(RINKS));
    // The old channel's messages go.
    expect(
      sent("DELETE").filter((c) =>
        c.url.includes(`/channels/${CHANNEL}/messages/`),
      ),
    ).toHaveLength(RINKS.length);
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

  it("keeps a long arena's week in one message within Discord's limits", async () => {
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
    expect(ids.filter((id) => id.endsWith(":2"))).toEqual([]);
    const post = sent("POST").find((c) => named(c) === "snoking-renton");
    expect(messageViolations(post?.body as never)).toEqual([]);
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
    // Last week's messages went as these were posted.
    calls.length = 0;
  });

  it("deletes an expired week once under duplicate ticks", async () => {
    const week = await messagesOf(WEEK);
    expect(week).toHaveLength(RINKS.length);
    now("2026-12-28T08:00:01Z");
    await pass();
    expect(deletedIds()).toEqual(week);
    expect(sent("DELETE").every((c) => c.url.includes(CHANNEL))).toBe(true);
    await Promise.all([
      runDurableObjectAlarm(workshop()),
      runDurableObjectAlarm(workshop()),
    ]);
    await pass(2);
    expect(sent("DELETE")).toHaveLength(RINKS.length);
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

  it("takes down a continuation message an older week left behind", async () => {
    const part2 = `sp:${WEEK}:snoking-renton:2`;
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec(
        `INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject)
         SELECT ?, kind, channel_id, '100000000000000999', expires_at, publish_at, 0, module, subject
         FROM posts WHERE id = ?`,
        part2,
        `sp:${WEEK}:snoking-renton`,
      ),
    );
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(deletedIds()).toEqual(["100000000000000999"]);
    expect((await spPosts()).find((p) => p.id === part2)).toMatchObject({
      active: 0,
      message_id: null,
    });
  });

  it("deletes the message of a post retired on purpose even when its last edit had failed, and keeps one that gave up", async () => {
    const renton = `sp:${WEEK}:snoking-renton`;
    const kraken = `sp:${WEEK}:kraken`;
    const rowOf = async (id: string) =>
      (await spPosts()).find((p) => p.id === id);
    const kept = (await rowOf(kraken))?.message_id;
    const gone = (await rowOf(renton))?.message_id as string;
    // One post's last edit failed in passing; the other gave up (the channel refused it).
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE posts SET last_error = 'Discord kept failing. Repost to try again.' WHERE id = ?",
        renton,
      );
      state.storage.sql.exec(
        "UPDATE posts SET active = 0, last_error = ? WHERE id = ?",
        POST_DENIED,
        kraken,
      );
    });
    calls.length = 0;
    await pass();
    expect(await rowOf(kraken)).toMatchObject({ active: 0, message_id: kept });
    expect(deletedIds()).toEqual([]);
    // The next week's posts stand: this week's go.
    now("2026-12-21T02:00:00Z");
    await pass();
    expect(await rowOf(renton)).toMatchObject({ active: 0, message_id: null });
    expect(deletedIds()).toContain(gone);
  });

  it("deletes the messages when the area is cleared", async () => {
    const old = await messagesOf(WEEK);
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

describe("an arena that cannot be read", () => {
  const rentonAs = async (sessions: (base: Session) => Session[]) => {
    discord();
    now("2026-12-14T02:00:00Z");
    await configure();
    const base = fixtureSessions().find(
      (s) => s.rinkId === "snoking-renton",
    ) as Session;
    feed.weeks.set(
      WEEK,
      snapshotOf(
        WEEK,
        [...fixtureSessions(["snoking-renton"]), ...sessions(base)],
        "odd",
      ),
    );
  };

  it("is logged with its rink and leaves the other arenas posted", async () => {
    expectLogs("post_render_failed");
    // No date can be made of this start.
    await rentonAs((base) => [{ ...base, ref: "broken", startsAt: 1e20 }]);
    const logged = vi.spyOn(console, "error");
    await pass();
    expect(new Set(sent("POST").map(named))).toEqual(
      new Set(RINKS.filter((id) => id !== "snoking-renton")),
    );
    expect(
      logged.mock.calls.some(([line]) =>
        String(line).includes("snoking-renton"),
      ),
    ).toBe(true);
  });

  it("cuts an unreasonably long sheet name so the message still fits", async () => {
    await rentonAs((base) => [
      { ...base, ref: "normal", surface: "East" },
      { ...base, ref: "long", surface: "x".repeat(4100) },
    ]);
    await pass();
    const post = sent("POST").find((c) => named(c) === "snoking-renton");
    expect(messageViolations(post?.body as never)).toEqual([]);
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

describe("Stick and Puck and Drop-in, each in its own channel", () => {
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
    "sp:2026-12-14:everett": "a4c4d9b4:0:1:2026-12-14:0",
    "sp:2026-12-14:kent-valley": "a4c4d9b4:0:1:2026-12-14:0",
    "sp:2026-12-14:kraken": "fba608b1:1:1:2026-12-14:0",
    "sp:2026-12-14:lynnwood": "f2348bc6:0:1:2026-12-14:0",
    "sp:2026-12-14:olympicview": "e1136854:0:1:2026-12-14:0",
    "sp:2026-12-14:snoking-kirkland": "721104d7:0:1:2026-12-14:0",
    "sp:2026-12-14:snoking-renton": "bb26436f:0:1:2026-12-14:0",
    "sp:2026-12-14:snoking-snoqualmie": "bbe620de:0:1:2026-12-14:0",
  };

  it("an upgraded server keeps and restyles its messages when the feed already holds new-format weeks and serves a new version", async () => {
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
        db.exec(
          "UPDATE posts SET published_phase = ?, sent_hash = NULL WHERE id = ?",
          phase,
          id,
        );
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
    // Each message takes the new look once; nothing is posted or deleted.
    expect([sent("POST").length, sent("DELETE").length]).toEqual([0, 0]);
    expect(sent("PATCH").map(named)).toEqual(RINKS);
    calls.length = 0;
    await pass();
    expect(calls).toHaveLength(0);
    expect((await spPosts()).map((p) => [p.id, p.message_id])).toEqual(before);
    expect(
      await sql((db) => db.exec("SELECT user_id FROM sp_going").toArray()),
    ).toEqual([{ user_id: "900000000000000001" }]);
  });

  it("an upgraded server keeps and restyles its Stick and Puck messages and picks", async () => {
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
        db.exec(
          "UPDATE posts SET published_phase = ?, sent_hash = NULL WHERE id = ?",
          phase,
          id,
        );
    });
    await evictDurableObject(workshop());
    const before = (await spPosts()).map((p) => [p.id, p.message_id]);
    calls.length = 0;
    now("2026-12-14T02:05:00Z");
    await pass();
    await pass();
    // Each message takes the new look once; nothing is posted or deleted.
    expect([sent("POST").length, sent("DELETE").length]).toEqual([0, 0]);
    expect(sent("PATCH").map(named)).toEqual(RINKS);
    calls.length = 0;
    await pass();
    expect(calls).toHaveLength(0);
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

  it("redraws each standing post in place, once, when the picture is new", async () => {
    now("2026-12-14T02:00:00Z");
    await pass();
    const before = (await spPosts()).map((p) => [p.id, p.message_id]);
    expect(before.length).toBeGreaterThan(RINKS.length);
    // As the version with the large picture left them.
    await sql((db) =>
      db.exec(
        "UPDATE posts SET published_phase = replace(published_phase, 'strip:', 'ticket:'), sent_hash = 'large'",
      ),
    );
    calls.length = 0;
    now("2026-12-14T02:05:00Z");
    await pass();
    await pass();
    expect([sent("POST").length, sent("DELETE").length]).toEqual([0, 0]);
    expect(sent("PATCH").map(named).toSorted()).toEqual(
      [...RINKS, ...DROP_RINKS].toSorted(),
    );
    expect((await spPosts()).map((p) => [p.id, p.message_id])).toEqual(before);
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

  it("creates each Drop-in post once under duplicate ticks and after a restart mid-tick", async () => {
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
    const rows = (await spPosts()).filter((row) => row.active);
    expect(rows.every((row) => row.message_id)).toBe(true);
    expect(sent("POST")).toHaveLength((await spPosts()).length);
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
            spots: { left: 0, capacity: d.spots.capacity },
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
    // A week of many times names who goes to the time most go to.
    expect(text(sent("PATCH")[0])).toContain("### Skater skates tomorrow at");
    expect(sent("POST")).toHaveLength(0);
  });

  it("the last place pressed twice at once keeps both names, and closes to the next person once the arena is full", async () => {
    const first = dropIns().find((d) => d.rinkId === "kraken") as Session;
    const left = (count: number) => ({
      ...first,
      spots: { left: count, capacity: 20 },
    });
    const listed = (count: number) =>
      feed.weeks.set(WEEK, both(WEEK, [left(count)], `left-${count}`));
    const press = (id: string, username: string) =>
      workshop().handle(
        interaction({
          id: nextId(),
          type: 3,
          message: { id: nextId(), flags: 64 },
          member: { user: { id, username }, roles: [], permissions: "0" },
          data: {
            custom_id: `sp:dropin-pick:${WEEK}:kraken`,
            values: [sessionKey(first)],
          },
        }),
      );
    const going = () =>
      sql((db) =>
        db
          .exec<{ user_id: string }>(
            "SELECT user_id FROM sp_going ORDER BY user_id",
          )
          .toArray()
          .map((row) => row.user_id),
      );
    const [skater, winger, center] = [
      "900000000000000002",
      "900000000000000003",
      "900000000000000004",
    ] as const;
    listed(1);
    now("2026-12-14T02:00:00Z");
    await pass();
    const target = await urlOf(`di:${WEEK}:kraken`);
    calls.length = 0;
    // The arena sells the place: Sharpen notes who means to go, and turns neither away.
    const answers = await Promise.all([
      press(skater, "Skater"),
      press(winger, "winger"),
    ]);
    for (const answer of answers)
      expect(JSON.stringify(answer)).toContain("You're going");
    expect(await going()).toEqual([skater, winger]);
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("PATCH")[0]?.url).toContain(target);
    expect(text(sent("PATCH")[0])).toMatch(/### \S+ and \S+ skate /);
    listed(0);
    now("2026-12-14T03:00:00Z");
    await pass();
    expect(JSON.stringify(await press(center, "Center"))).toContain("full");
    expect(await going()).toEqual([skater, winger]);
  });

  it("clearing the Drop-in channel retires its messages", async () => {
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
    // Who went last week is kept while it can still be said.
    expect(await left()).toEqual([1, 1, 1]);
    now("2026-12-14T08:00:00Z");
    await pass();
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

  it("one channel for both: each message names its kind, and a channel split moves only the drop-ins", async () => {
    await configure({ dropInChannelId: CHANNEL });
    now("2026-12-10T20:00:00Z");
    await pass();
    const bodies = sent("POST").map(text);
    expect(bodies.filter((b) => /\*\*No Stick and Puck /.test(b))).toHaveLength(
      RINKS.length,
    );
    expect(bodies.filter((b) => /\*\*No Drop-in /.test(b))).toHaveLength(
      DROP_RINKS.length,
    );
    expect(sent("POST").every((c) => c.url.includes(CHANNEL))).toBe(true);
    const dropInMessages = (await idsOf("di:")).map((p) => p.message_id).sort();
    calls.length = 0;
    await configure({ dropInChannelId: OTHER_CHANNEL });
    await pass();
    expect(sent("PATCH")).toHaveLength(0);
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
    const target = await urlOf(`sp:${WEEK}:kraken`);
    const before = open(
      sent("POST").findLast((c) => named(c) === "kraken" && open(c) > 0),
    );
    calls.length = 0;
    await configure({ groups: ["stick-puck:female"] });
    await pass();
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("PATCH")[0]?.url).toContain(target);
    // The added time is said; its audience stands in the picker.
    expect(open(sent("PATCH")[0])).toBe(before + 1);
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
    expect(open(sent("PATCH")[0])).toBe(before);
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
      startsAt: base.startsAt + 8100,
      endsAt: base.endsAt + 8100,
      name: "SKAHL beginner",
    };
    serve("n", [chill, skahl]);
    now("2026-12-14T02:00:00Z");
    await publishBothWeeks();
    const target = await urlOf(`di:${WEEK}:kraken`);
    const before = open(
      sent("POST").findLast(
        (c) => named(c) === "kraken" && text(c).includes("Drop-in at"),
      ),
    );
    calls.length = 0;
    await configure({ groups: ["drop-in:named:mh's chill"] });
    await pass();
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("PATCH")[0]?.url).toContain(target);
    // Only the chosen name's time is added; the other one, at 7:15, is not.
    expect(open(sent("PATCH")[0])).toBe(before + 1);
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
