import { evictDurableObject, runInDurableObject } from "cloudflare:test";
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
  REQUEST_OUT_OF_DATE,
  RUNNING_LATE_GAME_DAY,
  SERVER_PAUSED,
} from "../src/copy";
import { fixtureKey, replyKey } from "../src/mobile/model";
import { parsePlayerAction } from "../src/player/actions";
import type {
  PlayerGame,
  PlayerGames,
  PlayerHome,
  PlayerSchedule,
} from "../src/player/views";
import type { Actor } from "../src/settings";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs";
import { saveSpSettings } from "../src/stick-puck/settings";
import { answer, answerOf } from "../src/team/availability";
import { applyDisciplineAction } from "../src/team/discipline";
import { dutyOptIns, saveDutiesOn } from "../src/team/duties";
import { moveDependents, settleDueReviews } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { cardPostId } from "../src/team/posts";
import { applyRinkGames } from "../src/team/rink/apply";
import { applyRinkEvents } from "../src/team/rink/events";
import { reportRoom, scheduleRoom, teamRoom } from "../src/team/rink/room";
import { saveGameSettings } from "../src/team/settings";
import { settleSeats, waitingFor } from "../src/team/waitlist";
import {
  admin,
  channelId,
  failure,
  guildId,
  interaction,
  nextId,
  registeredHandle,
  registerPlayer,
  reservations,
  verifyStored,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { arenaWeek, dropInWeek, seattleStatuses } from "./stick-puck-fixtures";
import { swapModule, useTeamModule } from "./team-stub";

let restore = () => {};
let restoreIce = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
  restoreIce = swapModule(stickPuckModule);
});
afterAll(() => {
  restoreIce();
  restore();
});
afterEach(() => {
  vi.useRealTimers();
});

const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const managerRole = "100000000000000033";
const people = {
  captain: {
    id: "100000000000000501",
    name: "Cap",
    roles: [teamRole, captainRole],
  },
  player: { id: "100000000000000502", name: "Rookie", roles: [teamRole] },
  other: { id: "100000000000000503", name: "Other", roles: [teamRole] },
  stranger: { id: "100000000000000504", name: "Stranger", roles: [] },
  manager: {
    id: "100000000000000505",
    name: "Boss",
    roles: [teamRole, managerRole],
  },
};
type Name = keyof typeof people;
const actor = (n: Name): Actor => ({ ...people[n], permissions: "0" });
const member = (n: Name) => ({
  user: { id: people[n].id, username: people[n].name },
  roles: people[n].roles,
  permissions: "0",
});
const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) => run(state.storage.sql));
const act = (n: Name, body: Record<string, unknown>, requestId?: string) =>
  workshop().playerAction(actor(n), {
    requestId: requestId ?? crypto.randomUUID(),
    ...body,
  });
const refusal = async (...args: Parameters<typeof act>) => {
  const out = await act(...args);
  return "error" in out ? out.error : "";
};

async function seed() {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    sql.exec("DELETE FROM games");
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    for (const n of Object.keys(people) as Name[]) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number) VALUES (?, ?, '')",
        n,
        people[n].name,
      );
      sql.exec(
        "INSERT OR REPLACE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        people[n].id,
        n,
        JSON.stringify(people[n].roles),
      );
    }
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: "",
      managerRoleIds: [managerRole],
    });
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
}

let games = 0;
const game = () =>
  inServer((sql) => {
    const id = `pa${++games}`;
    const at = Math.floor(Date.now() / 1000) + 86400;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      at,
      at + 3600,
    );
    return id;
  });
/** A game later today in its own zone, with the clock at noon there: game day. */
const gameDay = () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
  return inServer((sql) => {
    const id = `pa${++games}`;
    const at = Math.floor(Date.parse("2030-01-01T23:00:00Z") / 1000);
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '15:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      at,
      at + 3600,
    );
    return id;
  });
};
const mine = (n: Name, gameId: string) =>
  inServer((sql) => answerOf(sql, gameId, n));

const detail = (id: string) =>
  workshop().player(actor("player"), "game", { id }) as Promise<PlayerGame>;
const move = async (gameId: string, date = "2030-01-02", time = "15:00") => {
  const result = await workshop().submitGameday(actor("captain"), {
    opId: crypto.randomUUID(),
    action: "game-edit",
    gameId,
    date,
    time,
  });
  expect(result).toHaveProperty("result");
};
const publish = (id: string) =>
  inServer((sql) => {
    sql.exec(
      "INSERT OR REPLACE INTO rosters (game_id, state, published_slots, updated_at) VALUES (?, 'published', ?, 0)",
      id,
      JSON.stringify([{ slot: "L1C", personId: "player", rankUsed: 1 }]),
    );
  });

describe("team room reports", () => {
  beforeEach(seed);

  const setup = async (schedule = "") => {
    const gameId = await gameDay();
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET rink='Local Arena', locker_room=?, locker_by='person' WHERE id=?",
        schedule,
        gameId,
      );
    });
    const { room } = await detail(gameId);
    if (!room) throw new Error("Missing member room");
    return {
      action: "report-room",
      gameId,
      room: "Red Hawks",
      revision: room.revision,
    };
  };

  it("shares and corrects with teammates in Stride, Rally and Discord, never in the staff schedule", async () => {
    const form = await setup("East");
    const id = form.gameId;
    const now = Math.floor(Date.now() / 1000);
    const expected = {
      label: "Red Hawks",
      source: "team",
      reportedBy: "Rookie",
      canReport: true,
      reportedAt: now,
    };
    expect((await detail(id)).room).toMatchObject({
      label: "East",
      source: "schedule",
    });
    const change = await act("player", {
      ...form,
      room: "  Red Hawks  ",
      personId: "other",
      reportedBy: "Fake",
    });
    expect(change).toMatchObject({ result: { room: expected } });
    const view = await detail(id);
    expect(view).toMatchObject({
      room: expected,
      lockerRoom: "Red Hawks",
      game: {
        room: expected,
        place: "Local Arena · Red Hawks",
        rink: "Local Arena",
      },
      hero: { lockerRoom: "Red Hawks" },
    });
    const cap = actor("captain");
    expect((await workshop().gamedayHome(cap, "t1")).view?.today).toMatchObject(
      { room: expected, lockerRoom: "East" },
    );
    expect(
      (
        await workshop().gamedayCalendar(cap, {
          team: "t1",
          from: "2030-01-01",
          to: "2030-01-02",
        })
      ).view?.games[0],
    ).toMatchObject({ room: expected, lockerRoom: "East" });
    const snap = (await workshop().gamedayGame(cap, id, null)).game;
    if (!snap || "unchanged" in snap || !snap.room)
      throw new Error("Missing Rally room");
    expect(snap).toMatchObject({ room: expected, lockerRoom: "East" });
    const correction = await inServer((sql) =>
      reportRoom(sql, id, "other", "LR17", snap.room?.revision ?? "", now, [
        teamRole,
      ]),
    );
    expect(correction).toMatchObject({ label: "LR17", reportedBy: "Other" });
    expect(await detail(id)).toMatchObject({
      room: correction,
      lockerRoom: "Locker room 17",
    });
    expect(
      (await workshop().gamedayGame(cap, id, snap.revision, snap.audience))
        .game,
    ).toMatchObject({ room: correction });
    await inServer((sql) => {
      expect(
        sql
          .exec(
            "SELECT locker_room,locker_by,edited,revision FROM games WHERE id=?",
            id,
          )
          .one(),
      ).toEqual({
        locker_room: "East",
        locker_by: "person",
        edited: "[]",
        revision: 0,
      });
      expect(
        sql
          .exec("SELECT * FROM game_field_values WHERE game_id=?", id)
          .toArray(),
      ).toEqual([]);
    });
  });

  it("accepts a single concurrent edit, replays against the current room after eviction and rechecks access", async () => {
    const form = await setup();
    const requestId = crypto.randomUUID();
    const submitted = { ...form, requestId };
    const [one, two] = await Promise.all([
      act("player", submitted),
      act("other", { ...submitted, room: "Green" }),
    ]);
    expect([one, two].filter((answer) => "result" in answer)).toHaveLength(1);
    expect([one, two].filter((answer) => "error" in answer)).toMatchObject([
      { field: "revision" },
    ]);
    const first = (await detail(form.gameId)).room;
    if (!first) throw new Error("Missing first report");
    const winner = "result" in one ? "player" : "other";
    const winnerForm =
      winner === "player" ? submitted : { ...form, room: "Green", requestId };
    const current = await act("captain", {
      ...form,
      revision: first.revision,
      room: "12",
    });
    expect(current).toMatchObject({
      result: { room: { label: "12", reportedBy: "Cap" } },
    });
    await evictDurableObject(workshop());
    expect(await act(winner, winnerForm)).toEqual(current);
    expect(await act(winner, { ...winnerForm, room: "21" })).toMatchObject({
      error: REQUEST_OUT_OF_DATE,
    });
    expect(
      await workshop().playerAction(
        { ...actor(winner), roles: [] },
        winnerForm,
      ),
    ).toMatchObject({ error: "Game not found." });
    expect((await detail(form.gameId)).room?.label).toBe("12");
    await inServer((sql) => {
      expect(
        JSON.stringify(
          sql
            .exec(
              "SELECT result FROM mutations WHERE id LIKE ?",
              `%:${requestId}`,
            )
            .toArray(),
        ),
      ).not.toContain(winnerForm.room);
    });
  });

  const acceptGuest = (id: string) =>
    inServer((sql) => {
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('room-seat', ?, 'goalie', 'all', 'filled', 'other', 0)",
        id,
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id,person_id,seq,state,asked_at) VALUES ('room-seat','stranger',0,'accepted',0)",
      );
    });

  it("protects accepted guests, another team's members and a manager without a seat", async () => {
    const form = await setup("East");
    const id = form.gameId;
    await act("player", form);
    await acceptGuest(id);
    const guest = await workshop().player(actor("stranger"), "game", { id });
    expect(guest).toMatchObject({ game: { guest: { state: "accepted" } } });
    expect(guest).not.toHaveProperty("room");
    expect(JSON.stringify(guest)).not.toContain("Red Hawks");
    const guestPlan = (
      await workshop().mobileAgenda(actor("stranger"), "player")
    )?.entries[0]?.plan;
    expect(guestPlan).toMatchObject({ place: "Local Arena" });
    expect(guestPlan).not.toHaveProperty("room");
    expect(JSON.stringify(guestPlan)).not.toContain("Red Hawks");
    expect(
      await act("stranger", { ...form, roles: [teamRole], personId: "other" }),
    ).toMatchObject({ error: "Game not found." });
    const manager = actor("manager");
    const snap = (await workshop().gamedayGame(manager, id, null)).game;
    if (!snap || "unchanged" in snap)
      throw new Error("Missing manager's member view");
    expect(snap.room?.label).toBe("Red Hawks");
    const outside = { ...manager, roles: [managerRole] };
    expect(await workshop().mobileAgenda(outside, "gameday")).toBeNull();
    expect((await workshop().mobileAgenda(outside, "player"))?.entries).toEqual(
      [],
    );
    const redacted = (
      await workshop().gamedayGame(outside, id, snap.revision, snap.audience)
    ).game;
    expect(redacted).toMatchObject({ id });
    expect(redacted).not.toHaveProperty("room");
    expect(
      JSON.stringify((await workshop().gamedayHome(outside, "t1")).view),
    ).not.toContain("Red Hawks");
    expect(
      await workshop().playerAction(outside, {
        ...form,
        requestId: crypto.randomUUID(),
      }),
    ).toMatchObject({ error: "Game not found." });
    const another = await game();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO teams (id,name) VALUES ('room-opponent','Opponent')",
      );
      sql.exec(
        "UPDATE games SET team_id='room-opponent',rink='Local Arena' WHERE id=?",
        another,
      );
    });
    expect(await act("player", { ...form, gameId: another })).toMatchObject({
      error: "Game not found.",
    });
    expect(await act("player", { ...form, gameId: "unknown" })).toMatchObject({
      error: "Game not found.",
    });
  });

  it("refuses invalid room labels, a stale move or cancellation, an empty rink and an ended game", async () => {
    const form = await setup();
    const id = form.gameId;
    for (const room of [
      "",
      " ",
      "@everyone",
      "<@12345>",
      "https://example.org",
      "1\n2",
      "A\u202e1",
      "1".repeat(33),
      "0",
      "TBD",
      false,
    ]) {
      expect(await act("player", { ...form, room })).toMatchObject({
        field: "room",
      });
    }
    expect(await act("player", { ...form, revision: "forged" })).toMatchObject({
      field: "revision",
    });
    await act("player", form);
    const changed = {
      ...form,
      revision: (await detail(id)).room?.revision,
      room: "10",
    };
    await move(id);
    expect((await detail(id)).room).toMatchObject({
      label: null,
      reportedBy: null,
    });
    expect(await act("other", changed)).toMatchObject({ field: "revision" });
    await inServer((sql) => {
      const now = Math.floor(Date.now() / 1000);
      const report = () =>
        reportRoom(
          sql,
          id,
          "other",
          "10",
          teamRoom(sql, id, now)?.revision ?? "",
          now,
        );
      report();
      sql.exec("UPDATE games SET status='cancelled' WHERE id=?", id);
      expect(report).toThrow("closed");
      sql.exec("UPDATE games SET status='scheduled' WHERE id=?", id);
      expect(teamRoom(sql, id, now)?.label).toBeNull();
      sql.exec("UPDATE games SET rink='' WHERE id=?", id);
      expect(report).toThrow("closed");
      sql.exec(
        "UPDATE games SET rink='Local Arena',starts_at=?,ends_at=? WHERE id=?",
        now - 100,
        now + 20,
        id,
      );
      expect(report().label).toBe("10");
      expect(teamRoom(sql, id, now + 20)).toMatchObject({
        canReport: false,
        revision: "",
        label: null,
      });
      expect(() =>
        reportRoom(sql, id, "player", "11", "ignored", now + 20),
      ).toThrow("closed");
      sql.exec("UPDATE games SET archived_at=? WHERE id=?", now, id);
      expect(teamRoom(sql, id, now)).toBeUndefined();
      expect(report).toThrow("Game not found.");
    });
  });

  const feed = (
    id: string,
    lockerRoom: string | null,
    rink = "Local Arena",
    sheet = "",
  ) =>
    inServer((sql) => {
      const now = Math.floor(Date.now() / 1000);
      const startsAt = sql
        .exec<{ starts_at: number }>(
          "SELECT starts_at FROM games WHERE id=?",
          id,
        )
        .one().starts_at;
      sql.exec(
        "INSERT OR IGNORE INTO team_rink_teams (team_id,company,rink_team_id,name,season,confirmed_by,confirmed_at) VALUES ('t1','local',1,'Blue Team','winter','captain',0)",
      );
      applyRinkEvents(sql, {
        now,
        zone: "America/Los_Angeles",
        fetched: { local: true },
        events: [
          {
            id: "local:game",
            startsAt,
            endsAt: startsAt + 3600,
            rink,
            rinkId: null,
            sheet,
            home: { id: 2, name: "Wolves", lockerRoom: "Forbidden Room" },
            away: { id: 1, name: "Blue Team", lockerRoom },
            changedAt: now * 1000,
            fetchedAt: now * 1000,
          },
        ],
      });
      applyRinkGames(sql, now);
      return sql
        .exec(
          "SELECT locker_room,locker_by,gameday_revision FROM games WHERE id=?",
          id,
        )
        .one();
    });

  it("shows guests and staff the current posting and drops it when withdrawn", async () => {
    const { gameId: id } = await setup();
    await acceptGuest(id);
    const guest = () => workshop().player(actor("stranger"), "game", { id });
    const staff = { ...actor("manager"), roles: [managerRole] };
    const rally = async () =>
      (await workshop().gamedayGame(staff, id, null)).game;
    await feed(id, "LR17");
    expect(await guest()).toMatchObject({
      lockerRoom: "Locker room 17",
      game: { place: "Local Arena · Locker room 17" },
    });
    expect(await rally()).toMatchObject({ scheduleRoom: "LR17" });
    await feed(id, null);
    expect(await guest()).toMatchObject({
      lockerRoom: null,
      game: { place: "Local Arena" },
    });
    expect(await rally()).toMatchObject({
      scheduleRoom: null,
      lockerRoom: "LR17",
    });
    const revision = (await detail(id)).room?.revision;
    expect(
      await act("player", {
        action: "report-room",
        gameId: id,
        room: "Red Hawks",
        revision,
      }),
    ).toHaveProperty("result");
    for (const view of [await guest(), await rally()]) {
      expect(view).not.toHaveProperty("room");
      expect(JSON.stringify(view)).not.toContain("Red Hawks");
    }
  });

  it("sends just the active room label to members' device plans and verifies a reply against the same place", async () => {
    const form = await setup("East");
    const before = (await detail(form.gameId)).game;
    await act("other", form);
    const game = (await detail(form.gameId)).game;
    const read = (app: "player" | "gameday") =>
      workshop().mobileAgenda(
        actor(app === "player" ? "player" : "captain"),
        app,
      );
    for (const app of ["player", "gameday"] as const) {
      const agenda = await read(app);
      const plan = agenda?.entries[0]?.plan;
      expect(plan).toMatchObject({ place: "Local Arena", room: "Red Hawks" });
      expect(JSON.stringify(plan)).not.toContain("Other");
      expect(plan).not.toHaveProperty("reportedBy");
      if (app === "player" && agenda)
        expect(plan?.reply).toBe(replyKey(agenda.scope, game));
    }
    const answer = {
      action: "answer",
      gameId: form.gameId,
      status: "in",
      expectedVersion: null,
    };
    expect(
      await act("player", { ...answer, expectedFixture: fixtureKey(before) }),
    ).toMatchObject({ error: "Answers changed." });
    expect(
      await act("player", { ...answer, expectedFixture: fixtureKey(game) }),
    ).toMatchObject({ result: { answer: { status: "in" } } });
    await feed(form.gameId, "LR17");
    expect((await read("player"))?.entries[0]?.plan.room).toBe("LR17");
    expect((await read("gameday"))?.entries[0]?.plan.room).toBe("LR17");
    vi.setSystemTime(new Date("2030-01-02T00:05:00Z"));
    await inServer((sql) => {
      sql.exec("UPDATE games SET status='final' WHERE id=?", form.gameId);
    });
    for (const app of ["player", "gameday"] as const) {
      const returning = (await read(app))?.entries[0];
      expect(returning?.returnOnly).toBe(true);
      expect(returning?.plan).not.toHaveProperty("room");
    }
  });

  it("retires a report on a move and never revives it when a posting clears or returns", async () => {
    const form = await setup();
    const id = form.gameId;
    await act("player", form);
    await move(id, "2030-01-01", "15:15");
    expect((await detail(id)).room?.label).toBeNull();
    expect(await feed(id, "LR12")).toMatchObject({
      locker_room: "LR12",
      locker_by: "rink",
    });
    expect(await feed(id, null)).toMatchObject({
      locker_room: "LR12",
      locker_by: "rink",
    });
    const cleared = await detail(id);
    for (const app of ["player", "gameday"] as const) {
      const plan = (await workshop().mobileAgenda(actor("captain"), app))
        ?.entries[0]?.plan;
      expect(plan).toMatchObject({ place: "Local Arena" });
      expect(plan).not.toHaveProperty("room");
    }
    expect(cleared).toMatchObject({
      lockerRoom: null,
      hero: { lockerRoom: null },
      game: { place: "Local Arena" },
      room: { label: null, source: null, canReport: true, reportedBy: null },
    });
    const updated = { ...form, room: "12", revision: cleared.room?.revision };
    expect(await act("other", updated)).toMatchObject({
      result: { room: { source: "team", reportedBy: "Other" } },
    });
    const shared = (await detail(id)).room;
    await feed(id, "LR12");
    expect((await detail(id)).room).toMatchObject({
      label: "LR12",
      source: "official",
      reportedBy: null,
      canReport: false,
    });
    await feed(id, null);
    expect((await detail(id)).room).toMatchObject({
      label: null,
      reportedBy: null,
      canReport: true,
    });
    expect(
      await act("player", { ...updated, revision: shared?.revision }),
    ).toMatchObject({ field: "revision" });
  });

  it("includes a hand-added teammate with an account and rejects an unlinked roster entry", async () => {
    const form = await setup();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO people(id,name,number) VALUES ('unlinked','New player','')",
      );
      sql.exec(
        "INSERT INTO team_players (team_id,person_id,added_by,added_at) VALUES ('t1','stranger','captain',0), ('t1','unlinked','captain',0)",
      );
      expect(() =>
        reportRoom(
          sql,
          form.gameId,
          "unlinked",
          "11",
          form.revision,
          Math.floor(Date.now() / 1000),
        ),
      ).toThrow("Game not found.");
    });
    expect(await act("stranger", form)).toMatchObject({
      result: { room: { label: "Red Hawks", reportedBy: "Stranger" } },
    });
  });

  it("gives the rink's own side priority over a report and an unreviewed staff edit, including stale retries", async () => {
    const form = { ...(await setup("East")), requestId: crypto.randomUUID() };
    const id = form.gameId;
    // More than three hours before puck drop the staff edit stays open for review.
    vi.setSystemTime(new Date("2030-01-01T19:00:00Z"));
    await inServer((sql) => {
      for (const post of [cardPostId(id), `ca:${id}:card`])
        sql.exec(
          "INSERT INTO posts(id,kind,channel_id,expires_at,publish_at,next_attempt,module,subject) VALUES (?,'game-card','c',0,0,0,'team',?)",
          post,
          id,
        );
    });
    const revisions = () =>
      inServer((sql) =>
        sql
          .exec<{ revision: number }>(
            "SELECT revision FROM posts WHERE subject=? ORDER BY id",
            id,
          )
          .toArray()
          .map((row) => row.revision),
      );
    await act("player", form);
    // The team's ticket says the room, so a report edits it; the Captain's card does not.
    expect(await revisions()).toEqual([0, 1]);
    const shared = (await detail(id)).room;
    expect(shared?.source).toBe("team");
    const staff = await feed(id, "LR17");
    expect(staff).toMatchObject({ locker_room: "East", locker_by: "person" });
    expect(await feed(id, "LR17")).toEqual(staff);
    expect(await revisions()).toEqual([1, 2]);
    const official = {
      label: "LR17",
      source: "official",
      canReport: false,
      reportedBy: null,
      reportedAt: null,
    };
    expect(await detail(id)).toMatchObject({
      room: official,
      lockerRoom: "Locker room 17",
    });
    expect(await act("player", form)).toMatchObject({
      result: { room: official },
    });
    expect(
      await act("other", { ...form, room: "West", revision: shared?.revision }),
    ).toMatchObject({ error: "The rink posted a room." });
    expect(
      (await workshop().gamedayGame(actor("captain"), id, null)).game,
    ).toMatchObject({ lockerRoom: "East", room: official });
    await feed(id, null);
    expect((await detail(id)).room).toMatchObject({
      source: "schedule",
      label: "East",
      reportedBy: null,
      canReport: true,
    });
    expect(
      await act("other", { ...form, room: "West", revision: shared?.revision }),
    ).toMatchObject({ field: "revision" });
    const fresh = (await detail(id)).room;
    expect(
      await act("other", {
        action: "report-room",
        gameId: id,
        room: "12",
        revision: fresh?.revision,
      }),
    ).toHaveProperty("result");
    vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
    await inServer((sql) => {
      expect(settleDueReviews(sql, Math.floor(Date.now() / 1000))).toBe(0);
      expect(
        sql
          .exec("SELECT locker_room,locker_by FROM games WHERE id=?", id)
          .one(),
      ).toEqual({ locker_room: "East", locker_by: "person" });
      expect(
        sql
          .exec(
            "SELECT decision FROM league_review WHERE game_id=? AND field='locker_room'",
            id,
          )
          .one().decision,
      ).toBe("closed");
      expect(scheduleRoom(sql, id)).toBe("East");
    });
    expect((await detail(id)).room).toMatchObject({
      source: "team",
      label: "12",
      reportedBy: "Other",
    });
    expect(await revisions()).toEqual([2, 4]);
  });

  it("retires the survivor's prior report and old forms when a merged game contributes a posting", async () => {
    const form = await setup();
    await act("player", form);
    const old = (await detail(form.gameId)).room;
    const absorbed = await game();
    await feed(absorbed, "LR15");
    await inServer((sql) => {
      moveDependents(sql, absorbed, form.gameId);
      sql.exec("DELETE FROM games WHERE id=?", absorbed);
      expect(
        sql
          .exec(
            "SELECT label FROM game_room_reports WHERE game_id=?",
            form.gameId,
          )
          .one().label,
      ).toBeNull();
    });
    expect((await detail(form.gameId)).room).toMatchObject({
      label: "LR15",
      source: "official",
      reportedBy: null,
    });
    await feed(form.gameId, null);
    expect((await detail(form.gameId)).room).toMatchObject({
      label: null,
      canReport: true,
    });
    expect(
      await act("player", { ...form, room: "14", revision: old?.revision }),
    ).toMatchObject({ field: "revision" });
  });

  it("ignores sticky assignments from a previous venue without rejecting aliases or clearing the new team's room", async () => {
    const { gameId } = await setup();
    const change = (rink: string) =>
      workshop().submitGameday(actor("captain"), {
        opId: crypto.randomUUID(),
        action: "game-edit",
        gameId,
        rink,
      });
    const post = (label: string) =>
      feed(gameId, label, "Kraken Community Iceplex", "Rink 2");
    await post("LR17");
    expect(await change("KCI, Smartsheet")).toHaveProperty("result");
    expect((await detail(gameId)).room).toMatchObject({
      source: "official",
      label: "LR17",
    });
    expect(await change("Kent Valley Ice Centre")).toHaveProperty("result");
    const moved = (await detail(gameId)).room;
    expect(moved).toMatchObject({ label: null, canReport: true });
    expect(
      await act("player", {
        action: "report-room",
        gameId,
        room: "11",
        revision: moved?.revision,
      }),
    ).toHaveProperty("result");
    await post("LR18");
    expect(await detail(gameId)).toMatchObject({
      game: { rink: "Kent Valley Ice Centre" },
      room: { label: "11", source: "team" },
    });
    expect(await inServer((sql) => scheduleRoom(sql, gameId))).toBeNull();
    await feed(gameId, "10", "Kent Valley");
    expect((await detail(gameId)).room).toMatchObject({
      source: "official",
      label: "10",
      reportedBy: null,
    });
  });
});

describe("player actions", () => {
  beforeEach(seed);

  it("duplicate requestId applies once", async () => {
    const id = await game();
    const requestId = crypto.randomUUID();
    const first = await act(
      "player",
      { action: "answer", gameId: id, status: "in" },
      requestId,
    );
    const second = await act(
      "player",
      { action: "answer", gameId: id, status: "in" },
      requestId,
    );
    expect(second).toEqual(first);
    const rows = await inServer((sql) =>
      sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM availability_log WHERE game_id = ?",
          id,
        )
        .one(),
    );
    expect(rows.n).toBe(1);
    // The same id with another body is out of date, never a second write.
    expect(
      await refusal(
        "player",
        { action: "answer", gameId: id, status: "out" },
        requestId,
      ),
    ).toBe("This request is out of date.");
    expect((await mine("player", id))?.status).toBe("in");
  });

  it("two answers from two devices at once end in one row and one card revision per change", async () => {
    const id = await game();
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active, revision) VALUES (?, 'game-card', 'c', 'm', 0, 0, 0, 'team', ?, 1, 0)",
        cardPostId(id),
        id,
      ),
    );
    const results = await Promise.all([
      act("player", { action: "answer", gameId: id, status: "in" }),
      act("player", { action: "answer", gameId: id, status: "maybe" }),
    ]);
    expect(results.every((r) => !("error" in r))).toBe(true);
    const state = await inServer((sql) => ({
      rows: sql
        .exec<{ status: string }>(
          "SELECT status FROM availability WHERE game_id = ? AND person_id = 'player'",
          id,
        )
        .toArray(),
      log: sql
        .exec<{ status: string }>(
          "SELECT status FROM availability_log WHERE game_id = ? AND person_id = 'player' ORDER BY rowid",
          id,
        )
        .toArray(),
      revision: sql
        .exec<{ revision: number }>(
          "SELECT revision FROM posts WHERE subject = ?",
          id,
        )
        .one().revision,
    }));
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]?.status).toBe(state.log.at(-1)?.status);
    expect(state.revision).toBe(state.log.length);
  });

  it("an answer replayed after the server restarts returns the stored result and writes nothing more", async () => {
    const id = await game();
    const requestId = crypto.randomUUID();
    const body = { action: "answer", gameId: id, status: "in" };
    const first = await act("player", body, requestId);
    const log = () =>
      inServer((sql) =>
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM availability_log WHERE game_id = ?",
            id,
          )
          .one(),
      );
    await evictDurableObject(workshop());
    expect(await act("player", body, requestId)).toEqual(first);
    expect((await log()).n).toBe(1);
    expect((await mine("player", id))?.status).toBe("in");
  });

  it("two players taking one open duty at once leave one holder", async () => {
    const id = await game();
    await inServer((sql) => saveDutiesOn(sql, "t1", ["beer"]));
    for (const who of ["player", "captain"] as const)
      await act(who, { action: "answer", gameId: id, status: "in" });
    expect((await detail(id)).duties[0]).toMatchObject({ mayTake: true });
    const take = {
      action: "take-duty",
      gameId: id,
      duty: "beer",
      version: (await detail(id)).duties[0]?.version,
      // Named in the body, and ignored: the taker is whoever is signed in.
      personId: "captain",
    };
    const out = await Promise.all([act("player", take), act("captain", take)]);
    expect(out.filter((one) => "error" in one)).toHaveLength(1);
    const winner = "error" in (out[0] as object) ? "captain" : "player";
    expect((await detail(id)).duties[0]?.personId).toBe(winner);
    expect((await detail(id)).duties[0]).toMatchObject({ mayTake: false });
    expect(await refusal("stranger", take)).toMatch(
      /Profile not found|Game not found/,
    );
  });

  it("player cannot Move in (unknown action, the same for everyone)", async () => {
    const id = await game();
    for (const action of [
      "move-in",
      "set-duty",
      "ask-start",
      "nudge",
      "answer-for",
    ])
      for (const who of ["player", "captain"] as const)
        expect(
          await refusal(who, { action, gameId: id, personId: "player" }),
        ).toBe("Unknown action.");
    expect(await mine("player", id)).toBeNull();
    expect(() => parsePlayerAction({ action: "move-in" })).toThrow(
      "Unknown action.",
    );
  });

  it("a game that is not the player's is not found", async () => {
    const id = await game();
    expect(
      await refusal("stranger", { action: "answer", gameId: id, status: "in" }),
    ).toMatch(/Profile not found|Game not found/);
    expect(
      await refusal("player", {
        action: "answer",
        gameId: "nope",
        status: "in",
      }),
    ).toBe("Game not found.");
  });

  it("a second device's stale answer follows the domain's rule", async () => {
    const id = await game();
    const first = await act("player", {
      action: "answer",
      gameId: id,
      status: "in",
    });
    const version = (await mine("player", id))?.version ?? -1;
    expect(first).toHaveProperty("result");
    await act("player", { action: "answer", gameId: id, status: "maybe" });
    // A device that still holds the old version is told the answer changed.
    expect(
      await refusal("player", {
        action: "answer",
        gameId: id,
        status: "out",
        expectedVersion: version,
      }),
    ).toBe("Answers changed.");
    expect((await mine("player", id))?.status).toBe("maybe");
    // Without a version the last write wins.
    await act("player", { action: "answer", gameId: id, status: "out" });
    expect((await mine("player", id))?.status).toBe("out");
  });

  describe("when the captain changes the date", () => {
    afterEach(() => expect(outbound).not.toHaveBeenCalled());

    it.each(["in", "maybe", "out"])(
      "can withdraw a previous %s on the first try",
      async (status) => {
        const id = await gameDay();
        await act("player", { action: "answer", gameId: id, status });
        await move(id, "2030-01-01", "16:00");
        const before = (await detail(id)).game;
        expect(before).toMatchObject({
          reconfirm: false,
          mine: { status, version: 0 },
        });
        await move(id);
        const moved = (await detail(id)).game;
        expect(moved).toMatchObject({
          reconfirm: true,
          mine: { status, version: 0 },
          previousStartsAt: before.startsAt,
        });
        const out = await act("player", {
          action: "answer",
          gameId: id,
          status: "out",
          expectedVersion: moved.mine?.version ?? null,
          expectedStartsAt: moved.startsAt,
        });
        expect(out).toMatchObject({
          result: { answer: { status: "out", version: 1 } },
        });
        expect((await detail(id)).game).toMatchObject({
          reconfirm: false,
          mine: { status: "out" },
        });
      },
    );

    it.each(["in", "maybe", "out"])(
      "returns the actual confirmation for %s",
      async (status) => {
        const id = await gameDay();
        await act("player", { action: "answer", gameId: id, status });
        await move(id);
        const result = await act("player", {
          action: "still-in",
          gameId: id,
          expectedVersion: 0,
        });
        expect(result).toMatchObject({
          result: {
            answer: { status: status === "maybe" ? "maybe" : "in", version: 1 },
          },
        });
        expect((await detail(id)).game.reconfirm).toBe(false);
      },
    );

    it("checks a notification's rink and start inside the reply transaction", async () => {
      const id = await gameDay();
      const before = (await detail(id)).game;
      const reply = {
        action: "answer",
        gameId: id,
        status: "in",
        expectedVersion: null,
        expectedStartsAt: before.startsAt,
        expectedFixture: fixtureKey(before),
      };
      await inServer((sql) => {
        sql.exec("UPDATE games SET rink='West rink' WHERE id=?", id);
      });
      expect(await refusal("player", reply)).toBe("Answers changed.");
      expect(await mine("player", id)).toBeFalsy();
      const latest = (await detail(id)).game;
      expect(
        await act("player", { ...reply, expectedFixture: fixtureKey(latest) }),
      ).toMatchObject({ result: { answer: { status: "in" } } });
    });

    it("allows one reply across simultaneous confirmation and withdrawal", async () => {
      const id = await gameDay();
      await act("player", { action: "answer", gameId: id, status: "in" });
      await move(id);
      const seen = {
        gameId: id,
        expectedVersion: 0,
        expectedStartsAt: (await detail(id)).game.startsAt,
      };
      const replies = await Promise.all([
        act("player", { action: "answer", status: "out", ...seen }),
        act("player", { action: "still-in", ...seen }),
      ]);
      expect(replies.filter((reply) => "result" in reply)).toHaveLength(1);
      expect(replies).toContainEqual(
        expect.objectContaining({ error: "Answers changed." }),
      );
      expect(await refusal("player", { action: "still-in", ...seen })).toBe(
        "Answers changed.",
      );
      expect(await mine("player", id)).toMatchObject({
        version: 1,
        reconfirm: 0,
      });
    });

    it("replays a saved reply after another move but rejects a fresh write for the previous start", async () => {
      const id = await gameDay();
      await act("player", { action: "answer", gameId: id, status: "maybe" });
      await move(id);
      const expectedStartsAt = (await detail(id)).game.startsAt;
      const key = crypto.randomUUID();
      const reply = {
        action: "still-in",
        gameId: id,
        expectedVersion: 0,
        expectedStartsAt,
      };
      const saved = await act("player", reply, key);
      expect(saved).toMatchObject({
        result: { answer: { status: "maybe", version: 1 } },
      });
      await move(id, "2030-01-03");
      expect(await act("player", reply, key)).toEqual(saved);
      for (const change of [
        { action: "still-in" },
        { action: "answer", status: "out" },
      ]) {
        expect(
          await refusal("player", {
            ...change,
            gameId: id,
            expectedVersion: 1,
            expectedStartsAt,
          }),
        ).toBe("Answers changed.");
      }
      expect(await mine("player", id)).toMatchObject({
        status: "maybe",
        version: 1,
        reconfirm: 1,
      });
    });
  });

  it("asks before giving up a published place and checks the original version on confirmation", async () => {
    const id = await gameDay();
    await act("player", { action: "answer", gameId: id, status: "in" });
    await publish(id);
    const out = {
      action: "answer",
      gameId: id,
      status: "out",
      expectedVersion: 0,
    };
    expect(await act("player", out)).toMatchObject({ field: "confirmed" });
    expect(await mine("player", id)).toMatchObject({
      status: "in",
      version: 0,
    });
    await act("player", {
      action: "note",
      gameId: id,
      note: "Back by 8",
      timing: "early",
    });
    expect(await refusal("player", { ...out, confirmed: true })).toBe(
      "Answers changed.",
    );
    expect(
      await act("player", { ...out, expectedVersion: 1, confirmed: true }),
    ).toMatchObject({
      result: {
        answer: { status: "out", timing: "on_time", note: "Back by 8" },
      },
    });
  });

  it("answer when the game is full lands on the waitlist exactly as from Discord", async () => {
    const [viaDiscord, viaWeb] = [await game(), await game()];
    await inServer((sql) => {
      saveGameSettings(sql, "t1", { max_skaters: 1 });
      for (const id of [viaDiscord, viaWeb])
        answer(
          sql,
          {
            personId: "captain",
            rank: () => "captain",
            onTeam: () => true,
          },
          Math.floor(Date.now() / 1000),
          { gameId: id, status: "in" },
        );
    });
    await workshop().handle(
      interaction({
        member: member("player"),
        channel_id: channelId,
        type: 3,
        message: { id: "100000000000000050", flags: 64 },
        data: { custom_id: `tm:game:${viaDiscord}:in` },
      }),
    );
    await act("player", { action: "answer", gameId: viaWeb, status: "in" });
    const shape = (id: string) =>
      inServer((sql) => {
        const row = answerOf(sql, id, "player");
        return {
          status: row?.status,
          timing: row?.timing,
          note: row?.note,
          waiting: row?.wait_seq !== null,
          places: waitingFor(sql, id).map((w) => `${w.personId}:${w.place}`),
        };
      });
    const discord = await shape(viaDiscord);
    expect(discord.places).toEqual(["player:1"]);
    expect(await shape(viaWeb)).toEqual(discord);
  });

  it("a note can set the timing, as Discord's note form does", async () => {
    const id = await game();
    await act("player", { action: "answer", gameId: id, status: "in" });
    for (const timing of ["early", "late_early", "late", "on_time"]) {
      await act("player", {
        action: "note",
        gameId: id,
        note: "Gate",
        timing,
      });
      const row = await mine("player", id);
      expect(row?.timing).toBe(timing);
      expect(row?.note).toBe("Gate");
    }
    await act("player", {
      action: "note",
      gameId: id,
      note: "Gate",
      timing: "late",
    });
    await act("player", { action: "note", gameId: id, note: "Same" });
    expect((await mine("player", id))?.timing).toBe("late");
    expect(
      await refusal("player", {
        action: "note",
        gameId: id,
        note: "x",
        timing: "sideways",
      }),
    ).toBeTruthy();
  });

  it("note, running late and still in go through the same answer", async () => {
    const id = await gameDay();
    expect(
      await refusal("player", { action: "running-late", gameId: id }),
    ).toBe("Answer in first");
    await act("player", { action: "answer", gameId: id, status: "in" });
    await act("player", { action: "running-late", gameId: id });
    expect((await mine("player", id))?.timing).toBe("late");
    await act("player", { action: "note", gameId: id, note: "Back door" });
    expect((await mine("player", id))?.note).toBe("Back door");
    await act("player", { action: "answer", gameId: id, status: "maybe" });
    await act("player", { action: "still-in", gameId: id });
    expect((await mine("player", id))?.status).toBe("maybe");
  });

  describe("running late says how late", () => {
    const state = async (id: string) => {
      const row = await inServer((sql) =>
        sql
          .exec<{
            timing: string;
            running_late_at: number | null;
            running_late_minutes: number | null;
          }>(
            "SELECT timing, running_late_at, running_late_minutes FROM availability WHERE game_id = ? AND person_id = 'player'",
            id,
          )
          .one(),
      );
      return row;
    };
    it.each([5, 10, 15, 20, 30])("takes %i minutes", async (minutes) => {
      const id = await gameDay();
      await act("player", { action: "answer", gameId: id, status: "in" });
      const out = await act("player", {
        action: "running-late",
        gameId: id,
        minutes,
      });
      expect("error" in out).toBe(false);
      expect(await state(id)).toMatchObject({
        timing: "late",
        running_late_minutes: minutes,
      });
      expect((await state(id)).running_late_at).toBeGreaterThan(0);
    });

    it.each([0, 1, 7, 25, 31, 60, -5, 10.5, "10", null])(
      "refuses %s",
      async (minutes) => {
        const id = await gameDay();
        await act("player", { action: "answer", gameId: id, status: "in" });
        expect(
          await refusal("player", {
            action: "running-late",
            gameId: id,
            minutes,
          }),
        ).toBe("Choose how late.");
        expect((await state(id)).timing).toBe("on_time");
      },
    );

    it("without minutes behaves as before", async () => {
      const id = await gameDay();
      await act("player", { action: "answer", gameId: id, status: "in" });
      await act("player", { action: "running-late", gameId: id });
      expect(await state(id)).toMatchObject({
        timing: "late",
        running_late_minutes: null,
      });
    });

    it("updates when pressed again with another value, and keeps it through a note", async () => {
      const id = await gameDay();
      await act("player", { action: "answer", gameId: id, status: "in" });
      await act("player", { action: "running-late", gameId: id, minutes: 10 });
      const first = await state(id);
      const version = (await mine("player", id))?.version;
      await act("player", { action: "running-late", gameId: id, minutes: 20 });
      expect((await state(id)).running_late_minutes).toBe(20);
      expect((await mine("player", id))?.version).toBe((version ?? 0) + 1);
      await act("player", { action: "note", gameId: id, note: "Traffic" });
      expect((await state(id)).running_late_minutes).toBe(20);
      expect(first.running_late_minutes).toBe(10);
    });

    it("on-time clears both and leaves the answer alone", async () => {
      const id = await gameDay();
      await act("player", { action: "answer", gameId: id, status: "in" });
      await act("player", { action: "running-late", gameId: id, minutes: 15 });
      await act("player", { action: "on-time", gameId: id });
      expect(await state(id)).toEqual({
        timing: "on_time",
        running_late_at: null,
        running_late_minutes: null,
      });
      expect((await mine("player", id))?.status).toBe("in");
      expect(
        await refusal("player", { action: "on-time", gameId: "nope" }),
      ).not.toBe("");
    });

    it("answering Out clears it", async () => {
      const id = await gameDay();
      await act("player", { action: "answer", gameId: id, status: "in" });
      await act("player", { action: "running-late", gameId: id, minutes: 15 });
      await act("player", { action: "answer", gameId: id, status: "out" });
      expect(await state(id)).toMatchObject({
        running_late_at: null,
        running_late_minutes: null,
      });
    });

    it("a replayed request id writes once", async () => {
      const id = await gameDay();
      await act("player", { action: "answer", gameId: id, status: "in" });
      const requestId = crypto.randomUUID();
      const body = { action: "running-late", gameId: id, minutes: 10 };
      await act("player", body, requestId);
      const version = (await mine("player", id))?.version;
      await act("player", { ...body, minutes: 30 }, requestId);
      expect((await mine("player", id))?.version).toBe(version);
      expect((await state(id)).running_late_minutes).toBe(10);
    });

    it("is for game day: the day before is refused, game day is allowed", async () => {
      const before = await game();
      await act("player", { action: "answer", gameId: before, status: "in" });
      for (const body of [
        { action: "running-late", minutes: 10 },
        { action: "on-time" },
      ])
        expect(await refusal("player", { ...body, gameId: before })).toBe(
          RUNNING_LATE_GAME_DAY,
        );
      expect((await state(before)).timing).toBe("on_time");
      const today = await gameDay();
      await act("player", { action: "answer", gameId: today, status: "in" });
      expect(
        "error" in
          (await act("player", {
            action: "running-late",
            gameId: today,
            minutes: 10,
          })),
      ).toBe(false);
      expect((await state(today)).running_late_minutes).toBe(10);
    });
  });

  describe("game day transitions", () => {
    afterEach(() => expect(outbound).not.toHaveBeenCalled());
    it("keeps today's game above yesterday's final through puck drop", async () => {
      const id = await gameDay();
      const last = await game();
      const starts = Date.parse("2030-01-01T18:00:00Z") / 1000;
      vi.setSystemTime((starts - 7200) * 1000);
      await inServer((sql) => {
        sql.exec(
          "UPDATE games SET starts_at=?,ends_at=?,local_time='10:00' WHERE id=?",
          starts,
          starts + 3600,
          id,
        );
        sql.exec(
          "UPDATE games SET starts_at=?,ends_at=?,local_date='2029-12-31',local_time='20:00',status='final',goals_for=2,goals_against=1 WHERE id=?",
          starts - 14 * 3600,
          starts - 13 * 3600,
          last,
        );
      });
      const home = () =>
        workshop().player(actor("player"), "home", {}) as Promise<PlayerHome>;
      expect(await home()).toMatchObject({
        hero: { game: { id }, stage: "day" },
        lastGame: { id: last },
      });
      vi.setSystemTime(starts * 1000);
      expect(await home()).toMatchObject({
        hero: { game: { id }, stage: "started" },
        lastGame: { id: last },
      });
    });
    it("allows a 60 character timing note before 6, but quantified delays only from 6 to puck drop", async () => {
      const id = await gameDay();
      vi.setSystemTime(new Date("2030-01-01T13:59:00Z"));
      await act("player", { action: "answer", gameId: id, status: "in" });
      const late = { action: "running-late", gameId: id, minutes: 15 };
      const note = {
        action: "note",
        gameId: id,
        timing: "late_early",
        note: "a".repeat(60),
      };
      expect(
        await act("player", { ...note, note: `${note.note}b` }),
      ).toHaveProperty("error");
      expect(await act("player", note)).toMatchObject({
        result: { answer: { note: note.note, timing: "late_early" } },
      });
      expect(await refusal("player", late)).toBe(RUNNING_LATE_GAME_DAY);
      for (const t of ["14:00", "22:59"]) {
        vi.setSystemTime(new Date(`2030-01-01T${t}:00Z`));
        expect((await detail(id)).runningLate).toBe(true);
        expect(await act("player", late)).toHaveProperty("result");
      }
      vi.setSystemTime(new Date("2030-01-01T23:00:00Z"));
      expect((await detail(id)).runningLate).toBe(false);
      for (const action of ["running-late", "on-time"])
        expect(await refusal("player", { ...late, action })).toBe(
          "Answers closed",
        );
    });
    /** The player waits behind a full bench, ten minutes late, when the place is lost on the day. */
    const waitingLate = async (holder: Name) => {
      const id = await gameDay();
      await inServer((sql) => saveGameSettings(sql, "t1", { max_skaters: 1 }));
      await act(holder, { action: "answer", gameId: id, status: "in" });
      expect(
        await act("player", {
          action: "answer",
          gameId: id,
          status: "in",
          expectedVersion: null,
        }),
      ).toMatchObject({ result: { answer: { waitlisted: 1 } } });
      expect((await detail(id)).game.waitlist).toMatchObject({ place: 1 });
      await act("player", { action: "running-late", gameId: id, minutes: 10 });
      await act(holder, { action: "answer", gameId: id, status: "out" });
      return id;
    };
    /** In with the same delay, which a withdrawal clears. */
    const keptUntilOut = async (id: string) => {
      const promoted = (await detail(id)).game;
      expect(promoted).toMatchObject({
        waitlist: null,
        mine: { status: "in", runningLate: { minutes: 10 } },
      });
      await act("player", {
        action: "answer",
        gameId: id,
        status: "out",
        expectedVersion: promoted.mine?.version,
      });
      expect((await detail(id)).game).toMatchObject({
        waitlist: null,
        mine: { status: "out", runningLate: null },
      });
    };

    it("preserves a waiting player's delay when the Captain moves them in, then clears it on withdrawal", async () => {
      const id = await waitingLate("captain");
      expect((await detail(id)).game).toMatchObject({
        waitlist: { place: 1 },
        mine: { status: "in", runningLate: { minutes: 10 } },
      });
      expect(
        await workshop().gamedayBenchAction(actor("captain"), {
          requestId: crypto.randomUUID(),
          team: "t1",
          game: id,
          action: "move-in",
          personId: "player",
        }),
      ).toMatchObject({ result: { saved: true, changed: true } });
      await keptUntilOut(id);
    });

    it("preserves it too where the team has nobody to ask and the place fills by itself", async () => {
      const id = await waitingLate("other");
      await inServer((sql) =>
        settleSeats(sql, id, Math.floor(Date.now() / 1000), true),
      );
      await keptUntilOut(id);
    });
  });

  it("skip-games answers a range out as an away answer, for the player's own games only", async () => {
    const id = await game();
    const out = await act("player", { action: "skip-games", gameIds: [id] });
    expect(out).toEqual({ result: { skipped: 1 } });
    expect(await mine("player", id)).toMatchObject({
      status: "out",
      source: "away",
    });
    expect(
      await refusal("player", {
        action: "skip-games",
        from: "2030-01-01",
        to: "2029-01-01",
      }),
    ).toBe("Choose the games to skip");
  });

  describe("skipping games", () => {
    const listing = (team?: string) =>
      workshop().player(
        actor("player"),
        "games",
        team ? { team } : {},
      ) as Promise<PlayerGames>;
    afterEach(() => expect(outbound).not.toHaveBeenCalled());

    it("uses the selected team and each game's local date even with a second team", async () => {
      const first = await gameDay();
      const next = await game();
      const east = await game();
      const second = await game();
      const secondRole = "100000000000000083";
      const both = { ...actor("player"), roles: [teamRole, secondRole] };
      const skip = (body: Record<string, unknown>) =>
        workshop().playerAction(both, {
          requestId: crypto.randomUUID(),
          ...body,
        });
      await inServer((sql) => {
        sql.exec("INSERT INTO teams (id,name) VALUES ('t2','Second team')");
        sql.exec(
          "INSERT INTO team_roles (team_id,role_id,confirmed_by,confirmed_at) VALUES ('t2',?,'test',0)",
          secondRole,
        );
        sql.exec("UPDATE games SET team_id='t2' WHERE id=?", second);
        sql.exec("UPDATE games SET time_zone='Asia/Tokyo' WHERE id=?", east);
      });
      const games = (await workshop().player(both, "games", {
        team: "t1",
      })) as PlayerGames;
      expect(games.teams.map((team) => team.id)).toContain("t2");
      expect(games.skip?.map((g) => g.id).sort()).toEqual(
        [first, next, east].sort(),
      );
      const range = {
        action: "skip-games",
        teamId: "t1",
        from: "2030-01-01",
        to: "2030-01-02",
      };
      expect(await skip({ ...range, gameIds: [first, second] })).toHaveProperty(
        "error",
      );
      expect(await skip({ ...range, gameIds: [first, east] })).toHaveProperty(
        "error",
      );
      expect(await mine("player", first)).toBeFalsy();
      expect(await skip(range)).toEqual({ result: { skipped: 2 } });
      for (const id of [first, next])
        expect(await mine("player", id)).toMatchObject({ source: "away" });
      for (const id of [second, east])
        expect(await mine("player", id)).toBeFalsy();
    });

    it("offers all eligible games beyond the ordinary list and skips every selection beyond 25", async () => {
      const id = await gameDay();
      await inServer((sql) => {
        for (let i = 1; i <= 100; i++)
          sql.exec(
            `INSERT INTO games (id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
          SELECT ?,team_id,starts_at+?,ends_at+?,time_zone,local_date,local_time,opponent,source,status,0,0 FROM games WHERE id=?`,
            `next${i}`,
            i * 60,
            i * 60,
            id,
          );
      });
      const all = await listing();
      expect(all.games).toHaveLength(60);
      expect(all.skip).toHaveLength(101);
      const ids = all.skip?.slice(0, 27).map((g) => g.id);
      expect(
        await act("player", { action: "skip-games", gameIds: ids }),
      ).toEqual({ result: { skipped: 27 } });
      expect(
        await act("player", {
          action: "skip-games",
          from: "2030-01-01",
          to: "2030-01-01",
        }),
      ).toEqual({ result: { skipped: 101 } });
      expect(await mine("player", "next100")).toMatchObject({ source: "away" });
    });

    it("requires confirmation for every published withdrawal and refuses stale snapshots as a whole", async () => {
      const first = await gameDay();
      const last = await game();
      await act("player", { action: "answer", gameId: last, status: "in" });
      await publish(last);
      const games = (await listing()).skip ?? [];
      expect(games).toMatchObject([
        { id: first, published: false, version: null },
        { id: last, published: true, version: 0 },
      ]);
      const skip = {
        action: "skip-games",
        gameIds: [first, last],
        expected: games.map(({ version, startsAt, published }) => ({
          version,
          startsAt,
          published,
        })),
      };
      expect(await act("player", skip)).toMatchObject({ field: "confirmed" });
      expect(
        await act("player", {
          action: "skip-games",
          from: "2030-01-01",
          to: "2030-01-02",
        }),
      ).toMatchObject({ field: "confirmed" });
      expect(await mine("player", first)).toBeFalsy();
      await act("player", { action: "note", gameId: last, note: "New note" });
      expect(await refusal("player", { ...skip, confirmed: true })).toBe(
        "Answers changed.",
      );
      expect(await mine("player", first)).toBeFalsy();
      expect(
        await act("player", {
          ...skip,
          expected: (await listing()).skip,
          confirmed: true,
        }),
      ).toEqual({ result: { skipped: 2 } });
      expect(await mine("player", last)).toMatchObject({
        source: "away",
        status: "out",
      });
    });

    it("turns an ordinary Out into an away answer that survives a date move", async () => {
      const id = await gameDay();
      await act("player", { action: "answer", gameId: id, status: "out" });
      await act("player", { action: "skip-games", gameIds: [id] });
      await move(id);
      expect((await detail(id)).game).toMatchObject({
        reconfirm: false,
        mine: { away: true, status: "out" },
      });
    });
  });

  it("appeal records my own suspension once and nobody else's", async () => {
    const id = await inServer((sql) => {
      const made = applyDisciplineAction(
        {
          sql,
          who: {
            access: { manager: true },
            actorId: "boss",
            rank: () => null,
          },
          personId: undefined,
          now: Math.floor(Date.now() / 1000),
          zone: "America/Los_Angeles",
        },
        { action: "susp-add", teamId: "t1", personId: "player", games: 3 },
      );
      return made.suspensionId as string;
    });
    const read = async (n: Name) =>
      (
        (await workshop().player(actor(n), "me")) as unknown as {
          discipline: {
            suspensions: {
              id: string;
              appealSentOn: string | null;
              version: number;
            }[];
          } | null;
        }
      ).discipline;
    const mineNow = await read("player");
    expect(mineNow?.suspensions).toMatchObject([{ id, appealSentOn: null }]);
    expect(await read("other")).toBeNull();
    const body = { action: "appeal", id, expectedVersion: 0 };
    expect(await refusal("other", body)).toMatch(/Only the player/);
    // A Captain and a manager keep their access elsewhere; here the record is the player's own.
    const written = () =>
      inServer((sql) =>
        sql
          .exec(
            "SELECT version, appeal_sent_on FROM suspensions WHERE id = ?",
            id,
          )
          .toArray(),
      );
    const before = await written();
    for (const n of ["captain", "manager"] as const)
      expect(await refusal(n, body)).toMatch(/Only the player/);
    expect(await written()).toEqual(before);
    const requestId = crypto.randomUUID();
    const first = await act("player", body, requestId);
    expect(first).toEqual({ result: { saved: true } });
    expect(await act("player", body, requestId)).toEqual(first);
    expect((await read("player"))?.suspensions[0]?.appealSentOn).toBeTruthy();
    expect(await refusal("player", { ...body, expectedVersion: 0 })).toMatch(
      /changed/,
    );
    expect(() => parsePlayerAction({ action: "appeal", id })).toThrow();
  });

  it("phone-save cannot set someone else's number", async () => {
    await act("other", { action: "phone-save", phone: "206 555 0101" });
    const before = await inServer((sql) =>
      sql.exec("SELECT person_id, phone FROM person_phones").toArray(),
    );
    await act("player", {
      action: "phone-save",
      phone: "206 555 0199",
      personId: "other",
      discordId: people.other.id,
      profileId: people.other.id,
    });
    const after = await inServer((sql) =>
      sql
        .exec<{ person_id: string; phone: string }>(
          "SELECT person_id, phone FROM person_phones ORDER BY person_id",
        )
        .toArray(),
    );
    expect(after.find((row) => row.person_id === "other")).toEqual(
      before.find(
        (row) => (row as { person_id: string }).person_id === "other",
      ),
    );
    expect(after.find((row) => row.person_id === "player")).toBeDefined();
    await act("player", { action: "phone-save", phone: "" });
    expect(
      await inServer((sql) =>
        sql
          .exec("SELECT 1 FROM person_phones WHERE person_id = 'player'")
          .toArray(),
      ),
    ).toHaveLength(0);
  });

  it("phone-save keeps no number in the ledger and replays by digest", async () => {
    const id = crypto.randomUUID();
    const first = await act(
      "player",
      { action: "phone-save", phone: "206 555 0147" },
      id,
    );
    expect(first).toEqual({ result: { saved: true } });
    const ledger = await inServer((sql) =>
      JSON.stringify(sql.exec("SELECT * FROM mutations").toArray()),
    );
    expect(ledger).not.toMatch(/5550147|2065550147|206 555/);
    expect(
      await act(
        "player",
        { action: "phone-save", phone: "(206) 555-0147" },
        id,
      ),
    ).toEqual(first);
    expect(
      await refusal(
        "player",
        { action: "phone-save", phone: "206 555 0148" },
        id,
      ),
    ).toBe(REQUEST_OUT_OF_DATE);
    expect(
      await inServer((sql) =>
        sql
          .exec<{ phone: string }>(
            "SELECT phone FROM person_phones WHERE person_id = 'player'",
          )
          .one(),
      ),
    ).toEqual({ phone: "+12065550147" });
  });

  const REGISTER_WORDS = "Enter your name, team, and number (0–99 or 00).";
  const registerBody = {
    action: "register",
    name: "Rookie Rick",
    number: "17",
    teamId: "t1",
    hollow: "radius-1_2",
  };
  const stored = (personId: string) =>
    inServer((sql) =>
      sql
        .exec<{
          name: string;
          number: string;
          team_id: string | null;
          team_override: string;
          preferred_hollow: string | null;
          registered_at: number | null;
        }>(
          `SELECT p.name, p.number, p.team_id, p.team_override, f.preferred_hollow, f.registered_at
           FROM people p JOIN profiles f ON f.person_id = p.id WHERE p.id = ?`,
          personId,
        )
        .one(),
    );
  const readMe = async (n: Name) => {
    const me = await workshop().player(actor(n), "me");
    return me as import("../src/player/views").PlayerMe;
  };

  it("register round trip: the profile is saved, the me read says so, an edit keeps the first date", async () => {
    const before = await readMe("player");
    expect(before.registered).toBe(false);
    expect(before.registration.memberships).toEqual([
      { id: "t1", name: "Blue Team", numeral: "" },
    ]);
    expect(before.registration.teams).toEqual([]);
    expect(before.registration.hollows.map((h) => h.id)).toContain(
      "radius-1_2",
    );
    expect(await act("player", registerBody)).toEqual({
      result: { saved: true },
    });
    const first = await stored("player");
    expect(first).toMatchObject({
      name: "Rookie Rick",
      number: "17",
      team_id: "t1",
      team_override: "",
      preferred_hollow: "radius-1_2",
    });
    expect(first.registered_at).toBeGreaterThan(0);
    const after = await readMe("player");
    expect(after.registered).toBe(true);
    expect(after.registration).toMatchObject({
      name: "Rookie Rick",
      number: "17",
      teamId: "t1",
      customTeam: "",
      hollow: "radius-1_2",
    });
    // A stale form cannot override an active membership.
    await act("player", {
      action: "register",
      name: "Rick",
      number: "7",
      teamId: "custom",
      customTeam: "Pickup Kings",
    });
    expect(await stored("player")).toMatchObject({
      name: "Rick",
      number: "7",
      team_id: "t1",
      team_override: "",
      preferred_hollow: null,
      registered_at: first.registered_at,
    });
    await act("stranger", { ...registerBody, teamId: "custom" });
    expect(await stored("stranger")).toMatchObject({
      team_override: "Independent",
    });
  });

  it("checks the displayed roster before changing a profile, including an explicitly empty roster", async () => {
    const was = await stored("player");
    for (const expectedMemberships of [
      null,
      {},
      "changed",
      [null],
      [{ id: "t1" }],
      [{ id: "t1", numeral: 0 }],
      [{ id: "t1", numeral: "123" }],
      [{ id: "", numeral: "19" }],
      [
        { id: "t1", numeral: "" },
        { id: "t1", numeral: "" },
      ],
    ]) {
      expect(
        await act("player", { ...registerBody, expectedMemberships }),
      ).toEqual({ error: REQUEST_OUT_OF_DATE, field: "expectedMemberships" });
    }
    expect(await act("player", { ...registerBody, hollow: 3 })).toMatchObject({
      field: "hollow",
    });
    const conflict = {
      error: "Your teams changed. Review your profile.",
      field: "expectedMemberships",
    };
    expect(
      await act("player", { ...registerBody, expectedMemberships: [] }),
    ).toEqual(conflict);
    expect(
      await act("player", {
        ...registerBody,
        expectedMemberships: [{ id: "another", numeral: "" }],
      }),
    ).toEqual(conflict);
    expect(await stored("player")).toEqual(was);
    expect(
      await act("player", {
        ...registerBody,
        expectedMemberships: [{ id: "t1", numeral: "" }],
      }),
    ).toEqual({ result: { saved: true } });
    expect(
      await act("stranger", { ...registerBody, expectedMemberships: [] }),
    ).toEqual({ result: { saved: true } });
  });

  it("reads current jerseys per team and ignores submitted replacements", async () => {
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('player','fixture','l','p','admin',1)",
      );
      sql.exec("INSERT INTO teams (id,name) VALUES ('t2','White Team')");
      for (const [team, number] of [
        ["t1", "00"],
        ["t2", "0"],
      ] as const) {
        sql.exec(
          "INSERT INTO team_league_links (team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at) VALUES (?,'fixture','l','s',?,'admin',1)",
          team,
          team,
        );
        sql.exec(
          "INSERT INTO league_roster (provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen) VALUES ('fixture','l','s',?,'p',?,1,1)",
          team,
          number,
        );
      }
    });
    expect(await act("player", { action: "register", name: "Rookie" })).toEqual(
      { result: { saved: true } },
    );
    const me = await readMe("player");
    expect(me.numeral).toBe("00");
    expect(me.registration.memberships.map((t) => t.numeral)).toEqual([
      "00",
      "0",
    ]);
    expect(me.teams.map((t) => t.id)).toEqual(["t1", "t2"]);
    const displayed = me.registration.memberships
      .map(({ id, numeral }) => ({ id, numeral }))
      .reverse();
    const changed = { ...registerBody, expectedMemberships: displayed };
    expect(
      await act("player", {
        ...changed,
        expectedMemberships: displayed.map((team) => ({
          ...team,
          numeral: "0",
        })),
      }),
    ).toMatchObject({ field: "expectedMemberships" });
    expect(await act("player", changed)).toEqual({ result: { saved: true } });
    await inServer((sql) =>
      sql
        .exec(
          "UPDATE league_roster SET removed_at=2 WHERE league_team_ref='t2'",
        )
        .toArray(),
    );
    expect((await readMe("player")).numeral).toBe("00");
    const unedited = await stored("player");
    expect(await act("player", { ...changed, name: "Stale" })).toMatchObject({
      field: "expectedMemberships",
    });
    expect(await stored("player")).toEqual(unedited);
    await act("player", registerBody);
    expect(await stored("player")).toMatchObject({
      number: "00",
      team_id: "t1",
    });
  });

  it("register applies once for a duplicate delivery and after a restart", async () => {
    const id = crypto.randomUUID();
    const first = await act("player", registerBody, id);
    await act("player", { ...registerBody, name: "Changed", number: "9" });
    await evictDurableObject(workshop());
    expect(await act("player", registerBody, id)).toEqual(first);
    expect(await stored("player")).toMatchObject({
      name: "Changed",
      number: "9",
    });
    expect(
      await refusal("player", { ...registerBody, name: "Other" }, id),
    ).toBe(REQUEST_OUT_OF_DATE);
  });

  it("register refuses bad input with Discord's words and writes nothing", async () => {
    const was = await stored("player");
    for (const bad of [{ name: "" }, { number: "ab" }])
      expect(await refusal("player", { ...registerBody, ...bad })).toBe(
        REGISTER_WORDS,
      );
    expect(await refusal("player", { ...registerBody, number: "123" })).toBe(
      "Enter a valid name, team, and jersey number.",
    );
    expect(await refusal("player", { ...registerBody, hollow: "nope" })).toBe(
      "Choose a valid hollow.",
    );
    expect(await stored("player")).toEqual(was);
    expect(was.registered_at).toBeNull();
  });

  it("register writes only the session's own profile", async () => {
    const was = await stored("other");
    await act("player", {
      ...registerBody,
      personId: "other",
      profileId: people.other.id,
      discordId: people.other.id,
    });
    expect(await stored("other")).toEqual(was);
    expect(await stored("player")).toMatchObject({ name: "Rookie Rick" });
  });

  it("a member the server has not seen yet can register", async () => {
    const out = await workshop().playerAction(
      {
        id: "100000000000000599",
        name: "Newcomer",
        roles: [],
        permissions: "0",
      },
      {
        requestId: crypto.randomUUID(),
        ...registerBody,
        teamId: "custom",
        customTeam: "Walk-ins",
      },
    );
    expect(out).toEqual({ result: { saved: true } });
    expect(
      await inServer((sql) =>
        sql
          .exec(
            "SELECT 1 FROM profiles WHERE discord_id = '100000000000000599' AND registered_at IS NOT NULL",
          )
          .toArray(),
      ),
    ).toHaveLength(1);
  });

  it("register works with Sharpening off and leaves the saved hollow untouched", async () => {
    await act("other", registerBody);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
        sharpening: { on: false, at: 0, by: "test" },
      }),
    );
    expect(await act("player", registerBody)).toEqual({
      result: { saved: true },
    });
    expect((await stored("player")).preferred_hollow).toBeNull();
    expect(
      await act("other", { ...registerBody, hollow: null, name: "Changed" }),
    ).toEqual({ result: { saved: true } });
    expect(await stored("other")).toMatchObject({
      name: "Changed",
      preferred_hollow: "radius-1_2",
    });
    expect((await readMe("player")).registered).toBe(true);
  });

  it("ice-pick uses the session actor: a body naming another person changes nothing for them", async () => {
    const week = "2026-12-14";
    vi.setSystemTime(new Date("2026-12-14T15:00:00Z"));
    await inServer((sql) => {
      saveSpSettings(
        sql,
        {
          area: "seattle",
          channelId: "100000000000000777",
          dropInChannelId: "100000000000000778",
        },
        admin.id,
        Date.now(),
      );
      const rinks = SEATTLE.rinks.map((r) => r.id);
      const snapshot = {
        from: week,
        sessions: rinks.flatMap((id) => [
          ...arenaWeek(id, 0).sessions,
          ...dropInWeek(id, 0).sessions,
        ]),
        version: `${week}:1`,
        rinks: seattleStatuses(Date.parse("2026-12-14T12:00:00Z")),
      };
      sql.exec(
        "INSERT OR REPLACE INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', ?, ?, ?, ?)",
        week,
        JSON.stringify(snapshot),
        snapshot.version,
        Date.parse("2026-12-14T12:00:00Z"),
      );
    });
    await verifyStored();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
        "stick-puck": { on: true, at: 0, by: "test" },
      }),
    );
    const schedule = (await workshop().player(actor("player"), "schedule", {
      from: week,
      to: "2026-12-20",
    })) as PlayerSchedule;
    const session = schedule.items.flatMap((i) =>
      i.type === "ice" && i.session.canGo && i.session.kind === "stick-puck"
        ? [i.session]
        : [],
    )[0];
    expect(session).toBeDefined();
    const out = await act("player", {
      action: "ice-pick",
      kind: session?.kind,
      monday: session?.monday,
      rinkId: session?.rinkId,
      key: session?.key,
      going: true,
      userId: people.other.id,
      personId: "other",
      discordId: people.other.id,
    });
    expect(out).toEqual({
      result: { going: true, goalies: 0, mine: true, as: null },
    });
    const going = await inServer((sql) =>
      sql
        .exec<{ user_id: string }>("SELECT user_id FROM sp_going")
        .toArray()
        .map((row) => row.user_id),
    );
    expect(going).toEqual([people.player.id]);
  });

  it("independent devices edit one duty each and a replay after restart preserves later choices", async () => {
    const read = () => inServer((sql) => dutyOptIns(sql, "player"));
    const whole = {
      action: "settings-save",
      dutyOptIns: [{ teamId: "t1", duties: ["water", "beer"] }],
    };
    expect(await act("player", whole)).toEqual({ result: { saved: true } });
    const changed = {
      action: "duty-opt-in",
      teamId: "t1",
      duty: "pucks",
      on: true,
    };
    const id = crypto.randomUUID();
    const results = await Promise.all([
      act("player", changed, id),
      act("player", { ...changed, duty: "beer", on: false }),
    ]);
    expect(results).toEqual([
      { result: { saved: true } },
      { result: { saved: true } },
    ]);
    expect(await read()).toEqual([
      { teamId: "t1", duties: ["pucks", "water"] },
    ]);
    expect(await act("player", { ...changed, on: false })).toEqual({
      result: { saved: true },
    });
    await evictDurableObject(workshop());
    expect(await act("player", changed, id)).toEqual(results[0]);
    expect(await read()).toEqual([{ teamId: "t1", duties: ["water"] }]);
    expect(await refusal("player", { ...changed, duty: "laundry" }, id)).toBe(
      REQUEST_OUT_OF_DATE,
    );
  });

  it("validates the single duty, team membership and desired state", async () => {
    const edit = {
      action: "duty-opt-in",
      teamId: "t1",
      duty: "beer",
      on: true,
    };
    expect(await refusal("stranger", edit)).toBe(
      "That player is not on this team.",
    );
    expect(await refusal("player", { ...edit, on: "false" })).toBe(
      "Choose a duty.",
    );
    expect(
      await refusal("player", { ...edit, duty: "invalid", on: false }),
    ).toBe("Choose a duty.");
  });

  it("keeps excluded positions and rank gaps on the private read only", async () => {
    const positions = { kind: "skater", C: 1, W: null, D: 3 };
    const keep = { action: "settings-save", positions };
    expect(await act("player", keep)).toEqual({ result: { saved: true } });
    const mine = await readMe("player");
    expect(mine.positions).toEqual(["C", "D"]);
    expect(mine.ranking).toEqual({ C: 1, W: null, D: 3 });
    const shared = await workshop().player(actor("other"), "person", {
      id: "player",
    });
    expect(shared).toMatchObject({ name: "Rookie", positions: ["C", "D"] });
    expect(shared).not.toHaveProperty("ranking");
    expect(shared).not.toHaveProperty("testDmAvailableAt");
    await act("player", { ...keep, positions: { kind: "goalie" } });
    expect(await readMe("player")).toMatchObject({
      kind: "goalie",
      positions: [],
      ranking: null,
    });
  });

  it("settings-save refuses an empty save", async () => {
    expect(await refusal("player", { action: "settings-save" })).toBe(
      "This request is out of date.",
    );
  });

  it("binds temporary sub availability to the player and their current audience across retries and a restart", async () => {
    await gameDay();
    const now = Math.floor(Date.now() / 1000);
    const signal = (until: number | null, expectedVersion = 0) => ({
      action: "settings-save",
      subWindow: { until, expectedVersion },
    });
    const until = now + 4 * 3600;
    const first = signal(until);
    const id = crypto.randomUUID();
    const results = await Promise.all([
      act("player", first, id),
      act("player", signal(until + 3600)),
    ]);
    expect(results).toEqual([
      { result: { saved: true } },
      {
        error: "Sub requests changed. Check your choices.",
        field: "expectedVersion",
      },
    ]);
    expect((await readMe("player")).prefs).toMatchObject({
      subAvailableUntil: until,
      subVersion: 1,
    });
    expect((await readMe("other")).prefs).not.toHaveProperty(
      "subAvailableUntil",
    );
    expect(
      await workshop().player(actor("other"), "person", { id: "player" }),
    ).not.toHaveProperty("prefs");
    await act("player", { action: "settings-save", subRequests: "any" });
    await evictDurableObject(workshop());
    expect(await act("player", first, id)).toEqual(results[0]);
    expect((await readMe("player")).prefs).not.toHaveProperty(
      "subAvailableUntil",
    );
    expect(await refusal("player", signal(until, 1))).toContain("changed");
    expect(await act("player", signal(until, 2))).toEqual({
      result: { saved: true },
    });
    vi.setSystemTime(until * 1000);
    expect((await readMe("player")).prefs).not.toHaveProperty(
      "subAvailableUntil",
    );
    expect(await refusal("player", signal(until, 3))).toContain("24 hours");
  });

  it("rejects expired, unlimited and combined changes to the audience and sub window", async () => {
    await gameDay();
    const now = Date.now() / 1000;
    const signal = (until: unknown, expectedVersion = 0) => ({
      action: "settings-save",
      subWindow: { until, expectedVersion },
    });
    for (const until of [
      now - 1,
      now,
      now + 0.5,
      now + 86401,
      "forever",
      undefined,
    ])
      expect(await refusal("player", signal(until))).not.toBe("");
    expect(
      await refusal("player", { ...signal(now + 1200), subRequests: "any" }),
    ).toBe(REQUEST_OUT_OF_DATE);
    await act("player", { action: "settings-save", subRequests: "off" });
    expect(await refusal("player", signal(now + 1200, 1))).toContain(
      "who may ask",
    );
  });

  it("a paused server refuses before reading the request", async () => {
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 0 }),
    );
    const id = await game();
    expect(
      await refusal("player", { action: "answer", gameId: id, status: "in" }),
    ).toContain(SERVER_PAUSED);
    expect(await refusal("player", { action: "nonsense" })).toContain(
      SERVER_PAUSED,
    );
    expect(await mine("player", id)).toBeNull();
  });
});

describe("player rules read", () => {
  beforeEach(seed);
  const rules = (q?: string, who: Name = "player") =>
    workshop().player(
      actor(who),
      "rules",
      q === undefined ? {} : { q },
    ) as Promise<{
      rulebookUrl: string | null;
      entries: { key: string; title: string; source: string; url: string }[];
    }>;

  it("looks rules up as /rules does: closest titles first, with the source and the page", async () => {
    const found = await rules("three pen");
    expect(found.entries[0]?.title).toBe("Three penalties in a game");
    expect(found.entries[0]?.source).toBe("KHL rules p.13");
    expect(found.entries[0]?.url).toContain("#page=13");
    expect(found.rulebookUrl).toMatch(/^https:\/\//);
    expect((await rules()).entries.length).toBeGreaterThan(25);
    expect((await rules("zzzzqx")).entries).toEqual([]);
  });

  it("cuts a long query to 10 words and 100 characters without an error", async () => {
    const found = await rules("three pen");
    // Words past the tenth are dropped, so they cannot empty the result.
    const tenth = `${"three pen ".repeat(5)}zzzzqx`.trim();
    expect((await rules(tenth)).entries.length).toBeGreaterThan(0);
    // Characters past the hundredth are dropped.
    const padded = `three pen${" ".repeat(95)}zzzzqx`;
    expect((await rules(padded)).entries).toEqual(found.entries);
    expect((await rules("a".repeat(5000))).entries).toEqual([]);
  });

  it("is the same for every member and refused while Teams is off", async () => {
    expect(await rules("appeal", "stranger")).toEqual(await rules("appeal"));
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("modules", {
        team: { on: false, at: 0, by: "test" },
      }),
    );
    expect(
      await failure((instance) => instance.player(actor("player"), "rules")),
    ).toBe("Teams are off.");
  });
});

describe("player test DM", () => {
  beforeEach(seed);
  const queued = (who: Name) =>
    inServer((sql) =>
      sql
        .exec<{ id: string; user_id: string }>(
          "SELECT id, user_id FROM notices WHERE id LIKE 'test:%'",
        )
        .toArray()
        .filter((row) => row.user_id === people[who].id),
    );

  it("queues one Test DM for the session's own account, once per request id", async () => {
    const requestId = crypto.randomUUID();
    expect(await act("player", { action: "test-dm" }, requestId)).toEqual({
      result: { sent: true },
    });
    expect(await queued("player")).toHaveLength(1);
    expect(await queued("stranger")).toEqual([]);
    // A replay answers from the ledger: with the notice gone, nothing is queued again.
    await inServer((sql) => sql.exec("DELETE FROM notices"));
    expect(await act("player", { action: "test-dm" }, requestId)).toEqual({
      result: { sent: true },
    });
    expect(await queued("player")).toEqual([]);
  });

  it("refuses a second Test DM within a minute, says when to try again, and allows one after", async () => {
    vi.setSystemTime(new Date("2026-12-14T15:00:00Z"));
    const requestId = crypto.randomUUID();
    await act("player", { action: "test-dm" }, requestId);
    vi.setSystemTime(new Date("2026-12-14T15:00:15Z"));
    const available = Date.parse("2026-12-14T15:01:00Z") / 1000;
    expect(await workshop().player(actor("player"), "me")).toMatchObject({
      testDmAvailableAt: available,
    });
    expect(await workshop().player(actor("other"), "me")).not.toHaveProperty(
      "testDmAvailableAt",
    );
    expect(
      await workshop().player(actor("other"), "person", { id: "player" }),
    ).not.toHaveProperty("testDmAvailableAt");
    expect(await refusal("player", { action: "test-dm" })).toBe(
      "Test DM sent a moment ago. Try again in 45 seconds.",
    );
    // A replayed request id answers from the ledger and is no second press.
    expect(await act("player", { action: "test-dm" }, requestId)).toEqual({
      result: { sent: true },
    });
    expect(await queued("player")).toHaveLength(1);
    vi.setSystemTime(new Date("2026-12-14T15:01:00Z"));
    expect(await workshop().player(actor("player"), "me")).not.toHaveProperty(
      "testDmAvailableAt",
    );
    await act("player", { action: "test-dm" });
    expect(await queued("player")).toHaveLength(1);
  });

  it("is refused while Teams is off", async () => {
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("modules", {
        team: { on: false, at: 0, by: "test" },
      }),
    );
    expect(await refusal("player", { action: "test-dm" })).toBe(
      "Teams are off.",
    );
    expect(await queued("player")).toEqual([]);
  });
});

describe("player action route", () => {
  it.each(["answer", "report-room"])(
    "refuses a signed-out %s request",
    async (action) => {
      const { SELF } = await import("cloudflare:test");
      const response = await SELF.fetch(
        `https://sharpen.example/api/player/action?guild=${guildId}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            action,
          }),
        },
      );
      expect(response.status).toBe(401);
    },
  );
});

describe("player reserve", () => {
  const START = Date.UTC(2030, 0, 7, 20);
  beforeEach(() => {
    vi.setSystemTime(START);
    outbound.mockImplementation(async (url) =>
      Response.json(
        String(url).endsWith("/roles")
          ? [{ id: guildId, permissions: "1024" }]
          : [{ id: channelId, permission_overwrites: [] }],
      ),
    );
  });

  const session = async () => {
    await registeredHandle(
      interaction({
        member: {
          user: { id: admin.id, username: "Skater" },
          roles: [],
          permissions: "32",
        },
        data: {
          name: "sharpen",
          options: [
            { name: "date", type: 3, value: "2030-01-08" },
            { name: "time", type: 3, value: "18:00" },
            { name: "description", type: 3, value: "Game night" },
            { name: "slots", type: 4, value: 3 },
          ],
        },
      }),
    );
    return inServer((sql) => {
      const id =
        sql
          .exec<{ id: string }>("SELECT id FROM sessions ORDER BY rowid DESC")
          .toArray()[0]?.id ?? "";
      sql.exec("UPDATE posts SET message_id = 'posted' WHERE id = ?", id);
      return id;
    });
  };

  it("reserve without hollow refused", async () => {
    const sessionId = await session();
    const player = nextId();
    await registerPlayer(player);
    const out = await workshop().playerAction(
      { ...admin, id: player, permissions: "0" },
      { requestId: crypto.randomUUID(), action: "reserve", sessionId },
    );
    expect(out).toMatchObject({ error: "Choose a hollow.", field: "hollow" });
    expect(await reservations(sessionId)).toHaveLength(0);
  });

  it("reserve never counts as ring usage", async () => {
    const sessionId = await session();
    const player = nextId();
    await registerPlayer(player);
    const out = await workshop().playerAction(
      { ...admin, id: player, permissions: "0" },
      {
        requestId: crypto.randomUUID(),
        action: "reserve",
        sessionId,
        hollow: "radius-1_2",
      },
    );
    expect(out).toHaveProperty("result.reserved.sessionId", sessionId);
    expect(await reservations(sessionId)).toHaveLength(1);
    const counted = await inServer((sql) => ({
      usage: sql
        .exec<{ n: number }>("SELECT COUNT(*) AS n FROM usage_log")
        .one().n,
      completed: sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM events WHERE kind = 'completed'",
        )
        .one().n,
    }));
    expect(counted).toEqual({ usage: 0, completed: 0 });
  });
});
