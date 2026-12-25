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
import { enqueueNotice } from "../src/core/delivery";
import { setModule } from "../src/core/module-registry";
import { OFFER_SWEEP_KEY, OFFERS_LIVE, offerCounts } from "../src/core/offers";
import { Profiles } from "../src/profiles";
import { DEFAULT_SETTINGS, validateSettings } from "../src/settings";
import { type Answerer, answer } from "../src/team/availability";
import { addGame, cancelGame, editGame } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { myGamesId } from "../src/team/my-games";
import { noticeReady, queueGameDayEdits } from "../src/team/nudges";
import {
  editEndedOffers,
  editEphemeralOffers,
} from "../src/team/offer-discord";
import {
  answerWithOffer,
  declineOffer,
  gameDayWithOffer,
  offerDelivered,
  offerFor,
  offerGeneration,
  offerNoticeReady,
  offerTick,
  offerWakes,
} from "../src/team/offer-store";
import {
  action,
  admin,
  channelId,
  failure,
  guildId,
  interaction,
  nextId,
  registeredHandle,
  registerPlayer,
  sentText,
  turnTeamsOff,
  userId,
  workshop,
} from "./helpers";
import { allowNoControl, expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const TZ = "America/Los_Angeles";
/** Noon in Los Angeles the day before the session: outside quiet hours, before the sweep window. */
const START = Date.UTC(2030, 0, 7, 20);
beforeEach(() => {
  allowNoControl();
  vi.setSystemTime(START);
});
const seconds = () => Math.floor(Date.now() / 1000);
const MINUTE = 60_000;

const manager = {
  access: { manager: true },
  actorId: "m",
  rank: () => null,
};
const as = (personId: string): Answerer => ({
  personId,
  rank: () => "player",
  onTeam: () => true,
});

function sessionAt(date: string, time: string, slots: number) {
  return interaction({
    member: {
      user: { id: userId, username: "Skater" },
      roles: [],
      permissions: "32",
    },
    data: {
      name: "sharpen",
      options: [
        { name: "date", type: 3, value: date },
        { name: "time", type: 3, value: time },
        { name: "description", type: 3, value: "Game night" },
        { name: "slots", type: 4, value: slots },
      ],
    },
  });
}

type Setup = {
  sessionId: string;
  gameId: string;
  players: string[];
  people: Record<string, string>;
};

/** A session, a team whose role every player holds, and its game after the session. */
async function setup({
  players = 3,
  slots = 3,
  date = "2030-01-08",
  time = "18:00",
  gameDate = date,
  gameTime = "20:00",
  on = true,
}: {
  players?: number;
  slots?: number;
  date?: string;
  time?: string;
  gameDate?: string;
  gameTime?: string;
  on?: boolean;
} = {}): Promise<Setup> {
  const session = sessionAt(date, time, slots);
  await registeredHandle(session);
  const ids = Array.from({ length: players }, () => nextId());
  for (const id of ids) await registerPlayer(id);
  return runInDurableObject(workshop(), (_, storage) => {
    const sql = storage.storage.sql;
    const stored = storage.storage.kv.get<Record<string, unknown>>("settings");
    storage.storage.kv.put("settings", {
      ...DEFAULT_SETTINGS,
      ...stored,
      team: { ...DEFAULT_SETTINGS.team },
    });
    if (!on) turnTeamsOff(storage.storage);
    const team = new Profiles(sql).saveTeam({ name: `Team ${nextId()}` });
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, 'R1', 'm', 0)",
      team,
    );
    for (const id of ids)
      sql.exec(
        "UPDATE profiles SET roles = '[\"R1\"]' WHERE discord_id = ?",
        id,
      );
    const game = addGame(sql, manager, TZ, seconds(), {
      teamId: team,
      date: gameDate,
      time: gameTime,
    });
    const people = Object.fromEntries(
      sql
        .exec<{ discord_id: string; person_id: string }>(
          "SELECT discord_id, person_id FROM profiles",
        )
        .toArray()
        .map((row) => [row.discord_id, row.person_id]),
    );
    return { sessionId: session.id, gameId: game.id, players: ids, people };
  });
}

const inside = <T>(run: (storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => run(state.storage)),
  );
const say = (s: Setup, player: string, status: "in" | "out" | "maybe") =>
  inside((storage) =>
    answerWithOffer(
      storage,
      as(s.people[player] ?? ""),
      seconds(),
      {
        gameId: s.gameId,
        status,
      },
      true,
    ),
  );
const rawIn = (s: Setup, player: string) =>
  inside((storage) =>
    answer(storage.sql, as(s.people[player] ?? ""), seconds(), {
      gameId: s.gameId,
      status: "in",
    }),
  );
type Row = {
  session_id: string;
  user_id: string;
  via: string;
  score: number;
  shown_at: number;
  expires_at: number;
  outcome: string | null;
};
const offers = () =>
  inside((storage) =>
    storage.sql
      .exec<Row>("SELECT * FROM sharpen_offers ORDER BY user_id")
      .toArray(),
  );
const counts = (sessionId: string) =>
  inside((storage) => offerCounts(storage.sql, sessionId));
const tick = () => inside((storage) => offerTick(storage, Date.now(), true));
const ledger = () =>
  inside((storage) => ({
    reservations: storage.sql
      .exec<{ user_id: string }>("SELECT user_id FROM reservations")
      .toArray()
      .map((r) => r.user_id),
    usage: storage.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM usage_log")
      .one().n,
    reserved: storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM events WHERE kind = 'reserved'",
      )
      .one().n,
  }));
const book = (s: Setup, player: string) =>
  registeredHandle(action(s.sessionId, "book", player));
const offerNotices = () =>
  inside((storage) =>
    storage.sql
      .exec<{ id: string; next_attempt: number }>(
        "SELECT id, next_attempt FROM notices WHERE id LIKE 'offer:%' ORDER BY id",
      )
      .toArray(),
  );
/** The first tick only marks the start of sweeps. */
const startSweeps = () => tick();

describe("offer at the In answer", () => {
  it("writes a 14-minute confirmation offer for the target session, never a reservation or usage", async () => {
    const s = await setup();
    const result = await say(s, s.players[0] ?? "", "in");
    expect(result.offer).toEqual({
      sessionId: s.sessionId,
      expiresAt: seconds() + 14 * 60,
      freeSlots: 3,
    });
    expect(await offers()).toMatchObject([
      { session_id: s.sessionId, via: "confirmation", outcome: null },
    ]);
    expect(await ledger()).toEqual({ reservations: [], usage: 0, reserved: 0 });
    // A repeated answer changes nothing and writes no second offer; it shows the outstanding one.
    expect((await say(s, s.players[0] ?? "", "in")).offer).toEqual(
      result.offer,
    );
    expect(await offers()).toHaveLength(1);
  });

  it("concurrent In answers never hold more offers than free slots", async () => {
    const s = await setup({ players: 4, slots: 2 });
    const results = await Promise.all(
      s.players.map((player) => say(s, player, "in")),
    );
    const open = (await offers()).filter((row) => row.outcome === null);
    expect(open.length).toBeGreaterThan(0);
    expect(open.length).toBeLessThanOrEqual(2);
    expect(results.filter((r) => r.offer).length).toBe(open.length);
  });

  it("writes nothing while Teams is off, and sharpening is unchanged", async () => {
    const s = await setup({ on: false });
    expect((await say(s, s.players[0] ?? "", "in")).offer).toBeNull();
    await book(s, s.players[0] ?? "");
    expect((await ledger()).reservations).toEqual([s.players[0]]);
    expect(await offers()).toEqual([]);
    expect(
      await inside((storage) => storage.kv.get(OFFER_SWEEP_KEY)),
    ).toBeUndefined();
    expect(
      await inside((storage) => offerWakes(storage, Date.now(), true)),
    ).toEqual([]);
  });

  it("an Out answer withdraws the offer and asks for a sweep", async () => {
    const s = await setup();
    await say(s, s.players[0] ?? "", "in");
    await say(s, s.players[0] ?? "", "out");
    expect((await offers())[0]?.outcome).toBe("withdrawn");
    expect(
      await inside((storage) => storage.kv.get(OFFER_SWEEP_KEY)),
    ).toBeDefined();
  });
});

describe("reservations close offers", () => {
  it("a reservation turns the member's offer to reserved and shows on the session", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    await say(s, player, "in");
    await book(s, player);
    expect(await offers()).toMatchObject([{ outcome: "reserved" }]);
    expect(await counts(s.sessionId)).toEqual({
      sent: 1,
      reserved: 1,
      open: 0,
    });
    expect((await workshop().eventRoster(admin, s.sessionId)).offers).toEqual({
      sent: 1,
      reserved: 1,
      open: 0,
    });
    expect(await ledger()).toMatchObject({ usage: 0, reserved: 1 });
  });

  it("two reservations racing for the last slot against an open offer leave no offer without a slot", async () => {
    const s = await setup({ players: 1, slots: 1 });
    const offered = s.players[0] ?? "";
    expect((await say(s, offered, "in")).offer).not.toBeNull();
    const other = nextId();
    await registerPlayer(other);
    await Promise.all([book(s, offered), book(s, other)]);
    const { reservations } = await ledger();
    expect(reservations).toHaveLength(1);
    const [row] = await offers();
    expect(row?.outcome).toBe(
      reservations[0] === offered ? "reserved" : "withdrawn",
    );
  });

  it("surplus offers are withdrawn lowest score first when a slot goes", async () => {
    const s = await setup({ players: 2, slots: 2 });
    const [high = "", low = ""] = s.players;
    await inside((storage) => {
      for (const [user, score] of [
        [high, 5],
        [low, 1],
      ] as const)
        storage.sql.exec(
          "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at) VALUES (?, ?, 't', ?, ?, 'dm', ?, ?)",
          s.sessionId,
          user,
          s.gameId,
          score,
          seconds(),
          seconds() + 3600,
        );
    });
    const walkIn = nextId();
    await registerPlayer(walkIn);
    await book(s, walkIn);
    const rows = await offers();
    expect(rows.find((r) => r.user_id === low)?.outcome).toBe("withdrawn");
    expect(rows.find((r) => r.user_id === high)?.outcome).toBeNull();
  });
});

describe("withdrawal", () => {
  it("a cancelled session withdraws its offers", async () => {
    const s = await setup();
    await say(s, s.players[0] ?? "", "in");
    expect(
      await failure((w) =>
        w.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "cancel-session",
          sessionId: s.sessionId,
        }),
      ),
    ).toBe("");
    expect((await offers())[0]?.outcome).toBe("withdrawn");
  });

  it("a game moved before the session's last slot withdraws its offers", async () => {
    const moved = await setup();
    await say(moved, moved.players[0] ?? "", "in");
    await inside((storage) =>
      editGame(storage.sql, manager, seconds(), moved.gameId, {
        time: "18:05",
      }),
    );
    expect((await offers())[0]?.outcome).toBe("withdrawn");
  });

  it("a cancelled game withdraws its offers", async () => {
    const cancelled = await setup();
    await say(cancelled, cancelled.players[0] ?? "", "in");
    await inside((storage) =>
      cancelGame(storage.sql, manager, seconds(), cancelled.gameId),
    );
    expect(
      (await offers()).find((r) => r.session_id === cancelled.sessionId)
        ?.outcome,
    ).toBe("withdrawn");
  });
});

describe("the confirmation conversion", () => {
  it("at 14 minutes a still-In member's offer becomes a DM offer, and survives a restart", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    await say(s, player, "in");
    await startSweeps();
    await evictDurableObject(workshop());
    vi.setSystemTime(START + 14 * MINUTE);
    await tick();
    const [row] = await offers();
    expect(row).toMatchObject({
      via: "dm",
      outcome: null,
      shown_at: seconds(),
      expires_at: seconds() + 12 * 3600,
    });
    expect(await offerNotices()).toEqual([
      { id: `offer:${s.sessionId}:${player}`, next_attempt: Date.now() },
    ]);
  });

  it("expires for a member who only wants changes", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    await say(s, player, "in");
    await inside((storage) =>
      storage.sql.exec(
        "UPDATE profiles SET reminders = 'essentials' WHERE discord_id = ?",
        player,
      ),
    );
    vi.setSystemTime(START + 14 * MINUTE);
    await tick();
    expect((await offers())[0]?.outcome).toBe("expired");
    expect(await offerNotices()).toEqual([]);
  });

  // 2030-03-10 is the spring-forward night in Los Angeles: quiet hours end at 08:00 PDT, 15:00 UTC.
  it("in quiet hours on a DST night, a session within twelve hours is offered at once", async () => {
    vi.setSystemTime(Date.UTC(2030, 2, 10, 6, 46)); // 22:46 PST, Mar 9
    const fits = await setup({
      date: "2030-03-10",
      time: "09:00",
      gameTime: "11:00",
    });
    await say(fits, fits.players[0] ?? "", "in");
    vi.setSystemTime(Date.UTC(2030, 2, 10, 7, 0));
    await tick();
    expect((await offers())[0]).toMatchObject({
      via: "dm",
      shown_at: seconds(),
    });
    expect((await offerNotices())[0]?.next_attempt).toBe(Date.now());
  });

  it("a session further off than twelve hours is offered at night and sent in the morning", async () => {
    vi.setSystemTime(Date.UTC(2030, 2, 10, 6, 46));
    const late = await setup({
      date: "2030-03-10",
      time: "13:00",
      gameTime: "15:00",
    });
    await say(late, late.players[0] ?? "", "in");
    vi.setSystemTime(Date.UTC(2030, 2, 10, 7, 0));
    await tick();
    expect((await offers())[0]).toMatchObject({ via: "dm", outcome: null });
  });
});

describe("a player who waits as a Walk-in", () => {
  const wait = (s: Setup, player: string) =>
    inside((storage) =>
      storage.sql.exec(
        "INSERT INTO walkins (session_id, user_id, hollow_id, added_by, added_at) VALUES (?, ?, 'radius-1_2', 'm', 0)",
        s.sessionId,
        player,
      ),
    );

  it("gets no offer for that session with his In answer or in the sweep", async () => {
    const s = await setup({ players: 2, slots: 2 });
    const [waiting = "", other = ""] = s.players;
    await wait(s, waiting);
    expect((await say(s, waiting, "in")).offer).toBeNull();
    await rawIn(s, other);
    await startSweeps();
    vi.setSystemTime(Date.UTC(2030, 0, 8, 2));
    await tick();
    expect((await offers()).map((r) => r.user_id)).toEqual([other]);
  });

  it("gives up the offer he had, before it becomes a message", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    await say(s, player, "in");
    await startSweeps();
    await wait(s, player);
    vi.setSystemTime(START + 14 * MINUTE);
    await tick();
    expect((await offers())[0]?.outcome).toBe("withdrawn");
    expect(await offerNotices()).toEqual([]);
  });
});

describe("the sweep", () => {
  it("opens offerSweepHours before the session, offers In members by DM once, and rolls a declined offer once", async () => {
    const s = await setup({ players: 3, slots: 1 });
    const [a = "", b = "", essentials = ""] = s.players;
    for (const player of s.players) await rawIn(s, player);
    await inside((storage) =>
      storage.sql.exec(
        "UPDATE profiles SET reminders = 'essentials' WHERE discord_id = ?",
        essentials,
      ),
    );
    await startSweeps();
    expect(await offers()).toEqual([]);
    // The session is at 02:00 UTC on Jan 9; the sweep window opens 24 hours before.
    const opens = Date.UTC(2030, 0, 8, 2);
    expect(
      await inside((storage) => offerWakes(storage, Date.now(), true)),
    ).toContain(opens);
    vi.setSystemTime(opens);
    await tick();
    await tick();
    const first = (await offers()).filter((r) => r.outcome === null);
    expect(first).toHaveLength(1);
    expect(first[0]?.via).toBe("dm");
    expect(await offerNotices()).toHaveLength(1);
    const firstUser = first[0]?.user_id ?? "";
    expect([a, b]).toContain(firstUser);

    await inside((storage) =>
      declineOffer(storage, s.sessionId, firstUser, seconds()),
    );
    await tick();
    const second = (await offers()).filter((r) => r.outcome === null);
    expect(second.map((r) => r.user_id)).toEqual([firstUser === a ? b : a]);
    await inside((storage) =>
      declineOffer(storage, s.sessionId, second[0]?.user_id ?? "", seconds()),
    );
    await tick();
    expect((await offers()).filter((r) => r.outcome === null)).toEqual([]);
    expect(await ledger()).toEqual({ reservations: [], usage: 0, reserved: 0 });
  });

  it.each([
    ["all", 1],
    ["gameday", 1],
    ["essentials", 0],
  ])(
    "a %s member gets %s offer DM from the sweep, and the spot goes on to the next in line",
    async (level, sent) => {
      const s = await setup({ players: 2, slots: 1 });
      const [skipped = "", next = ""] = s.players;
      for (const player of s.players) await rawIn(s, player);
      await inside((storage) =>
        storage.sql.exec(
          "UPDATE profiles SET reminders = ? WHERE discord_id = ?",
          level,
          skipped,
        ),
      );
      await startSweeps();
      vi.setSystemTime(Date.UTC(2030, 0, 8, 2));
      await tick();
      await tick();
      const open = (await offers()).filter((r) => r.outcome === null);
      expect(open).toHaveLength(1);
      expect(open.some((r) => r.user_id === skipped)).toBe(sent === 1);
      if (!sent) expect(open[0]?.user_id).toBe(next);
      expect(
        (await offerNotices()).some((n) => n.id.endsWith(`:${skipped}`)),
      ).toBe(sent === 1);
    },
  );

  it("an offer queued for someone who then chooses Changes only is dropped once, and the next in line is offered", async () => {
    const s = await setup({ players: 2, slots: 1 });
    for (const player of s.players) await rawIn(s, player);
    await startSweeps();
    vi.setSystemTime(Date.UTC(2030, 0, 8, 2));
    await tick();
    const first = (await offers()).find((r) => r.outcome === null);
    const chosen = first?.user_id ?? "";
    const id = `offer:${s.sessionId}:${chosen}`;
    expect(await inside((storage) => offerNoticeReady(storage, id))).toBe(
      "send",
    );
    await inside((storage) =>
      storage.sql.exec(
        "UPDATE profiles SET reminders = 'essentials' WHERE discord_id = ?",
        chosen,
      ),
    );
    // Asked twice, as a duplicate delivery would: it drops both times and expires the offer once.
    for (let i = 0; i < 2; i++)
      expect(await inside((storage) => offerNoticeReady(storage, id))).toBe(
        "drop",
      );
    expect(
      (await offers()).filter(
        (r) => r.user_id === chosen && r.outcome === "expired",
      ),
    ).toHaveLength(1);
    await tick();
    const open = (await offers()).filter((r) => r.outcome === null);
    expect(open.map((r) => r.user_id)).toEqual(
      s.players.filter((p) => p !== chosen),
    );
  });

  it("a restart between the level expiry and the sweep still offers the next person once", async () => {
    const s = await setup({ players: 2, slots: 1 });
    for (const player of s.players) await rawIn(s, player);
    await startSweeps();
    vi.setSystemTime(Date.UTC(2030, 0, 8, 2));
    await tick();
    const first = (await offers()).find((r) => r.outcome === null);
    const chosen = first?.user_id ?? "";
    const id = `offer:${s.sessionId}:${chosen}`;
    await inside((storage) =>
      storage.sql.exec(
        "UPDATE profiles SET reminders = 'essentials' WHERE discord_id = ?",
        chosen,
      ),
    );
    expect(await inside((storage) => offerNoticeReady(storage, id))).toBe(
      "drop",
    );
    await evictDurableObject(workshop());
    await tick();
    await evictDurableObject(workshop());
    await tick();
    const open = (await offers()).filter((r) => r.outcome === null);
    expect(open.map((r) => r.user_id)).toEqual(
      s.players.filter((p) => p !== chosen),
    );
    expect((await offers()).filter((r) => r.user_id === chosen)).toHaveLength(
      1,
    );
  });

  it("someone on Changes only still gets the offer when they answer In", async () => {
    const s = await setup({ players: 1, slots: 1 });
    const player = s.players[0] ?? "";
    await inside((storage) =>
      storage.sql.exec(
        "UPDATE profiles SET reminders = 'essentials' WHERE discord_id = ?",
        player,
      ),
    );
    await say(s, player, "in");
    const [row] = await offers();
    expect(row).toMatchObject({ user_id: player, outcome: null });
    expect(
      await inside((storage) =>
        offerFor(storage.sql, guildId, s.sessionId, player),
      ),
    ).toBeDefined();
  });

  it.each([
    ["Teams", { team: { on: false, at: 0, by: "test" } }],
    ["Sharpening", { sharpening: { on: false, at: 0, by: "test" } }],
  ])("sends no offer and plans no wake while %s is off", async (_, modules) => {
    const s = await setup({ players: 2, slots: 1 });
    for (const player of s.players) await rawIn(s, player);
    await startSweeps();
    await inside((storage) => storage.kv.put("modules", modules));
    vi.setSystemTime(Date.UTC(2030, 0, 8, 2));
    await tick();
    await tick();
    expect(await offers()).toEqual([]);
    expect(await offerNotices()).toEqual([]);
    expect(
      await inside((storage) => offerWakes(storage, Date.now(), true)),
    ).toEqual([]);
    expect((await say(s, s.players[0] ?? "", "in")).offer).toBeNull();
  });

  it("is made during quiet hours", async () => {
    const s = await setup({ players: 1 });
    await rawIn(s, s.players[0] ?? "");
    await startSweeps();
    await inside((storage) => storage.kv.put(OFFER_SWEEP_KEY, Date.now()));
    vi.setSystemTime(Date.UTC(2030, 0, 8, 7)); // 23:00 PST
    await tick();
    expect(await offers()).toHaveLength(1);
  });

  it("delivers an offer DM once, from the delivery time", async () => {
    const s = await setup({ players: 1 });
    const player = s.players[0] ?? "";
    await rawIn(s, player);
    await startSweeps();
    vi.setSystemTime(Date.UTC(2030, 0, 8, 2));
    await tick();
    const sent: string[] = [];
    outbound.mockImplementation(async (url, init) => {
      if (sentText(init?.body).includes("Sharpen before the game?"))
        sent.push(String(url));
      return Response.json({ id: nextId() });
    });
    vi.setSystemTime(Date.UTC(2030, 0, 8, 2, 5));
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect(sent).toHaveLength(1);
    expect((await offers())[0]).toMatchObject({
      shown_at: seconds(),
      expires_at: seconds() + 12 * 3600,
      outcome: null,
    });
    expect(await offerNotices()).toEqual([]);
  });
});

describe("a season that has not started", () => {
  const league = (s: Setup, started: number | null) =>
    inside((storage) => {
      storage.sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl', '1', '7', 0, ?)",
        started,
      );
      storage.sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '7', source = 'league' WHERE id = ?",
        s.gameId,
      );
    });
  const setStarted = (started: number | null) =>
    inside((storage) =>
      storage.sql.exec("UPDATE league_seasons SET started_at = ?", started),
    );

  it("sweeps no offer for a game until its season starts", async () => {
    const s = await setup({ players: 1 });
    await rawIn(s, s.players[0] ?? "");
    await league(s, null);
    await startSweeps();
    vi.setSystemTime(Date.UTC(2030, 0, 8, 2));
    await tick();
    await tick();
    expect(await offers()).toEqual([]);
    expect(await offerNotices()).toEqual([]);
    await setStarted(1);
    await tick();
    expect(await offers()).toHaveLength(1);
    expect(await offerNotices()).toHaveLength(1);
  });

  it("drops a queued offer DM, alone or in the game-day DM, while the season is not started", async () => {
    const s = await setup({ players: 1 });
    const player = s.players[0] ?? "";
    await rawIn(s, player);
    await league(s, 1);
    await startSweeps();
    vi.setSystemTime(Date.UTC(2030, 0, 8, 2));
    await tick();
    const id = `offer:${s.sessionId}:${player}`;
    expect(await inside((storage) => offerNoticeReady(storage, id))).toBe(
      "send",
    );
    await setStarted(null);
    expect(await inside((storage) => offerNoticeReady(storage, id))).toBe(
      "drop",
    );
    expect(
      await inside((storage) =>
        gameDayWithOffer(
          storage,
          `game:${s.gameId}:gameday:1:${player}`,
          JSON.stringify({ components: [] }),
        ),
      ),
    ).toBeUndefined();
  });
});

describe("redeploy", () => {
  it("reconciles offers left by a version without them before any sweep", async () => {
    const s = await setup({ players: 2 });
    const [reserved = "", stale = ""] = s.players;
    await say(s, reserved, "in");
    await say(s, stale, "in");
    // The previous version booked without closing the offer.
    await inside((storage) => {
      storage.sql.exec(
        "INSERT INTO reservations (session_id, slot, user_id, hollow_id) VALUES (?, 2, ?, 'radius-1_2')",
        s.sessionId,
        reserved,
      );
      storage.sql.exec(
        "UPDATE sharpen_offers SET expires_at = ? WHERE user_id = ?",
        seconds() - 1,
        stale,
      );
      storage.sql.exec(
        "UPDATE profiles SET reminders = 'essentials' WHERE discord_id = ?",
        stale,
      );
    });
    await tick();
    const rows = await offers();
    expect(rows.find((r) => r.user_id === reserved)?.outcome).toBe("reserved");
    expect(rows.find((r) => r.user_id === stale)?.outcome).toBe("expired");
  });
});

describe("offer settings", () => {
  it("validates ranges and keeps stored values when absent", () => {
    const previous = DEFAULT_SETTINGS;
    expect(
      validateSettings(
        { ...DEFAULT_SETTINGS, sharpening: { offerExtra: 2 } },
        guildId,
        new Map(),
        previous,
      ).sharpening,
    ).toEqual({
      offerHoldDays: 14,
      offerExtra: 2,
      offerSweepHours: 24,
      panelChannelId: "",
    });
    expect(() =>
      validateSettings(
        { ...DEFAULT_SETTINGS, sharpening: { offerExtra: 4 } },
        guildId,
        new Map(),
        previous,
      ),
    ).toThrow("Offers beyond free slots: choose 0–3.");
    expect(() =>
      validateSettings(
        { ...DEFAULT_SETTINGS, sharpening: { offerSweepHours: 5 } },
        guildId,
        new Map(),
        previous,
      ),
    ).toThrow("Send offers: choose 6–72.");
  });
});

describe("review fixes", () => {
  it("with offers off: no offer, no wake, no tick work", async () => {
    expect(OFFERS_LIVE).toBe(true);
    const s = await setup();
    const result = await inside((storage) =>
      answerWithOffer(
        storage,
        as(s.people[s.players[0] ?? ""] ?? ""),
        seconds(),
        {
          gameId: s.gameId,
          status: "in",
        },
        false,
      ),
    );
    expect(result.changed).toBe(true);
    expect(result.offer).toBeNull();
    await inside((storage) => offerTick(storage, Date.now(), false));
    expect(await offers()).toEqual([]);
    expect(await offerNotices()).toEqual([]);
    expect(
      await inside((storage) => offerWakes(storage, Date.now(), false)),
    ).toEqual([]);
  });

  it("an error in the offer step keeps the In answer and logs it", async () => {
    expectLogs("offer_step_failed");
    const s = await setup({ players: 2 });
    // A bad stored value breaks the offer step's read of the team, not the answer.
    await inside((storage) =>
      storage.sql.exec(
        "UPDATE profiles SET roles = 'not json' WHERE discord_id = ?",
        s.players[1],
      ),
    );
    const result = await say(s, s.players[0] ?? "", "in");
    expect(result.changed).toBe(true);
    expect(result.offer).toBeNull();
    expect(await offers()).toEqual([]);
    const saved = await inside((storage) =>
      storage.sql
        .exec<{ status: string }>(
          "SELECT status FROM availability WHERE game_id = ?",
          s.gameId,
        )
        .toArray(),
    );
    expect(saved).toEqual([{ status: "in" }]);
  });

  it("a withdrawal in the same second as the last sweep still starts the next sweep", async () => {
    const s = await setup({ players: 1 });
    vi.setSystemTime(START + 200);
    await startSweeps();
    vi.setSystemTime(START + 500);
    await inside((storage) => {
      const game = storage.sql
        .exec<{ team_id: string }>(
          "SELECT team_id FROM games WHERE id = ?",
          s.gameId,
        )
        .one();
      storage.sql.exec(
        "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at, outcome, decided_at) VALUES (?, ?, ?, ?, 1, 'dm', 1, ?, 'withdrawn', ?)",
        s.sessionId,
        s.players[0],
        game.team_id,
        s.gameId,
        seconds() + 3600,
        seconds(),
      );
    });
    expect(
      await inside((storage) => offerWakes(storage, Date.now(), true)),
    ).toContain(Date.now());
  });

  it("editing a session so it ends after the game withdraws the game's offers", async () => {
    const s = await setup({ gameTime: "18:30" });
    await say(s, s.players[0] ?? "", "in");
    expect((await offers())[0]?.outcome).toBeNull();
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "session-edit",
      sessionId: s.sessionId,
      description: "Game night",
      date: "2030-01-08",
      time: "18:00",
      slots: 20,
    });
    expect((await offers())[0]?.outcome).toBe("withdrawn");
  });

  it("a re-offer after a withdrawal has its own message nonce generation", async () => {
    const s = await setup({ players: 1 });
    const id = `offer:${s.sessionId}:${s.players[0]}`;
    const generation = () => inside((storage) => offerGeneration(storage, id));
    expect(await generation()).toBe(0);
    await say(s, s.players[0] ?? "", "in");
    const first = await generation();
    expect(first).toBe(seconds());
    await say(s, s.players[0] ?? "", "out");
    vi.setSystemTime(Date.now() + 60_000);
    await say(s, s.players[0] ?? "", "in");
    expect(await generation()).toBeGreaterThan(first);
  });

  it("at the In answer the share follows the registered members, not those who have not answered", async () => {
    const s = await setup({ players: 3, slots: 3 });
    const [recent = ""] = s.players;
    // Sharpened 20 days ago: outside the hold, but behind the two who never sharpened.
    await inside((storage) =>
      storage.sql.exec(
        "INSERT INTO events (kind, session_id, user_id, hollow_id, created_at) VALUES ('completed', 'old', ?, 'radius-1_2', ?)",
        recent,
        Date.now() - 20 * 86400_000,
      ),
    );
    expect((await say(s, recent, "in")).offer).toBeNull();
    expect(await offers()).toEqual([]);
  });
});

describe("offer messages", () => {
  const CHANNEL = "300000000000000001";
  const DM_MESSAGE = "300000000000000002";
  const offerCard = (s: Setup) => ({
    id: DM_MESSAGE,
    flags: (1 << 15) | 64,
    components: [
      {
        type: 17,
        components: [
          {
            type: 1,
            components: [
              {
                type: 2,
                custom_id: `tm:dm:${guildId}:${s.sessionId}:no-thanks`,
              },
            ],
          },
        ],
      },
    ],
  });
  const dmPress = (
    s: Setup,
    user: string,
    last: string,
    type = 3,
    extra: Record<string, unknown> = {},
  ) => {
    const {
      guild_id: _g,
      member: _m,
      ...rest
    } = interaction({
      type: type as never,
      channel_id: CHANNEL,
      message: offerCard(s),
      data: {
        custom_id: `tm:dm:${guildId}:${s.sessionId}:${last}`,
        ...extra,
      },
    } as never);
    return { ...rest, user: { id: user, username: "Skater" } } as never;
  };
  const hollowSubmit = {
    components: [
      {
        type: 18,
        component: { type: 3, custom_id: "hollow", values: ["radius-1_2"] },
      },
    ],
  };
  /** What a direct message asks Discord: who the member is, and which channels they can see. */
  const member = (sees = true) =>
    outbound.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, permissions: String(sees ? 1n << 10n : 0n) },
        ]);
      if (url.endsWith("/channels"))
        return Response.json([{ id: channelId, permission_overwrites: [] }]);
      return Response.json({ roles: ["R1"] });
    });
  const dmOffer = async (s: Setup, player: string) => {
    await say(s, player, "in");
    await inside((storage) =>
      storage.sql.exec(
        "UPDATE sharpen_offers SET via = 'dm' WHERE user_id = ?",
        player,
      ),
    );
  };
  const json = (value: unknown) => JSON.stringify(value);

  it.each([
    ["Other sessions", () => `sharpen:dm:${guildId}:-:sessions`, [4, 7]],
    ["Sharpening history", () => `sharpen:dm:${guildId}:0:history`, [4, 7]],
    // Next carries a picture, so it is deferred and follows as a queued reply.
    ["Next", () => myGamesId({ dm: true, guildId }), [6]],
  ])("%s under a direct message answers there", async (_, id, types) => {
    const s = await setup();
    member();
    const press = dmPress(s, s.players[0] ?? "", "no-thanks") as unknown as {
      data: { custom_id: string };
    };
    press.data.custom_id = id();
    const answer = (await workshop().handleDm(press as never)) as unknown as {
      type: number;
    };
    expect(types).toContain(answer.type);
    const queued = await inside(({ sql }) =>
      sql.exec("SELECT response FROM replies").toArray(),
    );
    expect(queued).toHaveLength(answer.type === 6 ? 1 : 0);
    const said = json([answer, queued]);
    expect(said).not.toContain("server channel");
    expect(said).not.toContain("no longer available");
    expect(said).not.toContain("Couldn’t");
    expect((await ledger()).reservations).toEqual([]);
  });

  it("Next opened again still shows the offer that is waiting", async () => {
    const s = await setup();
    member();
    await dmOffer(s, s.players[0] ?? "");
    const press = dmPress(s, s.players[0] ?? "", "no-thanks") as unknown as {
      data: { custom_id: string };
    };
    press.data.custom_id = myGamesId({ dm: true, guildId });
    await workshop().handleDm(press as never);
    const queued = await inside(({ sql }) =>
      sql.exec("SELECT response FROM replies").toArray(),
    );
    expect(json(queued)).toContain("Sharpen before the game?");
  });

  it("Reserve slot reserves only after the modal, closes the offer as reserved and swaps the offer for the reservation", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    await dmOffer(s, player);
    member();
    const modal = (await workshop().handleDm(
      dmPress(s, player, "reserve"),
    )) as unknown as { type: number };
    expect(modal.type).toBe(9);
    expect((await ledger()).reservations).toEqual([]);
    const done = (await workshop().handleDm(
      dmPress(s, player, "reserve-submit", 5, hollowSubmit),
    )) as unknown as { type: number };
    expect(done.type).toBe(7);
    expect(json(done)).toContain(", slot ");
    expect(json(done)).not.toContain("no-thanks");
    expect(await ledger()).toMatchObject({ reservations: [player], usage: 0 });
    expect((await offers())[0]?.outcome).toBe("reserved");
    // Edited in place: nothing left for the background edit.
    expect(
      await inside((storage) =>
        storage.sql
          .exec("SELECT 1 FROM offer_messages WHERE edited_at IS NULL")
          .toArray(),
      ),
    ).toEqual([]);
  });

  it.each(["reserve", "reserve-submit"])(
    "%s in a direct message books nothing for a member who cannot see the session's channel",
    async (action) => {
      const s = await setup();
      const player = s.players[0] ?? "";
      await dmOffer(s, player);
      member(false);
      const answer = await workshop().handleDm(
        dmPress(s, player, action, 5, hollowSubmit),
      );
      expect(json(answer)).toContain("no longer available");
      expect((await ledger()).reservations).toEqual([]);
    },
  );

  it("a duplicate reserve-submit reserves once and replays its answer", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    await dmOffer(s, player);
    member();
    const submit = dmPress(s, player, "reserve-submit", 5, hollowSubmit);
    const first = await workshop().handleDm(submit);
    const second = await workshop().handleDm(submit);
    expect(json(second)).toBe(json(first));
    expect((await ledger()).reservations).toEqual([player]);
  });

  it("two members reserving the last slot at once: one reserves, the other is told", async () => {
    const s = await setup({ players: 2, slots: 1 });
    const [a = "", b = ""] = s.players;
    await dmOffer(s, a);
    await dmOffer(s, b);
    member();
    const results = await Promise.all(
      [a, b].map((p) =>
        workshop().handleDm(dmPress(s, p, "reserve-submit", 5, hollowSubmit)),
      ),
    );
    expect((await ledger()).reservations).toHaveLength(1);
    // The other keeps his message, with the full session where the offer was.
    expect(results.filter((r) => json(r).includes("is full"))).toHaveLength(1);
    expect(json(results)).toContain("Other sessions");
  });

  it("an offer that expires while the modal is open answers Offer ended and reserves nothing", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    await dmOffer(s, player);
    member();
    await workshop().handleDm(dmPress(s, player, "reserve"));
    await inside((storage) =>
      storage.sql.exec("UPDATE sharpen_offers SET outcome = 'expired'"),
    );
    const late = await workshop().handleDm(
      dmPress(s, player, "reserve-submit", 5, hollowSubmit),
    );
    expect(json(late)).toContain("Offer ended");
    expect(json(late)).not.toContain("This button expired");
    expect((await ledger()).reservations).toEqual([]);
  });

  it("a forged id reserves and declines nothing for someone else", async () => {
    const s = await setup({ players: 2 });
    const [a = "", b = ""] = s.players;
    await dmOffer(s, a);
    member();
    const stranger = await workshop().handleDm(
      dmPress(s, b, "reserve-submit", 5, hollowSubmit),
    );
    expect(json(stranger)).toContain("Offer ended");
    const declined = await workshop().handleDm(dmPress(s, b, "no-thanks"));
    expect(json(declined)).toContain("Offer ended");
    expect((await ledger()).reservations).toEqual([]);
    expect((await offers()).find((r) => r.user_id === a)?.outcome).toBeNull();
  });

  it("No thanks declines, keeps the rest of the message and leaves nothing to edit", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    await dmOffer(s, player);
    member();
    const declined = (await workshop().handleDm(
      dmPress(s, player, "no-thanks"),
    )) as unknown as { type: number };
    expect(declined.type).toBe(7);
    expect(json(declined)).toContain("Offer ended");
    // An ended offer is neutral and keeps a way on.
    expect(json(declined)).toContain("Other sessions");
    expect(json(declined)).not.toContain("denied");
    expect((await offers())[0]?.outcome).toBe("declined");
    // A second press on the ended offer is plain words with a control.
    const again = await workshop().handleDm(dmPress(s, player, "no-thanks"));
    expect(json(again)).toContain("Offer ended");
    expect(json(again)).toContain("Other sessions");
  });

  it("a reservation made elsewhere edits the delivered DM, also after a restart", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    await dmOffer(s, player);
    await inside((storage) =>
      storage.sql.exec(
        "INSERT INTO offer_messages (session_id, user_id, channel_id, message_id) VALUES (?, ?, ?, ?)",
        s.sessionId,
        player,
        CHANNEL,
        DM_MESSAGE,
      ),
    );
    await book(s, player);
    expect((await offers())[0]?.outcome).toBe("reserved");
    await evictDurableObject(workshop());
    const patches: string[] = [];
    outbound.mockImplementation(async (_url, init) => {
      if (init?.method === "PATCH") {
        patches.push(sentText(init.body));
        return Response.json({});
      }
      return Response.json({ components: offerCard(s).components });
    });
    await runInDurableObject(workshop(), (_, state) =>
      editEndedOffers({ storage: state.storage }),
    );
    expect(patches).toHaveLength(1);
    expect(patches[0]).toContain(", slot ");
    expect(patches[0]).not.toContain("no-thanks");
    await runInDurableObject(workshop(), (_, state) =>
      editEndedOffers({ storage: state.storage }),
    );
    expect(patches).toHaveLength(1);
  });

  it("editing ended offers waits out a Discord hold and a rate limit costs no attempt", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    await dmOffer(s, player);
    await inside((storage) =>
      storage.sql.exec(
        "INSERT INTO offer_messages (session_id, user_id, channel_id, message_id) VALUES (?, ?, ?, ?)",
        s.sessionId,
        player,
        CHANNEL,
        DM_MESSAGE,
      ),
    );
    await book(s, player);
    const calls: string[] = [];
    outbound.mockImplementation(async (url) => {
      calls.push(String(url));
      return Response.json({ retry_after: 1 }, { status: 429 });
    });
    const edit = () =>
      runInDurableObject(workshop(), (_, state) =>
        editEndedOffers({ storage: state.storage }),
      );
    await inside((storage) =>
      storage.kv.put("discord-hold", Date.now() + 60_000),
    );
    await edit();
    expect(calls).toEqual([]);
    await inside((storage) => storage.kv.delete("discord-hold"));
    for (let n = 0; n < 6; n++) await edit();
    expect(calls.length).toBeGreaterThan(0);
    const row = await inside((storage) =>
      storage.sql
        .exec<{ attempts: number; edited_at: number | null }>(
          "SELECT attempts, edited_at FROM offer_messages",
        )
        .toArray(),
    );
    expect(row).toEqual([{ attempts: 0, edited_at: null }]);
  });

  it("an offer DM made on a DST night is ready, and records where it was delivered", async () => {
    vi.setSystemTime(Date.UTC(2030, 2, 10, 6, 46));
    const s = await setup({
      date: "2030-03-10",
      time: "09:00",
      gameTime: "11:00",
    });
    const player = s.players[0] ?? "";
    await say(s, player, "in");
    vi.setSystemTime(Date.UTC(2030, 2, 10, 7, 0));
    await tick();
    const id = `offer:${s.sessionId}:${player}`;
    expect(await inside((storage) => offerNoticeReady(storage, id))).toBe(
      "send",
    );
    await inside((storage) =>
      offerDelivered(storage, id, Date.now(), {
        id: DM_MESSAGE,
        channel_id: CHANNEL,
      }),
    );
    expect(
      await inside((storage) =>
        storage.sql.exec("SELECT message_id FROM offer_messages").toArray(),
      ),
    ).toEqual([{ message_id: DM_MESSAGE }]);
  });

  const serverPress = (
    user: string,
    customId: string,
    type = 3,
    extra: Record<string, unknown> = {},
    message?: unknown,
  ) =>
    interaction({
      type: type as never,
      member: {
        user: { id: user, username: "Skater" },
        roles: ["R1"],
        permissions: "0",
      },
      ...(message ? { message } : {}),
      data: { custom_id: customId, ...extra },
    } as never);

  it("the In confirmation carries the offer as its second container; No thanks leaves the first untouched", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    const confirmation = json(
      await workshop().handle(serverPress(player, `tm:game:${s.gameId}:in`)),
    );
    expect(confirmation).toContain("Sharpen before the game?");
    expect(confirmation).toContain(`sharpen:reserve:${s.sessionId}`);
    expect(confirmation).toContain(`tm:offer:${s.sessionId}:no-thanks`);
    expect((await ledger()).reservations).toEqual([]);
    const card = {
      id: "400000000000000001",
      flags: (1 << 15) | 64,
      components: [
        {
          type: 17,
          components: [
            { type: 10, content: "## In" },
            {
              type: 1,
              components: [
                { type: 2, style: 2, label: "Open", custom_id: "other:thing" },
              ],
            },
          ],
        },
        {
          type: 17,
          components: [
            {
              type: 1,
              components: [
                { type: 2, custom_id: `tm:offer:${s.sessionId}:no-thanks` },
              ],
            },
          ],
        },
      ],
    };
    const declined = json(
      await workshop().handle(
        serverPress(player, `tm:offer:${s.sessionId}:no-thanks`, 3, {}, card),
      ),
    );
    expect(declined).toContain("## In");
    expect(declined).not.toContain("no-thanks");
    // A message update never carries the ephemeral flag (64).
    expect(declined).toContain('"flags":32768');
    const ended = json(
      await workshop().handle(
        serverPress(player, `tm:offer:${s.sessionId}:no-thanks`, 3, {}, card),
      ),
    );
    expect(ended).toContain("Offer ended");
    expect(ended).toContain("sharpen:reserve:");
  });

  it("Reserve slot from the confirmation swaps only the offer for the reservation", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    await say(s, player, "in");
    const card = {
      id: "400000000000000001",
      flags: (1 << 15) | 64,
      components: [
        {
          type: 17,
          components: [
            { type: 10, content: "## In" },
            {
              type: 1,
              components: [
                { type: 2, style: 2, label: "Open", custom_id: "other:thing" },
              ],
            },
          ],
        },
        {
          type: 17,
          components: [
            {
              type: 1,
              components: [
                { type: 2, custom_id: `tm:offer:${s.sessionId}:no-thanks` },
              ],
            },
          ],
        },
      ],
    };
    const submit = serverPress(
      player,
      `sharpen:book:${s.sessionId}`,
      5,
      hollowSubmit,
      card,
    );
    await registerPlayer(player);
    await workshop().handle(submit);
    expect((await offers())[0]?.outcome).toBe("reserved");
    const patched = await inside(
      (storage) =>
        storage.sql
          .exec<{ response: string }>(
            "SELECT response FROM replies WHERE id = ?",
            submit.id,
          )
          .toArray()[0]?.response,
    );
    expect(patched).toContain("## In");
    expect(patched).toContain(", slot ");
    expect(patched).not.toContain("no-thanks");
  });

  const extra = (offerExtra: number) =>
    inside((storage) => {
      const stored = storage.kv.get<Record<string, unknown>>("settings") ?? {};
      storage.kv.put("settings", {
        ...stored,
        sharpening: { ...DEFAULT_SETTINGS.sharpening, offerExtra },
      });
    });
  it("a DM reservation carries Cancel reservation and cancelling frees the slot", async () => {
    const s = await setup({ players: 1, slots: 1 });
    const [a = ""] = s.players;
    await dmOffer(s, a);
    member();
    const done = await workshop().handleDm(
      dmPress(s, a, "reserve-submit", 5, hollowSubmit),
    );
    expect(json(done)).toContain(`:${s.sessionId}:cancel`);
    expect((await ledger()).reservations).toEqual([a]);
    const shown = (done as unknown as { data: object }).data;
    const back = await workshop().handleDm({
      ...(dmPress(s, a, "cancel") as object),
      message: shown,
    } as never);
    expect((back as unknown as { type: number }).type).toBe(7);
    expect(json(back)).toContain("slot is cancelled");
    expect((await ledger()).reservations).toEqual([]);
  });

  it("a full session at submit ends the DM offer as expired and swaps it for Session full", async () => {
    const s = await setup({ players: 2, slots: 1 });
    const [a = "", b = ""] = s.players;
    await extra(1);
    await dmOffer(s, a);
    await dmOffer(s, b);
    member();
    await workshop().handleDm(dmPress(s, a, "reserve-submit", 5, hollowSubmit));
    expect((await ledger()).reservations).toEqual([a]);
    expect((await offers()).find((r) => r.user_id === b)?.outcome).toBeNull();
    const late = await workshop().handleDm(
      dmPress(s, b, "reserve-submit", 5, hollowSubmit),
    );
    expect((late as unknown as { type: number }).type).toBe(7);
    expect(json(late)).toContain("sharpening is full");
    expect(json(late)).not.toContain("no-thanks");
    expect((await offers()).find((r) => r.user_id === b)?.outcome).toBe(
      "expired",
    );
    expect((await ledger()).reservations).toEqual([a]);
  });

  it("a full session at submit ends the server offer as expired", async () => {
    const s = await setup({ players: 2, slots: 1 });
    const [a = "", b = ""] = s.players;
    await extra(1);
    await say(s, a, "in");
    await say(s, b, "in");
    await book(s, a);
    expect((await offers()).find((r) => r.user_id === b)?.outcome).toBeNull();
    const card = {
      id: "400000000000000001",
      flags: (1 << 15) | 64,
      components: [
        {
          type: 17,
          components: [
            { type: 10, content: "## In" },
            {
              type: 1,
              components: [
                { type: 2, style: 2, label: "Open", custom_id: "other:thing" },
              ],
            },
          ],
        },
        {
          type: 17,
          components: [
            {
              type: 1,
              components: [
                { type: 2, custom_id: `tm:offer:${s.sessionId}:no-thanks` },
              ],
            },
          ],
        },
      ],
    };
    const submit = serverPress(
      b,
      `sharpen:book:${s.sessionId}`,
      5,
      hollowSubmit,
      card,
    );
    await registerPlayer(b);
    await workshop().handle(submit);
    expect((await offers()).find((r) => r.user_id === b)?.outcome).toBe(
      "expired",
    );
    const patched = await inside(
      (storage) =>
        storage.sql
          .exec<{ response: string }>(
            "SELECT response FROM replies WHERE id = ?",
            submit.id,
          )
          .toArray()[0]?.response,
    );
    expect(patched).toContain("## In");
    expect(patched).not.toContain("no-thanks");
  });

  it("a hollow change confirmed in the DM leaves the original offer DM to be edited", async () => {
    const s = await setup();
    const player = s.players[0] ?? "";
    await dmOffer(s, player);
    member();
    await inside((storage) =>
      storage.sql.exec(
        "UPDATE profiles SET current_hollow = 'radius-1_4' WHERE discord_id = ?",
        player,
      ),
    );
    const asked = await workshop().handleDm(
      dmPress(s, player, "reserve-submit", 5, hollowSubmit),
    );
    expect(asked).toMatchObject({ type: 5 });
    expect(
      json(
        await inside((storage) =>
          storage.sql.exec("SELECT response FROM replies").toArray(),
        ),
      ),
    ).toContain("10 passes per blade");
    const pending = await inside(
      (storage) =>
        storage.sql
          .exec<{ id: string }>("SELECT id FROM pending_bookings")
          .toArray()[0]?.id,
    );
    const confirmation = {
      id: "300000000000000009",
      flags: (1 << 15) | 64,
      components: [
        { type: 17, components: [{ type: 10, content: "Confirm" }] },
      ],
    };
    const {
      guild_id: _g,
      member: _m,
      ...rest
    } = interaction({
      type: 3 as never,
      channel_id: CHANNEL,
      message: confirmation,
      data: { custom_id: `tm:dm:${guildId}:${pending}:reserve-confirm` },
    } as never);
    const done = await workshop().handleDm({
      ...rest,
      user: { id: player, username: "Skater" },
    } as never);
    expect(json(done)).toContain("slot 3 of");
    expect(json(done)).toMatch(/6:00.PM/);
    expect(json(done)).toContain("back after the last pair");
    expect((await offers())[0]?.outcome).toBe("reserved");
    expect(
      await inside((storage) =>
        storage.sql
          .exec<{ message_id: string; edited_at: number | null }>(
            "SELECT message_id, edited_at FROM offer_messages",
          )
          .toArray(),
      ),
    ).toEqual([{ message_id: DM_MESSAGE, edited_at: null }]);
  });

  it.each([
    { dm: true, change: true },
    { dm: true, change: false },
    { dm: false, change: true },
    { dm: false, change: false },
  ])(
    "edits an overnight offer with the arrival for slot 2 (DM $dm, hollow change $change)",
    async ({ dm, change }) => {
      const s = await setup({
        players: 2,
        slots: 2,
        time: "23:58",
        gameDate: "2030-01-09",
        gameTime: "00:45",
      });
      const [first = "", player = ""] = s.players;
      if (dm) {
        await dmOffer(s, player);
        await inside((storage) =>
          storage.sql.exec(
            "INSERT INTO offer_messages (session_id, user_id, channel_id, message_id) VALUES (?, ?, ?, ?)",
            s.sessionId,
            player,
            CHANNEL,
            DM_MESSAGE,
          ),
        );
      } else {
        await workshop().handle(serverPress(player, `tm:game:${s.gameId}:in`));
      }
      const original = await inside(({ sql }) =>
        offerFor(sql, dm ? guildId : undefined, s.sessionId, player),
      );
      await book(s, first);
      if (change) await registerPlayer(player, "radius-1_4");
      const input = action(s.sessionId, "book", player);
      await registeredHandle(input);
      if (change)
        await registeredHandle(action(input.id, "confirm-hollow", player));
      expect((await offers())[0]?.outcome).toBe("reserved");

      const patches: string[] = [];
      outbound.mockImplementation(async (_url, init) => {
        if (init?.method === "PATCH") {
          patches.push(sentText(init.body));
          return Response.json({});
        }
        return Response.json(original);
      });
      await runInDurableObject(workshop(), (_, state) =>
        dm
          ? editEndedOffers({ storage: state.storage })
          : editEphemeralOffers({ storage: state.storage }),
      );
      expect(patches).toHaveLength(1);
      const [edit] = patches;
      expect(edit).toContain("slot 2 of");
      expect(edit).toMatch(change ? /11:58.PM/ : /12:03.AM/);
      expect(edit).not.toMatch(change ? /12:03.AM/ : /11:58.PM/);
      if (change) expect(edit).toContain("back after the last pair");
      else expect(edit).not.toContain("Hollow change");
      expect(edit).toContain(
        dm
          ? `tm:dm:${guildId}:${s.sessionId}:cancel`
          : `sharpen:cancel:${s.sessionId}`,
      );
      expect(edit).not.toContain("no-thanks");
    },
  );

  it("the private confirmation is edited through its token at 13 minutes, once, and promptly when the offer ends", async () => {
    const s = await setup({ players: 2 });
    const [a = "", b = ""] = s.players;
    const press = (user: string) => {
      const press = serverPress(user, `tm:game:${s.gameId}:in`);
      return press;
    };
    const first = press(a);
    await workshop().handle(first);
    await workshop().handle(press(b));
    const tokens = () =>
      inside((storage) =>
        storage.sql
          .exec<{ user_id: string; token: string }>(
            "SELECT user_id, token FROM offer_tokens ORDER BY user_id",
          )
          .toArray(),
      );
    expect((await tokens()).map((t) => t.user_id).sort()).toEqual(
      [a, b].sort(),
    );
    const original = [
      {
        type: 17,
        components: [
          { type: 10, content: "## In" },
          {
            type: 1,
            components: [
              { type: 2, style: 2, label: "Open", custom_id: "other:thing" },
            ],
          },
        ],
      },
      {
        type: 17,
        components: [
          {
            type: 1,
            components: [
              { type: 2, custom_id: `tm:offer:${s.sessionId}:no-thanks` },
            ],
          },
        ],
      },
    ];
    const patches: string[] = [];
    outbound.mockImplementation(async (url, init) => {
      if (init?.method === "PATCH") {
        patches.push(`${String(url)} ${sentText(init.body)}`);
        return Response.json({});
      }
      return Response.json({ components: original });
    });
    const edits = () =>
      runInDurableObject(workshop(), (_, state) =>
        editEphemeralOffers({ storage: state.storage }),
      );
    await edits();
    expect(patches).toEqual([]);
    // b reserves elsewhere: a's token stays, b's confirmation is edited at once.
    await book(s, b);
    await edits();
    expect(patches).toHaveLength(1);
    expect(patches[0]).toContain("/messages/@original");
    expect(patches[0]).toContain(", slot ");
    expect(patches[0]).not.toContain("no-thanks");
    vi.setSystemTime(Date.now() + 13 * MINUTE);
    await edits();
    expect(patches).toHaveLength(2);
    expect(patches[1]).not.toContain("no-thanks");
    await edits();
    expect(patches).toHaveLength(2);
    expect((await offers()).find((r) => r.user_id === a)?.outcome).toBeNull();
  });

  it("the team tick edits the private confirmation too", async () => {
    const s = await setup({ players: 2 });
    const [a = "", b = ""] = s.players;
    await workshop().handle(serverPress(a, `tm:game:${s.gameId}:in`));
    await workshop().handle(serverPress(b, `tm:game:${s.gameId}:in`));
    const patches: string[] = [];
    outbound.mockImplementation(async (url, init) => {
      if (init?.method === "PATCH") {
        patches.push(String(url));
        return Response.json({});
      }
      return Response.json({
        components: [
          {
            type: 17,
            components: [
              {
                type: 1,
                components: [
                  { type: 2, custom_id: `tm:offer:${s.sessionId}:no-thanks` },
                ],
              },
            ],
          },
        ],
      });
    });
    await book(s, b);
    await runInDurableObject(workshop(), (_, state) =>
      teamModule.tick({ storage: state.storage } as never),
    );
    expect(patches.some((url) => url.includes("/messages/@original"))).toBe(
      true,
    );
  });

  it("a repeated In shows the offer that is still outstanding", async () => {
    const s = await setup({ players: 1 });
    const [a = ""] = s.players;
    const press = () => serverPress(a, `tm:game:${s.gameId}:in`);
    expect(json(await workshop().handle(press()))).toContain("no-thanks");
    expect(json(await workshop().handle(press()))).toContain("no-thanks");
    expect((await offers())[0]?.outcome).toBeNull();
  });

  it("a standalone offer DM names the game it is for above the offer", async () => {
    const s = await setup({ players: 1 });
    const player = s.players[0] ?? "";
    await rawIn(s, player);
    await startSweeps();
    vi.setSystemTime(Date.UTC(2030, 0, 8, 2));
    await tick();
    const bodies: string[] = [];
    outbound.mockImplementation(async (_url, init) => {
      if (sentText(init?.body).includes("Sharpen before the game?"))
        bodies.push(sentText(init?.body));
      return Response.json({ id: nextId() });
    });
    vi.setSystemTime(Date.UTC(2030, 0, 8, 2, 5));
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect(bodies).toHaveLength(1);
    const game = await inside(
      (storage) =>
        storage.sql
          .exec<{ starts_at: number }>("SELECT starts_at FROM games")
          .one().starts_at,
    );
    const body = JSON.parse(bodies[0] ?? "{}") as {
      components: { type: number }[];
    };
    expect(body.components.map((c) => c.type)).toEqual([10, 14, 10, 1]);
    expect(JSON.stringify(body.components[0])).toContain(
      `, ${new Date(game * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ })}`.slice(
        2,
        6,
      ),
    );
    expect(JSON.stringify(body.components[2])).toContain(
      "Sharpen before the game?",
    );
  });

  it("an offer due with the game-day DM rides in it as its second container", async () => {
    const s = await setup({ players: 1 });
    const player = s.players[0] ?? "";
    await dmOffer(s, player);
    const dayId = `game:${s.gameId}:gameday:${await inside(
      (storage) =>
        storage.sql
          .exec<{ starts_at: number }>("SELECT starts_at FROM games")
          .one().starts_at,
    )}:${player}`;
    await inside((storage) => {
      enqueueNotice(storage, {
        id: dayId,
        userId: player,
        ring: "dm.night",
        startsAt: null,
        module: "team",
        at: Date.now(),
        message: { components: [] } as never,
      });
      enqueueNotice(storage, {
        id: `offer:${s.sessionId}:${player}`,
        userId: player,
        ring: "dm.night",
        startsAt: null,
        module: "team",
        replace: true,
        at: Date.now(),
        message: offerFor(storage.sql, guildId, s.sessionId, player) as never,
      });
    });
    const bodies: string[] = [];
    outbound.mockImplementation(async (_url, init) => {
      if (sentText(init?.body).includes("components"))
        bodies.push(sentText(init?.body));
      return Response.json({ id: nextId(), channel_id: CHANNEL });
    });
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect(bodies).toHaveLength(1);
    const body = JSON.parse(bodies[0] ?? "{}") as {
      components: unknown[];
    };
    expect(JSON.stringify(body.components[1])).toContain("dressed by");
    expect(JSON.stringify(body.components.at(-2))).toContain(
      "Sharpen before the game?",
    );
    expect(await offerNotices()).toEqual([]);
    expect(
      await inside((storage) =>
        storage.sql
          .exec("SELECT 1 FROM offer_messages WHERE user_id = ?", player)
          .toArray(),
      ),
    ).toHaveLength(1);
    expect((await offers())[0]?.outcome).toBeNull();
    const edited = await inside((storage) => {
      storage.sql.exec(
        "UPDATE games SET locker_room='LR7', locker_by='league' WHERE id=?",
        s.gameId,
      );
      queueGameDayEdits(storage.sql, s.gameId);
      const editId = `game:${s.gameId}:gdedit:${player}`;
      expect(noticeReady({ storage }, editId)).toBe("send");
      return storage.sql
        .exec<{ message: string }>(
          "SELECT message FROM notices WHERE id=?",
          editId,
        )
        .one().message;
    });
    expect(edited).toContain("dressed by 7:50 PM, room 7");
    expect(edited).toContain("Sharpen before the game?");
    expect(edited).toContain(`tm:dm:${guildId}:${s.sessionId}:reserve`);
  });
});

describe("module switches", () => {
  const sharpening = (on: boolean) =>
    inside((storage) => setModule(storage, "sharpening", on, "test", 0));

  it("writes no offer for a fresh In answer while only Sharpening is off", async () => {
    const s = await setup();
    await sharpening(false);
    const result = await say(s, s.players[0] ?? "", "in");
    expect(result.changed).toBe(true);
    expect(result.offer).toBeNull();
    expect(await offers()).toEqual([]);
  });

  /** One offer DM queued at the sweep, and the DMs that went out. */
  async function queued() {
    const s = await setup({ players: 1 });
    const player = s.players[0] ?? "";
    await rawIn(s, player);
    await startSweeps();
    vi.setSystemTime(Date.UTC(2030, 0, 8, 2));
    await tick();
    expect(await offerNotices()).toHaveLength(1);
    const sent: string[] = [];
    outbound.mockImplementation(async (url, init) => {
      if (sentText(init?.body).includes("Sharpen before the game?"))
        sent.push(String(url));
      return Response.json({ id: nextId() });
    });
    return { s, sent };
  }

  it("holds a queued offer DM while Sharpening is off and sends it once on turn-on", async () => {
    const { sent } = await queued();
    await sharpening(false);
    vi.setSystemTime(Date.UTC(2030, 0, 8, 2, 5));
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect(sent).toEqual([]);
    expect(await offerNotices()).toHaveLength(1);
    expect((await offers())[0]?.outcome).toBeNull();
    await sharpening(true);
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect(sent).toHaveLength(1);
    expect(await offerNotices()).toEqual([]);
  });

  it("never sends a held offer DM once its session has passed", async () => {
    const { sent } = await queued();
    await sharpening(false);
    // The session starts at 02:00 UTC on Jan 9; turned on after it.
    vi.setSystemTime(Date.UTC(2030, 0, 9, 3));
    await runDurableObjectAlarm(workshop());
    await sharpening(true);
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect(sent).toEqual([]);
    expect(await offerNotices()).toEqual([]);
    expect((await offers())[0]?.outcome).toBe("expired");
  });
});
