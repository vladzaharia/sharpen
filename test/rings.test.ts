import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { Temporal } from "@js-temporal/polyfill";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { enqueueNotice } from "../src/core/delivery";
import type { Module } from "../src/core/module";
import {
  type Clock,
  type NoticeRing,
  type PostRing,
  RINGS,
  type Ring,
  type RingId,
  rung,
  waitsUntil,
} from "../src/discord/rings";
import { Profiles } from "../src/profiles";
import { DEFAULT_SETTINGS } from "../src/settings";
import { answer } from "../src/team/availability";
import { addGame } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { answerWithOffer, offerTick } from "../src/team/offer-store";
import { saveGameSettings } from "../src/team/settings";
import {
  channelId,
  deliveryMessage,
  due,
  interaction,
  nextId,
  registeredHandle,
  registerPlayer,
  sentText,
  userId,
  workshop,
} from "./helpers";
import { allowNoControl, expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const DAY = new Date("2030-01-01T20:00:00Z");
/** 11:00 PM in Los Angeles; the club's quiet hours end at 8:00 AM. */
const NIGHT = new Date("2030-01-02T07:00:00Z");
const MORNING = Date.parse("2030-01-02T16:00:00Z");
const role = "100000000000000077";
const post = {
  ring: "ticket.announced" as PostRing,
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
  /^(?:dm\.|captain\.|setup\.welcome)/.test(ring);
/** Queues one message with this ring, as a direct message or as a post. */
async function queue(ring: RingId, startsAt?: number) {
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
    else {
      post.ring = ring;
      storage.sql.exec(
        "INSERT INTO posts (id, channel_id, module, kind, expires_at, publish_at, next_attempt, revision, active) VALUES ('ring:post', ?, 'team', 'test-card', ?, 0, 0, 1, 1)",
        channelId,
        Date.now() + 30 * 86_400_000,
      );
    }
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
    expect(sent[0]?.flags).toBe(32768 | (sound === "silent" ? 4096 : 0));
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
    expect(rung("dm.night", {}).flags).toBe(0);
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

  it("sends again at night when a restart cuts off a send made before quiet hours", async () => {
    let cut: Record<string, SqlStorageValue>[] = [];
    let storage: DurableObjectStorage | undefined;
    await runInDurableObject(workshop(), (_, state) => {
      storage = state.storage;
    });
    const nonces: unknown[] = [];
    outbound.mockImplementation(async (url, init) => {
      if (init?.method === "POST" && String(url).endsWith("/messages")) {
        nonces.push(JSON.parse(String(init.body)).nonce);
        if (nonces.length === 1)
          cut = (storage as DurableObjectStorage).sql
            .exec("SELECT * FROM notices")
            .toArray();
      }
      return Response.json({ id: nextId() });
    });
    vi.setSystemTime(LATE);
    await queue("dm.toAnswer");
    await alarm();
    // The restart came before the outcome was written: the row is as it was during the send.
    await runInDurableObject(workshop(), async (instance, { storage }) => {
      for (const row of cut) {
        const names = Object.keys(row);
        storage.sql.exec(
          `INSERT INTO notices (${names.join()}) VALUES (${names.map(() => "?").join()})`,
          ...Object.values(row),
        );
      }
      await (instance as unknown as { schedule(): Promise<void> }).schedule();
    });
    vi.setSystemTime(NIGHT);
    await alarm();
    expect(nonces).toHaveLength(2);
    expect(nonces[1]).toBe(nonces[0]);
  });

  it("counts a failed repost from the start, however often the card had been tried", async () => {
    expectLogs("discord_delivery_retry");
    failing = false;
    timesOut();
    vi.setSystemTime(DAY);
    await queue("ticket.announced");
    await alarm();
    failing = true;
    await runInDurableObject(workshop(), (_, { storage }) => {
      storage.sql.exec("UPDATE posts SET attempts = 19");
    });
    await repost();
    await alarm();
    const rows = await runInDurableObject(workshop(), (_, { storage }) =>
      storage.sql.exec("SELECT attempts, active FROM posts").toArray(),
    );
    expect(rows).toEqual([{ attempts: 1, active: 1 }]);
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

describe("at night, from the answer to the message", () => {
  const ZONE = "America/Los_Angeles";
  const club = {
    timeZone: ZONE,
    captainRoleId: "",
    alternateRoleId: "",
    team: { quietStart: "22:00", quietEnd: "08:00" },
  };
  const bodies: string[] = [];
  let undo = () => {};
  beforeAll(async () => {
    undo = useTeamModule(teamModule);
    await runInDurableObject(workshop(), () => {});
    await evictDurableObject(workshop());
  });
  afterAll(() => undo());
  beforeEach(async () => {
    allowNoControl();
    bodies.length = 0;
    outbound.mockImplementation(async (url, init) => {
      if (init?.method === "POST" && String(url).endsWith("/messages"))
        bodies.push(sentText(init.body));
      return Response.json({ id: nextId() });
    });
    await runInDurableObject(workshop(), (_, { storage }) => {
      storage.sql.exec("DELETE FROM posts");
      storage.sql.exec("DELETE FROM notices");
    });
  });
  const told = (words: string) =>
    bodies
      .filter((body) => body.includes(words))
      .map((body) => JSON.parse(body) as { flags: number });
  /** A team whose role each of these players holds, and its game. */
  function teamWithGame(
    sql: SqlStorage,
    players: string[],
    startsAt: number,
  ): { teamId: string; gameId: string; people: string[] } {
    const team = new Profiles(sql).saveTeam({ name: `Team ${nextId()}` });
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, 'R1', 'm', 0)",
      team,
    );
    const people = players.map((id) => {
      sql.exec(
        "UPDATE profiles SET roles = '[\"R1\"]' WHERE discord_id = ?",
        id,
      );
      return sql
        .exec<{ person_id: string }>(
          "SELECT person_id FROM profiles WHERE discord_id = ?",
          id,
        )
        .one().person_id;
    });
    const local = Temporal.Instant.fromEpochMilliseconds(startsAt * 1000)
      .toZonedDateTimeISO(ZONE)
      .toPlainDateTime()
      .toString();
    const game = addGame(
      sql,
      { access: { manager: true }, actorId: "m", rank: () => null },
      ZONE,
      Math.floor(Date.now() / 1000),
      { teamId: team, date: local.slice(0, 10), time: local.slice(11, 16) },
    );
    return { teamId: team, gameId: game.id, people };
  }
  const answerer = (personId: string) => ({
    personId,
    rank: () => "player" as const,
    onTeam: () => true,
  });

  it("tells a waiting player of a move up that night, for a 9 AM game", async () => {
    vi.setSystemTime(NIGHT);
    const now = NIGHT.getTime() / 1000;
    const players = [nextId(), nextId()];
    await workshop().bootstrap("100000000000000001");
    for (const id of players) await registerPlayer(id);
    await runInDurableObject(workshop(), async (instance, { storage }) => {
      storage.kv.put("settings", {
        ...storage.kv.get<object>("settings"),
        ...club,
      });
      const { teamId, gameId, people } = teamWithGame(
        storage.sql,
        players,
        now + 10 * 3600,
      );
      storage.transactionSync(() => {
        saveGameSettings(storage.sql, teamId, {
          max_skaters: 1,
          max_goalies: null,
        });
        const [first, second] = people as [string, string];
        for (const [person, status, at] of [
          [first, "in", now],
          [second, "in", now],
          [first, "out", now + 1],
        ] as const)
          answer(storage.sql, answerer(person), at, { gameId, status });
      });
      await (instance as unknown as { schedule(): Promise<void> }).schedule();
    });
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect(told("a spot opened")).toHaveLength(1);
  });

  it.each([
    ["within twelve hours of it goes at once, without a sound", "09:00", false],
    ["further off waits for the morning", "13:00", true],
  ])("an offer for a session %s", async (_, time, waits) => {
    vi.setSystemTime(new Date("2030-01-02T06:46:00Z")); // 10:46 PM
    const session = interaction({
      member: {
        user: { id: userId, username: "Skater" },
        roles: [],
        permissions: "32",
      },
      data: {
        name: "sharpen",
        options: [
          { name: "date", type: 3, value: "2030-01-02" },
          { name: "time", type: 3, value: time },
          { name: "description", type: 3, value: "Game night" },
          { name: "slots", type: 4, value: 3 },
        ],
      },
    });
    await registeredHandle(session);
    const player = nextId();
    await registerPlayer(player);
    await runInDurableObject(workshop(), (_, { storage }) => {
      storage.kv.put("settings", {
        ...DEFAULT_SETTINGS,
        ...storage.kv.get<object>("settings"),
        ...club,
        team: { ...DEFAULT_SETTINGS.team, ...club.team },
      });
      const { gameId, people } = teamWithGame(
        storage.sql,
        [player],
        Date.parse("2030-01-03T04:00:00Z") / 1000,
      );
      storage.transactionSync(() =>
        answerWithOffer(
          storage,
          answerer(people[0] as string),
          Math.floor(Date.now() / 1000),
          { gameId, status: "in" },
          true,
        ),
      );
    });
    vi.setSystemTime(NIGHT);
    await runInDurableObject(workshop(), async (instance, { storage }) => {
      await offerTick(storage, Date.now());
      await (instance as unknown as { schedule(): Promise<void> }).schedule();
    });
    await runDurableObjectAlarm(workshop());
    const words = "Sharpen before the game?";
    if (waits) {
      expect(told(words)).toEqual([]);
      vi.setSystemTime(MORNING);
      await alarm();
    }
    expect(told(words).map((message) => message.flags & 4096)).toEqual([4096]);
  });
});
