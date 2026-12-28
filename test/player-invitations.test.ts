import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import { activityChange } from "../src/mobile/activities";
import { activityGame } from "../src/mobile/agenda";
import { deviceKey } from "../src/mobile/model";
import { defaults, planned } from "../src/mobile/planner";
import type {
  PlayerGame,
  PlayerGames,
  PlayerHome,
  PlayerSchedule,
} from "../src/player/views";
import { sha256Hex } from "../src/sha256";
import { saveDutiesOn, setDuty } from "../src/team/duties";
import type { Attendance, GamedaySnapshot } from "../src/team/gameday";
import { teamModule } from "../src/team/module";
import { savePositions } from "../src/team/positions";
import { cardPostId } from "../src/team/posts";
import { saveGameSettings } from "../src/team/settings";
import { advanceAsks } from "../src/team/sub-asks";
import { ASK_STOP_BEFORE } from "../src/team/timing";
import { arrival, lineupIds, rollGroups } from "../web/apps/gameday/ops";
import { channelId, guildId, workshop } from "./helpers";
import { allowNoControl, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
});

const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const alternateRole = "100000000000000033";
const actor = (n: number, name: string, roles: string[] = [teamRole]) => ({
  id: `100000000000000${n}`,
  name,
  roles,
  permissions: "0",
});
const actors = {
  captain: actor(501, "Captain", [teamRole, captainRole]),
  alternate: actor(502, "Alternate", [teamRole, alternateRole]),
  center: actor(503, "Private center"),
  goalie: actor(504, "Private goalie"),
  first: actor(505, "First", []),
  second: actor(506, "Second", []),
  stranger: actor(507, "Stranger", []),
};
type Person = keyof typeof actors;
const start = Date.parse("2030-01-01T23:00:00Z") / 1000;
const stop = start - ASK_STOP_BEFORE;
const now = start - 3 * 3600;
const gameId = "game-1";
const db = <T>(fn: (sql: SqlStorage, storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    fn(state.storage.sql, state.storage),
  );

beforeEach(async () => {
  vi.setSystemTime(now * 1000);
  await workshop().bootstrap(guildId);
  await db((sql, storage) => {
    sql.exec("INSERT INTO teams (id,name) VALUES ('t1','Ice Owls')");
    sql.exec(
      "INSERT INTO team_roles (team_id,role_id,confirmed_by,confirmed_at) VALUES ('t1',?,'test',0)",
      teamRole,
    );
    for (const [id, person] of Object.entries(actors)) {
      sql.exec(
        "INSERT INTO people (id,name,number) VALUES (?,?,'')",
        id,
        person.name,
      );
      sql.exec(
        "INSERT INTO profiles (discord_id,person_id,roles) VALUES (?,?,?)",
        person.id,
        id,
        JSON.stringify(person.roles),
      );
      const goalie = ["goalie", "first", "second"].includes(id);
      savePositions(
        sql,
        id,
        {
          kind: goalie ? "goalie" : "skater",
          C: goalie ? null : 1,
          W: null,
          D: null,
          ...(goalie ? { G: 1 } : {}),
        },
        "self",
        id,
      );
      if (!person.roles.length)
        sql.exec(
          "INSERT OR REPLACE INTO player_prefs(person_id,sub_requests) VALUES (?,'any')",
          id,
        );
    }
    storage.kv.put("settings", {
      ...storage.kv.get<object>("settings"),
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      team: { state: "on", quietStart: "22:00", quietEnd: "08:00" },
    });
    storage.kv.put("guild-id", guildId);
    storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    saveGameSettings(sql, "t1", {
      max_lines: 1,
      max_pairs: 2,
      goalies: 1,
      max_goalies: 1,
    });
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, rink, source, status, created_at, updated_at)
      VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '15:00', 'Wolves', 'Rink 4', 'manual', 'scheduled', 0, 0)`,
      gameId,
      start,
      start + 3600,
    );
    sql.exec("INSERT INTO team_duties (team_id,duty) VALUES ('t1','beer')");
    sql.exec(
      "INSERT INTO game_duties (game_id,duty,person_id,set_by,set_at) VALUES (?, 'beer','center','rotation',0)",
      gameId,
    );
  });
  // The invitation notice gets its controls on delivery.
  allowNoControl();
});

const act = (
  who: Person,
  body: Record<string, unknown>,
  requestId = crypto.randomUUID(),
) => workshop().playerAction(actors[who], { requestId, ...body });
const reply = (
  who: Person,
  askId: string,
  reply: "accept" | "decline" = "accept",
  requestId?: ReturnType<typeof crypto.randomUUID>,
) => act(who, { action: "sub-reply", askId, reply }, requestId);

async function ask(mode: "all" | "order", personIds = ["first", "second"]) {
  const response = await workshop().gamedaySubAction(actors.alternate, {
    requestId: crypto.randomUUID(),
    team: "t1",
    game: gameId,
    action: "ask-start",
    kind: "goalie",
    mode,
    personIds,
  });
  expect(response).toMatchObject({ result: { current: { state: "asking" } } });
  return (response as { result: { current: { askId: string } } }).result.current
    .askId;
}

const detail = (who: Person) =>
  workshop().player(actors[who], "game", {
    id: gameId,
  }) as Promise<PlayerGame | null>;
const board = () =>
  workshop().gamedaySubs(actors.captain, { team: "t1", game: gameId });
const rally = async (since: number | null = null) => {
  const { game } = await workshop().gamedayGame(
    actors.alternate,
    gameId,
    since,
  );
  expect(game).toHaveProperty("id", gameId);
  return game as GamedaySnapshot;
};
async function visit(who: Person) {
  const home = (await workshop().player(actors[who], "home")) as PlayerHome;
  const games = (await workshop().player(actors[who], "games")) as PlayerGames;
  const schedule = (await workshop().player(actors[who], "schedule", {
    types: "game",
  })) as PlayerSchedule;
  const game = await detail(who);
  expect(home.teams).toEqual([]);
  expect(games.teams).toEqual([]);
  expect(JSON.stringify([home, games, schedule, game])).not.toContain(
    "Private",
  );
  if (game) {
    expect(game).toMatchObject({
      whoIsIn: { viewerIsSub: true, groups: [], duties: [] },
      duties: [],
      runningLate: false,
      lineup: null,
      hero: { lineup: null },
      game: { duties: [], dutyCount: null },
      opponent: null,
    });
    expect(game).not.toHaveProperty("gameDay");
  }
  return { home, games, schedule, game };
}
async function noAccess(who: Person) {
  const { home, games, schedule, game } = await visit(who);
  expect(game).toBeNull();
  expect(home).toMatchObject({ hero: null, stream: [] });
  expect(games.games).toEqual([]);
  expect(schedule.items).toEqual([]);
}

it("blocking an outside sender withdraws only their invitation and a fresh ask still needs permission", async () => {
  const askId = await ask("all");
  const actor = actors.first;
  const saved = await workshop().peopleBlocks(actor, {
    action: "block",
    source: "ask",
    askId,
    requestId: crypto.randomUUID(),
  });
  if ("error" in saved) throw new Error(saved.error);
  const id = saved.result.blocked[0]?.id;
  expect(saved.result).toMatchObject({
    blocked: [{ name: "Sub request sender" }],
    players: [],
  });
  expect(JSON.stringify(saved)).not.toContain(actors.alternate.id);
  await noAccess("first");
  expect((await detail("second"))?.ask).toMatchObject({ askId });
  // One goalie ask at a time: the open one stops before another can start.
  await workshop().gamedaySubAction(actors.captain, {
    requestId: crypto.randomUUID(),
    team: "t1",
    action: "ask-stop",
    askId,
  });
  const retry = (sender: typeof actors.alternate) =>
    workshop().gamedaySubAction(sender, {
      requestId: crypto.randomUUID(),
      team: "t1",
      game: gameId,
      action: "ask-start",
      kind: "goalie",
      mode: "all",
      personIds: ["first"],
    });
  const refused = await retry(actors.alternate);
  expect(refused).toHaveProperty("error");
  expect(JSON.stringify(refused)).not.toContain("blocked");
  await noAccess("first");
  const other = await retry(actors.captain);
  expect(other).toHaveProperty("result.current.askId");
  const next = (await detail("first"))?.ask?.askId;
  expect(next).toBeTruthy();
  expect(next).not.toBe(askId);
  expect(
    await workshop().peopleBlocks(actor, {
      action: "unblock",
      id,
      requestId: crypto.randomUUID(),
    }),
  ).toMatchObject({ result: { blocked: [] } });
  expect(await reply("first", askId)).toEqual({ result: { state: "closed" } });
  expect((await detail("first"))?.ask?.askId).toBe(next);
});

it("tells a sub who asks, the jersey and how many are in, by first name only", async () => {
  await db((sql) => {
    sql.exec("UPDATE people SET name='Vic Tanaka' WHERE id='alternate'");
    sql.exec("UPDATE games SET jersey='light' WHERE id=?", gameId);
  });
  const askId = await ask("all");
  const { home, games, game } = await visit("first");
  const told = {
    askId,
    asker: "Vic",
    counts: { skaters: { in: 0 }, goalies: { in: 0 } },
  };
  expect(home.stream).toMatchObject([
    { kind: "ask", ask: { ...told, game: { jersey: "light" } } },
  ]);
  expect(game?.ask).toMatchObject(told);
  expect(games.games).toMatchObject([{ jersey: "light", guest: told }]);
  expect(JSON.stringify([home, games, game])).not.toContain("Tanaka");
});

it.each(["all", "order"] as const)(
  "shows the same %s invitation and enforces the game cutoff before the alarm",
  async (mode) => {
    vi.setSystemTime((stop - 300) * 1000);
    const askId = await ask(mode);
    const { home, games, schedule, game } = await visit("first");
    const invite = { askId, seat: "goalie", until: stop, closesAt: stop };
    expect(home.stream).toMatchObject([
      { kind: "ask", actBy: stop, ask: invite },
    ]);
    expect(game?.ask).toMatchObject(invite);
    expect(games.games).toMatchObject([
      { id: gameId, guest: { state: "asked", ...invite } },
    ]);
    expect(schedule.items).toMatchObject([
      { type: "game", game: games.games[0] },
    ]);
    expect(await board()).toMatchObject({
      view: {
        game: { startsAt: start, scheduled: true },
        asks: [
          {
            askId,
            state: "asking",
            current: mode === "order" ? { until: stop } : null,
          },
        ],
      },
    });
    await noAccess("stranger");
    if (mode === "order") await noAccess("second");
    vi.setSystemTime(stop * 1000);
    expect(await board()).toMatchObject({
      view: {
        asks: [
          {
            askId,
            state: "ended",
            current: null,
            upPersonId: null,
            next: [],
            askedPeople: expect.arrayContaining([
              expect.objectContaining({ personId: "first", state: "no-reply" }),
            ]),
          },
        ],
      },
    });
    const due = await visit("first");
    expect(due.home.stream).toEqual([]);
    expect(due.game).toMatchObject({
      ask: null,
      game: { guest: { state: "closed" } },
    });
    expect(await reply("first", askId)).toEqual({
      result: { state: "closed" },
    });
    expect((await detail("first"))?.ask).toBeNull();
  },
);

it("scopes a reply tour to an active invitation and rejects a cached screen after a decline", async () => {
  const view = { surface: "player", game: gameId };
  const read = (who: Person) => workshop().tours(actors[who], undefined, view);
  const allowed = "strideAnswer";
  expect((await read("first")).available).not.toContain(allowed);
  const askId = await ask("order");
  const offered = await read("first");
  expect(offered.available).toContain(allowed);
  expect(offered.gameScope).toBeTruthy();
  expect((await read("second")).available).not.toContain(allowed);
  expect((await read("stranger")).available).not.toContain(allowed);
  const record = {
    ...view,
    tour: allowed,
    scope: offered.gameScope,
    version: 1,
    status: "started",
    step: 0,
    requestId: crypto.randomUUID(),
  };
  expect(await workshop().submitTour(actors.first, record)).toHaveProperty(
    "result",
  );
  expect((await read("first")).progress[allowed]?.status).toBe("started");
  expect(await workshop().submitTour(actors.stranger, record)).toHaveProperty(
    "error",
  );
  expect((await read("center")).progress[allowed]).toBeUndefined();
  await reply("first", askId, "decline");
  const closed = await read("first");
  expect(closed.available).not.toContain(allowed);
  expect(closed.progress[allowed]).toBeUndefined();
  expect(
    await workshop().submitTour(actors.first, { ...record, status: "done" }),
  ).toHaveProperty("error");
  expect((await read("second")).available).toContain(allowed);
  vi.setSystemTime(stop * 1000);
  expect((await read("second")).available).not.toContain(allowed);
});

it("lets only a previously invited guest answer after their turn, while another turn is open", async () => {
  const askId = await ask("order");
  await noAccess("second");
  expect(await reply("second", askId)).toHaveProperty("error");
  const turn = now + 20 * 60;
  expect((await detail("first"))?.ask).toMatchObject({
    until: turn,
    closesAt: stop,
  });
  vi.setSystemTime((turn + 1) * 1000);
  await db((sql) =>
    advanceAsks(sql, turn + 1, {
      timeZone: "America/Los_Angeles",
      team: { quietStart: "22:00", quietEnd: "08:00" },
    }),
  );
  const first = await visit("first");
  expect(first.game?.ask).toMatchObject({
    askId,
    turnEnded: true,
    until: stop,
  });
  expect(first.home.stream).toMatchObject([{ kind: "ask", actBy: stop }]);
  expect((await detail("second"))?.ask).toMatchObject({
    askId,
    turnEnded: false,
  });
  expect(await reply("first", askId)).toEqual({ result: { state: "subbing" } });
  expect(await reply("second", askId)).toEqual({ result: { state: "taken" } });
  await noAccess("second");
});

it("never grants access to skipped people or extends the last turn", async () => {
  await db((sql) => {
    sql.exec(
      "UPDATE player_prefs SET sub_requests='off' WHERE person_id='first'",
    );
  });
  const askId = await ask("order");
  await noAccess("first");
  expect(await reply("first", askId)).toHaveProperty("error");
  vi.setSystemTime((now + 20 * 60) * 1000);
  expect((await detail("second"))?.ask).toBeNull();
  expect(await reply("second", askId)).toEqual({ result: { state: "closed" } });
});

it("leaves a declined invitation declined even after an opposite reply", async () => {
  const askId = await ask("all");
  expect(await reply("first", askId, "decline")).toEqual({
    result: { state: "passed" },
  });
  expect(await reply("first", askId)).toEqual({ result: { state: "passed" } });
  await noAccess("first");
});

it("returns taken if a team member fills the seat", async () => {
  const askId = await ask("all");
  await act("goalie", { action: "answer", gameId, status: "in" });
  expect(await reply("first", askId)).toEqual({ result: { state: "taken" } });
  await noAccess("first");
  await noAccess("second");
});

async function roster(action: string, extra: Record<string, unknown> = {}) {
  const current = await workshop().gamedayGame(actors.alternate, gameId, null);
  const revision = (current.game as { roster: { revision: number } }).roster
    .revision;
  const result = await workshop().submitGameday(actors.alternate, {
    opId: crypto.randomUUID(),
    gameId,
    action,
    expectedRevision: revision,
    ...extra,
  });
  expect(result).toMatchObject({ result: { saved: true } });
}

async function publishedGame() {
  await db((sql) => {
    sql.exec(
      "INSERT INTO posts (id,kind,channel_id,message_id,expires_at,publish_at,next_attempt,module,subject,active) VALUES (?, 'game-card', ?, 'm1', ?, 0, 0, 'team', ?, 1)",
      cardPostId(gameId),
      channelId,
      (start + 3600) * 1000,
      gameId,
    );
  });
  for (const who of ["center", "goalie"] as const)
    expect(
      await act(who, { action: "answer", gameId, status: "in" }),
    ).toHaveProperty("result");
  await roster("roster-publish");
  return rally();
}

const phoneGame = async (who: Person = "alternate") => {
  const agenda = await workshop().mobileAgenda(
    actors[who],
    who === "alternate" ? "gameday" : "player",
  );
  return agenda?.entries.find((entry) => entry.plan.id === `game-${gameId}`);
};

const activity = (who: Person, at = now) =>
  db((sql, storage) =>
    activityGame(
      {
        core: { storage } as Core,
        sql,
        actorId: actors[who].id,
        actorName: actors[who].name,
        personId: who,
        rank: (team) =>
          team === "t1" && actors[who].roles.includes(teamRole)
            ? "player"
            : null,
        zone: "America/Los_Angeles",
        now: at,
        teamOn: true,
      },
      "player",
      gameId,
    ),
  );

it("follows only a seated substitute and excludes a guest from final-game updates", async () => {
  const askId = await ask("all");
  expect(await activity("first")).toBeNull();
  expect(await reply("first", askId)).toEqual({ result: { state: "subbing" } });
  expect(await activity("second")).toBeNull();
  expect(await activity("first", start)).toEqual({
    start,
    end: start + 3600,
    zone: "America/Los_Angeles",
    place: "Rink 4",
    final: false,
    practice: false,
    // A sub from outside is told neither the locker room nor a duty.
    facts: { opponent: expect.any(String) },
  });
  await db((sql) => {
    sql.exec("UPDATE games SET status='final' WHERE id=?", gameId);
  });
  expect(await activity("first", start + 3600)).toBeNull();
});

it("names a moved rink to a sub only once their own game page shows it", async () => {
  const askId = await ask("all");
  const rink = "Sno-King Kirkland";
  await db((sql) => {
    sql.exec("UPDATE games SET rink=? WHERE id=?", rink, gameId);
  });
  const start = sha256Hex(new TextEncoder().encode("Rink 4"));
  const pushed = async (who: Person) => {
    const game = await activity(who);
    return game && activityChange(game, start, "Rink 4").facts?.rink;
  };
  expect(await pushed("second")).toBeNull();
  expect(await reply("first", askId)).toEqual({ result: { state: "subbing" } });
  expect(await detail("first")).toMatchObject({ rink });
  expect(await pushed("first")).toBe(rink);
  expect(await pushed("second")).toBeNull();
});

async function markAttendance(personId: Person, status: Attendance | null) {
  const before = (await rally()).attendance.find(
    (m) => m.personId === personId,
  );
  expect(
    await workshop().submitGameday(actors.alternate, {
      opId: crypto.randomUUID(),
      gameId,
      action: "attendance-mark",
      personId,
      status,
      expectedVersion: before?.version ?? null,
      checkedSuspensions: [],
    }),
  ).toMatchObject({ result: { saved: true } });
}

it("tells a sub the line of the open seat from the published lineup, and nothing from a draft", async () => {
  const response = await workshop().gamedaySubAction(actors.alternate, {
    requestId: crypto.randomUUID(),
    team: "t1",
    game: gameId,
    action: "ask-start",
    kind: "skater",
    position: "C",
    mode: "all",
    personIds: ["first"],
  });
  expect(response).toMatchObject({ result: { current: { state: "asking" } } });
  const lineup = (state: string, slots: string[]) =>
    db((sql) => {
      sql.exec(
        "INSERT OR REPLACE INTO rosters (game_id, state, published_slots, updated_at) VALUES (?, ?, ?, 0)",
        gameId,
        state,
        JSON.stringify(slots.map((slot) => ({ slot, personId: null }))),
      );
    });
  const line = async () => {
    const guest = (await detail("first"))?.game.guest;
    return guest?.state === "asked" ? (guest.line ?? null) : "not asked";
  };
  await lineup("draft", ["L2C"]);
  expect(await line()).toBeNull();
  await lineup("published", ["L2C", "L1W1", "P1L"]);
  expect(await line()).toBe("line 2");
  await lineup("published", ["L1C", "L2C"]);
  expect(await line()).toBeNull();
});

it("keeps the published bench available at puck drop until the game ends", async () => {
  const game = await publishedGame();
  const publication = game.roster?.published;
  expect(publication).toBeTruthy();
  for (const at of [start - 1, start, start + 3599]) {
    vi.setSystemTime(at * 1000);
    const plan = (await phoneGame())?.plan;
    expect(plan?.published).toBe(Number(publication?.at) * 1000);
    expect(plan?.bench).toContain("Goalie · Private goalie");
  }
  vi.setSystemTime((start + 3600) * 1000);
  const finished = (await phoneGame())?.plan;
  expect(finished?.bench).toBeUndefined();
  expect(finished?.published).toBeUndefined();
  expect(finished?.roll).toBeUndefined();
});

it("changes the trip role only after a captain publishes a goalie swap", async () => {
  const game = await publishedGame();
  const from = game.roster?.slots.find((s) => s.personId === "center")?.slot;
  await roster("roster-move", { from, to: "G1" });
  expect((await phoneGame("center"))?.role).toBe("skater");
  expect((await phoneGame("goalie"))?.role).toBe("goalie");
  await roster("roster-update");
  expect((await phoneGame("center"))?.role).toBe("goalie");
  expect((await phoneGame("goalie"))?.role).toBe("skater");
  await markAttendance("goalie", "here");
  await markAttendance("center", "excused");
  expect((await phoneGame())?.plan.roll).toMatchObject({
    arrived: 1,
    goalies: 0,
  });
  await markAttendance("center", "here");
  expect((await phoneGame())?.plan.roll).toMatchObject({
    arrived: 2,
    goalies: 1,
    goaliesHere: 1,
  });
});

it("preserves each duty across refreshes but issues a fresh key if the assignment returns", async () => {
  await publishedGame();
  const assign = (holder: Person) =>
    db((sql) => {
      setDuty(
        sql,
        { personId: "captain", rank: () => "captain" },
        gameId,
        "pucks",
        holder,
        now,
      );
    });
  await db((sql) => saveDutiesOn(sql, "t1", ["beer", "pucks"], now));
  await assign("center");
  const first = await workshop().mobileAgenda(actors.center, "player");
  const original = ["beer", "pucks"].map((duty) =>
    deviceKey(first?.scope, gameId, duty),
  );
  expect(first?.entries[0]?.plan).toMatchObject({
    duties: ["Beer", "Pucks"],
    dutyIds: original,
  });
  await assign("center");
  expect((await phoneGame("center"))?.plan.dutyIds).toEqual(original);
  await assign("goalie");
  expect((await phoneGame("center"))?.plan.dutyIds).toEqual([original[0]]);
  expect((await phoneGame("goalie"))?.plan.duties).toEqual(["Pucks"]);
  await assign("center");
  const returned = (await phoneGame("center"))?.plan.dutyIds;
  expect(returned).toEqual([
    original[0],
    expect.stringMatching(/^[0-9a-f]{32}$/),
  ]);
  expect(returned?.[1]).not.toBe(original[1]);
  expect((await phoneGame("goalie"))?.plan.dutyIds).toBeUndefined();
  expect((await phoneGame())?.plan.dutyIds).toBeUndefined();
  await evictDurableObject(workshop());
  expect((await phoneGame("center"))?.plan.dutyIds).toEqual(returned);
});

it("counts goalie coverage from current seats and corrected roll call marks", async () => {
  await publishedGame();
  const roll = async () => (await phoneGame())?.plan.roll;
  expect(await roll()).toMatchObject({
    expected: 2,
    arrived: 0,
    goalies: 1,
    goaliesHere: 0,
  });
  for (const status of ["no_show", "excused"] as const) {
    await markAttendance("goalie", status);
    expect(await roll()).toMatchObject({
      arrived: 0,
      goalies: 0,
      goaliesHere: 0,
    });
  }
  await markAttendance("goalie", null);
  expect(await roll()).toMatchObject({ arrived: 0, goalies: 1 });
  await markAttendance("goalie", "late");
  expect(await roll()).toMatchObject({
    arrived: 1,
    goalies: 1,
    goaliesHere: 1,
  });
  await markAttendance("center", "here");
  await markAttendance("captain", "here");
  expect(await roll()).toMatchObject({ expected: 3, arrived: 3, goalies: 1 });
  await db((sql) => {
    sql.exec(
      `INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at)
       VALUES ('susp', 'goalie', 't1', 'entered', 'active', '2029-12-31', 1, 'test', 1)`,
    );
  });
  expect(await roll()).toMatchObject({
    expected: 3,
    arrived: 3,
    goalies: 0,
    goaliesHere: 0,
  });
  expect((await phoneGame("goalie"))?.plan.confirmed).toBe(false);
});

it("drops stale confirmations after a date move and asks even players who previously answered Out", async () => {
  await act("goalie", { action: "answer", gameId, status: "out" });
  const askId = await ask("all");
  expect(await reply("first", askId)).toEqual({ result: { state: "subbing" } });
  expect(await phoneGame("first")).toMatchObject({
    role: "goalie",
    plan: { confirmed: true },
  });
  expect((await phoneGame())?.plan.roll).toMatchObject({
    expected: 1,
    goalies: 1,
  });
  expect(
    await workshop().submitGameday(actors.captain, {
      opId: crypto.randomUUID(),
      gameId,
      action: "game-edit",
      date: "2030-01-02",
      time: "15:00",
    }),
  ).toMatchObject({ result: { saved: true } });
  expect((await phoneGame("first"))?.plan.confirmed).toBe(false);
  expect((await phoneGame())?.plan.roll).toMatchObject({
    expected: 0,
    goalies: 0,
  });
  const agenda = await workshop().mobileAgenda(actors.goalie, "player");
  if (!agenda) throw new Error("Missing player agenda");
  expect(planned(agenda, defaults("player")).plans).toContainEqual(
    expect.objectContaining({
      id: `game-${gameId}`,
      reply: expect.any(String),
      confirmed: false,
      include: false,
    }),
  );
});

it("refreshes a published game after a suspension edit and protects attendance between polls", async () => {
  const managerRole = "100000000000000034";
  const manager = actor(508, "Manager", [managerRole]);
  await db((_, storage) => {
    storage.kv.put("settings", {
      ...storage.kv.get<object>("settings"),
      managerRoleIds: [managerRole],
    });
  });
  const before = await publishedGame();
  expect(await activity("center")).toMatchObject({ start });
  const change = (body: object) =>
    workshop().submitTeam(manager, { requestId: crypto.randomUUID(), ...body });
  const added = await change({
    action: "susp-add",
    teamId: "t1",
    personId: "center",
    date: "2029-12-31",
    games: 2,
  });
  expect(added).toHaveProperty("result");
  expect(await activity("center")).toBeNull();
  const { id, version } = await db((sql) =>
    sql
      .exec<{ id: string; version: number }>(
        "SELECT id, version FROM suspensions WHERE person_id = 'center'",
      )
      .one(),
  );
  const after = await rally(before.revision);
  const status = (game: GamedaySnapshot) =>
    game.people
      .find((person) => person.id === "center")
      ?.issues.find((issue) => issue.kind === "suspended");
  expect(status(after)).toMatchObject({ game: 1, of: 2 });
  expect((await detail("center"))?.game.spot).toBeNull();
  expect((await detail("center"))?.hero.lineup).toBeNull();
  expect(after.roster?.published).toEqual(before.roster?.published);
  const submit = (body: object) =>
    workshop().submitGameday(actors.alternate, {
      opId: crypto.randomUUID(),
      gameId,
      ...body,
    });
  const bulk = { action: "attendance-all-showed", noShow: [] };
  const single = {
    action: "attendance-mark",
    personId: "center",
    status: "late",
    expectedVersion: null,
  };
  for (const payload of [single, bulk])
    expect(await submit({ ...payload, checkedSuspensions: [] })).toMatchObject({
      code: "bad-input",
      error: "Eligibility changed. Check attendance again.",
    });
  expect((await rally()).attendance).toEqual([]);
  expect(
    await change({
      action: "susp-edit",
      id,
      expectedVersion: version,
      games: 3,
    }),
  ).toHaveProperty("result");
  const edited = await rally(after.revision);
  expect(status(edited)).toMatchObject({ game: 1, of: 3 });
  expect(
    await submit({ ...bulk, checkedSuspensions: [status(after)] }),
  ).toMatchObject({ code: "bad-input" });
  expect(
    await submit({ ...single, checkedSuspensions: [status(edited)] }),
  ).toMatchObject({
    result: { saved: true, current: { personId: "center", status: "late" } },
  });
  // An existing mark is never overwritten and needs no second override.
  expect(await submit({ ...bulk, checkedSuspensions: [] })).toMatchObject({
    result: { saved: true, current: { marked: 1 } },
  });
  expect((await rally()).attendance).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ personId: "center", status: "late" }),
      expect.objectContaining({ personId: "goalie", status: "here" }),
    ]),
  );
});

it("keeps only the winning goalie informed through placement, publication, restart and puck drop", async () => {
  const published = await publishedGame();
  vi.setSystemTime((start - 38 * 60) * 1000);
  expect(
    await act("center", { action: "running-late", gameId, minutes: 15 }),
  ).toHaveProperty("result");
  const before = await rally(published.revision);
  expect(arrival(before.answers.find((a) => a.personId === "center"))).toBe(
    "15 minutes late",
  );
  const out = { action: "answer", gameId, status: "out", expectedVersion: 0 };
  expect(await act("goalie", out)).toMatchObject({ field: "confirmed" });
  expect(await act("goalie", { ...out, confirmed: true })).toHaveProperty(
    "result",
  );
  const vacancy = await rally(before.revision);
  // A published slot remains on the captain’s copy until publication, but a
  // withdrawn goalie must no longer appear as playing in Stride.
  const homeFor = (who: Person) =>
    workshop().player(actors[who], "home") as Promise<PlayerHome>;
  expect((await homeFor("goalie")).hero?.lineup).toBeNull();
  expect((await detail("goalie"))?.hero.lineup).toBeNull();
  expect((await homeFor("center")).hero?.lineup?.goalie).toBeNull();
  expect((await detail("center"))?.lineup?.goalies).toEqual([]);
  expect(vacancy.roster?.slots).toContainEqual(
    expect.objectContaining({
      slot: "G1",
      personId: null,
      vacatedBy: "goalie",
    }),
  );
  expect(await workshop().gamedayHome(actors.captain, "t1")).toMatchObject({
    view: {
      today: {
        standing: { hasGoalie: false },
        answers: expect.arrayContaining([
          expect.objectContaining({
            personId: "center",
            runningLateMinutes: 15,
          }),
        ]),
      },
    },
  });
  const askId = await ask("all");
  for (const who of ["first", "second"] as const)
    expect((await visit(who)).game?.ask).toMatchObject({ askId });
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const results = await Promise.all([
    reply("first", askId, "accept", ids[0]),
    reply("second", askId, "accept", ids[1]),
  ]);
  const won = { result: { state: "subbing" } };
  expect(results).toContainEqual(won);
  expect(results).toContainEqual({ result: { state: "taken" } });
  const firstWon =
    "result" in results[0] &&
    (results[0].result as { state: string }).state === "subbing";
  const winner = firstWon ? "first" : "second";
  const loser = firstWon ? "second" : "first";
  await evictDurableObject(workshop());
  expect(await reply(winner, askId, "accept", ids[firstWon ? 0 : 1])).toEqual(
    won,
  );
  await noAccess(loser);
  expect(JSON.stringify(await visit(loser))).not.toContain(askId);
  const accepted = await rally(vacancy.revision);
  expect(accepted.answers.find((a) => a.personId === winner)).toMatchObject({
    status: "in",
    sub: { kind: "goalie" },
  });
  expect(lineupIds(rollGroups(accepted).lineup)).toContain(winner);
  expect(accepted.roster?.slots).toContainEqual(
    expect.objectContaining({ slot: "UN1", personId: winner }),
  );
  expect(accepted.roster?.published?.slots).toEqual(
    published.roster?.published?.slots,
  );
  const { home, games, schedule, game } = await visit(winner);
  const row = {
    id: gameId,
    startsAt: start,
    place: "Rink 4",
    guest: { state: "accepted", seat: "goalie", askId },
    mine: { status: "in" },
    spot: null,
  };
  expect(game).toMatchObject({ ask: null, game: row });
  expect(home.hero?.game).toMatchObject(row);
  expect(games.games).toMatchObject([row]);
  expect(schedule.items).toMatchObject([{ type: "game", game: row }]);
  for (const change of [
    { action: "answer", status: "out" },
    { action: "note", note: "Late" },
    { action: "running-late", minutes: 5 },
    { action: "on-time" },
    { action: "still-in" },
    { action: "cant-do-it", duty: "beer" },
  ])
    expect(await act(winner, { gameId, ...change })).toMatchObject({
      error: "Game not found.",
    });
  expect(
    await workshop().player(actors[winner], "person", { id: "center" }),
  ).toBeNull();
  await roster("roster-move", { from: "UN1", to: "G1" });
  const placed = await rally(accepted.revision);
  expect(placed.roster?.staged).toBeGreaterThan(0);
  expect(placed.roster?.published?.slots).toEqual(
    published.roster?.published?.slots,
  );
  expect((await detail(winner))?.game.spot).toBe(row.spot);
  expect((await homeFor("center")).hero?.lineup?.goalie).toBeNull();
  expect((await detail("center"))?.lineup?.goalies).toEqual([]);
  await roster("roster-update");
  const updated = await rally(placed.revision);
  expect(updated.roster?.staged).toBe(0);
  expect(updated.roster?.published?.slots).toContainEqual({
    slot: "G1",
    personId: winner,
  });
  expect((await homeFor("center")).hero?.lineup?.goalie?.personId).toBe(winner);
  expect((await detail("center"))?.lineup?.goalies).toMatchObject([
    { personId: winner },
  ]);
  expect((await visit(winner)).game?.game.spot).toContain("starting goalie");
  vi.setSystemTime(start * 1000);
  const started = await visit(winner);
  expect(started.home.hero).toMatchObject({
    stage: "started",
    game: { id: gameId },
  });
  expect(started.games.games).toMatchObject([{ id: gameId, state: "started" }]);
  expect(started.schedule.items).toHaveLength(1);
  expect(started.game?.game.spot).toContain("starting goalie");
});

it("never trusts a stale membership over a guest's actual access", async () => {
  await ask("all");
  await db((sql) => {
    sql.exec(
      "UPDATE profiles SET roles=? WHERE person_id='first'",
      JSON.stringify([teamRole]),
    );
  });
  expect((await visit("first")).game?.ask).toBeTruthy();
});

it("retains the invitation after the player joins the roster", async () => {
  const askId = await ask("all");
  const member = { ...actors.first, roles: [teamRole] };
  expect(await workshop().player(member, "game", { id: gameId })).toMatchObject(
    { ask: { askId } },
  );
  expect(
    await workshop().playerAction(member, {
      action: "sub-reply",
      requestId: crypto.randomUUID(),
      askId,
      reply: "accept",
    }),
  ).toEqual({ result: { state: "subbing" } });
});

it("keeps final scorer and MVP names private after a guest appearance", async () => {
  const askId = await ask("all");
  await reply("first", askId);
  await db((sql) => {
    sql.exec(
      "UPDATE games SET status='final',goals_for=1,goals_against=0 WHERE id=?",
      gameId,
    );
    sql.exec(
      "INSERT INTO game_awards (game_id,award,person_id,set_by,set_at) VALUES (?, 'mvp','center','captain',0)",
      gameId,
    );
    sql.exec(
      `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, person_id, sheet_name, goals, assists, source, sheet_hash, fetched_at)
      VALUES ('team','t1',?,'center','t1','center','Private center',1,0,'upload','h',0),
        ('team','t1',?,'first','t1','first','Private guest',0,1,'upload','h',0)`,
      gameId,
      gameId,
    );
    sql.exec(
      "INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, clock, scorer_ref, assist1_ref, source) VALUES ('team','t1',?,1,'t1','1','1:30','center','first','upload')",
      gameId,
    );
  });
  const { home, schedule, game } = await visit("first");
  const results = await workshop().player(actors.first, "games", {
    segment: "results",
  });
  const row = { id: gameId, result: { mvp: null, goalsFor: 1 }, myLine: null };
  expect(home.hero?.game).toMatchObject(row);
  expect(schedule.items).toMatchObject([{ type: "game", game: row }]);
  expect(results).toMatchObject({ games: [row] });
  expect(game).toMatchObject({
    game: row,
    played: null,
    statsFor: null,
  });
  expect((await detail("center"))?.played?.goalRows).toMatchObject([
    { scorer: "Private center" },
  ]);
});

it("keeps a game invitation and a confirmed substitute out of team gatherings and announcements", async () => {
  const eventId = crypto.randomUUID();
  for (const change of [
    {
      action: "event-add",
      requestId: eventId,
      title: "Private dinner",
      place: "Private cafe",
      date: "2030-01-01",
      start: "19:00",
      end: "21:00",
    },
    {
      action: "announcement-add",
      requestId: crypto.randomUUID(),
      text: "Private team entrance",
    },
  ])
    expect(
      await workshop().gamedayEventAction(actors.captain, {
        team: "t1",
        gameId,
        ...change,
      }),
    ).toHaveProperty("result.saved", true);
  expect((await detail("center"))?.hero).toMatchObject({
    events: [{ id: eventId }],
    announcements: [{ text: "Private team entrance" }],
  });
  const askId = await ask("all");
  const check = async () => {
    // The incoming actor lost this role between the last member sync and the invitation.
    await db((sql) => {
      sql.exec(
        "UPDATE profiles SET roles=? WHERE person_id='first'",
        JSON.stringify([teamRole]),
      );
    });
    const { home, game } = await visit("first");
    for (const hero of [home.hero, game?.hero])
      if (hero) {
        expect(hero).not.toHaveProperty("announcements");
        expect(hero).not.toHaveProperty("events");
      }
    expect(
      await workshop().player(actors.first, "schedule", { types: "event" }),
    ).toMatchObject({ items: [] });
    expect(
      await act("first", { action: "event-answer", eventId, answer: "in" }),
    ).toEqual({ error: "Event not found." });
  };
  await check();
  expect(await reply("first", askId)).toEqual({ result: { state: "subbing" } });
  await evictDurableObject(workshop());
  await check();
  expect((await detail("first"))?.game.guest?.state).toBe("accepted");
});
