import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { enqueueNotice } from "../src/core/delivery";
import type { Module } from "../src/core/module";
import {
  type Clock,
  type NoticeRing,
  RINGS,
  type Ring,
  type RingId,
  rung,
  waitsUntil,
} from "../src/discord/rings";
import { channelId, deliveryMessage, due, nextId, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const DAY = new Date("2030-01-01T20:00:00Z");
/** 11:00 PM in Los Angeles; the club's quiet hours end at 8:00 AM. */
const NIGHT = new Date("2030-01-02T07:00:00Z");
const MORNING = Date.parse("2030-01-02T16:00:00Z");
const role = "100000000000000077";
const post = {
  ring: "ticket.announced" as RingId,
  startsAt: undefined as number | undefined,
};
const working: Module = {
  id: "team",
  migrations: [],
  enabled: () => true,
  owns: () => false,
  route: () => ({}),
  posts: {
    "test-card": {
      ring: () => post.ring,
      startsAt: () => post.startsAt,
      render: () => deliveryMessage("Card"),
      phase: () => "a",
      edges: () => [],
      mentions: () => ({ parse: [], roles: [role] }),
    },
  },
  wake: () => [],
  tick: async () => {},
};
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(working);
});
afterAll(() => restore());

type Sent = { flags: number; allowed_mentions: unknown };
const sent: Sent[] = [];
function discord() {
  sent.length = 0;
  outbound.mockImplementation(async (url, init) => {
    if (init?.method === "POST" && String(url).endsWith("/messages"))
      sent.push(JSON.parse(String(init.body)));
    return Response.json({ id: nextId() });
  });
}
const isNotice = (ring: RingId): ring is NoticeRing =>
  /^(?:dm|captain|league|setup)\./.test(ring);
/** Queues one message with this ring, as a direct message or as a post. */
async function queue(ring: RingId, startsAt?: number) {
  post.ring = ring;
  post.startsAt = startsAt;
  await runInDurableObject(workshop(), async (instance, { storage }) => {
    storage.sql.exec("DELETE FROM posts");
    storage.sql.exec("DELETE FROM notices");
    if (isNotice(ring))
      enqueueNotice(storage, {
        id: `ring:${ring}`,
        userId: "100000000000000041",
        module: "team",
        message: deliveryMessage("Hello"),
        ring,
        startsAt: startsAt ?? null,
        at: 0,
      });
    else
      storage.sql.exec(
        "INSERT INTO posts (id, channel_id, module, kind, expires_at, publish_at, next_attempt, revision, active) VALUES ('ring:post', ?, 'team', 'test-card', ?, 0, 0, 1, 1)",
        channelId,
        Date.now() + 30 * 86_400_000,
      );
    await (instance as unknown as { schedule(): Promise<void> }).schedule();
  });
}
const alarm = async () => {
  await due();
  await runDurableObjectAlarm(workshop());
};

describe("the ring table", () => {
  it.each(Object.keys(RINGS) as RingId[])("%s", async (ring) => {
    const { who, sound, night }: Ring = RINGS[ring];
    const names =
      !isNotice(ring) && who !== "nobody"
        ? { parse: [], roles: [role] }
        : { parse: [] };
    discord();
    vi.setSystemTime(DAY);
    await queue(ring);
    await alarm();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.flags).toBe(32768 | (sound === "silent" ? 4096 : 0));
    expect(sent[0]?.allowed_mentions).toEqual(names);

    discord();
    vi.setSystemTime(NIGHT);
    await queue(ring);
    await alarm();
    if (night === "wait") {
      expect(sent).toHaveLength(0);
      vi.setSystemTime(MORNING);
      await alarm();
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]?.flags).toBe(
      32768 | (sound === "silent" || night === "silent" ? 4096 : 0),
    );
    expect(sent[0]?.allowed_mentions).toEqual(names);

    // What is about a game within twelve hours does not wait.
    discord();
    vi.setSystemTime(NIGHT);
    await queue(ring, NIGHT.getTime() / 1000 + 11 * 3600);
    await alarm();
    expect(sent).toHaveLength(1);
  });

  it("counts a game as day up to twelve hours before it, and follows the club's own hours", () => {
    vi.setSystemTime(NIGHT);
    const now = NIGHT.getTime() / 1000;
    const club: Clock = {
      timeZone: "America/Los_Angeles",
      quietStart: "22:00",
      quietEnd: "08:00",
    };
    const at = (startsAt: number) =>
      waitsUntil("dm.toAnswer", { ...club, startsAt });
    expect(at(now + 12 * 3600)).toBeUndefined();
    expect(at(now + 12 * 3600 + 60)).toBe(MORNING);
    expect(at(now - 60)).toBe(MORNING);
    expect(
      waitsUntil("dm.toAnswer", { ...club, quietStart: "23:30" }),
    ).toBeUndefined();
    expect(rung("dm.night", club, {}).flags).toBe(0);
  });
});

describe("what was already tried, or already has a card, at night", () => {
  const LATE = new Date("2030-01-02T05:59:50Z"); // 9:59:50 PM in Los Angeles
  const calls: string[] = [];
  let failing = false;
  function timesOut() {
    calls.length = 0;
    outbound.mockImplementation(async (url, init) => {
      const posts =
        init?.method === "POST" && String(url).endsWith("/messages");
      if (posts || init?.method === "DELETE") calls.push(String(init?.method));
      return posts && failing
        ? new Response("{}", { status: 500 })
        : Response.json({ id: nextId() });
    });
  }
  const repost = () =>
    runInDurableObject(workshop(), async (instance, { storage }) => {
      storage.sql.exec("UPDATE posts SET repost = 1, next_attempt = 0");
      await (instance as unknown as { schedule(): Promise<void> }).schedule();
    });

  it.each(["ticket.announced", "dm.toAnswer"] as const)(
    "%s: a timeout before quiet hours is tried again inside them",
    async (ring) => {
      expectLogs("discord_delivery_retry");
      failing = true;
      timesOut();
      vi.setSystemTime(LATE);
      await queue(ring);
      await alarm();
      expect(calls).toEqual(["POST"]);
      failing = false;
      vi.setSystemTime(NIGHT);
      await alarm();
      expect(calls).toEqual(["POST", "POST"]);
    },
  );

  it("keeps the old card all night and reposts in the morning", async () => {
    failing = false;
    timesOut();
    vi.setSystemTime(DAY);
    await queue("ticket.announced");
    await alarm();
    calls.length = 0;
    vi.setSystemTime(NIGHT);
    await repost();
    await alarm();
    expect(calls).toEqual([]);
    vi.setSystemTime(MORNING);
    await alarm();
    expect(calls).toEqual(["DELETE", "POST"]);
  });

  it("sends the new card at night once the old one is deleted", async () => {
    expectLogs("discord_delivery_retry");
    failing = false;
    timesOut();
    vi.setSystemTime(DAY);
    await queue("ticket.announced");
    await alarm();
    calls.length = 0;
    failing = true;
    vi.setSystemTime(LATE);
    await repost();
    await alarm();
    expect(calls).toEqual(["DELETE", "POST"]);
    failing = false;
    vi.setSystemTime(NIGHT);
    await alarm();
    expect(calls).toEqual(["DELETE", "POST", "POST"]);
  });
});
