import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Actor } from "../src/settings";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs";
import { zonedEpoch } from "../src/stick-puck/time";
import type {
  GamesLookup,
  RinkEvent,
  TeamCandidate,
} from "../src/stick-puck/types";
import { moveDependents } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import {
  rinkCompanies,
  rinkWake,
  syncRinks,
  unlinkRinkTeam,
} from "../src/team/rink/link";
import { scheduleRoom, teamRoom } from "../src/team/rink/room";
import { guildId, namespace, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";
import { fakeRinks } from "./stick-puck-fixtures";
import { swapModule, useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  // Broken mode registers stubs for both modules; these tests need the real ones (the area lives in Stick and Puck).
  const undo = [swapModule(stickPuckModule), useTeamModule(teamModule)];
  restore = () => {
    for (const run of undo.reverse()) run();
  };
});
afterAll(() => restore());

const COMPANY = rinkCompanies(SEATTLE)[0] as string;
const PAUSED = "Sharpen is paused on this server.";
const AGAIN = "Look the team up again.";
const NOT_MANAGER = "Only a manager can change this.";
const teamRole = "100000000000000031";
const otherRole = "100000000000000032";
const captainRole = "100000000000000041";
const alternateRole = "100000000000000042";
const managerRole = "100000000000000043";
const person = (n: number, roles: string[], permissions = "0"): Actor => ({
  id: `1000000000000002${String(n).padStart(2, "0")}`,
  name: `Player ${n}`,
  roles,
  permissions,
});
const manager = person(3, [managerRole]);
const player = person(2, [teamRole]);
const BLUE: TeamCandidate = { id: 501, name: "Blue Team", season: "Winter" };
const RED: TeamCandidate = { id: 502, name: "Red Team", season: "Winter" };

type Call = { serverId: string; company: string; teamId: number };
/** The rink feed, faked: what it answers and what it was told. */
function fakeFeed() {
  const state = {
    lookup: { status: "candidates", candidates: [BLUE, RED] } as GamesLookup,
    events: [] as RinkEvent[],
    fetchedAt: 1 as number | null,
    registerFails: false,
    unregisterFails: false,
    /** Runs inside an unregister, before it is recorded: a test holds the call here. */
    hook: undefined as undefined | ((call: Call) => Promise<void>),
    registered: [] as Call[],
    unregistered: [] as Call[],
    reads: 0,
    looks: 0,
  };
  const feed = {
    ...fakeRinks({
      week: async () => {
        throw new Error("Unexpected week read");
      },
    }).feed(),
    games: async () => {
      state.looks++;
      return state.lookup;
    },
    registerTeam: async (call: Call) => {
      if (state.registerFails) throw new Error("feed down");
      state.registered.push(call);
    },
    unregisterTeam: async (call: Call) => {
      if (state.unregisterFails) throw new Error("feed down");
      await state.hook?.(call);
      state.unregistered.push(call);
    },
    gamesStatus: async () => ({ fetchedAt: state.fetchedAt, failing: false }),
    rinkEvents: async () => {
      state.reads++;
      return state.events;
    },
  };
  return { state, feed };
}
let current = fakeFeed();

/** Points the Workshop at the fake feed. */
async function install() {
  current = fakeFeed();
  await runInDurableObject(workshop(), (instance) => {
    const target = instance as unknown as { env: Env };
    target.env = {
      ...target.env,
      RINK_FEEDS: { getByName: () => current.feed },
    } as unknown as Env;
  });
}
async function server(teamsOn = true) {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    sql.exec("DELETE FROM games");
    sql.exec(
      "INSERT INTO sp_settings (id, area) VALUES (1, 'seattle') ON CONFLICT(id) DO UPDATE SET area = 'seattle'",
    );
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t2', 'Red Team')",
    );
    for (const [team, role] of [
      ["t1", teamRole],
      ["t2", otherRole],
    ])
      sql.exec(
        "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
    });
    state.storage.kv.put("modules", {
      team: { on: teamsOn, at: 0, by: "test" },
    });
  });
}

const ask = (who: Actor, body: Record<string, unknown>, requestId?: string) =>
  workshop().teamRinkSet(who, {
    requestId: requestId ?? crypto.randomUUID(),
    teamId: "t1",
    company: COMPANY,
    ...body,
  });
const said = async (who: Actor, body: Record<string, unknown>) => {
  const outcome = await ask(who, body);
  return "error" in outcome ? outcome.error : "";
};
const ok = async (who: Actor, body: Record<string, unknown>) => {
  const outcome = await ask(who, body);
  if ("error" in outcome) throw new Error(outcome.error);
  return outcome.result as { changed?: boolean };
};
/** Looks the team up and confirms its rink team. */
async function link(teamId: string, candidate: TeamCandidate) {
  await ok(manager, { op: "look", teamId });
  await ok(manager, {
    op: "confirm",
    teamId,
    rinkTeamId: candidate.id,
  });
}
const sync = () =>
  runInDurableObject(workshop(), (instance) => {
    const target = instance as unknown as {
      leagueCore(): Parameters<typeof syncRinks>[0];
    };
    return syncRinks(target.leagueCore(), Date.now(), true);
  });
const table = <T>(query: string, ...values: (string | number)[]) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql
      .exec<Record<string, SqlStorageValue>>(query, ...values)
      .toArray(),
  ) as Promise<T[]>;
const links = () =>
  table<{ team_id: string; rink_team_id: number; told_at: number | null }>(
    "SELECT team_id, rink_team_id, told_at FROM team_rink_teams ORDER BY team_id",
  );

const ZONE = "America/Los_Angeles";
const room = (id: string) =>
  runInDurableObject(workshop(), (_, state) => ({
    public: scheduleRoom(state.storage.sql, id),
    member: teamRoom(state.storage.sql, id, Math.floor(Date.now() / 1000)),
  }));
const startOf = (date: string, time: string) =>
  zonedEpoch(date, time, ZONE) as number;
async function addGame(teamId: string, date: string, time: string) {
  const outcome = await workshop().submitTeam(manager, {
    requestId: crypto.randomUUID(),
    action: "game-add",
    teamId,
    date,
    time,
    opponent: "Visitors",
    rink: "Rink 1",
  });
  if ("error" in outcome) throw new Error(outcome.error);
  return (
    await table<{ id: string }>(
      "SELECT id FROM games WHERE team_id = ? AND local_date = ? AND local_time = ?",
      teamId,
      date,
      time,
    )
  )[0]?.id as string;
}
let eventNumber = 0;
const rinkEvent = (
  date: string,
  time: string,
  sides: { home: TeamCandidate; away: TeamCandidate },
  more: Partial<RinkEvent> & { n?: number } = {},
): RinkEvent => {
  const startsAt = startOf(date, time);
  const { n, ...rest } = more;
  return {
    id: `${COMPANY}:${n ?? ++eventNumber}`,
    startsAt,
    endsAt: startsAt + 3600,
    rink: "Kraken Community Iceplex",
    rinkId: "kraken",
    sheet: "Rink 1",
    home: { id: sides.home.id, name: sides.home.name, lockerRoom: "Room 4" },
    away: { id: sides.away.id, name: sides.away.name, lockerRoom: "Room 5" },
    changedAt: 100,
    fetchedAt: 100_000,
    ...rest,
  };
};
const BLUE_HOME = { home: BLUE, away: RED };
const stored = () =>
  table<{
    event_id: string;
    team_id: string;
    game_id: string | null;
    matched: string | null;
    tie: string | null;
    gone_at: number | null;
    starts_at: number;
  }>(
    "SELECT event_id, team_id, game_id, matched, tie, gone_at, starts_at FROM game_rink_events ORDER BY team_id, starts_at, event_id",
  );
const view = async (teamId = "t1") => {
  const found = await workshop().teamRink(manager, teamId);
  if (!found) throw new Error("not a manager");
  return found;
};

describe("linking a team to its rink schedule", () => {
  it("looks up, confirms, and tells the feed once", async () => {
    await server();
    await install();
    const wakes = () =>
      runInDurableObject(workshop(), (_, state) =>
        rinkWake({ storage: state.storage }),
      );
    expect(await wakes()).toEqual([]);
    const looked = await ok(manager, { op: "look" });
    expect(looked).toMatchObject({ status: "candidates" });
    expect(current.state.registered).toEqual([]);
    expect((await view()).candidates).toEqual([
      { company: COMPANY, at: expect.any(Number), candidates: [BLUE, RED] },
    ]);
    expect(await ok(manager, { op: "confirm", rinkTeamId: 501 })).toEqual({
      changed: true,
    });
    expect(current.state.registered).toEqual([
      { serverId: guildId, company: COMPANY, teamId: 501 },
    ]);
    expect(await links()).toEqual([
      { team_id: "t1", rink_team_id: 501, told_at: expect.any(Number) },
    ]);
    expect(await wakes()).toHaveLength(1);
    const after = await view();
    expect(after.links).toMatchObject([
      { company: COMPANY, rinkTeamId: 501, name: "Blue Team" },
    ]);
    expect(after.candidates).toEqual([]);
  });

  it("fetches nothing before a team is confirmed, and lets go of a single match nobody confirms", async () => {
    await server();
    await install();
    current.state.lookup = { status: "matched", team: BLUE };
    await ok(manager, { op: "look" });
    expect(current.state.reads).toBe(0);
    expect(current.state.registered).toEqual([]);
    // The feed registers a single match by itself; an hour on, with no confirm, the Workshop lets it go.
    await sync();
    expect(current.state.unregistered).toEqual([]);
    vi.setSystemTime(Date.now() + 2 * 3600_000);
    await sync();
    expect(current.state.unregistered).toEqual([
      { serverId: guildId, company: COMPANY, teamId: 501 },
    ]);
    expect(current.state.reads).toBe(0);
  });

  it("keeps a look-up across a restart and refuses a rink team it never offered", async () => {
    await server();
    await install();
    await ok(manager, { op: "look" });
    await evictDurableObject(workshop());
    await install();
    expect(await said(manager, { op: "confirm", rinkTeamId: 999 })).toBe(AGAIN);
    expect(await ok(manager, { op: "confirm", rinkTeamId: 502 })).toEqual({
      changed: true,
    });
    expect(current.state.registered.map((c) => c.teamId)).toEqual([502]);
  });

  it("refuses a confirm with no look-up, a missing team and a company that is not a rink", async () => {
    await server();
    await install();
    expect(await said(manager, { op: "confirm", rinkTeamId: 501 })).toBe(AGAIN);
    expect(await said(manager, { op: "look", teamId: "nope" })).toBe(
      "Team not found.",
    );
    expect(await said(manager, { op: "look", company: "elsewhere" })).toBe(
      "Choose a rink.",
    );
    expect(await said(manager, { op: "dance" })).toBe("Choose what to do.");
  });

  it("answers a repeated confirm with the same result and tells the feed once", async () => {
    await server();
    await install();
    await ok(manager, { op: "look" });
    const id = crypto.randomUUID();
    const first = await ask(manager, { op: "confirm", rinkTeamId: 501 }, id);
    const again = await ask(manager, { op: "confirm", rinkTeamId: 501 }, id);
    expect(again).toEqual(first);
    const other = await ok(manager, { op: "confirm", rinkTeamId: 501 });
    expect(other).toEqual({ changed: false });
    expect(current.state.registered).toHaveLength(1);
    expect(await links()).toHaveLength(1);
  });

  it("tells the feed again after a failed call, also across a restart", async () => {
    expectLogs("rink_settle_failed");
    await server();
    await install();
    current.state.registerFails = true;
    await link("t1", BLUE);
    expect(await links()).toEqual([
      { team_id: "t1", rink_team_id: 501, told_at: null },
    ]);
    await evictDurableObject(workshop());
    await install();
    const wake = await runInDurableObject(workshop(), (_, state) =>
      rinkWake({ storage: state.storage }),
    );
    expect(wake.length).toBeGreaterThan(0);
    await sync();
    expect(current.state.registered).toEqual([
      { serverId: guildId, company: COMPANY, teamId: 501 },
    ]);
    expect((await links())[0]?.told_at).not.toBeNull();
  });

  it("refuses a rink team another team of the server holds", async () => {
    await server();
    await install();
    await link("t1", BLUE);
    await ok(manager, { op: "look", teamId: "t2" });
    expect(
      await said(manager, { op: "confirm", teamId: "t2", rinkTeamId: 501 }),
    ).toBe("Blue Team belongs to another team.");
  });

  it("replaces a team's link at a company and lets the old one go", async () => {
    await server();
    await install();
    await link("t1", BLUE);
    await link("t1", RED);
    expect((await links()).map((row) => row.rink_team_id)).toEqual([502]);
    expect(current.state.unregistered.map((c) => c.teamId)).toEqual([501]);
    expect(current.state.registered.map((c) => c.teamId)).toEqual([501, 502]);
  });

  it("unlinks with its events, tells the feed once, and a second unlink changes nothing", async () => {
    await server();
    await install();
    const game = await addGame("t1", "2030-01-15", "19:00");
    current.state.events = [rinkEvent("2030-01-15", "19:00", BLUE_HOME)];
    await link("t1", BLUE);
    expect(await stored()).toHaveLength(1);
    expect(await room(game)).toMatchObject({
      public: "Room 4",
      member: { source: "official", revision: "" },
    });
    expect(await ok(manager, { op: "unlink" })).toEqual({ changed: true });
    expect(await room(game)).toMatchObject({
      public: null,
      member: { label: null, canReport: true },
    });
    expect(await ok(manager, { op: "unlink" })).toEqual({ changed: false });
    expect(await links()).toEqual([]);
    expect(await stored()).toEqual([]);
    expect(current.state.unregistered).toHaveLength(1);
  });

  const seedQuestions = () =>
    runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      for (const [game, company] of [
        ["g-a", "alpha"],
        ["g-b", "beta"],
      ] as const) {
        sql.exec(
          "INSERT OR IGNORE INTO team_rink_teams (team_id, company, rink_team_id, name, season, confirmed_by, confirmed_at) VALUES ('t1', ?, ?, 'X', 'W', 'u', 1)",
          company,
          company === "alpha" ? 7001 : 7002,
        );
        sql.exec(
          "INSERT INTO game_rink_events (team_id, company, event_id, game_id, side, starts_at, ends_at, rink, sheet, changed_at, fetched_at) VALUES ('t1', ?, ?, ?, 'home', 1, 2, 'R', 'S', 1, 1)",
          company,
          `e-${game}`,
          game,
        );
        for (const [source, subject] of [
          ["rink", `game:${game}:rink`],
          ["league", `game:${game}`],
        ] as const)
          sql.exec(
            "INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES (?, ?, 't1', 'edited', ?, 'rink', ?, 1, 1)",
            `${game}-${source}`,
            game,
            subject,
            JSON.stringify({ source }),
          );
      }
    });
  const decisions = () =>
    table<{ id: string; decision: string | null; decided_by: string | null }>(
      "SELECT id, decision, decided_by FROM league_review ORDER BY id",
    );

  it("closes only the rink questions of the link that goes, and none of the league's", async () => {
    await server();
    await install();
    await seedQuestions();
    await runInDurableObject(workshop(), (instance) => {
      const target = instance as unknown as {
        leagueCore(): Parameters<typeof unlinkRinkTeam>[0];
      };
      unlinkRinkTeam(target.leagueCore(), { teamId: "t1", company: "alpha" });
    });
    expect(await decisions()).toEqual([
      { id: "g-a-league", decision: null, decided_by: null },
      { id: "g-a-rink", decision: "closed", decided_by: "unlink" },
      { id: "g-b-league", decision: null, decided_by: null },
      { id: "g-b-rink", decision: null, decided_by: null },
    ]);
  });

  it("closes every rink question when the last link goes", async () => {
    await server();
    await install();
    await seedQuestions();
    await runInDurableObject(workshop(), (instance) => {
      const target = instance as unknown as {
        leagueCore(): Parameters<typeof unlinkRinkTeam>[0];
      };
      unlinkRinkTeam(target.leagueCore(), { teamId: "t1" });
    });
    expect((await decisions()).map((r) => [r.id, r.decision])).toEqual([
      ["g-a-league", null],
      ["g-a-rink", "closed"],
      ["g-b-league", null],
      ["g-b-rink", "closed"],
    ]);
  });

  it("keeps the questions when a link is replaced at the same company", async () => {
    await server();
    await install();
    await link("t1", BLUE);
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES ('q', 'g', 't1', 'edited', 'game:g:rink', 'rink', '{\"source\":\"rink\"}', 1, 1)",
      );
      state.storage.sql.exec(
        "INSERT INTO game_rink_events (team_id, company, event_id, game_id, side, starts_at, ends_at, rink, sheet, changed_at, fetched_at) VALUES ('t1', ?, 'e', 'g', 'home', 1, 2, 'R', 'S', 1, 1)",
        COMPANY,
      );
    });
    await link("t1", RED);
    expect(await decisions()).toEqual([
      { id: "q", decision: null, decided_by: null },
    ]);
  });

  it("lets go of a deleted team's link and events", async () => {
    await server();
    await install();
    const game = await addGame("t1", "2030-01-15", "19:00");
    current.state.events = [rinkEvent("2030-01-15", "19:00", BLUE_HOME)];
    await link("t1", BLUE);
    expect((await stored())[0]?.game_id).toBe(game);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("DELETE FROM games"),
    );
    await workshop().profileMutation(
      { ...manager, permissions: "8" },
      { requestId: crypto.randomUUID(), action: "team-delete", id: "t1" },
    );
    expect(await links()).toEqual([]);
    expect(await stored()).toEqual([]);
    expect(current.state.unregistered).toEqual([
      { serverId: guildId, company: COMPANY, teamId: 501 },
    ]);
  });
});

describe("Teams and a paused server", () => {
  it("fetches and registers nothing for a team no one has linked", async () => {
    await server();
    await install();
    expect(await view()).toMatchObject({ links: [], candidates: [] });
    await sync();
    await sync();
    expect(current.state).toMatchObject({
      looks: 0,
      reads: 0,
      registered: [],
      unregistered: [],
    });
  });

  it("lets the feed go when Teams goes off", async () => {
    await server();
    await install();
    await link("t1", BLUE);
    await runInDurableObject(workshop(), async (instance, state) => {
      state.storage.kv.put("modules", {
        team: { on: false, at: 0, by: "test" },
      });
      await (
        instance as unknown as {
          afterModuleSwitch(guild: string): Promise<void>;
        }
      ).afterModuleSwitch(guildId);
    });
    expect(current.state.unregistered).toEqual([
      { serverId: guildId, company: COMPANY, teamId: 501 },
    ]);
    expect(await said(manager, { op: "look" })).toBe("Teams are off.");
  });

  it("refuses while the server is paused", async () => {
    await server();
    await install();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 0 }),
    );
    for (const body of [
      { op: "look" },
      { op: "confirm", rinkTeamId: 501 },
      { op: "unlink" },
    ])
      expect(await said(manager, body)).toBe(PAUSED);
    expect(current.state.looks).toBe(0);
  });

  it("refuses anyone but a manager, and a stale request", async () => {
    await server();
    await install();
    expect(await said(player, { op: "look" })).toBe(NOT_MANAGER);
    expect(await workshop().teamRink(player, "t1")).toBeNull();
    const stale = await workshop().teamRinkSet(manager, {
      requestId: "old",
      teamId: "t1",
      company: COMPANY,
      op: "look",
    });
    expect(stale).toEqual({ error: "This request is out of date." });
    expect(current.state.looks).toBe(0);
  });
});

describe("matching stored rink events to games", () => {
  it("matches, reports unmatched events and ties, and leaves the game alone", async () => {
    await server();
    await install();
    const early = await addGame("t1", "2030-01-15", "19:00");
    const near = await addGame("t1", "2030-01-17", "18:30");
    const far = await addGame("t1", "2030-01-17", "19:30");
    const before = await table<{ id: string }>(
      "SELECT id, starts_at, rink, locker_room, revision FROM games ORDER BY id",
    );
    const e1 = rinkEvent("2030-01-15", "19:10", BLUE_HOME);
    const e2 = rinkEvent("2030-01-17", "19:00", BLUE_HOME);
    const e3 = rinkEvent("2030-01-20", "19:00", BLUE_HOME);
    current.state.events = [e1, e2, e3];
    await link("t1", BLUE);
    const read = await view();
    expect(read.matched).toMatchObject([
      { eventId: e1.id, gameId: early, by: "auto", lockerRoom: "Room 4" },
    ]);
    expect(read.ties).toMatchObject([
      {
        eventId: e2.id,
        games: [
          { id: expect.any(String), opponent: "Visitors" },
          { id: expect.any(String), opponent: "Visitors" },
        ],
      },
    ]);
    expect(read.ties[0]?.games.map((g) => g.id).sort()).toEqual(
      [near, far].sort(),
    );
    expect(read.unmatched.map((e) => e.eventId)).toEqual([e3.id]);
    // The matched game takes the locker room; the games without a match are left alone.
    expect(
      await table(
        "SELECT id, starts_at, rink, locker_room, revision FROM games WHERE id <> ? ORDER BY id",
        early,
      ),
    ).toEqual(before.filter((row) => row.id !== early));
    expect(
      await table(
        "SELECT locker_room, locker_by FROM games WHERE id = ?",
        early,
      ),
    ).toEqual([{ locker_room: "Room 4", locker_by: "rink" }]);
  });

  it("lets a manager pick the game of a tie, keeps it, and refuses a bad pick", async () => {
    await server();
    await install();
    const near = await addGame("t1", "2030-01-17", "18:30");
    const far = await addGame("t1", "2030-01-17", "19:30");
    const other = await addGame("t2", "2030-01-17", "19:00");
    const tied = rinkEvent("2030-01-17", "19:00", BLUE_HOME);
    current.state.events = [tied];
    await link("t1", BLUE);
    expect((await stored())[0]).toMatchObject({ game_id: null });
    expect(
      await said(manager, { op: "pick", eventId: tied.id, gameId: other }),
    ).toBe("Game not found.");
    expect(
      await said(manager, { op: "pick", eventId: "x:1", gameId: near }),
    ).toBe("That game isn’t on the rink schedule.");
    expect(
      await ok(manager, { op: "pick", eventId: tied.id, gameId: far }),
    ).toEqual({ changed: true });
    expect(
      await ok(manager, { op: "pick", eventId: tied.id, gameId: far }),
    ).toEqual({ changed: false });
    await sync();
    await sync();
    expect(await stored()).toMatchObject([
      { event_id: tied.id, game_id: far, matched: "person", tie: null },
    ]);
    // A wrong match can be corrected by a pick of another game.
    expect(await room(far)).toMatchObject({
      public: "Room 4",
      member: { source: "official" },
    });
    expect(
      await ok(manager, { op: "pick", eventId: tied.id, gameId: near }),
    ).toEqual({ changed: true });
    expect(await room(far)).toMatchObject({
      public: null,
      member: { label: null, canReport: true },
    });
    expect(await room(near)).toMatchObject({
      public: "Room 4",
      member: { label: "Room 4", source: "official" },
    });
    await sync();
    expect(await stored()).toMatchObject([
      { event_id: tied.id, game_id: near, matched: "person" },
    ]);
  });

  it("keeps a match when the event is rescheduled under the same id", async () => {
    await server();
    await install();
    const game = await addGame("t1", "2030-01-15", "19:00");
    const first = rinkEvent("2030-01-15", "19:00", BLUE_HOME, { n: 70 });
    current.state.events = [first];
    await link("t1", BLUE);
    current.state.events = [
      rinkEvent("2030-01-16", "07:00", BLUE_HOME, { n: 70, changedAt: 200 }),
    ];
    await sync();
    expect(await stored()).toMatchObject([
      { event_id: first.id, game_id: game, matched: "auto" },
    ]);
    expect((await stored())[0]?.starts_at).toBe(startOf("2030-01-16", "07:00"));
  });

  it("moves a match to a new event id when the old one leaves the schedule", async () => {
    await server();
    await install();
    const game = await addGame("t1", "2030-01-15", "19:00");
    const first = rinkEvent("2030-01-15", "19:00", BLUE_HOME, { n: 71 });
    current.state.events = [first];
    await link("t1", BLUE);
    const second = rinkEvent("2030-01-15", "20:15", BLUE_HOME, { n: 72 });
    current.state.events = [second];
    await sync();
    const rows = await stored();
    expect(rows.find((row) => row.event_id === second.id)?.game_id).toBe(game);
    // The gone event keeps its game as history; only a live event holds one.
    expect(rows.find((row) => row.event_id === first.id)).toMatchObject({
      game_id: game,
      gone_at: expect.any(Number),
    });
  });

  it("does not call an event gone while the company has never been fetched", async () => {
    await server();
    await install();
    const game = await addGame("t1", "2030-01-15", "19:00");
    current.state.events = [rinkEvent("2030-01-15", "19:00", BLUE_HOME)];
    await link("t1", BLUE);
    current.state.events = [];
    current.state.fetchedAt = null;
    await sync();
    expect((await stored())[0]?.gone_at).toBeNull();
    expect(await room(game)).toMatchObject({ public: "Room 4" });
    current.state.fetchedAt = 5;
    await sync();
    expect(await room(game)).toMatchObject({
      public: null,
      member: { label: null, canReport: true },
    });
    expect(
      await table("SELECT locker_room,locker_by FROM games WHERE id=?", game),
    ).toEqual([{ locker_room: "Room 4", locker_by: "rink" }]);
    expect((await stored())[0]?.gone_at).not.toBeNull();
  });

  it("gives two of the server's teams their own game in one event", async () => {
    await server();
    await install();
    const blueGame = await addGame("t1", "2030-01-15", "19:00");
    const redGame = await addGame("t2", "2030-01-15", "19:00");
    current.state.events = [rinkEvent("2030-01-15", "19:00", BLUE_HOME)];
    await link("t1", BLUE);
    await link("t2", RED);
    expect(await stored()).toMatchObject([
      { team_id: "t1", game_id: blueGame },
      { team_id: "t2", game_id: redGame },
    ]);
    const red = await view("t2");
    expect(red.matched).toMatchObject([
      { gameId: redGame, side: "away", lockerRoom: "Room 5" },
    ]);
  });

  it("changes nothing when the same events are delivered again", async () => {
    await server();
    await install();
    await addGame("t1", "2030-01-15", "19:00");
    current.state.events = [rinkEvent("2030-01-15", "19:00", BLUE_HOME)];
    await link("t1", BLUE);
    const once = await table("SELECT * FROM game_rink_events");
    await sync();
    await sync();
    expect(await table("SELECT * FROM game_rink_events")).toEqual(once);
  });

  it("reads the stored events only for the teams it is linked to", async () => {
    await server();
    await install();
    current.state.events = [
      rinkEvent("2030-01-15", "19:00", { home: RED, away: RED }),
    ];
    await link("t1", BLUE);
    expect(await stored()).toEqual([]);
  });
});

describe("the dashboard row over HTTP", () => {
  const adminRole = "100000000000000050";
  const ranks: Record<string, string[] | null> = {
    player: [teamRole],
    captain: [teamRole, captainRole],
    alternate: [teamRole, alternateRole],
    manager: [managerRole],
    administrator: [adminRole],
    "non-member": null,
  };
  async function as(rank: string) {
    vi.setSystemTime(Date.now() + 61_000);
    const roles = ranks[rank];
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return roles
          ? Response.json({ roles, user: { username: "Skater" } })
          : new Response(null, { status: 404 });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
          { id: adminRole, name: "admins", permissions: "8" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
    const session = await signedIn({ id: userId, name: "Skater" });
    const get = () =>
      SELF.fetch(
        `https://sharpen.example/api/team/rink?guild=${guildId}&team=t1`,
        { headers: { Cookie: session.cookie } },
      );
    const post = (body: Record<string, unknown>) =>
      SELF.fetch(`https://sharpen.example/api/team/rink?guild=${guildId}`, {
        method: "POST",
        headers: {
          Cookie: session.cookie,
          Origin: "https://sharpen.example",
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrf,
        },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          teamId: "t1",
          company: COMPANY,
          ...body,
        }),
      });
    return { get, post, csrf: session.csrf };
  }

  it.each(["player", "captain", "alternate"])(
    "refuses the %s with the exact bodies",
    async (rank) => {
      expectLogs("request_failed:input");
      await server();
      await install();
      const route = await as(rank);
      const read = await route.get();
      expect([read.status, await read.json()]).toEqual([
        403,
        { error: "Only a manager can see this." },
      ]);
      const write = await route.post({ op: "look" });
      expect([write.status, await write.json()]).toEqual([
        400,
        { error: NOT_MANAGER },
      ]);
      expect(current.state.looks).toBe(0);
    },
  );

  it("refuses someone who is not in the server", async () => {
    await server();
    await install();
    const route = await as("non-member");
    const read = await route.get();
    expect([read.status, await read.json()]).toEqual([
      403,
      {
        error:
          "You don’t have access to this server. Check your Discord account or ask a server admin.",
        code: "not-member",
      },
    ]);
    expect(current.state.looks).toBe(0);
  });

  it.each([
    ["manager", BLUE],
    ["administrator", RED],
  ] as const)(
    "serves a %s the row and takes their changes",
    async (rank, candidate) => {
      await server();
      await install();
      const route = await as(rank);
      const looked = await route.post({ op: "look" });
      expect(looked.status).toBe(200);
      const confirmed = await route.post({
        op: "confirm",
        rinkTeamId: candidate.id,
      });
      expect(await confirmed.json()).toEqual({ changed: true });
      const read = await route.get();
      expect(read.status).toBe(200);
      expect(await read.json()).toMatchObject({
        teamId: "t1",
        links: [{ company: COMPANY, rinkTeamId: candidate.id }],
        matched: [],
        unmatched: [],
        ties: [],
        csrf: route.csrf,
        guildId,
      });
    },
  );

  it("answers the same refusals as the Workshop while Teams is off and the server is paused", async () => {
    expectLogs("request_failed:input");
    await server(false);
    await install();
    const route = await as("manager");
    const off = await route.post({ op: "look" });
    expect([off.status, await off.json()]).toEqual([
      400,
      { error: "Teams are off." },
    ]);
    const read = await route.get();
    expect(await read.json()).toEqual({ error: "Teams are off." });
    await server(true);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 0 }),
    );
    const paused = await route.post({ op: "look" });
    expect(await paused.json()).toEqual({ error: PAUSED });
  });
});

const operator = "100000000000000900";
const off = (state: DurableObjectState) =>
  state.storage.kv.put("modules", { team: { on: false, at: 0, by: "test" } });
/** Runs the Workshop's own wake: asks for an alarm, then fires it. */
const wake = async () => {
  const set = await runInDurableObject(workshop(), async (instance, state) => {
    await (instance as unknown as { schedule(): Promise<void> }).schedule();
    return (await state.storage.getAlarm()) !== null;
  });
  if (set) await runDurableObjectAlarm(workshop());
  return set;
};
const wakes = () =>
  runInDurableObject(workshop(), (_, state) =>
    rinkWake({ storage: state.storage }),
  );

describe("a registration at the feed is always let go", () => {
  // An alarm left set by one test must not fire inside the next.
  afterEach(() =>
    runInDurableObject(workshop(), (_, state) => state.storage.deleteAlarm()),
  );

  it("retries a failed unregister while Teams is off, on a later wake", async () => {
    expectLogs("rink_settle_failed");
    await server();
    await install();
    await link("t1", BLUE);
    current.state.unregisterFails = true;
    await runInDurableObject(workshop(), async (instance, state) => {
      off(state);
      await (
        instance as unknown as {
          afterModuleSwitch(guild: string): Promise<void>;
        }
      ).afterModuleSwitch(guildId);
    });
    expect(current.state.unregistered).toEqual([]);
    expect((await links())[0]?.told_at).not.toBeNull();
    expect((await wakes()).length).toBeGreaterThan(0);
    current.state.unregisterFails = false;
    expect(await wake()).toBe(true);
    expect(current.state.unregistered).toEqual([
      { serverId: guildId, company: COMPANY, teamId: 501 },
    ]);
    expect((await links())[0]?.told_at).toBeNull();
    expect(await wakes()).toEqual([]);
  });

  it("lets the feed go when Teams is broken", async () => {
    await server();
    await install();
    await link("t1", BLUE);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("module-broken:team", "team-0001-broken"),
    );
    expect(await wake()).toBe(true);
    expect(current.state.unregistered.map((c) => c.teamId)).toEqual([501]);
    expect((await links())[0]?.told_at).toBeNull();
  });

  it("lets the feed go when the server is paused, and tells it again on resume", async () => {
    await server();
    await install();
    await link("t1", BLUE);
    await workshop().bootstrap(guildId);
    await namespace().getByName("member-directory").reportSummary(guildId, {});
    await workshop().platformSuspend(true, operator);
    expect(current.state.unregistered.map((c) => c.teamId)).toEqual([501]);
    expect((await links())[0]?.told_at).toBeNull();
    expect(await wakes()).toEqual([]);
    await workshop().platformSuspend(false, operator);
    expect(current.state.registered.map((c) => c.teamId)).toEqual([501, 501]);
    expect((await links())[0]?.told_at).not.toBeNull();
  });

  it("retries a failed unregister of a paused server from its alarm", async () => {
    expectLogs("rink_settle_failed");
    await server();
    await install();
    await link("t1", BLUE);
    await namespace().getByName("member-directory").reportSummary(guildId, {});
    current.state.unregisterFails = true;
    await workshop().platformSuspend(true, operator);
    expect(current.state.unregistered).toEqual([]);
    current.state.unregisterFails = false;
    expect(await wake()).toBe(true);
    expect(current.state.unregistered.map((c) => c.teamId)).toEqual([501]);
    expect(await wake()).toBe(false);
  });

  it("lets the feed go when a server is removed", async () => {
    await server();
    await install();
    await link("t1", BLUE);
    await namespace().getByName("member-directory").reportSummary(guildId, {});
    expect(await workshop().platformLeave(operator)).toBe(true);
    expect(current.state.unregistered.map((c) => c.teamId)).toEqual([501]);
  });

  it("lets go of an archived team, refuses a new link for it, and tells the feed again when it is restored", async () => {
    await server();
    await install();
    await addGame("t1", "2030-01-15", "19:00");
    current.state.events = [rinkEvent("2030-01-15", "19:00", BLUE_HOME)];
    await link("t1", BLUE);
    const reads = current.state.reads;
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "UPDATE teams SET archived_at = 1 WHERE id = 't1'",
      ),
    );
    await sync();
    expect(current.state.unregistered.map((c) => c.teamId)).toEqual([501]);
    expect(current.state.reads).toBe(reads);
    expect(await links()).toMatchObject([{ told_at: null }]);
    expect(await said(manager, { op: "look" })).toBe("This team is archived.");
    expect(await said(manager, { op: "confirm", rinkTeamId: 502 })).toBe(
      "This team is archived.",
    );
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "UPDATE teams SET archived_at = NULL WHERE id = 't1'",
      ),
    );
    await sync();
    expect(current.state.registered.map((c) => c.teamId)).toEqual([501, 501]);
    expect(current.state.reads).toBe(reads + 1);
  });

  it("keeps what a request adds to the pending list while a call to the feed is out", async () => {
    expectLogs("rink_settle_failed");
    await server();
    await install();
    await link("t1", BLUE);
    await link("t2", RED);
    // A second unlink lands while the first one's call is out, and its own call fails.
    let nested = false;
    current.state.hook = async (call) => {
      if (call.teamId === 502) throw new Error("feed down");
      if (nested) return;
      nested = true;
      await ok(manager, { op: "unlink", teamId: "t2" });
    };
    await ok(manager, { op: "unlink", teamId: "t1" });
    const pending = await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.get<{ company: string; teamId: number }[]>(
        "rink-forget",
      ),
    );
    expect(pending).toEqual([{ company: COMPANY, teamId: 502 }]);
    current.state.hook = undefined;
    await sync();
    // The feed takes a repeated unregister as one.
    expect(
      [...new Set(current.state.unregistered.map((c) => c.teamId))].sort(),
    ).toEqual([501, 502]);
  });

  it("lets a link go after the server's area is cleared, and looks up only in the server's area", async () => {
    await server();
    await install();
    await link("t1", BLUE);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("UPDATE sp_settings SET area = NULL"),
    );
    expect(await said(manager, { op: "look" })).toBe(
      "Rink schedules are not available.",
    );
    await runInDurableObject(workshop(), (_, state) => off(state));
    expect(await wake()).toBe(true);
    expect(current.state.unregistered.map((c) => c.teamId)).toEqual([501]);
  });

  it("refuses a look, and still lets a link go, when the server has no Stick and Puck settings", async () => {
    expectLogs("module_wake_failed");
    await server();
    await install();
    await link("t1", BLUE);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("DROP TABLE sp_settings"),
    );
    expect(await said(manager, { op: "look" })).toBe(
      "Rink schedules are not available.",
    );
    await ok(manager, { op: "unlink", teamId: "t1" });
    expect(current.state.unregistered.map((c) => c.teamId)).toEqual([501]);
  });

  it("keeps a first look's time when the same team is looked up again, and drops what nobody confirmed", async () => {
    await server();
    await install();
    current.state.lookup = { status: "matched", team: BLUE };
    await ok(manager, { op: "look" });
    vi.setSystemTime(Date.now() + 1800_000);
    await ok(manager, { op: "look" });
    vi.setSystemTime(Date.now() + 1900_000);
    await sync();
    expect(current.state.unregistered.map((c) => c.teamId)).toEqual([501]);
    vi.setSystemTime(Date.now() + 25 * 3600_000);
    await sync();
    const kept = await runInDurableObject(workshop(), (_, state) => [
      ...state.storage.kv.list({ prefix: "rink-lookup:" }),
    ]);
    expect(kept).toEqual([]);
  });

  it("drops the kept look-ups of a deleted team", async () => {
    await server();
    await install();
    await ok(manager, { op: "look" });
    await workshop().profileMutation(
      { ...manager, permissions: "8" },
      { requestId: crypto.randomUUID(), action: "team-delete", id: "t1" },
    );
    const kept = await runInDurableObject(workshop(), (_, state) => [
      ...state.storage.kv.list({ prefix: "rink-lookup:t1:" }),
    ]);
    expect(kept).toEqual([]);
  });

  it("answers a confirm after its feed read fails, and reads again at the next wake", async () => {
    expectLogs("rink_sync_failed");
    await server();
    await install();
    await ok(manager, { op: "look" });
    current.feed.rinkEvents = async () => {
      throw new Error("feed down");
    };
    expect(await ok(manager, { op: "confirm", rinkTeamId: 501 })).toEqual({
      changed: true,
    });
    expect(await links()).toHaveLength(1);
  });

  it("refuses a look when the server's id is not known", async () => {
    await server();
    await install();
    await runInDurableObject(workshop(), (instance) => {
      (instance as unknown as { leagueCore(): unknown }).leagueCore = () => ({
        storage: (instance as unknown as { ctx: DurableObjectState }).ctx
          .storage,
      });
    });
    expect(await said(manager, { op: "look" })).toBe(
      "Rink schedules are not available.",
    );
  });
});

describe("a league merge and the rink rows", () => {
  const merged = async (survivorHoldsOne: boolean) => {
    await server();
    await install();
    const from = await addGame("t1", "2030-01-15", "19:00");
    const to = await addGame("t1", "2030-01-15", "21:00");
    current.state.events = [
      rinkEvent("2030-01-15", "19:00", BLUE_HOME, { n: 801 }),
      ...(survivorHoldsOne
        ? [rinkEvent("2030-01-15", "21:00", BLUE_HOME, { n: 802 })]
        : []),
    ];
    await link("t1", BLUE);
    if (!survivorHoldsOne) {
      // The person's pick: the 19:00 event belongs to the game the merge keeps.
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.sql.exec(
          "UPDATE game_rink_events SET game_id = NULL WHERE team_id = 't1'",
        ),
      );
      await ok(manager, {
        op: "pick",
        eventId: `${COMPANY}:801`,
        gameId: from,
      });
    }
    await runInDurableObject(workshop(), (_, state) =>
      moveDependents(state.storage.sql, from, to),
    );
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("DELETE FROM games WHERE id = ?", from),
    );
    return { from, to };
  };

  it("moves a matched event, and a person's pick, to the surviving game", async () => {
    const { to } = await merged(false);
    expect(await stored()).toMatchObject([
      { event_id: `${COMPANY}:801`, game_id: to, matched: "person" },
    ]);
    await sync();
    expect(await stored()).toMatchObject([
      { event_id: `${COMPANY}:801`, game_id: to, matched: "person" },
    ]);
  });

  type Held = "none" | "auto" | "person";
  /** Two games and two events of one team: 801 is held by the absorbed game, 802 by the survivor, as given. */
  const held = async (absorbed: Held, survivor: Held, times = 1) => {
    await server();
    await install();
    const from = await addGame("t1", "2030-01-15", "19:00");
    const to = await addGame("t1", "2030-01-15", "21:00");
    current.state.events = [
      rinkEvent("2030-01-15", "19:00", BLUE_HOME, { n: 801 }),
      rinkEvent("2030-01-15", "21:00", BLUE_HOME, { n: 802 }),
    ];
    await link("t1", BLUE);
    await runInDurableObject(workshop(), (_, state) => {
      const set = (event: number, game: string, how: Held) =>
        state.storage.sql.exec(
          "UPDATE game_rink_events SET game_id = ?, matched = ? WHERE event_id = ?",
          how === "none" ? null : game,
          how === "none" ? null : how,
          `${COMPANY}:${event}`,
        );
      set(801, from, absorbed);
      set(802, to, survivor);
      for (let at = 0; at < times; at++)
        moveDependents(state.storage.sql, from, to);
      state.storage.sql.exec("DELETE FROM games WHERE id = ?", from);
    });
    const rows = await stored();
    const of = (event: number) => {
      const row = rows.find((r) => r.event_id === `${COMPANY}:${event}`);
      return [row?.game_id, row?.matched];
    };
    return { to, absorbed: of(801), survivor: of(802) };
  };
  const free = [null, null];

  it.each<[Held, Held, "absorbed" | "survivor" | "neither"]>([
    ["none", "none", "neither"],
    ["none", "auto", "survivor"],
    ["none", "person", "survivor"],
    ["auto", "none", "absorbed"],
    ["person", "none", "absorbed"],
    ["auto", "auto", "survivor"],
    ["person", "person", "survivor"],
    ["person", "auto", "absorbed"],
    ["auto", "person", "survivor"],
  ])(
    "with %s on the absorbed game and %s on the survivor, keeps the %s's event",
    async (absorbed, survivor, keeps) => {
      const done = await held(absorbed, survivor);
      if (keeps === "neither") {
        expect(done.absorbed).toEqual(free);
        expect(done.survivor).toEqual(free);
      } else if (keeps === "survivor") {
        expect(done.survivor).toEqual([done.to, survivor]);
        expect(done.absorbed).toEqual(free);
      } else {
        expect(done.absorbed).toEqual([done.to, absorbed]);
        expect(done.survivor).toEqual(free);
      }
    },
  );

  it("changes nothing when the merge is delivered twice", async () => {
    const done = await held("person", "auto", 2);
    expect(done.absorbed).toEqual([done.to, "person"]);
    expect(done.survivor).toEqual(free);
  });
});
