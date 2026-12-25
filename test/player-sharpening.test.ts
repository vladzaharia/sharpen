import { runInDurableObject } from "cloudflare:test";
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
import {
  NO_RESERVATION,
  REQUEST_HOLLOW_AVAILABLE,
  REQUEST_HOLLOW_INVALID,
  REQUEST_OUT_OF_DATE,
  SHARPENING_OFF,
} from "../src/copy";
import { OFFER_SWEEP_KEY } from "../src/core/offers";
import { profileMessage } from "../src/discord-profiles";
import type {
  PlayerHome,
  PlayerSchedule,
  PlayerSharpening,
  SharpeningSession,
} from "../src/player/views";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import {
  action,
  admin,
  channelId,
  creation,
  failure,
  guildId,
  interaction,
  nextId,
  registerPlayer,
  reservations,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => {
  vi.useRealTimers();
});

const START = Date.UTC(2030, 0, 7, 20);
const inServer = <T>(run: (sql: SqlStorage, state: DurableObjectState) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, state),
  );

/** The channels the Discord API says this member can see: every channel except the hidden ones. */
const channelsSeen = (hidden: string[] = []) =>
  outbound.mockImplementation(async (url) =>
    Response.json(
      String(url).endsWith("/roles")
        ? [{ id: guildId, permissions: "1024" }]
        : [channelId, ...hidden].map((id) => ({
            id,
            permission_overwrites: hidden.includes(id)
              ? [{ id: guildId, type: 0, allow: "0", deny: "1024" }]
              : [],
          })),
    ),
  );

beforeEach(async () => {
  channelsSeen();
  vi.setSystemTime(START);
  await workshop().bootstrap(guildId);
  await inServer((_, state) => {
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
});

const actorOf = (id: string): Actor => ({
  ...admin,
  id,
  name: `Skater ${id.slice(-3)}`,
  permissions: "0",
});
const player = async () => {
  const id = nextId();
  await registerPlayer(id);
  return actorOf(id);
};
const act = (who: Actor, body: Record<string, unknown>, requestId?: string) =>
  workshop().playerAction(who, {
    requestId: requestId ?? crypto.randomUUID(),
    ...body,
  });
const refusal = async (...args: Parameters<typeof act>) => {
  const out = await act(...args);
  return "error" in out ? out.error : "";
};
const read = (who: Actor) =>
  workshop().player(who, "sharpening") as Promise<PlayerSharpening>;

/** A session as Discord lists it: created, then posted (the post has a message). */
const session = async (slots = 3) => {
  await workshop().handle(creation(slots));
  return inServer((sql) => {
    const id =
      sql
        .exec<{ id: string }>("SELECT id FROM sessions ORDER BY rowid DESC")
        .toArray()[0]?.id ?? "";
    sql.exec("UPDATE posts SET message_id = ? WHERE id = ?", `m${id}`, id);
    return id;
  });
};
const sessionOf = (view: PlayerSharpening, id: string) =>
  view.sessions.find((s) => s.id === id) as SharpeningSession;
const stockIds = () =>
  inServer((sql) =>
    sql
      .exec<{ id: string }>(
        "SELECT id FROM hollows WHERE enabled = 1 AND cycles_used < cycle_capacity",
      )
      .toArray()
      .map((r) => r.id),
  );

describe("player sharpening read", () => {
  it("offers only the viewer’s confirmed, finished skates while they can access that team", async () => {
    const me = { ...(await player()), roles: ["100000000000000011"] };
    const other = { ...(await player()), roles: me.roles };
    const now = START / 1000;
    await inServer((sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
      sql.exec(
        "INSERT INTO team_roles (team_id,role_id,confirmed_by,confirmed_at) VALUES ('t1',?,'test',0)",
        me.roles[0],
      );
      for (const [id, status, attendance] of [
        ["played", "final", "here"],
        ["practice", "scheduled", "late"],
        ["missed", "final", "no_show"],
        ["excused", "final", "excused"],
        ["skipped", "cancelled", "here"],
        ["forfeit", "forfeit", "here"],
        ["disputed", "final", "here"],
        ["ongoing", "scheduled", "here"],
        ["other", "final", "here"],
        ["unconfirmed", "scheduled", null],
      ] as const) {
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, kind, source, status, created_at, updated_at)
           VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-07', '10:00', ?, 'manual', ?, 0, 0)`,
          id,
          now - 7200,
          id === "ongoing" ? now + 1 : now,
          id === "practice" ? "practice" : "game",
          status,
        );
        if (attendance)
          sql.exec(
            `INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at, disagreement)
             SELECT ?, person_id, ?, 'roll-call', 'test', ?, ? FROM profiles WHERE discord_id = ?`,
            id,
            attendance,
            now,
            id === "disputed" ? "sheet-absent" : null,
            id === "other" ? other.id : me.id,
          );
      }
    });
    const view = await read(me);
    expect(view.viewer).toEqual({ discordId: me.id });
    expect(view.appearances).toEqual([
      { gameId: "played", at: now - 7200, practice: false },
      { gameId: "practice", at: now - 7200, practice: true },
    ]);
    expect((await read(other)).appearances).toEqual([
      { gameId: "other", at: now - 7200, practice: false },
    ]);
    expect((await read({ ...me, roles: [] })).appearances).toEqual([]);
    await inServer((_, state) => {
      state.storage.kv.put("modules", {
        team: { on: false, at: 0, by: "test" },
      });
    });
    expect((await read(me)).appearances).toBeUndefined();
  });

  it("shows the signed-in player the stickers on their own pairs only", async () => {
    const me = await player();
    const other = await player();
    const bare = await player();
    await inServer((sql) => {
      for (const [code, label, who, revoked] of [
        ["AAAAAAAAAAAA", "Skates", me, null],
        ["BBBBBBBBBBBB", "Old pair", me, 1],
        ["CCCCCCCCCCCC", "Spares", other, null],
      ] as const)
        sql.exec(
          "INSERT INTO skate_labels (code, id, label, profile_id, created_at, batch_id, revoked_at) VALUES (?, ?, ?, ?, 1, 'b1', ?)",
          code,
          code,
          label,
          who.id,
          revoked,
        );
    });
    expect((await read(me)).stickers).toEqual(["Skates"]);
    expect((await read(other)).stickers).toEqual(["Spares"]);
    expect((await read(bare)).stickers).toEqual([]);
  });

  it("identifies two sharpened pairs separately from the number of passes", async () => {
    const me = await player();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO events (kind, session_id, user_id, hollow_id, created_at) VALUES ('completed', 'manual:1', ?, 'radius-1_2', ?)",
        me.id,
        START,
      );
      sql.exec(
        "INSERT INTO usage_log (id, hollow_id, uses, cycles, actor_id, created_at) VALUES ('manual:1', 'radius-1_2', 2, 24, 'test', ?)",
        START,
      );
    });
    expect((await read(me)).history).toMatchObject([
      { outcome: "sharpened", pairs: 2, passes: 6 },
    ]);
  });

  it("carries sessions, my reservation, hollows, requests and history, mine only", async () => {
    const id = await session(3);
    const me = await player();
    const other = await player();
    await act(other, {
      action: "reserve",
      sessionId: id,
      hollow: "radius-1_2",
    });
    const before = await read(me);
    expect(before.registered).toBe(true);
    expect(before.saved).toEqual({
      id: "radius-1_2",
      label: expect.stringContaining("1/2"),
    });
    expect(before.current?.id).toBe("radius-1_2");
    expect(before.reservations).toEqual([]);
    expect(before.timeZone).toBe("America/Los_Angeles");
    expect(before.hollows.find((h) => h.id === "radius-1_2")?.available).toBe(
      true,
    );
    expect(sessionOf(before, id)).toMatchObject({
      description: "Friday game",
      capacity: 3,
      free: 2,
      full: false,
      closed: false,
      opensAt: null,
      mine: false,
      game: null,
    });
    expect(sessionOf(before, id).endsAt - sessionOf(before, id).startsAt).toBe(
      3 * 5 * 60,
    );
    const booked = await act(me, {
      action: "reserve",
      sessionId: id,
      hollow: "radius-1_2",
    });
    const after = await read(me);
    expect(booked).toHaveProperty(
      "result.reserved.at",
      sessionOf(after, id).startsAt + 5 * 60,
    );
    expect(sessionOf(after, id)).toMatchObject({ free: 1, mine: true });
    expect(after.reservations).toEqual([
      expect.objectContaining({
        sessionId: id,
        slot: 2,
        hollowId: "radius-1_2",
        change: false,
        canChange: true,
        canCancel: true,
      }),
    ]);
    const calendar = (await workshop().player(me, "schedule", {
      types: "sharpening",
    })) as PlayerSchedule;
    expect(calendar.items).toMatchObject([
      { slot: 2, startsAt: sessionOf(after, id).startsAt + 5 * 60 },
    ]);
    // The other player's reservation never shows in mine.
    expect(JSON.stringify(after)).not.toContain(other.id);
    expect((await read(other)).reservations[0]?.slot).toBe(1);
    // Requests and history are the viewer's own.
    const missing = after.hollows.find((h) => !h.available);
    await act(me, {
      action: "request-hollow",
      hollow: missing?.id,
      note: "please",
    });
    expect((await read(me)).requests).toEqual([
      expect.objectContaining({ hollowId: missing?.id, note: "please" }),
    ]);
    expect((await read(other)).requests).toEqual([]);
    await inServer((sql) => {
      for (const [user, kind] of [
        [me.id, "completed"],
        [me.id, "not-sharpened"],
        [other.id, "completed"],
      ])
        sql.exec(
          "INSERT INTO events (kind, session_id, user_id, hollow_id, created_at) VALUES (?, ?, ?, 'radius-1_2', ?)",
          kind,
          id,
          user,
          START,
        );
    });
    const history = (await read(me)).history;
    expect(history.map((h) => h.outcome).sort()).toEqual([
      "not-sharpened",
      "sharpened",
    ]);
    expect(history[0]).toMatchObject({
      sessionId: id,
      description: "Friday game",
      hollowId: "radius-1_2",
      at: START / 1000,
    });
    expect((await read(other)).history).toHaveLength(1);
  });

  it("names the game a session is tied to, and Home's offer carries the saved hollow id", async () => {
    const id = await session(3);
    const me = { ...(await player()), roles: ["100000000000000011"] };
    const at = START / 1000 + 3 * 86400;
    await inServer((sql) => {
      sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
      );
      sql.exec(
        "INSERT INTO team_roles (team_id,role_id,confirmed_by,confirmed_at) VALUES ('t1',?,'test',0)",
        me.roles[0],
      );
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-10', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        at,
        at + 3600,
      );
      sql.exec(
        "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at) VALUES (?, ?, 't1', 'g1', 1, 'dm', ?, ?)",
        id,
        me.id,
        START / 1000 - 60,
        START / 1000 + 3600,
      );
    });
    expect(sessionOf(await read(me), id).game).toEqual({
      id: "g1",
      teamId: "t1",
      teamName: "Blue Team",
      opponent: "Wolves",
      teamLogo: null,
      teamColor: "#C3E8DE",
      opponentColor: null,
      opponentLogo: null,
      name: "Blue Team vs Wolves",
    });
    // A team with a stored logo sends its path, and an opponent that is a server team sends its own.
    await inServer((sql) => {
      sql.exec(
        "UPDATE teams SET logo_emoji_id = '123456789012345678' WHERE id = 't1'",
      );
      sql.exec(
        "INSERT INTO teams (id, name, logo_emoji_id, label_color) VALUES ('t9', 'Wolves', '987654321098765432', '#112233')",
      );
      sql.exec("UPDATE games SET opponent_team_id = 't9' WHERE id = 'g1'");
    });
    expect(sessionOf(await read(me), id).game).toMatchObject({
      teamLogo: "/team-logos/123456789012345678.png",
      opponentLogo: "/team-logos/987654321098765432.png",
      opponentColor: "#112233",
    });
    // An old offer is not an ongoing grant to the game.
    const former = { ...me, roles: [] };
    expect(sessionOf(await read(former), id).game).toBeNull();
    expect(
      ((await workshop().player(former, "home")) as PlayerHome).sharpening,
    ).toEqual([]);
    // Nobody else sees the tie.
    expect(sessionOf(await read(await player()), id).game).toBeNull();
    const home = (await workshop().player(me, "home")) as PlayerHome | null;
    expect(home?.sharpening[0]).toMatchObject({
      sessionId: id,
      hollowId: "radius-1_2",
    });
  });
});

describe("player sharpening actions", () => {
  it("reserves, changes and cancels a reservation", async () => {
    const id = await session(3);
    const me = await player();
    const startsAt = sessionOf(await read(me), id).startsAt;
    const first = await act(me, {
      action: "reserve",
      sessionId: id,
      hollow: "radius-1_2",
    });
    expect(first).toEqual({
      result: {
        reserved: {
          sessionId: id,
          slot: 1,
          hollow: "radius-1_2",
          at: startsAt,
        },
      },
    });
    const other =
      (await stockIds()).find((hollow) => hollow !== "radius-1_2") ?? "";
    expect(
      await refusal(me, { action: "reserve", sessionId: id, hollow: other }),
    ).toBe("Confirm the hollow change first.");
    expect(
      await act(me, {
        action: "reserve",
        sessionId: id,
        hollow: other,
        changeConfirmed: true,
      }),
    ).toMatchObject({
      result: { reserved: { hollow: other, slot: 3, at: startsAt } },
    });
    const profile = await workshop().profile(me);
    expect(profile.reservations[0]?.starts_at).toBe(startsAt + 10 * 60);
    // The card lists the reservation to choose and never shows the slot's own time.
    const card = JSON.stringify(profileMessage(profile));
    expect(card).toContain(`profile:reservation:${id}`);
    expect(card).not.toContain(`<t:${startsAt + 10 * 60}`);
    expect(await reservations(id)).toEqual([
      expect.objectContaining({
        user_id: me.id,
        hollow_id: other,
        hollow_change: 1,
        completed_at: null,
      }),
    ]);
    expect((await read(me)).reservations[0]).toMatchObject({
      at: startsAt,
      hollowId: other,
      change: true,
    });
    expect(
      await refusal(me, {
        action: "cancel-reservation",
        sessionId: id,
        slot: 9,
      }),
    ).toBe(REQUEST_OUT_OF_DATE);
    const slot = (await read(me)).reservations[0]?.slot;
    expect(
      await act(me, { action: "cancel-reservation", sessionId: id, slot }),
    ).toEqual({ result: { cancelled: { sessionId: id, slot } } });
    expect(await reservations(id)).toEqual([]);
    expect((await read(me)).reservations).toEqual([]);
    expect(
      await refusal(me, { action: "cancel-reservation", sessionId: id }),
    ).toBe(NO_RESERVATION);
    // A reservation is never ring usage.
    expect(
      await inServer(
        (sql) =>
          sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM usage_log").one()
            .n,
      ),
    ).toBe(0);
  });

  it("requests a hollow and withdraws it, with Discord's words", async () => {
    const me = await player();
    const missing =
      (await read(me)).hollows.find((h) => !h.available)?.id ?? "";
    const available = (await stockIds())[0] ?? "";
    expect(
      await refusal(me, { action: "request-hollow", hollow: available }),
    ).toBe(REQUEST_HOLLOW_AVAILABLE);
    expect(
      await refusal(me, {
        action: "request-hollow",
        hollow: missing,
        note: "x".repeat(301),
      }),
    ).toBe(REQUEST_HOLLOW_INVALID);
    expect(
      await refusal(me, { action: "request-hollow", hollow: "nope" }),
    ).toBe(REQUEST_HOLLOW_INVALID);
    expect(
      await refusal(me, {
        action: "request-hollow",
        hollow: missing,
        note: "I will kill you",
      }),
    ).toMatch(/threats/);
    expect(
      await act(me, {
        action: "request-hollow",
        hollow: missing,
        note: " a note ",
      }),
    ).toEqual({ result: { requested: { hollow: missing } } });
    const rows = () =>
      inServer((sql) =>
        sql
          .exec<{ user_id: string; hollow_id: string; note: string }>(
            "SELECT user_id, hollow_id, note FROM requests",
          )
          .toArray(),
      );
    expect(await rows()).toEqual([
      { user_id: me.id, hollow_id: missing, note: "a note" },
    ]);
    expect(
      await act(me, { action: "withdraw-request", hollow: missing }),
    ).toEqual({ result: { withdrawn: { hollow: missing } } });
    expect(await rows()).toEqual([]);
    const stranger = actorOf(nextId());
    expect(
      await refusal(stranger, { action: "request-hollow", hollow: missing }),
    ).toBe("Register first.");
  });

  it("applies a request id once", async () => {
    const id = await session(3);
    const me = await player();
    const requestId = crypto.randomUUID();
    const body = { action: "reserve", sessionId: id, hollow: "radius-1_2" };
    const first = await act(me, body, requestId);
    expect(await act(me, body, requestId)).toEqual(first);
    expect(await reservations(id)).toHaveLength(1);
    expect(await refusal(me, { ...body, hollow: "fire-1_2" }, requestId)).toBe(
      REQUEST_OUT_OF_DATE,
    );
    const cancel = { action: "cancel-reservation", sessionId: id };
    const cancelId = crypto.randomUUID();
    const gone = await act(me, cancel, cancelId);
    expect(gone).toHaveProperty("result.cancelled");
    expect(await act(me, cancel, cancelId)).toEqual(gone);
    expect(await reservations(id)).toEqual([]);
  });

  it("gives the last place to one of two players racing for it", async () => {
    const id = await session(1);
    const [a, b] = [await player(), await player()];
    const body = { action: "reserve", sessionId: id, hollow: "radius-1_2" };
    const results = await Promise.all([act(a, body), act(b, body)]);
    expect(results.filter((r) => "result" in r)).toHaveLength(1);
    expect(results.filter((r) => "error" in r)).toEqual([
      expect.objectContaining({ error: "This session is full." }),
    ]);
    expect(await reservations(id)).toHaveLength(1);
  });

  it("refuses a full session and a closed one, and shows them so", async () => {
    const full = await session(1);
    const [a, b] = [await player(), await player()];
    await act(a, { action: "reserve", sessionId: full, hollow: "radius-1_2" });
    expect(
      await refusal(b, {
        action: "reserve",
        sessionId: full,
        hollow: "radius-1_2",
      }),
    ).toBe("This session is full.");
    expect(sessionOf(await read(b), full)).toMatchObject({
      free: 0,
      full: true,
    });
    const closed = await session(2);
    await inServer((sql) =>
      sql.exec(
        "UPDATE sessions SET config = json_set(config, '$.bookingCloseAt', ?) WHERE id = ?",
        START / 1000 - 60,
        closed,
      ),
    );
    expect(
      await refusal(b, {
        action: "reserve",
        sessionId: closed,
        hollow: "radius-1_2",
      }),
    ).toBe("Bookings are closed for this session.");
    expect(sessionOf(await read(b), closed)).toMatchObject({ closed: true });
  });

  it("never reads or cancels another player's reservation", async () => {
    const id = await session(3);
    const [a, b] = [await player(), await player()];
    await act(a, { action: "reserve", sessionId: id, hollow: "radius-1_2" });
    expect((await read(b)).reservations).toEqual([]);
    expect(
      await refusal(b, { action: "cancel-reservation", sessionId: id }),
    ).toBe(NO_RESERVATION);
    expect(await reservations(id)).toEqual([
      expect.objectContaining({ user_id: a.id }),
    ]);
  });

  it("refuses cleanly while Sharpening is off", async () => {
    const id = await session(3);
    const me = await player();
    await act(me, { action: "reserve", sessionId: id, hollow: "radius-1_2" });
    await inServer((_, state) =>
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
        sharpening: { on: false, at: 0, by: "test" },
      }),
    );
    expect(await failure((instance) => instance.player(me, "sharpening"))).toBe(
      SHARPENING_OFF,
    );
    for (const body of [
      { action: "reserve", sessionId: id, hollow: "radius-1_2" },
      { action: "cancel-reservation", sessionId: id },
      { action: "request-hollow", hollow: "fire-1_2" },
      { action: "withdraw-request", hollow: "fire-1_2" },
    ])
      expect(await refusal(me, body)).toBe(SHARPENING_OFF);
    expect(await reservations(id)).toHaveLength(1);
  });

  it("writes nothing while Sharpening is off, even from an open offer", async () => {
    const id = await session(3);
    const [held, offered] = [await player(), await player()];
    await act(held, { action: "reserve", sessionId: id, hollow: "radius-1_2" });
    await inServer((sql, state) => {
      sql.exec(
        "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at) VALUES (?, ?, 't1', 'g1', 1, 'dm', ?, ?)",
        id,
        offered.id,
        START / 1000 - 60,
        START / 1000 + 3600,
      );
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
        sharpening: { on: false, at: 0, by: "test" },
      });
    });
    const count = () =>
      inServer(
        (sql) =>
          sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM requests").one().n,
      );
    expect(
      await refusal(offered, {
        action: "reserve",
        sessionId: id,
        hollow: "radius-1_2",
      }),
    ).toBe(SHARPENING_OFF);
    expect(
      await refusal(held, { action: "cancel-reservation", sessionId: id }),
    ).toBe(SHARPENING_OFF);
    expect(
      await refusal(held, { action: "request-hollow", hollow: "fire-1_2" }),
    ).toBe(SHARPENING_OFF);
    expect(await reservations(id)).toEqual([
      expect.objectContaining({ user_id: held.id }),
    ]);
    expect(await count()).toBe(0);
  });

  it("makes the rows Discord makes for the same input", async () => {
    const [web, discord] = [await player(), await player()];
    const [s1, s2] = [await session(3), await session(3)];
    const other =
      (await stockIds()).find((hollow) => hollow !== "radius-1_2") ?? "";
    const book = (who: Actor, id: string, hollow: string) =>
      workshop().handle({
        ...action(id, "book", who.id, hollow),
        data: {
          ...action(id, "book", who.id, hollow).data,
          components: [
            {
              type: 18,
              component: { type: 3, custom_id: "hollow", values: [hollow] },
            },
            {
              type: 18,
              component: {
                type: 3,
                custom_id: "current_hollow",
                values: ["radius-1_2"],
              },
            },
          ],
        },
      });
    const shape = (rows: Awaited<ReturnType<typeof reservations>>) =>
      rows.map(({ slot, hollow_id, completed_at }) => ({
        slot,
        hollow_id,
        completed_at,
      }));
    const events = () =>
      inServer((sql) =>
        sql
          .exec<{ kind: string; session_id: string; hollow_id: string }>(
            "SELECT kind, session_id, hollow_id FROM events WHERE kind IN ('reserved','cancelled') ORDER BY id",
          )
          .toArray(),
      );
    await book(discord, s1, "radius-1_2");
    await act(web, { action: "reserve", sessionId: s2, hollow: "radius-1_2" });
    expect(shape(await reservations(s2))).toEqual(
      shape(await reservations(s1)),
    );
    const kinds = (rows: Awaited<ReturnType<typeof events>>, id: string) =>
      rows.filter((e) => e.session_id === id).map((e) => [e.kind, e.hollow_id]);
    expect(kinds(await events(), s2)).toEqual(kinds(await events(), s1));
    // A hollow change takes the same last slot.
    await book(discord, s1, other);
    await workshop().handle(
      interaction({
        type: 3,
        member: {
          user: { id: discord.id, username: "d" },
          roles: [],
          permissions: "0",
        },
        data: {
          custom_id: `sharpen:confirm-hollow:${await inServer((sql) => sql.exec<{ id: string }>("SELECT id FROM pending_bookings").toArray()[0]?.id ?? "")}`,
        },
      }),
    );
    await act(web, {
      action: "reserve",
      sessionId: s2,
      hollow: other,
      changeConfirmed: true,
    });
    expect(shape(await reservations(s2))).toEqual(
      shape(await reservations(s1)),
    );
    // Cancelling leaves the same rows and events.
    await workshop().handle(action(s1, "cancel", discord.id));
    await act(web, { action: "cancel-reservation", sessionId: s2 });
    expect(await reservations(s1)).toEqual([]);
    expect(await reservations(s2)).toEqual([]);
    expect(kinds(await events(), s2)).toEqual(kinds(await events(), s1));
  });
});

describe("player offer decline", () => {
  const offer = (id: string, who: Actor) =>
    inServer((sql) =>
      sql.exec(
        "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at) VALUES (?, ?, 't1', 'g1', 1, 'dm', ?, ?)",
        id,
        who.id,
        START / 1000 - 60,
        START / 1000 + 3600,
      ),
    );
  const outcomes = (id: string) =>
    inServer((sql) =>
      sql
        .exec<{ user_id: string; outcome: string | null }>(
          "SELECT user_id, outcome FROM sharpen_offers WHERE session_id = ? ORDER BY user_id",
          id,
        )
        .toArray(),
    );

  it("declines the reader's own open offer once per request id", async () => {
    const id = await session(3);
    const me = await player();
    await offer(id, me);
    const body = { action: "offer-decline", sessionId: id };
    const requestId = crypto.randomUUID();
    const first = await act(me, body, requestId);
    expect(first).toEqual({ result: { declined: { sessionId: id } } });
    expect(await outcomes(id)).toEqual([
      { user_id: me.id, outcome: "declined" },
    ]);
    const decidedAt = () =>
      inServer(
        (sql) =>
          sql
            .exec<{ decided_at: number }>(
              "SELECT decided_at FROM sharpen_offers WHERE session_id = ?",
              id,
            )
            .one().decided_at,
      );
    // The next sweep is asked for, so the next person is offered.
    expect(
      await inServer((_, state) => state.storage.kv.get(OFFER_SWEEP_KEY)),
    ).toBeDefined();
    const at = await decidedAt();
    vi.setSystemTime(START + 60_000);
    expect(await act(me, body, requestId)).toEqual(first);
    expect(await decidedAt()).toBe(at);
    // A new request on the ended offer says so, as Discord does.
    expect(await refusal(me, body)).toBe("Offer ended");
  });

  it("never declines another player's offer", async () => {
    const id = await session(3);
    const [mine, theirs] = [await player(), await player()];
    await offer(id, theirs);
    expect(
      await refusal(mine, { action: "offer-decline", sessionId: id }),
    ).toBe("Offer ended");
    expect(await outcomes(id)).toEqual([{ user_id: theirs.id, outcome: null }]);
  });

  it("is refused while either module is off", async () => {
    const id = await session(3);
    const me = await player();
    await offer(id, me);
    await inServer((_, state) =>
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
        sharpening: { on: false, at: 0, by: "test" },
      }),
    );
    expect(await refusal(me, { action: "offer-decline", sessionId: id })).toBe(
      SHARPENING_OFF,
    );
    expect(await outcomes(id)).toEqual([{ user_id: me.id, outcome: null }]);
  });
});

describe("player sessions follow Discord's list", () => {
  const GONE = "This session is no longer available.";
  const reserve = (who: Actor, id: string) =>
    act(who, { action: "reserve", sessionId: id, hollow: "radius-1_2" });
  const listed = async (who: Actor, id: string) =>
    (await read(who)).sessions.some((s) => s.id === id);

  it("a session not posted yet (post_days_before) is absent and refused", async () => {
    await workshop().handle(
      creation(3, [{ name: "post_days_before", type: 4, value: 3 }]),
    );
    const id = await inServer(
      (sql) =>
        sql
          .exec<{ id: string }>("SELECT id FROM sessions ORDER BY rowid DESC")
          .one().id,
    );
    expect(
      await inServer((sql) =>
        sql
          .exec<{ publish_at: number; message_id: string | null }>(
            "SELECT publish_at, message_id FROM posts WHERE id = ?",
            id,
          )
          .one(),
      ),
    ).toMatchObject({ message_id: null });
    const me = await player();
    expect(await listed(me, id)).toBe(false);
    expect(
      await refusal(me, {
        action: "reserve",
        sessionId: id,
        hollow: "radius-1_2",
      }),
    ).toBe(GONE);
    expect(await reservations(id)).toHaveLength(0);
  });

  it("a session in a channel the member cannot view is absent and refused", async () => {
    const hidden = nextId();
    const private_ = creation(3);
    private_.channel_id = hidden;
    await workshop().handle(private_);
    const id = await inServer((sql) => {
      const row = sql
        .exec<{ id: string }>("SELECT id FROM sessions ORDER BY rowid DESC")
        .one().id;
      sql.exec("UPDATE posts SET message_id = 'private' WHERE id = ?", row);
      return row;
    });
    const me = await player();
    outbound.mockImplementation(async (url) =>
      Response.json(
        String(url).endsWith("/roles")
          ? [{ id: guildId, permissions: "1024" }]
          : [
              { id: channelId, permission_overwrites: [] },
              { id: hidden, permission_overwrites: [] },
            ],
      ),
    );
    expect(await listed(me, id)).toBe(true);
    channelsSeen([hidden]);
    expect(await listed(me, id)).toBe(false);
    expect(
      await refusal(me, {
        action: "reserve",
        sessionId: id,
        hollow: "radius-1_2",
      }),
    ).toBe(GONE);
    expect(await reservations(id)).toHaveLength(0);
  });

  it("a session whose post is inactive is absent and refused", async () => {
    const id = await session(3);
    const me = await player();
    expect(await listed(me, id)).toBe(true);
    await inServer((sql) =>
      sql.exec("UPDATE posts SET active = 0 WHERE id = ?", id),
    );
    expect(await listed(me, id)).toBe(false);
    expect(
      await refusal(me, {
        action: "reserve",
        sessionId: id,
        hollow: "radius-1_2",
      }),
    ).toBe(GONE);
  });

  it("a posted session in a viewable channel is listed and reserves", async () => {
    const id = await session(3);
    const me = await player();
    expect(await listed(me, id)).toBe(true);
    expect(
      await refusal(me, {
        action: "reserve",
        sessionId: id,
        hollow: "radius-1_2",
      }),
    ).toBe("");
    expect(await reservations(id)).toHaveLength(1);
  });

  it("a reservation already held stays on the read when the post is hidden", async () => {
    const id = await session(3);
    const me = await player();
    await reserve(me, id);
    await inServer((sql) =>
      sql.exec("UPDATE posts SET active = 0 WHERE id = ?", id),
    );
    const view = await read(me);
    expect(view.sessions.some((s) => s.id === id)).toBe(false);
    expect(view.reservations.map((r) => r.sessionId)).toEqual([id]);
  });

  const PRIORITY_ROLE = "100000000000000777";
  const withPriority = (id: string) =>
    inServer((sql) => {
      const config = JSON.parse(
        sql
          .exec<{ config: string }>(
            "SELECT config FROM sessions WHERE id = ?",
            id,
          )
          .one().config,
      );
      sql.exec(
        "UPDATE sessions SET config = ? WHERE id = ?",
        JSON.stringify({
          ...config,
          priorityRoleId: PRIORITY_ROLE,
          publicAt: config.startsAt - 60,
        }),
        id,
      );
    });

  it("the priority head start still holds on a posted session", async () => {
    const id = await session(3);
    await withPriority(id);
    const me = await player();
    expect(await listed(me, id)).toBe(true);
    const text = await refusal(me, {
      action: "reserve",
      sessionId: id,
      hollow: "radius-1_2",
    });
    expect(text).toContain("Booking is open to");
    expect(await reservations(id)).toHaveLength(0);
  });

  it("the priority refusal reads as plain text on the web", async () => {
    const id = await session(3);
    await withPriority(id);
    const me = await player();
    const text = await refusal(me, {
      action: "reserve",
      sessionId: id,
      hollow: "radius-1_2",
    });
    expect(text).not.toContain("<@&");
    expect(text).not.toContain("<t:");
    expect(text).toContain("a role");
  });

  it("a person holding the priority role reserves in the priority window", async () => {
    const id = await session(3);
    await withPriority(id);
    const me = { ...(await player()), roles: [PRIORITY_ROLE] };
    expect(
      await refusal(me, {
        action: "reserve",
        sessionId: id,
        hollow: "radius-1_2",
      }),
    ).toBe("");
    expect(await reservations(id)).toHaveLength(1);
  });

  it("a reserve from a sharpening offer works on an unlisted session; others are refused", async () => {
    const id = await session(3);
    const [offered, held, neither] = [
      await player(),
      await player(),
      await player(),
    ];
    await reserve(held, id);
    await inServer((sql) => {
      sql.exec("UPDATE posts SET active = 0 WHERE id = ?", id);
      sql.exec(
        "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at) VALUES (?, ?, 't1', 'g1', 1, 'dm', ?, ?)",
        id,
        offered.id,
        START / 1000 - 60,
        START / 1000 + 3600,
      );
    });
    expect(
      await refusal(neither, {
        action: "reserve",
        sessionId: id,
        hollow: "radius-1_2",
      }),
    ).toBe(GONE);
    expect(
      await refusal(offered, {
        action: "reserve",
        sessionId: id,
        hollow: "radius-1_2",
      }),
    ).toBe("");
    expect(
      await refusal(held, {
        action: "reserve",
        sessionId: id,
        hollow: "radius-1_2",
        changeConfirmed: true,
      }),
    ).toBe("");
    expect(await reservations(id)).toHaveLength(2);
  });

  it("an answered offer and another person's offer do not open an unlisted session", async () => {
    const id = await session(3);
    const [declined, other, stranger] = [
      await player(),
      await player(),
      await player(),
    ];
    await inServer((sql) => {
      sql.exec("UPDATE posts SET active = 0 WHERE id = ?", id);
      sql.exec(
        "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at, outcome) VALUES (?, ?, 't1', 'g1', 1, 'dm', ?, ?, 'declined')",
        id,
        declined.id,
        START / 1000 - 60,
        START / 1000 + 3600,
      );
      sql.exec(
        "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at) VALUES (?, ?, 't1', 'g1', 1, 'dm', ?, ?)",
        id,
        other.id,
        START / 1000 - 60,
        START / 1000 + 3600,
      );
    });
    for (const who of [declined, stranger])
      expect(
        await reserve(who, id).then((r) => ("error" in r ? r.error : "")),
      ).toBe(GONE);
    expect(await reservations(id)).toHaveLength(0);
  });

  it("a replayed reserve does no channel fetch", async () => {
    const id = await session(3);
    const me = await player();
    const requestId = crypto.randomUUID();
    const body = { action: "reserve", sessionId: id, hollow: "radius-1_2" };
    await act(me, body, requestId);
    outbound.mockClear();
    const again = await act(me, body, requestId);
    expect("result" in again).toBe(true);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("Home and the game read no offers while Sharpening is off", async () => {
    const id = await session(3);
    const teamRole = "100000000000000555";
    const me = { ...(await player()), roles: [teamRole] };
    const at = START / 1000 + 3 * 86400;
    await inServer((sql) => {
      sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
      );
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
        teamRole,
      );
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-10', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        at,
        at + 3600,
      );
      sql.exec(
        "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at) VALUES (?, ?, 't1', 'g1', 1, 'dm', ?, ?)",
        id,
        me.id,
        START / 1000 - 60,
        START / 1000 + 3600,
      );
    });
    const home = () =>
      workshop().player(me, "home") as Promise<PlayerHome | null>;
    const game = () =>
      workshop().player(me, "game", { id: "g1" }) as Promise<{
        sharpening: unknown;
      } | null>;
    expect((await home())?.sharpening).toHaveLength(1);
    expect((await game())?.sharpening).toMatchObject({ sessionId: id });
    await inServer((_, state) =>
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
        sharpening: { on: false, at: 0, by: "test" },
      }),
    );
    expect((await home())?.sharpening).toEqual([]);
    expect((await game())?.sharpening).toBeNull();
  });

  it("the schedule skips my reservations while Sharpening is off, without an error", async () => {
    const id = await session(3);
    const me = await player();
    await reserve(me, id);
    const items = async () =>
      (
        (await workshop().player(me, "schedule", {})) as {
          items: { type: string }[];
        }
      ).items.filter((i) => i.type === "sharpening");
    expect(await items()).toHaveLength(1);
    await inServer((_, state) =>
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
        sharpening: { on: false, at: 0, by: "test" },
      }),
    );
    expect(await items()).toEqual([]);
  });
});
