import {
  env,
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
import { spWeek, weekPostId } from "../src/stick-puck/posts";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick, stickPuckWake } from "../src/stick-puck/tick";
import { localDate } from "../src/stick-puck/time";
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
  saidTimes,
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
/** The one post of a kind for the week that is coming. */
const THE_POST = weekPostId("stick-puck", WEEK);
const DROP_IN_POST = weekPostId("drop-in", WEEK);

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
/** Two arenas are enough where a test does not need them all, and take less time to draw. */
const OTHERS = RINKS.filter((id) => !["kraken", "everett"].includes(id));
const twoArenas = () =>
  feed.weeks.set(WEEK, snapshotOf(WEEK, fixtureSessions(OTHERS), "w1"));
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
/** The rinks a post names, in the order it names them. */
const named = (call: Call | undefined) =>
  SEATTLE.rinks
    .map(({ id, name }) => ({ id, at: text(call).indexOf(name) }))
    .filter((rink) => rink.at >= 0)
    .toSorted((a, b) => a.at - b.at)
    .map(({ id }) => id);
/** The card of one rink, as it reads. */
const card = (call: Call | undefined, id = "kraken") => {
  const name = SEATTLE.rinks.find((r) => r.id === id)?.name ?? id;
  const components = (call?.body.components ?? []) as { type: number }[];
  return components
    .filter(({ type }) => type === 17)
    .map((container) => JSON.stringify(container).replaceAll("\u00a0", " "))
    .filter((words) => words.includes(name))
    .join();
};
/** How many times a card lists. */
const open = (words: string) =>
  saidTimes(
    words.replaceAll("\\n", "\n"),
    localDate(Date.now() / 1000, SEATTLE.timeZone),
  ).length;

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
// Eight pictures are drawn a pass, one for each rink: a pass for either kind after the pull.
const pass = async (times = 3) => {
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

  it("posts the current week at once and the next at the post time, one post with every rink in pack order", async () => {
    await pass();
    expect(sent("POST")).toHaveLength(1);
    expect((await spPosts()).map((p) => p.id)).toEqual([
      weekPostId("stick-puck", PAST),
    ]);
    now("2026-12-14T01:59:00Z");
    await pass();
    expect(sent("POST")).toHaveLength(1);
    now("2026-12-14T02:00:00Z");
    calls.length = 0;
    await pass();
    // Last week's message goes before the new one comes, which is pinned.
    expect(calls.map((c) => c.method)).toEqual([
      "DELETE",
      "POST",
      "PUT",
      "GET",
    ]);
    expect(named(sent("POST")[0])).toEqual(RINKS);
    expect(sent("POST")[0]?.url).toContain(CHANNEL);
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
      expect(await messagesOf(monday)).toHaveLength(1);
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
      const posted = sent("POST").at(-1);
      expect(card(posted)).toMatch(/tomorrow/i);
      const next = await runInDurableObject(workshop(), (_instance, state) => {
        const core = { storage: state.storage };
        const post = state.storage.sql
          .exec<Post>(
            "SELECT * FROM posts WHERE id = ?",
            weekPostId("stick-puck", monday),
          )
          .one();
        return Math.min(
          ...spWeek.edges(core, post).filter((time) => time > Date.now()),
        );
      });
      expect(next).toBe(at(midnight));
      calls.length = 0;
      vi.setSystemTime(at(midnight) + 1000);
      await pass();
      const edited = sent("PATCH").at(-1);
      expect(card(edited)).toMatch(/today/i);
      expect(card(edited)).not.toMatch(/tomorrow/i);
    },
  );

  it("keeps this week's post beside the next one until no time of it is left to start, across a restart", async () => {
    await configure({ postDay: 4 });
    twoArenas();
    feed.weeks.set(PAST, snapshotOf(PAST, [], "p1"));
    now("2026-12-16T20:00:00Z");
    await pass(3);
    const old = await messagesOf(WEEK);
    expect(old).toHaveLength(1);
    // Thursday 6:00 PM.
    now("2026-12-18T02:00:00Z");
    calls.length = 0;
    const last =
      Math.max(...fixtureSessions(OTHERS).map((s) => s.startsAt)) * 1000;
    expect(last).toBeGreaterThan(Date.now());
    await pass(3);
    expect(sent("POST")).toHaveLength(1);
    expect(sent("DELETE")).toHaveLength(0);
    await evictDurableObject(workshop());
    fakeDrawing();
    calls.length = 0;
    await pass(3);
    expect(sent("POST")).toHaveLength(0);
    expect(sent("DELETE")).toHaveLength(0);
    vi.setSystemTime(last);
    await pass(3);
    expect(sent("POST")).toHaveLength(0);
    expect(deletedIds()).toEqual(old);
    expect((await spPosts()).filter((p) => p.active).map((p) => p.id)).toEqual([
      weekPostId("stick-puck", "2026-12-21"),
    ]);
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
    const [half] = sent("POST");
    expect(text(half).match(/Listed through/g)).toHaveLength(1);
    expect(card(half)).toContain("Listed through Wed Dec 16");
    const some = open(card(half));
    expect(some).toBeGreaterThan(0);
    calls.length = 0;
    feed.weeks.set(WEEK, listed("2026-12-20"));
    now("2026-12-14T03:00:00Z");
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect(sent("PATCH")).toHaveLength(1);
    expect(open(card(sent("PATCH")[0]))).toBeGreaterThan(some);
    expect(text(sent("PATCH")[0])).not.toContain("Listed through");
  });

  it("posts only the week that is coming when first set up on a Sunday after the post time", async () => {
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(sent("POST").map(named)).toEqual([RINKS]);
    expect((await spPosts()).map((p) => p.id)).toEqual([THE_POST]);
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
    expect(sent("POST").map(named)).toEqual([RINKS]);
    expect(sent("POST")[0]?.url).toContain(OTHER_CHANNEL);
    expect(deletedIds()).toEqual(old);
  });

  it("posts a message deleted in Discord again once, and stops the second time", async () => {
    expectLogs("post_unavailable");
    // An edit that would say the same is not sent, so each step changes what the post says of Kraken.
    const spotted = async (left: number, time: string) => {
      const sessions = fixtureSessions().map((s) =>
        s.rinkId === "kraken" ? { ...s, spots: { left, capacity: 34 } } : s,
      );
      feed.weeks.set(WEEK, snapshotOf(WEEK, sessions, `spots-${left}`));
      now(time);
      await pass(3);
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
    expect(sent("POST")).toHaveLength(1);
    expect(sent("PUT")).toHaveLength(1);
    calls.length = 0;
    await spotted(20, "2026-12-14T02:10:00Z");
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("POST")).toHaveLength(0);
    expect((await spPosts()).find((p) => p.id === THE_POST)?.active).toBe(0);
  });

  /** Discord with its own line under each new pin, and two lines that are not ours to take down. */
  const withPinLines = () => {
    const lines: object[] = [
      { id: "31", type: 6, author: { id: "9" } },
      { id: "32", type: 6, author: { id: env.DISCORD_APPLICATION_ID } },
    ];
    const usual = outbound.getMockImplementation() as typeof fetch;
    outbound.mockImplementation(async (url, init) => {
      const answer = await usual(url, init);
      const [, pinned] =
        /messages\/pins\/(\d+)$/.exec(new URL(String(url)).pathname) ?? [];
      if (init?.method === "PUT" && pinned) {
        for (const author of ["9", env.DISCORD_APPLICATION_ID])
          lines.unshift({
            id: author === "9" ? "33" : `line-${pinned}`,
            type: 6,
            author: { id: author },
            message_reference: { message_id: pinned },
          });
        return new Response(null, { status: 204 });
      }
      return /\/messages\?limit=/.test(String(url))
        ? Response.json(lines)
        : answer;
    });
  };
  const pins = () => sent("PUT").map((c) => c.url.split("/channels/")[1]);

  it("sends each week without a sound, pins it, and takes down only our own line about the pin", async () => {
    withPinLines();
    now("2026-12-14T02:00:00Z");
    await pass();
    const [id = ""] = await messagesOf(WEEK);
    expect(sent("POST").map((c) => Number(c.body.flags) & 4096)).toEqual([
      4096,
    ]);
    expect(pins()).toEqual([`${CHANNEL}/messages/pins/${id}`]);
    expect(deletedIds()).toEqual([`line-${id}`]);
    // Once is enough, whatever the post says later.
    calls.length = 0;
    feed.weeks.set(WEEK, snapshotOf(WEEK, fixtureSessions(["kraken"]), "w2"));
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(calls.map((c) => c.method)).toEqual(["PATCH"]);
  });

  it("pins the standing post of an older version in place, and the post in a new channel", async () => {
    now("2026-12-14T02:00:00Z");
    await pass();
    const [id = ""] = await messagesOf(WEEK);
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec("UPDATE posts SET pin = 0"),
    );
    withPinLines();
    calls.length = 0;
    now("2026-12-14T02:05:00Z");
    await pass();
    expect([sent("POST").length, pins()]).toEqual([
      0,
      [`${CHANNEL}/messages/pins/${id}`],
    ]);
    calls.length = 0;
    await configure({ channelId: OTHER_CHANNEL });
    await pass();
    const [moved = ""] = await messagesOf(WEEK);
    expect(moved).not.toBe(id);
    expect(pins()).toEqual([`${OTHER_CHANNEL}/messages/pins/${moved}`]);
  });

  it("keeps the post where the bot may not pin, and asks no more", async () => {
    expectLogs("panel_pin_failed");
    const usual = outbound.getMockImplementation() as typeof fetch;
    outbound.mockImplementation(async (url, init) => {
      const answer = await usual(url, init);
      return init?.method === "PUT"
        ? Response.json({ code: 50013 }, { status: 403 })
        : answer;
    });
    now("2026-12-14T02:00:00Z");
    await pass();
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(pins()).toHaveLength(1);
    expect((await spPosts()).find((p) => p.id === THE_POST)).toMatchObject({
      active: 1,
      message_id: expect.any(String),
    });
  });

  it("creates the post once under duplicate ticks and after a restart mid-tick", async () => {
    twoArenas();
    now("2026-12-14T02:00:00Z");
    await pass();
    for (let i = 0; i < 3; i++)
      await runInDurableObject(workshop(), (_instance, state) =>
        stickPuckTick({ storage: state.storage, rinks }),
      );
    expect((await spPosts()).map((p) => p.id)).toEqual([THE_POST]);
    expect(sent("POST")).toHaveLength(1);
    // The Worker restarts after the pull and before the rows are written: nothing is posted twice.
    calls.length = 0;
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec("DELETE FROM sp_arenas");
    });
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect((await spPosts()).map((p) => p.id)).toEqual([THE_POST]);
  });

  it("edits the post once when one arena's schedule changed", async () => {
    now("2026-12-14T02:00:00Z");
    await pass();
    calls.length = 0;
    feed.weeks.set(WEEK, snapshotOf(WEEK, fixtureSessions(["kraken"]), "w2"));
    now("2026-12-14T02:05:00Z");
    await pass();
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("POST")).toHaveLength(0);
  });

  it("edits the post once when one arena's spots changed", async () => {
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
    expect(sent("PATCH")).toHaveLength(1);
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

  it("edits the post once when a session with spots starts, with no feed change", async () => {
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
    const before = open(card(sent("POST").at(-1)));
    expect(before).toBeGreaterThan(0);
    calls.length = 0;
    vi.setSystemTime(first.startsAt * 1000 + MINUTE_MS);
    await pass();
    expect(sent("PATCH")).toHaveLength(1);
    expect(open(card(sent("PATCH")[0]))).toBe(before - 1);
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
    const before = open(card(sent("POST").at(-1)));
    calls.length = 0;
    vi.setSystemTime(first.startsAt * 1000 + MINUTE_MS);
    await pass();
    expect(sent("PATCH")).toHaveLength(1);
    expect(open(card(sent("PATCH")[0]))).toBe(before - 1);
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

  it("drops past days at local midnight and gives way to the next week, one without times too", async () => {
    twoArenas();
    now("2026-12-14T02:00:00Z");
    await pass();
    const old = await messagesOf(WEEK);
    const first = card(sent("POST").at(-1));
    expect(first).toContain("**Tomorrow** 5:00, 7:00 and 9:00 AM");
    const before = open(first);
    calls.length = 0;
    now("2026-12-16T08:00:01Z");
    await pass();
    const edited = card(sent("PATCH")[0]);
    expect(open(edited)).toBeLessThan(before);
    expect(edited).toContain("**Today to Sun** 5:00 and 7:00 AM");
    calls.length = 0;
    now("2026-12-21T02:00:00Z");
    await pass();
    expect(deletedIds()).toEqual(old);
    expect(sent("POST").map(text)).toEqual([
      expect.stringContaining("No Stick and Puck for Dec 21 to 27"),
    ]);
    expect((await spPosts()).filter((p) => p.active).map((p) => p.id)).toEqual([
      weekPostId("stick-puck", "2026-12-21"),
    ]);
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
            fixtureSessions(OTHERS).map((s) => ({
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
      expect(
        fixtureSessions(OTHERS).some((s) => s.startsAt * 1000 > Date.now()),
      ).toBe(true);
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
      expect(standing.map((p) => p.id)).toEqual([THE_POST]);
      // With the channel, the next week's post moves too.
      expect(sent("POST")).toHaveLength(why === "the channel changes" ? 2 : 1);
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
    expect(standing.map((p) => p.id)).toEqual([THE_POST]);
    expect(fresh.map(named)).toEqual([RINKS]);
    // The old channel's message goes.
    expect(
      sent("DELETE").filter((c) =>
        c.url.includes(`/channels/${CHANNEL}/messages/`),
      ),
    ).toHaveLength(1);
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
    expect(sent("PATCH")).toHaveLength(1);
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
    expect(await unposted()).toHaveLength(1);
    await turnModule(false);
    calls.length = 0;
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect(await unposted()).toHaveLength(1);
    await turnModule(true);
    await pass();
    expect(sent("POST")).toHaveLength(1);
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
    expect((await spPosts()).map((p) => p.id)).toEqual([THE_POST]);
    const [post] = sent("POST");
    expect(named(post)).toEqual(RINKS);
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
    calls.length = 0;
  });

  it("deletes an expired week once under duplicate ticks", async () => {
    const week = await messagesOf(WEEK);
    expect(week).toHaveLength(1);
    now("2026-12-28T08:00:01Z");
    await pass();
    expect(deletedIds()).toEqual(week);
    expect(sent("DELETE").every((c) => c.url.includes(CHANNEL))).toBe(true);
    await Promise.all([
      runDurableObjectAlarm(workshop()),
      runDurableObjectAlarm(workshop()),
    ]);
    await pass(2);
    expect(sent("DELETE")).toHaveLength(1);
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
    expect(first).toBeGreaterThanOrEqual(1);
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
    expect(tries()).toHaveLength(1);
    // Not again before the backoff.
    await pass();
    expect(tries()).toHaveLength(1);
    for (let day = 1; day < 7; day++) {
      vi.setSystemTime(
        Date.parse("2026-12-28T08:00:00Z") + day * 24 * 3_600_000,
      );
      await pass(1);
    }
    expect(tries()).toHaveLength(CLEANUP_TRIES);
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
        THE_POST,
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

  it("deletes the message of a post retired on purpose even when its last edit had failed", async () => {
    const week = await messagesOf(WEEK);
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec(
        "UPDATE posts SET last_error = 'Discord kept failing. Repost to try again.' WHERE id = ?",
        THE_POST,
      ),
    );
    now("2026-12-21T02:00:00Z");
    await pass();
    expect((await spPosts()).find((p) => p.id === THE_POST)).toMatchObject({
      active: 0,
      message_id: null,
    });
    expect(deletedIds()).toEqual(week);
  });

  it("keeps the message of a post that gave up while its week lasts", async () => {
    const [kept] = await messagesOf(WEEK);
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec(
        "UPDATE posts SET active = 0, last_error = ? WHERE id = ?",
        POST_DENIED,
        THE_POST,
      ),
    );
    await pass();
    expect((await spPosts()).find((p) => p.id === THE_POST)).toMatchObject({
      active: 0,
      message_id: kept,
    });
    expect(deletedIds()).toEqual([]);
    // The next week still comes, once.
    now("2026-12-21T02:00:00Z");
    await pass();
    expect(sent("POST")).toHaveLength(1);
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
    expect(sent("POST").map(named)).toEqual([RINKS]);
  });

  it("ends a tick that died between the feed and the write with one row and the newer snapshot", async () => {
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
    expect(rows.map((r) => r.id)).toEqual([THE_POST]);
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

  it("is logged with its rink and leaves the other arenas in the post", async () => {
    expectLogs("sp_arena_sync_failed");
    // No date can be made of this start.
    await rentonAs((base) => [{ ...base, ref: "broken", startsAt: 1e20 }]);
    const logged = vi.spyOn(console, "error");
    await pass();
    expect(sent("POST").map(named)).toEqual([
      RINKS.filter((id) => id !== "snoking-renton"),
    ]);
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
    const [post] = sent("POST");
    expect(card(post, "snoking-renton")).not.toBe("");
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
      const post = {
        id: THE_POST,
        subject: WEEK,
        channel_id: CHANNEL,
      } as Post;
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
  const dropIns = (skip = OTHERS) =>
    DROP_RINKS.filter((id) => !skip.includes(id)).flatMap(
      (id) => dropInWeek(id, 0).sessions,
    );
  const both = (from: string, sessions: Session[], version: string) => {
    const snapshot = snapshotOf(from, sessions, version);
    snapshot.rinks = seattleStatuses();
    return snapshot;
  };
  const serve = (version: string, extra: Session[] = [], skip = OTHERS) => {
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

  it("an upgraded server gets one post for the posts of its rinks, and keeps its picks", async () => {
    await configure({ dropInChannelId: null });
    now("2026-12-14T02:00:00Z");
    const kraken = fixtureSessions().find(
      (s) => s.rinkId === "kraken",
    ) as Session;
    const key = sessionKey(kraken);
    const skater = "900000000000000001";
    // As the code before drop-ins left it: no kind in the stored week, a post for each rink, a pick.
    const stored = snapshotOf(WEEK, fixtureSessions(), "old");
    stored.sessions = stored.sessions.map(
      ({ kind: _kind, ...rest }) => rest as Session,
    );
    const old = RINKS.map((id) => ({ id: `sp:${WEEK}:${id}`, said: nextId() }));
    await sql((db) => {
      db.exec(
        "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', ?, ?, 'old', 0)",
        WEEK,
        JSON.stringify(stored),
      );
      for (const { id, said } of old)
        db.exec(
          `INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, published_phase, revision, published_revision)
           VALUES (?, 'sp-week', ?, ?, ?, 0, 0, 'stick-puck', ?, 'fba608b1:1:1:2026-12-14:0', 1, 1)`,
          id,
          CHANNEL,
          said,
          Date.parse("2026-12-21T08:00:00Z"),
          WEEK,
        );
    });
    await runInDurableObject(workshop(), (_instance, state) =>
      setPicks(
        { storage: state.storage },
        WEEK,
        "kraken",
        skater,
        [key],
        [key],
        Date.now(),
      ),
    );
    // The feed serves a new version, with a grouped session beside the same plain ones.
    serve(
      "new",
      [
        {
          ...kraken,
          ref: "g-new",
          startsAt: kraken.startsAt + 60,
          endsAt: kraken.endsAt + 60,
          group: "female",
        },
      ],
      [],
    );
    await pass(6);
    expect(sent("POST").map(named)).toEqual([RINKS]);
    expect(text(sent("POST")[0])).toContain(`<@${skater}>`);
    expect(deletedIds()).toEqual(old.map(({ said }) => said).sort());
    expect(sent("PATCH")).toHaveLength(0);
    expect(calls[0]?.method).toBe("POST");
    calls.length = 0;
    await evictDurableObject(workshop());
    fakeDrawing();
    await pass();
    expect(calls).toHaveLength(0);
    expect(
      await sql((db) => db.exec("SELECT user_id FROM sp_going").toArray()),
    ).toEqual([{ user_id: skater }]);
  });

  it("redraws each standing post in place, once, when the picture is new", async () => {
    now("2026-12-14T02:00:00Z");
    await pass();
    const before = (await spPosts()).map((p) => [p.id, p.message_id]);
    expect(before).toHaveLength(2);
    // As a version with another picture left them.
    await sql((db) =>
      db.exec(
        "UPDATE posts SET published_phase = 'strip:', sent_hash = 'large'",
      ),
    );
    calls.length = 0;
    now("2026-12-14T02:05:00Z");
    await pass();
    await pass();
    expect([sent("POST").length, sent("DELETE").length]).toEqual([0, 0]);
    // Every rink is still named; the ones with times come first.
    expect(sent("PATCH").map((c) => named(c).toSorted())).toEqual([
      RINKS.toSorted(),
      DROP_RINKS.toSorted(),
    ]);
    expect((await spPosts()).map((p) => [p.id, p.message_id])).toEqual(before);
  });

  it("each kind goes to its own channel", async () => {
    now("2026-12-10T20:00:00Z");
    await pass();
    expect(sent("POST").map((c) => c.url.split("/").at(-2))).toEqual([
      CHANNEL,
      OTHER_CHANNEL,
    ]);
    expect((await spPosts()).map((p) => p.id)).toEqual([
      weekPostId("stick-puck", PAST),
      weekPostId("drop-in", PAST),
    ]);
  });

  it("creates the Drop-in post once under duplicate ticks and after a restart mid-tick", async () => {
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
    expect(created).toEqual([DROP_IN_POST]);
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

  const publishBothKinds = async () => {
    await pass();
    expect(sent("POST")).toHaveLength(2);
    expect((await spPosts()).every((row) => row.message_id)).toBe(true);
  };

  it("a drop-in change edits only that message", async () => {
    now("2026-12-14T02:00:00Z");
    await publishBothKinds();
    calls.length = 0;
    const target = await urlOf(DROP_IN_POST);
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
      both(WEEK, [...fixtureSessions(OTHERS), ...changed], "changed"),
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
    await publishBothKinds();
    calls.length = 0;
    const target = await urlOf(DROP_IN_POST);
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
    expect(card(sent("PATCH")[0])).toContain("Going: Skater");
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
    const target = await urlOf(DROP_IN_POST);
    calls.length = 0;
    // The arena sells the place: Sharpen notes who means to go, and turns neither away.
    const answers = await Promise.all([
      press(skater, "Skater"),
      press(winger, "winger"),
    ]);
    for (const answer of answers)
      expect(JSON.stringify(answer)).toContain("You’re going");
    expect(await going()).toEqual([skater, winger]);
    await pass();
    expect(sent("POST")).toHaveLength(0);
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("PATCH")[0]?.url).toContain(target);
    expect(card(sent("PATCH")[0])).toMatch(/Going: \S+ and \S+/);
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
    expect(dropInMessages).toHaveLength(1);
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
      1,
    );
    expect(bodies.filter((b) => /\*\*No Drop-in /.test(b))).toHaveLength(1);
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
    const target = await urlOf(THE_POST);
    const before = open(card(sent("POST").at(-1)));
    expect(before).toBeGreaterThan(0);
    calls.length = 0;
    await configure({ groups: ["stick-puck:female"] });
    await pass();
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("PATCH")[0]?.url).toContain(target);
    // The added time is said; its audience stands in the picker.
    expect(open(card(sent("PATCH")[0]))).toBe(before + 1);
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
    expect(open(card(sent("PATCH")[0]))).toBe(before);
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
    await publishBothKinds();
    const target = await urlOf(DROP_IN_POST);
    const before = open(
      card(sent("POST").find((c) => c.url.includes(OTHER_CHANNEL))),
    );
    calls.length = 0;
    await configure({ groups: ["drop-in:named:mh's chill"] });
    await pass();
    expect(sent("PATCH")).toHaveLength(1);
    expect(sent("PATCH")[0]?.url).toContain(target);
    // Only the chosen name's time is added; the other one, at 7:15, is not.
    expect(open(card(sent("PATCH")[0]))).toBe(before + 1);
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
    expect(sent("POST")).toHaveLength(2);
  });
});
