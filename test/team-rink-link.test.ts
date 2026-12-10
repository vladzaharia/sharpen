import { evictDurableObject, runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import type { Actor } from "../src/settings";
import type {
  GamesLookup,
  RinkEvent,
  TeamCandidate,
} from "../src/stick-puck/types";
import { teamModule } from "../src/team/module";
import { rinkCompanies, rinkWake, syncRinks } from "../src/team/rink/link";
import { instantsOf } from "../src/team/rink/match";
import { guildId, userId, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { fakeRinks } from "./stick-puck-fixtures";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const COMPANY = rinkCompanies()[0] as string;
const OFF = "Rink schedules are off.";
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

/** Points the Workshop at the fake feed, with the switch as given. */
async function install(games: "on" | "off" = "on") {
  current = fakeFeed();
  await runInDurableObject(workshop(), (instance) => {
    const target = instance as unknown as { env: Env };
    target.env = {
      ...target.env,
      RINK_GAMES: games,
      RINK_FEEDS: { getByName: () => current.feed },
    } as unknown as Env;
  });
}
const setSwitch = (games: "on" | "off") =>
  runInDurableObject(workshop(), (instance) => {
    const target = instance as unknown as { env: Env };
    target.env = { ...target.env, RINK_GAMES: games };
  });

async function server(teamsOn = true) {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    sql.exec("DELETE FROM games");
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
const startOf = (date: string, time: string) =>
  (
    instantsOf([{ id: "x", date, time }], ZONE).events[0] as {
      startsAt: number;
    }
  ).startsAt;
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
    ).toBe("Another team already has that one.");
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
    await addGame("t1", "2030-01-15", "19:00");
    current.state.events = [rinkEvent("2030-01-15", "19:00", BLUE_HOME)];
    await link("t1", BLUE);
    expect(await stored()).toHaveLength(1);
    expect(await ok(manager, { op: "unlink" })).toEqual({ changed: true });
    expect(await ok(manager, { op: "unlink" })).toEqual({ changed: false });
    expect(await links()).toEqual([]);
    expect(await stored()).toEqual([]);
    expect(current.state.unregistered).toHaveLength(1);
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

describe("the switch, Teams and a paused server", () => {
  it("does nothing while the switch is off", async () => {
    await server();
    await install("off");
    expect(await said(manager, { op: "look" })).toBe(OFF);
    expect(await said(manager, { op: "confirm", rinkTeamId: 501 })).toBe(OFF);
    expect(await said(manager, { op: "pick", eventId: "a", gameId: "b" })).toBe(
      OFF,
    );
    const read = await view();
    expect(read).toMatchObject({ enabled: false, links: [], candidates: [] });
    await sync();
    expect(current.state).toMatchObject({
      looks: 0,
      reads: 0,
      registered: [],
      unregistered: [],
    });
  });

  it("lets the feed go when the switch goes off, and takes the team back when it is on", async () => {
    await server();
    await install();
    await link("t1", BLUE);
    const reads = current.state.reads;
    await setSwitch("off");
    await sync();
    expect(current.state.unregistered).toHaveLength(1);
    expect((await links())[0]?.told_at).toBeNull();
    expect(current.state.reads).toBe(reads);
    await setSwitch("on");
    await sync();
    expect(current.state.registered).toHaveLength(2);
    expect((await links())[0]?.told_at).not.toBeNull();
  });

  it("still unlinks while the switch is off", async () => {
    await server();
    await install();
    await link("t1", BLUE);
    await setSwitch("off");
    expect(await ok(manager, { op: "unlink" })).toEqual({ changed: true });
    expect(await links()).toEqual([]);
    expect(current.state.unregistered).toHaveLength(1);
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
    const before = await table(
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
    expect(
      await table(
        "SELECT id, starts_at, rink, locker_room, revision FROM games ORDER BY id",
      ),
    ).toEqual(before);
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
    expect(
      await said(manager, { op: "pick", eventId: tied.id, gameId: near }),
    ).toBe("That game already has a match.");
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
    await addGame("t1", "2030-01-15", "19:00");
    current.state.events = [rinkEvent("2030-01-15", "19:00", BLUE_HOME)];
    await link("t1", BLUE);
    current.state.events = [];
    current.state.fetchedAt = null;
    await sync();
    expect((await stored())[0]?.gone_at).toBeNull();
    current.state.fetchedAt = 5;
    await sync();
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
  const csrf = "rink-csrf";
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
    const cookie = `sharpen_session=${await signCookie({ id: userId, name: "Skater", csrf, expires: Date.now() + 600000 }, "test-session-secret-at-least-32-characters")}`;
    const get = () =>
      SELF.fetch(
        `https://sharpen.example/api/team/rink?guild=${guildId}&team=t1`,
        { headers: { Cookie: cookie } },
      );
    const post = (body: Record<string, unknown>) =>
      SELF.fetch(`https://sharpen.example/api/team/rink?guild=${guildId}`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          teamId: "t1",
          company: COMPANY,
          ...body,
        }),
      });
    return { get, post };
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
      { error: "Discord server access required." },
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
        enabled: true,
        teamId: "t1",
        links: [{ company: COMPANY, rinkTeamId: candidate.id }],
        matched: [],
        unmatched: [],
        ties: [],
        csrf,
        guildId,
      });
    },
  );

  it("answers the same refusals as the Workshop while Teams is off, the switch is off and the server is paused", async () => {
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
    await setSwitch("off");
    const closed = await route.post({ op: "look" });
    expect(await closed.json()).toEqual({ error: OFF });
    await setSwitch("on");
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 0 }),
    );
    const paused = await route.post({ op: "look" });
    expect(await paused.json()).toEqual({ error: PAUSED });
  });
});
