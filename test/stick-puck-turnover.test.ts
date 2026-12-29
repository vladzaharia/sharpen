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
import { SEATTLE } from "../src/stick-puck/packs/index";
import { SP_KIND } from "../src/stick-puck/posts";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import type { Session, WeekSnapshot } from "../src/stick-puck/types";
import { admin, nextId, sentJson, verifyStored, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { arenaWeek, fakeRinks } from "./stick-puck-fixtures";
import { fakeDrawing } from "./support/drawing";
import { swapModule } from "./team-stub";

const WEEK = "2026-12-14";
/** What the buttons of a week's post carry, whatever it says. */
const THIS_WEEK = ":sp:2026-12-14";
const NEXT_WEEK = ":sp:2026-12-21";
const CHANNEL = "100000000000000777";
const RINKS = SEATTLE.rinks.map((r) => r.id);
/** Only these have times: two arenas are enough, and take less time to draw. */
const SERVED = RINKS.slice(0, 2);
/** Sunday 6:00 PM, when next week's post is due. */
const DUE = Date.parse("2026-12-21T02:00:00Z");
const feed = { late: [] as Session[], version: 0 };

const rinks = fakeRinks({
  week: async (from: string): Promise<WeekSnapshot> => ({
    from,
    version: `${from}:${feed.version}`,
    sessions:
      from === WEEK
        ? [
            ...SERVED.flatMap((id) => arenaWeek(id, 0).sessions).filter(
              ({ startsAt }) => startsAt * 1000 < DUE,
            ),
            ...feed.late,
          ]
        : SERVED.flatMap((id) => arenaWeek(id, 7).sessions),
    rinks: RINKS.map((id) => ({
      id,
      fetchedAt: 1_700_000_000_000,
      stale: false,
    })),
  }),
});

let restore = () => {};
beforeAll(() => {
  restore = swapModule({
    ...stickPuckModule,
    tick: (core: Core) => stickPuckTick({ ...core, rinks }),
  });
});
afterAll(() => restore());

type Call = { method: string; id: string; body: string };
const calls: Call[] = [];
/** The channel as its readers see it: what every message there says now. */
const channel = new Map<string, string>();
/** The most messages of one week that ever stood in the channel together. */
let most = 0;
const discord = {
  /** Discord takes no new message that says this. */
  refuses: "",
  /** Discord takes a message, and its answer never arrives. */
  loses: false,
  byNonce: new Map<string, string>(),
};
const about = (week: string) =>
  [...channel].filter(([, body]) => body.includes(week)).map(([id]) => id);
beforeEach(async () => {
  fakeDrawing();
  calls.length = 0;
  channel.clear();
  most = 0;
  feed.late = [];
  feed.version = 0;
  discord.refuses = "";
  discord.loses = false;
  discord.byNonce.clear();
  outbound.mockImplementation(async (url, init) => {
    const method = String(init?.method);
    const path = new URL(String(url)).pathname;
    const sent = init?.body
      ? (sentJson(init.body) as { nonce?: string })
      : undefined;
    const body = sent ? JSON.stringify(sent) : "";
    const named = path.split("/").pop() as string;
    if (!path.includes(`/channels/${CHANNEL}/messages`))
      return Response.json({ id: nextId() });
    // Every request takes a moment, so that two passes can overlap.
    await Promise.resolve();
    if (method === "POST") {
      if (discord.refuses && body.includes(discord.refuses))
        return new Response(null, { status: 503 });
      const nonce = String(sent?.nonce);
      const id = discord.byNonce.get(nonce) ?? nextId();
      discord.byNonce.set(nonce, id);
      calls.push({ method, id, body });
      channel.set(id, body);
      most = Math.max(most, about(THIS_WEEK).length, about(NEXT_WEEK).length);
      if (discord.loses) throw new TypeError("Network connection lost");
      return Response.json({ id });
    }
    // The read of the line Discord writes under a pin; here it writes none.
    if (method === "GET") return Response.json([]);
    calls.push({ method, id: named, body });
    if (!channel.has(named))
      return Response.json(
        { code: 10008, message: "Unknown Message" },
        { status: 404 },
      );
    if (method === "DELETE") {
      channel.delete(named);
      return new Response(null, { status: 204 });
    }
    if (method === "PATCH") channel.set(named, body);
    return Response.json({ id: named });
  });
  vi.setSystemTime(Date.parse("2026-12-15T20:00:00Z"));
  await runInDurableObject(workshop(), (_instance, state) => {
    saveSpSettings(
      state.storage.sql,
      { area: "seattle", channelId: CHANNEL },
      admin.id,
      Date.now(),
    );
  });
  await verifyStored();
});

const alarm = async () => {
  await runInDurableObject(workshop(), (_instance, state) =>
    state.storage.setAlarm(Date.now()),
  );
  await runDurableObjectAlarm(workshop());
};
// The rows are written, what they replace goes, and the posts go out.
const pass = async (times = 4) => {
  for (let i = 0; i < times; i++) await alarm();
};
/** Two alarms in one object at the same moment, a few times over. */
const twice = async (times = 4) => {
  type Inside = { alarm(): Promise<void> };
  for (let i = 0; i < times; i++)
    await runInDurableObject(workshop(), async (instance) => {
      const one = instance as unknown as Inside;
      await Promise.all([one.alarm(), one.alarm()]);
    });
};
const sql = <T>(run: (db: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_instance, state) => run(state.storage.sql));
const rows = () =>
  sql((db) =>
    db
      .exec<{ id: string; active: number; message_id: string | null }>(
        "SELECT id, active, message_id FROM posts WHERE module = 'stick-puck' ORDER BY id",
      )
      .toArray(),
  );
const at = (method: string) => calls.findIndex((c) => c.method === method);
const count = (method: string) =>
  calls.filter((c) => c.method === method).length;
const oneMessage = (week: string) => {
  expect(about(week)).toHaveLength(1);
  expect(most).toBe(1);
};

/** Every message that was deleted, checked by the exact request: one message of this channel at a time. */
const deletions = () =>
  outbound.mock.calls
    .filter(
      ([url, init]) => init?.method === "DELETE" || /bulk/.test(String(url)),
    )
    .map(([url]) => new URL(String(url)).pathname);

describe("one message for a week", () => {
  it("holds every rink", async () => {
    await pass();
    oneMessage(THIS_WEEK);
    expect(channel.size).toBe(1);
    expect(count("POST")).toBe(1);
  });

  it("stays one when two alarms ring at once, at first and at the turn of the week", async () => {
    await twice();
    oneMessage(THIS_WEEK);
    expect(count("POST")).toBe(1);
    vi.setSystemTime(DUE);
    await twice();
    oneMessage(NEXT_WEEK);
    expect(channel.size).toBe(1);
    expect(count("POST")).toBe(2);
    expect(count("DELETE")).toBe(1);
  });

  it("stays one through a lost answer and a restart", async () => {
    expectLogs("discord_delivery_retry");
    discord.loses = true;
    await pass(3);
    await evictDurableObject(workshop());
    discord.loses = false;
    vi.setSystemTime(Date.now() + 30 * 60_000);
    await pass();
    oneMessage(THIS_WEEK);
    expect(channel.size).toBe(1);
    expect((await rows())[0]?.message_id).toBe(about(THIS_WEEK)[0]);
  });

  it("comes back once after it was deleted in Discord, and not a second time", async () => {
    expectLogs("post_unavailable");
    await pass();
    for (const back of [1, 0]) {
      channel.clear();
      // Something about the week changes: the edit finds no message.
      feed.version++;
      feed.late = [
        {
          ...(arenaWeek("kraken", 0).sessions[0] as Session),
          ref: `late-${feed.version}`,
          startsAt: Date.parse("2026-12-19T20:00:00Z") / 1000 + feed.version,
          endsAt: Date.parse("2026-12-19T21:00:00Z") / 1000,
        },
      ];
      vi.setSystemTime(Date.now() + 3 * 3_600_000);
      await pass(6);
      expect(channel.size).toBe(back);
    }
    expect(most).toBe(1);
    expect(count("POST")).toBe(2);
  });
});

describe("one week taking over from the last", () => {
  it("deletes the finished week before the next one comes", async () => {
    await pass();
    const [old] = about(THIS_WEEK);
    calls.length = 0;
    vi.setSystemTime(DUE);
    await pass();
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.id)).toEqual(
      [old],
    );
    expect(count("POST")).toBe(1);
    expect(at("DELETE")).toBeLessThan(at("POST"));
    expect([...channel.keys()]).toEqual(about(NEXT_WEEK));
    oneMessage(NEXT_WEEK);
  });

  it("posts the next week once when a restart comes between the deletion and the post", async () => {
    await pass();
    vi.setSystemTime(DUE);
    for (let i = 0; i < 6 && !count("DELETE"); i++) await alarm();
    expect(count("DELETE")).toBe(1);
    expect(channel.size).toBe(0);
    await evictDurableObject(workshop());
    await pass();
    expect(channel.size).toBe(1);
    oneMessage(NEXT_WEEK);
    // Nor does the finished week come back.
    await evictDurableObject(workshop());
    await twice();
    expect(channel.size).toBe(1);
    expect(count("POST")).toBe(2);
  });

  it("keeps a week with a time ahead beside the next one until that has begun", async () => {
    const starts = DUE + 2 * 3_600_000;
    feed.late = [
      {
        ...(arenaWeek("kraken", 0).sessions[0] as Session),
        ref: "late",
        startsAt: starts / 1000,
        endsAt: starts / 1000 + 3600,
      },
    ];
    await pass();
    vi.setSystemTime(DUE);
    await pass();
    oneMessage(THIS_WEEK);
    oneMessage(NEXT_WEEK);
    expect(count("DELETE")).toBe(0);
    vi.setSystemTime(starts);
    await pass();
    expect(about(THIS_WEEK)).toEqual([]);
    oneMessage(NEXT_WEEK);
    expect(count("DELETE")).toBe(1);
    expect(count("POST")).toBe(2);
  });

  it("deletes only its own messages, one by one", async () => {
    const OTHER = "Another message of the channel";
    const others = { game: nextId(), written: nextId() };
    for (const id of Object.values(others)) channel.set(id, OTHER);
    await sql((db) => {
      // A finished post of another module, with this week as its subject.
      db.exec(
        `INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active)
         VALUES (?, ?, ?, ?, ?, 0, 0, 'sharpening', ?, 0)`,
        `sp:${WEEK}:kraken`,
        SP_KIND,
        CHANNEL,
        others.game,
        DUE + 86_400_000,
        WEEK,
      );
    });
    await pass();
    const [own] = about(THIS_WEEK);
    outbound.mock.calls.length = 0;
    vi.setSystemTime(DUE);
    await pass();
    expect(deletions()).toEqual([
      expect.stringMatching(`/channels/${CHANNEL}/messages/${own}$`),
    ]);
    expect(about(OTHER)).toEqual(Object.values(others));
  });

  it("is one line once every time has begun, and still asks who went", async () => {
    await pass();
    vi.setSystemTime(DUE - 60_000);
    await pass();
    oneMessage(THIS_WEEK);
    const [said] = [...channel.values()];
    expect(said).toContain("All Stick and Puck times are done for the week");
    expect(said).toContain(`"sp:ice-went:sp:${WEEK}"`);
    expect(said).not.toContain(`"sp:ice-going:sp:${WEEK}"`);
  });
});

describe("the posts each rink had before", () => {
  const OLD = "An older post of one rink";
  /** What stood in the channel before there was one post for all rinks. */
  const old = async () => {
    const stood = RINKS.map((rink) => ({ rink, id: nextId() }));
    for (const { id } of stood) channel.set(id, OLD);
    await sql((db) => {
      for (const { rink, id } of stood)
        db.exec(
          `INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, published_phase, published_revision, revision)
           VALUES (?, ?, ?, ?, ?, 0, 0, 'stick-puck', ?, 'week:old', 1, 1)`,
          `sp:${WEEK}:${rink}`,
          SP_KIND,
          CHANNEL,
          id,
          DUE + 6 * 3_600_000,
          WEEK,
        );
    });
    return stood;
  };

  it("go only after the post of all rinks stands", async () => {
    const stood = await old();
    expectLogs("discord_delivery_retry");
    discord.refuses = THIS_WEEK;
    await pass();
    expect(about(OLD)).toHaveLength(RINKS.length);
    expect(count("DELETE")).toBe(0);
    discord.refuses = "";
    vi.setSystemTime(Date.now() + 30 * 60_000);
    await pass();
    oneMessage(THIS_WEEK);
    expect(about(OLD)).toEqual([]);
    expect(deletions().sort()).toEqual(
      stood
        .map(({ id }) => `/api/v10/channels/${CHANNEL}/messages/${id}`)
        .sort(),
    );
    expect(at("POST")).toBeLessThan(at("DELETE"));
    expect(count("PATCH")).toBe(0);
  });

  it("never come back after a restart", async () => {
    await old();
    await pass();
    expect(about(OLD)).toEqual([]);
    await evictDurableObject(workshop());
    await twice();
    expect(channel.size).toBe(1);
    expect(count("POST")).toBe(1);
    expect((await rows()).filter(({ active }) => active)).toHaveLength(1);
  });

  it("go with their week when it is finished", async () => {
    await old();
    vi.setSystemTime(DUE);
    await pass(6);
    expect(about(OLD)).toEqual([]);
    expect(about(THIS_WEEK)).toEqual([]);
    oneMessage(NEXT_WEEK);
    expect(channel.size).toBe(1);
  });
});
