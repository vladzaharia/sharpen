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
import { LEAGUE_NOT_FOLLOWING, PHONE_REFUSED } from "../src/copy";
import type { Actor } from "../src/settings";
import { sha256Hex } from "../src/sha256";
import { detectAlerts } from "../src/team/alerts";
import {
  assignDuties,
  gameDuties,
  saveDutiesOn,
  saveDutyOptIns,
} from "../src/team/duties";
import type { GamedaySnapshot } from "../src/team/gameday";
import { removeTeamGames } from "../src/team/games";
import {
  REMOVE_ACCOUNT_REFUSAL,
  REMOVE_LEAGUE_REFUSAL,
} from "../src/team/manual-player";
import { linkAccount } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { setPhone } from "../src/team/phone";
import { savePlayerPrefs, setSubWindow } from "../src/team/player-prefs";
import { saveTeamKind } from "../src/team/positions";
import { saveGameSettings } from "../src/team/settings";
import { advanceAsks, replyAsk } from "../src/team/sub-asks";
import { saveTeamSubs, withSub } from "../src/team/subs";
import { lineupIds, rollGroups } from "../web/apps/gameday/ops";
import { guildId, interaction, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { allowNoControl, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => {
  vi.useRealTimers();
});

const teamRole = "100000000000000031";
const otherRole = "100000000000000032";
const captainRole = "100000000000000041";
const alternateRole = "100000000000000042";
const managerRole = "100000000000000043";
const actor = (id: string, name: string, roles: string[]): Actor => ({
  id,
  name,
  roles,
  permissions: "0",
});
const captain = actor("100000000000000201", "Cap", [teamRole, captainRole]);
const alternate = actor("100000000000000202", "Alt", [teamRole, alternateRole]);
const player = actor(userId, "Me", [teamRole]);
const rival = actor("100000000000000204", "Rival", [otherRole, captainRole]);
const manager = actor("100000000000000205", "Boss", [managerRole]);
const PEOPLE: [Actor, string, string[]][] = [
  [captain, "cap", [teamRole, captainRole]],
  [alternate, "alt", [teamRole, alternateRole]],
  [player, "me", [teamRole]],
  [rival, "riv", [otherRole, captainRole]],
  [manager, "mgr", [managerRole]],
];
const SKATERS = ["p1", "p2", "p3"];
const NOW = Date.parse("2030-01-01T20:00:00Z") / 1000;
const GAME = NOW + 3 * 86400;
const uuid = () => crypto.randomUUID();

const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    run(state.storage.sql, state.storage),
  );

/** Blue Team (t1) holds the game, three skaters p1 (in), p2 and p3 (waiting 1st and 2nd), maximum one skater. */
async function seed() {
  vi.setSystemTime(NOW * 1000);
  await workshop().bootstrap(guildId);
  const ids = await inServer((sql, storage) => {
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team'), ('t2', 'Red Team')",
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
    for (const [who, person, roles] of PEOPLE) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number) VALUES (?, ?, '')",
        person,
        who.name,
      );
      sql.exec(
        "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(roles),
      );
    }
    SKATERS.forEach((person, n) => {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number) VALUES (?, ?, '')",
        person,
        person,
      );
      sql.exec(
        "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        `1000000000000009${n}0`,
        person,
        JSON.stringify([teamRole]),
      );
    });
    // A server player on no team, a candidate sub.
    sql.exec(
      "INSERT OR IGNORE INTO people (id, name, number) VALUES ('sx', 'Sub X', '')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000990', 'sx', '[]')",
    );
    storage.kv.put("guild-id", guildId);
    const stored = storage.kv.get<object>("settings") ?? {};
    storage.kv.put("settings", {
      ...stored,
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
    storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    storage.kv.delete("suspended");
    sql.exec("DELETE FROM gameday_ops");
    for (const table of [
      "sub_ask_people",
      "sub_asks",
      "team_subs",
      "team_sub_lists",
      "game_duties",
      "availability_log",
      "availability",
      "rosters",
      "attendance",
      "team_events",
      "person_phones",
      "games",
    ])
      sql.exec(`DELETE FROM ${table}`);
    const game = (team: string) => {
      const id = `g-${team}`;
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-04', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        id,
        team,
        GAME,
        GAME + 3600,
      );
      return id;
    };
    const g1 = game("t1");
    const g2 = game("t2");
    saveGameSettings(sql, "t1", { max_skaters: 1 });
    saveDutiesOn(sql, "t1", ["beer", "pucks"], NOW);
    for (const [n, person] of SKATERS.entries())
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, set_by, set_at, first_set_at, source, wait_seq) VALUES (?, ?, 'in', ?, 0, 0, 'web', ?)",
        g1,
        person,
        person,
        n === 0 ? null : n,
      );
    sql.exec(
      "INSERT INTO person_phones (person_id, phone, set_by, set_at) VALUES ('p1', '+14035550100', 'p1', 0)",
    );
    return { g1, g2 };
  });
  return ids;
}

/** What the contact read answers when there is nothing to show or the caller may not see it. */
const NOBODY = { phone: null, discordId: null, discordName: null };

type Result = {
  error: string | null;
  code: string | null;
  view: Record<string, unknown> | null;
};
type Outcome =
  | { error: string; code: string; field?: string }
  | { result: Record<string, unknown> };
const asRead = (read: unknown) => read as Result;
const asOutcome = (out: unknown) => out as Outcome;
const saved = (out: Outcome) => {
  if (!("result" in out)) throw new Error(`refused: ${out.error}`);
  return out.result;
};
const code = (out: Outcome) => ("code" in out ? out.code : null);

/** Every read and action of one team and game, for a caller. */
const every = (who: Actor, team: string, game: string) => ({
  reads: async () => [
    asRead(await workshop().gamedayDuties(who, { team, game })),
    asRead(await workshop().gamedaySubs(who, { team, game })),
    asRead(await workshop().gamedaySubs(who, { team, game: null })),
    asRead(await workshop().gamedayWaitlist(who, { team, game })),
    asRead(await workshop().playerReliability(who, { team, person: "p1" })),
    asRead(
      await workshop().gamedayEvents(who, {
        team,
        from: NOW,
        to: NOW + 86400 * 30,
      }),
    ),
  ],
  actions: async () => [
    asOutcome(
      await workshop().gamedayBenchAction(who, {
        requestId: uuid(),
        team,
        game,
        action: "move-up",
        personId: "p3",
      }),
    ),
    asOutcome(
      await workshop().gamedaySubAction(who, {
        requestId: uuid(),
        team,
        game,
        action: "sub-list-save",
        expectedVersion: 0,
        list: [{ personId: "sx", position: "W" }],
      }),
    ),
    ...(await Promise.all(
      [
        { action: "move", personId: "sx", position: "W", to: 1 },
        { action: "add", personId: "sx", position: "W" },
        { action: "remove", personId: "sx" },
      ].map(async (list) =>
        asOutcome(
          await workshop().gamedaySubAction(who, {
            requestId: uuid(),
            team,
            expectedVersion: 0,
            ...list,
          }),
        ),
      ),
    )),
    asOutcome(
      await workshop().gamedayEventAction(who, {
        requestId: uuid(),
        team,
        action: "event-add",
        title: "Skate",
        date: "2030-01-06",
        start: "10:00",
        end: "11:00",
      }),
    ),
  ],
});

describe("who may open a team", () => {
  it("refuses a player on every read and action", async () => {
    const { g1 } = await seed();
    const both = every(player, "t1", g1);
    for (const read of await both.reads()) {
      expect(read.view).toBeNull();
      expect(read.code).toBe("not-captain");
    }
    for (const out of await both.actions())
      expect(code(out)).toBe("not-captain");
  });

  it("refuses the Captain of another team on the sub list read and its moves", async () => {
    const { g1 } = await seed();
    const other = every(rival, "t1", g1);
    for (const read of await other.reads()) expect(read.view).toBeNull();
    for (const out of await other.actions()) expect(code(out)).not.toBeNull();
  });

  it("answers a team the caller may not open and a team that does not exist alike", async () => {
    const { g1 } = await seed();
    const absent = await every(player, "nope", g1).reads();
    const unseen = await every(player, "t1", g1).reads();
    expect(absent).toEqual(unseen);
    const gone = await every(player, "nope", g1).actions();
    expect(gone).toEqual(await every(player, "t1", g1).actions());
  });

  it("refuses a Captain of team A for team B's game, ask, event and person", async () => {
    const { g1, g2 } = await seed();
    // t1 holds an ask, an event and the person p1; the Captain of t2 names t2.
    const ask = saved(
      asOutcome(
        await workshop().gamedaySubAction(captain, {
          requestId: uuid(),
          team: "t1",
          game: g1,
          action: "ask-start",
          kind: "skater",
          mode: "all",
          personIds: ["sx"],
        }),
      ),
    ).current as { askId: string };
    const event = saved(
      asOutcome(
        await workshop().gamedayEventAction(captain, {
          requestId: uuid(),
          team: "t1",
          action: "event-add",
          title: "Skate",
          date: "2030-01-06",
          start: "10:00",
          end: "11:00",
        }),
      ),
    ).current as { id: string; version: number };
    // The game of t1 under team t2.
    expect(
      asRead(await workshop().gamedayDuties(rival, { team: "t2", game: g1 }))
        .code,
    ).toBe("unknown-game");
    expect(
      asRead(await workshop().gamedaySubs(rival, { team: "t2", game: g1 }))
        .code,
    ).toBe("unknown-game");
    expect(
      asRead(await workshop().gamedayWaitlist(rival, { team: "t2", game: g1 }))
        .code,
    ).toBe("unknown-game");
    expect(
      code(
        asOutcome(
          await workshop().gamedayBenchAction(rival, {
            requestId: uuid(),
            team: "t2",
            game: g1,
            action: "move-in",
            personId: "p2",
          }),
        ),
      ),
    ).toBe("unknown-game");
    // The ask of t1 under team t2.
    expect(
      code(
        asOutcome(
          await workshop().gamedaySubAction(rival, {
            requestId: uuid(),
            team: "t2",
            action: "ask-stop",
            askId: ask.askId,
          }),
        ),
      ),
    ).toBe("unknown-game");
    // The event of t1 under team t2.
    expect(
      code(
        asOutcome(
          await workshop().gamedayEventAction(rival, {
            requestId: uuid(),
            team: "t2",
            action: "event-cancel",
            eventId: event.id,
            expectedVersion: event.version,
          }),
        ),
      ),
    ).toBe("unknown-game");
    // The person of t1 under team t2.
    expect(
      asRead(
        await workshop().playerReliability(rival, { team: "t2", person: "p1" }),
      ).code,
    ).toBe("unknown-game");
    expect(
      await workshop().playerPhone(rival, { team: "t2", person: "p1" }),
    ).toEqual(NOBODY);
    // Its own team, its own game: allowed.
    expect(
      asRead(await workshop().gamedayDuties(rival, { team: "t2", game: g2 }))
        .code,
    ).toBeNull();
    // Another team's game under its own team's id is refused for the Captain of t1 too.
    expect(
      asRead(await workshop().gamedayDuties(captain, { team: "t1", game: g2 }))
        .code,
    ).toBe("unknown-game");
  });

  it("allows a manager acting for the team everywhere, and sees a player's phone", async () => {
    const { g1 } = await seed();
    const both = every(manager, "t1", g1);
    for (const read of await both.reads()) expect(read.code).toBeNull();
    for (const out of await both.actions()) expect("result" in out).toBe(true);
    expect(
      await workshop().playerPhone(manager, { team: "t1", person: "p1" }),
    ).toMatchObject({ phone: "+14035550100" });
    // Not a player of the team it named.
    expect(
      await workshop().playerPhone(manager, { team: "t2", person: "p1" }),
    ).toEqual(NOBODY);
  });

  it("the contact read names the linked Discord account, and nothing for an unlinked or blocked one", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "INSERT OR REPLACE INTO members (id, name) VALUES ('100000000000000900', 'Pat')",
      );
      // p2 has no Discord account.
      sql.exec("DELETE FROM profiles WHERE person_id = 'p2'");
      sql.exec(
        "INSERT OR REPLACE INTO people (id, name, number) VALUES ('p2', 'p2', '')",
      );
    });
    const linked = {
      phone: "+14035550100",
      discordId: "100000000000000900",
      discordName: "Pat",
    };
    for (const who of [captain, alternate, manager])
      expect(
        await workshop().playerPhone(who, { team: "t1", person: "p1" }),
      ).toEqual(linked);
    expect(
      await workshop().playerPhone(captain, { team: "t1", person: "p2" }),
    ).toEqual(NOBODY);
    for (const who of [player, rival])
      expect(
        await workshop().playerPhone(who, { team: "t1", person: "p1" }),
      ).toEqual(NOBODY);
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO dm_channels (user_id, channel_id, checked_at, blocked_at) VALUES ('100000000000000900', 'c', 0, 1)",
      ),
    );
    expect(
      await workshop().playerPhone(captain, { team: "t1", person: "p1" }),
    ).toEqual({ phone: "+14035550100", discordId: null, discordName: null });
  });

  it("gives a Captain and an Alternate the number, and anyone else null in the same shape", async () => {
    await seed();
    const number = { phone: "+14035550100" };
    expect(
      await workshop().playerPhone(captain, { team: "t1", person: "p1" }),
    ).toMatchObject(number);
    expect(
      await workshop().playerPhone(alternate, { team: "t1", person: "p1" }),
    ).toMatchObject(number);
    // A player, a Captain of another team, an unknown team and a person with no number.
    const none = NOBODY;
    expect(
      await workshop().playerPhone(player, { team: "t1", person: "p1" }),
    ).toEqual(none);
    expect(
      await workshop().playerPhone(rival, { team: "t1", person: "p1" }),
    ).toEqual(none);
    expect(
      await workshop().playerPhone(captain, { team: "nope", person: "p1" }),
    ).toEqual(none);
    expect(
      await workshop().playerPhone(captain, { team: "t1", person: "p2" }),
    ).toMatchObject({ phone: null });
  });
});

describe("reads", () => {
  it("gives each duty with its holder and whether the actor may set it", async () => {
    const { g1 } = await seed();
    saved(
      asOutcome(
        await workshop().gamedayBenchAction(captain, {
          requestId: uuid(),
          team: "t1",
          game: g1,
          action: "set-duty",
          duty: "beer",
          personId: "p1",
        }),
      ),
    );
    const view = asRead(
      await workshop().gamedayDuties(captain, { team: "t1", game: g1 }),
    ).view;
    expect(view?.duties).toEqual([
      {
        duty: "beer",
        holder: { personId: "p1", name: "p1" },
        skipped: false,
        version: 1,
        mayEdit: true,
        next: null,
      },
      {
        duty: "pucks",
        skipped: false,
        holder: null,
        version: null,
        mayEdit: true,
        // p1 has the beer, and is still the only one who is in.
        next: "p1",
      },
    ]);
  });

  it("gives the sub list, the candidates and the asks", async () => {
    const { g1 } = await seed();
    saved(
      asOutcome(
        await workshop().gamedaySubAction(captain, {
          requestId: uuid(),
          team: "t1",
          game: g1,
          action: "sub-list-save",
          expectedVersion: 0,
          list: [{ personId: "sx", position: "W" }],
        }),
      ),
    );
    const view = asRead(
      await workshop().gamedaySubs(captain, { team: "t1", game: g1 }),
    ).view as {
      list: { personId: string; name: string }[];
      candidates: { skater: { personId: string; source: string }[] };
      asks: unknown[];
    };
    expect(view.list).toMatchObject([
      { personId: "sx", name: "Sub X", position: "W", place: 1 },
    ]);
    expect(
      view.candidates.skater.map((c) => [c.personId, c.source]),
    ).toContainEqual(["sx", "team"]);
    expect(view.asks).toEqual([]);
  });

  it("says how many will come only where that is not the number In, and never to a manager", async () => {
    const { g1 } = await seed();
    const read = async (who: Actor) =>
      asRead(await workshop().gamedaySubs(who, { team: "t1", game: g1 }))
        .view as { will?: number | null };
    // Silent: nothing has been counted.
    expect((await read(captain)).will).toBeNull();
    // Of the three who said In, `share` come; nobody else does.
    const counted = (share: number) =>
      inServer((sql) => {
        // Nobody waits, so all three who said In count.
        sql.exec("UPDATE availability SET wait_seq = NULL");
        saveGameSettings(sql, "t1", { max_skaters: null });
        const kinds = { in: [1e9, share * 1e9], none: [1e9, 0] };
        for (const [team, counts] of [
          ["", { verdict: { 120: true, 48: true, 24: true } }],
          ["t1", { looks: { 48: { kinds } } }],
        ] as const)
          sql.exec(
            "INSERT OR REPLACE INTO who_comes (team_id, format, counted_at, counts, silent) VALUES (?, 1, ?, ?, 0)",
            team,
            NOW,
            JSON.stringify(counts),
          );
      });
    await counted(2 / 3);
    expect((await read(captain)).will).toBe(2);
    expect((await read(alternate)).will).toBe(2);
    expect(await read(manager)).not.toHaveProperty("will");
    await counted(1);
    expect((await read(captain)).will).toBeNull();
  });

  it("uses the same seats for Roll and everybody at once during recovery without a draft", async () => {
    const { g1: gameId } = await seed();
    const read = async () =>
      (await workshop().gamedayGame(alternate, gameId, null))
        .game as GamedaySnapshot;
    const game = await read();
    expect(game.roster).toBeNull();
    expect(
      game.answers.filter((answer) => answer.status === "in"),
    ).toHaveLength(3);
    const { lineup, others } = rollGroups(game);
    expect(lineupIds(lineup)).toEqual(["p1"]);
    expect(lineupIds(others)).toEqual(expect.arrayContaining(["p2", "p3"]));
    const mark = (body: object) =>
      workshop().submitGameday(alternate, { opId: uuid(), gameId, ...body });
    const bulk = {
      action: "attendance-all-showed",
      noShow: [],
      checkedSuspensions: [],
    };
    expect(await mark(bulk)).toMatchObject({ code: "game-closed" });
    vi.setSystemTime((GAME - 18 * 3600) * 1000);
    expect(
      await mark({
        action: "attendance-mark",
        personId: "me",
        status: "late",
        expectedVersion: null,
        checkedSuspensions: [],
      }),
    ).toMatchObject({ result: { saved: true } });
    expect(await mark(bulk)).toMatchObject({
      result: {
        saved: true,
        current: { marked: 1, rows: [{ personId: "p1", status: "here" }] },
      },
    });
    const saved = await read();
    expect(saved.attendance.map(({ personId }) => personId).sort()).toEqual([
      "me",
      "p1",
    ]);
    expect(saved.mvpCandidates.sort()).toEqual(["me", "p1"]);
  });

  it("says what a Captain may do to each row of the waitlist", async () => {
    const { g1 } = await seed();
    const view = asRead(
      await workshop().gamedayWaitlist(captain, { team: "t1", game: g1 }),
    ).view as {
      may: Record<string, object>;
      bench: { skaters: { in: number; max: number } };
    };
    expect(view.bench.skaters).toEqual({ in: 1, max: 1 });
    expect(view.may).toEqual({
      p1: { moveIn: false, toWaitlist: false, moveUp: false, moveDown: false },
      p2: { moveIn: true, toWaitlist: false, moveUp: false, moveDown: true },
      p3: { moveIn: true, toWaitlist: false, moveUp: true, moveDown: false },
    });
  });

  it("names the version of each answer the waitlist read lists, which a move on it takes", async () => {
    const { g1 } = await seed();
    const view = asRead(
      await workshop().gamedayWaitlist(captain, { team: "t1", game: g1 }),
    ).view as { answered: Record<string, { version: number; at: number }> };
    expect(Object.keys(view.answered).sort()).toEqual(["p1", "p2", "p3"]);
    const { version } = view.answered.p3 as { version: number };
    const out = saved(
      asOutcome(
        await workshop().gamedayBenchAction(captain, {
          requestId: uuid(),
          team: "t1",
          game: g1,
          action: "move-up",
          personId: "p3",
          expectedVersion: version,
        }),
      ),
    );
    expect(out).toMatchObject({ saved: true, changed: true });
  });

  it("gives reliability for a player of the team and the team's events in range", async () => {
    const { g1 } = await seed();
    const rel = asRead(
      await workshop().playerReliability(captain, { team: "t1", person: "p1" }),
    ).view;
    expect(rel).toMatchObject({
      personId: "p1",
      reliability: { answered: 0, of: 0 },
    });
    saved(
      asOutcome(
        await workshop().gamedayEventAction(captain, {
          requestId: uuid(),
          team: "t1",
          action: "event-add",
          title: "Skate",
          date: "2030-01-06",
          start: "10:00",
          end: "11:00",
        }),
      ),
    );
    const events = asRead(
      await workshop().gamedayEvents(captain, {
        team: "t1",
        from: NOW,
        to: NOW + 86400 * 10,
      }),
    ).view;
    expect(events?.events).toMatchObject([{ title: "Skate", teamId: "t1" }]);
    expect(g1).toBeTruthy();
  });

  it("carries no phone in the payload of any read but the phone itself", async () => {
    const { g1 } = await seed();
    saved(
      asOutcome(
        await workshop().gamedayEventAction(captain, {
          requestId: uuid(),
          team: "t1",
          action: "event-add",
          title: "Skate",
          date: "2030-01-06",
          start: "10:00",
          end: "11:00",
        }),
      ),
    );
    for (const who of [captain, alternate, manager])
      for (const read of await every(who, "t1", g1).reads())
        expect(JSON.stringify(read).toLowerCase()).not.toContain("phone");
  });
});

describe("waitlist moves", () => {
  it("moves a waiting player in even over the maximum, then to the waitlist while over it", async () => {
    const { g1 } = await seed();
    const moved = saved(
      asOutcome(
        await workshop().gamedayBenchAction(captain, {
          requestId: uuid(),
          team: "t1",
          game: g1,
          action: "move-in",
          personId: "p2",
          anyway: true,
        }),
      ),
    );
    expect(moved).toMatchObject({ saved: true, changed: true });
    expect(
      (moved.current as { bench: { skaters: object } }).bench.skaters,
    ).toEqual({ in: 2, max: 1 });
    // Over the maximum now: p1 may go to the waitlist, and does.
    const back = saved(
      asOutcome(
        await workshop().gamedayBenchAction(captain, {
          requestId: uuid(),
          team: "t1",
          game: g1,
          action: "to-waitlist",
          personId: "p1",
        }),
      ),
    );
    expect(back.current).toMatchObject({ personId: "p1", place: 1 });
    // At the maximum a seated player is not sent to the waitlist.
    const refused = asOutcome(
      await workshop().gamedayBenchAction(captain, {
        requestId: uuid(),
        team: "t1",
        game: g1,
        action: "to-waitlist",
        personId: "p2",
      }),
    );
    expect(code(refused)).toBe("bad-input");
  });

  it("moves a waiter up and down", async () => {
    const { g1 } = await seed();
    const up = saved(
      asOutcome(
        await workshop().gamedayBenchAction(captain, {
          requestId: uuid(),
          team: "t1",
          game: g1,
          action: "move-up",
          personId: "p3",
        }),
      ),
    );
    expect(up.current).toMatchObject({ personId: "p3", place: 1 });
    const down = saved(
      asOutcome(
        await workshop().gamedayBenchAction(captain, {
          requestId: uuid(),
          team: "t1",
          game: g1,
          action: "move-down",
          personId: "p3",
        }),
      ),
    );
    expect(down.current).toMatchObject({ personId: "p3", place: 2 });
  });
});

describe("a move in at a full seat", () => {
  const moveIn = (g1: string, input: Record<string, unknown> = {}) => ({
    requestId: uuid(),
    team: "t1",
    game: g1,
    action: "move-in",
    personId: "p2",
    ...input,
  });
  /** Every stored answer of the game, to see that a request wrote nothing. */
  const stored = (g1: string) =>
    inServer((sql) =>
      JSON.stringify(
        sql
          .exec(
            "SELECT * FROM availability WHERE game_id = ? ORDER BY person_id",
            g1,
          )
          .toArray(),
      ),
    );

  it("asks first at the maximum and writes nothing, then moves in with anyway", async () => {
    const { g1 } = await seed();
    const before = await stored(g1);
    const asked = saved(
      asOutcome(await workshop().gamedayBenchAction(captain, moveIn(g1))),
    );
    expect(asked).toMatchObject({
      confirm: { seat: "skaters", in: 1, max: 1 },
    });
    expect(await stored(g1)).toBe(before);
    const moved = saved(
      asOutcome(
        await workshop().gamedayBenchAction(
          captain,
          moveIn(g1, { anyway: true }),
        ),
      ),
    );
    expect(moved).toMatchObject({ saved: true, changed: true });
    expect(await stored(g1)).not.toBe(before);
  });

  it("asks when a seat fills between the read and the press", async () => {
    const { g1 } = await seed();
    // p3 takes the last seat first, so p2's press finds it full.
    const first = saved(
      asOutcome(
        await workshop().gamedayBenchAction(
          captain,
          moveIn(g1, { personId: "p3", anyway: true }),
        ),
      ),
    );
    expect(first).toMatchObject({ changed: true });
    const asked = saved(
      asOutcome(await workshop().gamedayBenchAction(captain, moveIn(g1))),
    );
    expect(asked).toMatchObject({
      confirm: { seat: "skaters", in: 2, max: 1 },
    });
  });

  it("answers a repeated request the same way, asked or moved", async () => {
    const { g1 } = await seed();
    const ask = moveIn(g1);
    const first = saved(
      asOutcome(await workshop().gamedayBenchAction(captain, ask)),
    );
    const again = saved(
      asOutcome(await workshop().gamedayBenchAction(captain, ask)),
    );
    expect(again).toEqual(first);
    const go = moveIn(g1, { anyway: true });
    const moved = saved(
      asOutcome(await workshop().gamedayBenchAction(captain, go)),
    );
    const replay = saved(
      asOutcome(await workshop().gamedayBenchAction(captain, go)),
    );
    expect(replay).toEqual(moved);
    expect(moved).toMatchObject({ changed: true });
  });
});

describe("two moves at once", () => {
  it("a Captain and an Alternate moving the same player on the same version change it once", async () => {
    const { g1 } = await seed();
    const read = asRead(
      await workshop().gamedayWaitlist(captain, { team: "t1", game: g1 }),
    ).view as { answered: Record<string, { version: number }> };
    const expectedVersion = read.answered.p3?.version;
    const move = (who: Actor) =>
      workshop().gamedayBenchAction(who, {
        requestId: uuid(),
        team: "t1",
        game: g1,
        action: "move-up",
        personId: "p3",
        expectedVersion,
      });
    const [a, b] = (await Promise.all([move(captain), move(alternate)])).map(
      asOutcome,
    );
    const results = [saved(a as Outcome), saved(b as Outcome)];
    expect(results.filter((r) => r.saved === true)).toHaveLength(1);
    expect(results.filter((r) => r.conflict)).toHaveLength(1);
    const after = asRead(
      await workshop().gamedayWaitlist(captain, { team: "t1", game: g1 }),
    ).view as { may: Record<string, { moveUp: boolean }> };
    expect(after.may.p3?.moveUp).toBe(false);
  });
});

describe("duplicate delivery applies once", () => {
  it("a duty set sends one message and one change", async () => {
    const { g1 } = await seed();
    const input = {
      requestId: uuid(),
      team: "t1",
      game: g1,
      action: "set-duty",
      duty: "beer",
      personId: "p1",
      expectedVersion: null,
    };
    const first = saved(
      asOutcome(await workshop().gamedayBenchAction(captain, input)),
    );
    const again = saved(
      asOutcome(await workshop().gamedayBenchAction(captain, input)),
    );
    expect(first).toMatchObject({
      changed: true,
      current: { duty: "beer", holder: "p1", version: 1 },
    });
    expect(again).toEqual(first);
    expect(
      await inServer(
        (sql) =>
          sql
            .exec<{ version: number }>(
              "SELECT version FROM game_duties WHERE duty = 'beer'",
            )
            .toArray()[0]?.version,
      ),
    ).toBe(1);
  });

  it("a waitlist move", async () => {
    const { g1 } = await seed();
    const input = {
      requestId: uuid(),
      team: "t1",
      game: g1,
      action: "move-down",
      personId: "p2",
    };
    const first = saved(
      asOutcome(await workshop().gamedayBenchAction(captain, input)),
    );
    const again = saved(
      asOutcome(await workshop().gamedayBenchAction(captain, input)),
    );
    expect(first).toMatchObject({
      changed: true,
      current: { personId: "p2", place: 2 },
    });
    expect(again).toEqual(first);
  });

  it("a sub list save", async () => {
    await seed();
    const input = {
      requestId: uuid(),
      team: "t1",
      action: "sub-list-save",
      expectedVersion: 0,
      list: [{ personId: "sx", position: "W" }],
    };
    const first = saved(
      asOutcome(await workshop().gamedaySubAction(captain, input)),
    );
    const again = saved(
      asOutcome(await workshop().gamedaySubAction(captain, input)),
    );
    expect(first).toMatchObject({ changed: true });
    expect(again).toEqual(first);
  });

  it("an ask start sends one ask", async () => {
    const { g1 } = await seed();
    const input = {
      requestId: uuid(),
      team: "t1",
      game: g1,
      action: "ask-start",
      kind: "skater",
      mode: "all",
      personIds: ["sx"],
    };
    const first = saved(
      asOutcome(await workshop().gamedaySubAction(captain, input)),
    );
    const again = saved(
      asOutcome(await workshop().gamedaySubAction(captain, input)),
    );
    expect(again).toEqual(first);
    const asks = await inServer(
      (sql) => sql.exec("SELECT COUNT(*) AS n FROM sub_asks").one().n,
    );
    expect(asks).toBe(1);
  });

  it("two Captains asking for a goalie at once make one ask", async () => {
    allowNoControl();
    const { g1 } = await seed();
    const input = (personId: string) => ({
      requestId: uuid(),
      team: "t1",
      game: g1,
      action: "ask-start",
      kind: "goalie",
      mode: "all",
      personIds: [personId],
    });
    const out = await Promise.all([
      workshop().gamedaySubAction(captain, input("sx")),
      workshop().gamedaySubAction(alternate, input("p1")),
    ]);
    const codes = out.map((one) => code(asOutcome(one)));
    expect(codes.filter((one) => one === "bad-input")).toHaveLength(1);
    const asks = await inServer(
      (sql) => sql.exec("SELECT COUNT(*) AS n FROM sub_asks").one().n,
    );
    expect(asks).toBe(1);
  });

  it("a second goalie is asked once, and of two yeses at once one is seated", async () => {
    allowNoControl();
    const { g1 } = await seed();
    const goalie = (personId: string, extra: object = {}) => ({
      requestId: uuid(),
      team: "t1",
      game: g1,
      action: "ask-start",
      kind: "goalie",
      mode: "order",
      personIds: [personId],
      ...extra,
    });
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES ('sy', 'Sub Y', '')",
      ),
    );
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000991', 'sy', '[]')",
      ),
    );
    // A sub takes asks from the teams whose list they are on.
    await inServer((sql) =>
      ["sx", "sy"].forEach((person, n) => {
        sql.exec(
          "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES ('t1', ?, 'G', ?, 'test', 0)",
          person,
          n + 1,
        );
      }),
    );
    const first = saved(
      asOutcome(await workshop().gamedaySubAction(captain, goalie("sx"))),
    ) as { current: { askId: string } };
    const too = goalie("sy", { too: true });
    const sent = saved(
      asOutcome(await workshop().gamedaySubAction(alternate, too)),
    );
    expect(
      saved(asOutcome(await workshop().gamedaySubAction(alternate, too))),
    ).toEqual(sent);
    const say = (personId: string) =>
      workshop().gamedaySubAction(captain, {
        requestId: uuid(),
        team: "t1",
        action: "ask-reply",
        askId: first.current.askId,
        personId,
        reply: "accept",
      });
    const out = await Promise.all([say("sx"), say("sy")]);
    expect(
      out.map(
        (one) =>
          (saved(asOutcome(one)) as { current: { reply: string } }).current
            .reply,
      ),
    ).toEqual(["subbing", "taken"]);
    expect(
      await inServer(
        (sql) =>
          sql
            .exec(
              "SELECT COUNT(*) AS n FROM availability WHERE person_id IN ('sx','sy') AND status = 'in'",
            )
            .one().n,
      ),
    ).toBe(1);
  });

  it("an event add is one event, and a changed body under the same request id is refused", async () => {
    await seed();
    const input = {
      requestId: uuid(),
      team: "t1",
      action: "event-add",
      title: "Skate",
      date: "2030-01-06",
      start: "10:00",
      end: "11:00",
    };
    const first = saved(
      asOutcome(await workshop().gamedayEventAction(captain, input)),
    );
    const again = saved(
      asOutcome(await workshop().gamedayEventAction(captain, input)),
    );
    expect(again).toEqual(first);
    const rows = await inServer(
      (sql) => sql.exec("SELECT COUNT(*) AS n FROM team_events").one().n,
    );
    expect(rows).toBe(1);
    expect(
      code(
        asOutcome(
          await workshop().gamedayEventAction(captain, {
            ...input,
            title: "Other",
          }),
        ),
      ),
    ).toBe("bad-input");
  });
});

describe("a duty skipped for one game", () => {
  const act = async (who: Actor, game: string, action: string, extra = {}) =>
    asOutcome(
      await workshop().gamedayBenchAction(who, {
        requestId: uuid(),
        team: "t1",
        game,
        action,
        duty: "beer",
        ...extra,
      }),
    );
  const row = (game: string) =>
    inServer((sql) =>
      sql
        .exec<{
          person_id: string | null;
          counted: number;
          skipped: number;
          version: number;
        }>(
          "SELECT person_id, counted, skipped, version FROM game_duties WHERE game_id = ? AND duty = 'beer'",
          game,
        )
        .one(),
    );
  const assign = (game: string) =>
    inServer((sql) => {
      saveDutyOptIns(sql, "p1", "t1", ["beer"], NOW);
      assignDuties(sql, game, NOW);
    });
  const views = async (game: string) => ({
    open: await inServer((sql) => gameDuties(sql, game).map((d) => d.duty)),
    bench: (
      asRead(await workshop().gamedayDuties(captain, { team: "t1", game }))
        .view as { duties: { duty: string; skipped: boolean }[] }
    ).duties.map((d) => [d.duty, d.skipped]),
    standing: (await workshop().gamedayHome(captain, "t1")).view?.upcoming[0]
      ?.standing,
  });

  it("frees the holder once, is open nowhere and costs nobody a turn", async () => {
    const { g1 } = await seed();
    await assign(g1);
    expect(await row(g1)).toMatchObject({ person_id: "p1", version: 1 });
    const input = {
      requestId: uuid(),
      team: "t1",
      game: g1,
      action: "skip-duty",
      duty: "beer",
    };
    const first = saved(
      asOutcome(await workshop().gamedayBenchAction(alternate, input)),
    );
    expect(first).toMatchObject({
      changed: true,
      current: { holder: null, skipped: true, version: 2 },
    });
    expect(
      saved(asOutcome(await workshop().gamedayBenchAction(alternate, input))),
    ).toEqual(first);
    expect(saved(await act(captain, g1, "skip-duty"))).toMatchObject({
      changed: false,
    });
    await assign(g1);
    expect(await row(g1)).toEqual({
      person_id: null,
      counted: 0,
      skipped: 1,
      version: 2,
    });
    expect(await views(g1)).toMatchObject({
      open: ["pucks"],
      bench: [
        ["beer", true],
        ["pucks", false],
      ],
      standing: { duties: 1, openDuties: 1 },
    });
  });

  it("goes back to the rotation when undone, and a pick by hand undoes it", async () => {
    const { g1 } = await seed();
    await assign(g1);
    saved(await act(captain, g1, "skip-duty"));
    expect(saved(await act(captain, g1, "unskip-duty"))).toMatchObject({
      changed: true,
      current: { holder: "p1", skipped: false },
    });
    expect(saved(await act(captain, g1, "unskip-duty"))).toMatchObject({
      changed: false,
    });
    saved(await act(captain, g1, "skip-duty"));
    expect(
      saved(await act(captain, g1, "set-duty", { personId: "p1" })),
    ).toMatchObject({ current: { holder: "p1", skipped: false } });
    saved(await act(captain, g1, "skip-duty"));
    expect(saved(await act(captain, g1, "clear-duty"))).toMatchObject({
      changed: true,
      current: { holder: null, skipped: false },
    });
  });

  it("refuses a plain player, and a finished or cancelled game", async () => {
    const { g1 } = await seed();
    for (const action of ["skip-duty", "unskip-duty"])
      expect(code(await act(player, g1, action))).toBe("not-captain");
    for (const status of ["final", "cancelled"]) {
      await inServer((sql) =>
        sql.exec("UPDATE games SET status = ? WHERE id = ?", status, g1),
      );
      expect(await act(captain, g1, "skip-duty")).toMatchObject({
        error: "This game has started.",
      });
    }
    expect(
      await inServer((sql) => sql.exec("SELECT 1 FROM game_duties").toArray()),
    ).toEqual([]);
  });
});

describe("stale versions", () => {
  it("a waitlist move on a changed answer gives the conflict shape", async () => {
    const { g1 } = await seed();
    const out = saved(
      asOutcome(
        await workshop().gamedayBenchAction(captain, {
          requestId: uuid(),
          team: "t1",
          game: g1,
          action: "move-up",
          personId: "p3",
          expectedVersion: 99,
        }),
      ),
    );
    expect(out).toMatchObject({
      conflict: { current: { personId: "p3", place: 2 }, at: 0 },
    });
    expect(out.saved).toBeUndefined();
  });

  it("a duty set on a changed duty gives the conflict shape", async () => {
    const { g1 } = await seed();
    const out = saved(
      asOutcome(
        await workshop().gamedayBenchAction(captain, {
          requestId: uuid(),
          team: "t1",
          game: g1,
          action: "set-duty",
          duty: "beer",
          personId: "p1",
          expectedVersion: 4,
        }),
      ),
    );
    expect(out).toMatchObject({
      conflict: { current: { duty: "beer", holder: null, version: null } },
    });
  });

  it("a stale duty set writes nothing and messages no one", async () => {
    const { g1 } = await seed();
    const set = async (personId: string, expectedVersion: number | null) =>
      saved(
        asOutcome(
          await workshop().gamedayBenchAction(captain, {
            requestId: uuid(),
            team: "t1",
            game: g1,
            action: "set-duty",
            duty: "beer",
            personId,
            expectedVersion,
          }),
        ),
      );
    const state = () =>
      inServer((sql) =>
        JSON.stringify([
          sql.exec("SELECT * FROM game_duties").toArray(),
          sql.exec("SELECT id FROM notices").toArray(),
        ]),
      );
    expect(await set("p1", null)).toMatchObject({
      saved: true,
      current: { holder: "p1", version: 1 },
    });
    const before = await state();
    // A second Captain still holding the read from before the first save.
    const stale = await set("p1", null);
    expect(stale).toMatchObject({
      conflict: { current: { duty: "beer", holder: "p1", version: 1 } },
    });
    expect(stale.saved).toBeUndefined();
    expect(await state()).toBe(before);
    expect(await set("p1", 1)).toMatchObject({ saved: true, changed: false });
  });

  it("an event edit and cancel on a changed event give the conflict shape, a current one applies", async () => {
    await seed();
    const added = saved(
      asOutcome(
        await workshop().gamedayEventAction(captain, {
          requestId: uuid(),
          team: "t1",
          action: "event-add",
          title: "Skate",
          date: "2030-01-06",
          start: "10:00",
          end: "11:00",
        }),
      ),
    ).current as { id: string; version: number };
    const stale = saved(
      asOutcome(
        await workshop().gamedayEventAction(alternate, {
          requestId: uuid(),
          team: "t1",
          action: "event-edit",
          eventId: added.id,
          expectedVersion: added.version + 1,
          title: "Late",
        }),
      ),
    );
    expect(stale).toMatchObject({
      conflict: { current: { id: added.id, title: "Skate" } },
    });
    const edited = saved(
      asOutcome(
        await workshop().gamedayEventAction(alternate, {
          requestId: uuid(),
          team: "t1",
          action: "event-edit",
          eventId: added.id,
          expectedVersion: added.version,
          title: "Late",
          date: "2030-01-06",
          start: "11:00",
          end: "12:00",
        }),
      ),
    );
    expect(edited).toMatchObject({
      saved: true,
      current: { title: "Late", version: added.version + 1 },
    });
    const old = saved(
      asOutcome(
        await workshop().gamedayEventAction(captain, {
          requestId: uuid(),
          team: "t1",
          action: "event-cancel",
          eventId: added.id,
          expectedVersion: added.version,
        }),
      ),
    );
    expect(old).toHaveProperty("conflict");
    const done = saved(
      asOutcome(
        await workshop().gamedayEventAction(captain, {
          requestId: uuid(),
          team: "t1",
          action: "event-cancel",
          eventId: added.id,
          expectedVersion: added.version + 1,
        }),
      ),
    );
    expect(done).toMatchObject({ saved: true, current: { cancelled: true } });
  });

  it("refuses a local time that does not exist or happens twice", async () => {
    await seed();
    const add = (date: string, start: string) =>
      workshop().gamedayEventAction(captain, {
        requestId: uuid(),
        team: "t1",
        action: "event-add",
        title: "Skate",
        date,
        start,
        end: "23:00",
      });
    // 2030-03-10 02:30 is skipped; 2030-11-03 01:30 happens twice.
    expect(code(asOutcome(await add("2030-03-10", "02:30")))).toBe("bad-input");
    expect(code(asOutcome(await add("2030-11-03", "01:30")))).toBe("bad-input");
  });
});

describe("a paused server", () => {
  it("refuses every write before reading the input", async () => {
    const { g1 } = await seed();
    await inServer((_, storage) => storage.kv.put("suspended", { at: 0 }));
    const calls = [
      workshop().gamedayBenchAction(captain, {
        requestId: "not-a-uuid",
        team: "t1",
        game: g1,
        action: "move-up",
        personId: "p3",
      }),
      workshop().gamedaySubAction(captain, {
        requestId: uuid(),
        team: "t1",
        action: "sub-list-save",
        expectedVersion: 0,
        list: [],
      }),
      workshop().gamedayEventAction(captain, {
        requestId: uuid(),
        team: "t1",
        action: "event-add",
        title: "Skate",
        date: "2030-01-06",
        start: "10:00",
        end: "11:00",
      }),
    ];
    for (const out of await Promise.all(calls)) {
      expect(asOutcome(out)).toMatchObject({ code: "bad-input" });
      expect((asOutcome(out) as { error: string }).error).toMatch(/paused/i);
    }
    const rows = await inServer(
      (sql) => sql.exec("SELECT COUNT(*) AS n FROM team_events").one().n,
    );
    expect(rows).toBe(0);
  });
});

describe("the sub list and who was asked", () => {
  const QUIET = {
    timeZone: "America/Los_Angeles",
    team: { quietStart: "22:00", quietEnd: "08:00" },
  } as never;
  const SUBS = ["s1", "s2", "s3"];
  /** Server players s1 to s3 with jersey numbers, ranked at wing; none on a team. */
  const addPeople = () =>
    inServer((sql) => {
      SUBS.forEach((id, n) => {
        sql.exec(
          "INSERT OR IGNORE INTO people (id, name, number) VALUES (?, ?, ?)",
          id,
          `Sub ${n + 1}`,
          String(10 + n),
        );
        sql.exec(
          "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
          `10000000000000088${n}`,
          id,
        );
      });
      sql.exec(
        "INSERT OR IGNORE INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES ('s1', 'W', 1, 'self', 's1', 0), ('s1', 'C', 2, 'self', 's1', 0)",
      );
    });
  const act = async (who: Actor, body: Record<string, unknown>) =>
    asOutcome(
      await workshop().gamedaySubAction(who, {
        requestId: uuid(),
        team: "t1",
        ...body,
      }),
    );
  type View = {
    list: { personId: string; numeral: string; place: number }[];
    version: number;
    addable: {
      personId: string;
      name: string;
      numeral: string;
      positions: string[];
    }[];
    asks: {
      askId: string;
      state: string;
      asked: number;
      askedPeople: { personId: string; state: string; at: number | null }[];
      upPersonId: string | null;
      of: number;
      skipped: { personId: string }[];
      next: { personId: string; numeral: string }[];
      acceptedBy: { personId: string; name: string; numeral: string } | null;
    }[];
  };
  const read = async (who = captain, game?: string) =>
    asRead(
      await workshop().gamedaySubs(who, { team: "t1", game: game ?? null }),
    ).view as unknown as View;
  const fill = async () => {
    await addPeople();
    let version = 0;
    for (const id of SUBS) {
      saved(
        await act(captain, {
          action: "add",
          personId: id,
          position: "W",
          expectedVersion: version,
        }),
      );
      version += 1;
    }
    return version;
  };
  const stateOf = (view: View, askId: string) =>
    Object.fromEntries(
      (view.asks.find((a) => a.askId === askId)?.askedPeople ?? []).map((p) => [
        p.personId,
        p.state,
      ]),
    );

  it("reads the list with numerals and a version, and who may be added, at team level", async () => {
    await seed();
    await addPeople();
    const before = await read();
    expect(before).toMatchObject({ list: [], version: 0 });
    expect(before.asks).toEqual([]);
    const ids = before.addable.map((p) => p.personId);
    expect(ids).toEqual(expect.arrayContaining(["s1", "s2", "s3", "sx"]));
    for (const member of ["p1", "p2", "p3", "me", "cap", "alt"])
      expect(ids).not.toContain(member);
    expect(before.addable.find((p) => p.personId === "s1")).toEqual({
      personId: "s1",
      name: "Sub 1",
      numeral: "10",
      positions: ["W", "C"],
    });
    saved(
      await act(captain, {
        action: "add",
        personId: "s1",
        position: "W",
        expectedVersion: 0,
      }),
    );
    const after = await read();
    expect(after.list).toMatchObject([
      { personId: "s1", numeral: "10", place: 1 },
    ]);
    expect(after.version).toBe(1);
    expect(after.addable.map((p) => p.personId)).not.toContain("s1");
  });

  it("uses the team's Skater or Goalie choice in the Add sub picker", async () => {
    await seed();
    await addPeople();
    await inServer((sql) => {
      saveTeamKind(sql, "s1", "", "skater", "self", "s1", NOW);
      saveTeamKind(sql, "s1", "t1", "goalie", "ca", "cap", NOW);
      saveTeamKind(sql, "s2", "", "goalie", "self", "s2", NOW);
      saveTeamKind(sql, "s2", "t1", "skater", "ca", "cap", NOW);
      sql.exec(
        "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES ('s2', 'D', 1, 'self', 's2', 0)",
      );
    });
    const { addable } = await read();
    expect(addable.find((p) => p.personId === "s1")?.positions).toEqual(["G"]);
    expect(addable.find((p) => p.personId === "s2")?.positions).toEqual(["D"]);
  });

  it("shows a sub window to captains and alternates for a qualifying game only", async () => {
    allowNoControl();
    const { g1 } = await seed();
    await fill();
    const until = NOW + 6 * 3600;
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = ?",
        NOW + 3600,
        NOW + 7200,
        g1,
      );
      savePlayerPrefs(sql, "s1", {
        subRequests: "any",
        subPositions: ["W", "D"],
      });
      setSubWindow(sql, "s1", NOW, { until, expectedVersion: 1 });
    });
    for (const who of [captain, alternate])
      expect(await read(who, g1)).toMatchObject({
        candidates: {
          skater: expect.arrayContaining([
            expect.objectContaining({
              personId: "s1",
              availableUntil: until,
              alsoAt: ["D"],
            }),
          ]),
        },
      });
    expect(JSON.stringify(await read(manager, g1))).not.toContain(
      "availableUntil",
    );
    expect(JSON.stringify(await read(captain))).not.toContain("availableUntil");
    const action = {
      action: "ask-start",
      game: g1,
      kind: "skater",
      mode: "all",
      availableOnly: true,
      personIds: SUBS,
    };
    expect(code(await act(manager, action))).toBe("bad-input");
    saved(await act(alternate, action));
    expect((await read(captain, g1)).asks[0]?.askedPeople).toMatchObject([
      { personId: "s1" },
    ]);
  });

  it("shows an ask in order: who is up, who passed, who is next, then who accepted", async () => {
    allowNoControl();
    const { g1 } = await seed();
    await fill();
    const start = saved(
      await act(captain, {
        action: "ask-start",
        game: g1,
        kind: "skater",
        mode: "order",
        personIds: SUBS,
      }),
    ) as { current: { askId: string } };
    const id = start.current.askId;
    let view = await read(captain, g1);
    const ask = view.asks[0];
    expect(ask).toMatchObject({ upPersonId: "s1", asked: 1 });
    expect(ask?.askedPeople).toMatchObject([
      { personId: "s1", state: "asked" },
    ]);
    expect(ask?.next.map((p) => p.personId)).toEqual(["s2", "s3"]);
    await inServer((sql) =>
      replyAsk(sql, id, "s1", "decline", NOW + 60, QUIET),
    );
    view = await read(captain, g1);
    expect(stateOf(view, id)).toEqual({ s1: "no", s2: "asked" });
    expect(view.asks[0]?.upPersonId).toBe("s2");
    expect(view.asks[0]?.next.map((p) => p.personId)).toEqual(["s3"]);
    await inServer((sql) => advanceAsks(sql, NOW + 86400, QUIET));
    view = await read(captain, g1);
    expect(stateOf(view, id)).toEqual({
      s1: "no",
      s2: "no-reply",
      s3: "asked",
    });
    expect(view.asks[0]?.upPersonId).toBe("s3");
    expect(view.asks[0]?.acceptedBy).toBeNull();
    await inServer((sql) =>
      replyAsk(sql, id, "s3", "accept", NOW + 86400 + 60, QUIET),
    );
    view = await read(captain, g1);
    expect(stateOf(view, id).s3).toBe("yes");
    expect(view.asks[0]).toMatchObject({
      state: "filled",
      upPersonId: null,
      acceptedBy: { personId: "s3", name: "Sub 3", numeral: "12" },
    });
    expect(view.asks[0]?.next).toEqual([]);
    expect(
      view.asks[0]?.askedPeople.every((p) => typeof p.at === "number"),
    ).toBe(true);
  });

  describe("what a sub said outside the app", () => {
    const ask = async (mode: "order" | "all" = "order") => {
      allowNoControl();
      const { g1 } = await seed();
      await fill();
      const start = saved(
        await act(captain, {
          action: "ask-start",
          game: g1,
          kind: "skater",
          mode,
          personIds: SUBS,
        }),
      ) as { current: { askId: string } };
      return { g1, id: start.current.askId };
    };
    const say = (
      who: Actor,
      askId: string,
      reply: unknown = "accept",
      extra: object = {},
    ) =>
      act(who, { action: "ask-reply", askId, personId: "s1", reply, ...extra });
    const rows = (gameId: string) =>
      inServer((sql) => ({
        people: sql
          .exec(
            "SELECT person_id, state, answered_by FROM sub_ask_people ORDER BY seq",
          )
          .toArray(),
        answers: sql
          .exec(
            "SELECT status, guest, source, set_by FROM availability WHERE game_id = ? AND person_id = 's1'",
            gameId,
          )
          .toArray(),
        log: sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM availability_log WHERE game_id = ? AND person_id = 's1'",
            gameId,
          )
          .one().n,
      }));
    const captainId = () =>
      inServer(
        (sql) =>
          sql
            .exec<{ person_id: string }>(
              "SELECT person_id FROM profiles WHERE discord_id = ?",
              captain.id,
            )
            .one().person_id,
      );

    it("takes a yes from the Captain and keeps who said it", async () => {
      const { g1, id } = await ask();
      expect(saved(await say(captain, id))).toMatchObject({
        changed: true,
        current: { state: "filled", reply: "subbing" },
      });
      const by = await captainId();
      const at = await rows(g1);
      expect(at.people[0]).toEqual({
        person_id: "s1",
        state: "accepted",
        answered_by: by,
      });
      expect(at.answers).toEqual([
        { status: "in", guest: 1, source: "ca", set_by: by },
      ]);
      // A second press changes nothing.
      expect(saved(await say(alternate, id))).toMatchObject({
        changed: false,
        current: { reply: "subbing" },
      });
      expect(await rows(g1)).toEqual(at);
    });

    /** A person in the asker's buttons, as `sub-captain.ts` names them. */
    const ref = (personId: string) =>
      sha256Hex(new TextEncoder().encode(personId)).slice(0, 8);

    /** Discord says which roles the one pressing in a DM wears. */
    const pressedBy = (roles: string[]) =>
      outbound.mockImplementation(async () =>
        Response.json({ roles, user: { username: "Alternate" } }),
      );
    /** The asker's Undo, as another of the team's presses it in Discord. */
    const undo = (who: Actor, askId: string) => {
      const {
        guild_id: _g,
        member: _m,
        ...rest
      } = interaction({
        type: 3,
        data: {
          custom_id: `tm:dm:${guildId}:${askId}.${ref("s1")}:cap-undo`,
        },
      });
      pressedBy(who.roles);
      return workshop().handleDm({
        ...rest,
        user: { id: who.id, username: "Alternate" },
      });
    };
    /** s1 is out, the next one is asked, and s1 has been told. */
    const takenBack = async (g1: string) => {
      const { people, answers } = await rows(g1);
      expect(people[0]).toMatchObject({ state: "declined" });
      expect(people[0]?.answered_by).toBeTruthy();
      expect(people[1]).toMatchObject({ state: "asked" });
      expect(answers).toMatchObject([{ status: "out", source: "ca" }]);
      expect((await waiting()).map((one) => one.message).join()).toContain(
        "marked you out for",
      );
    };

    it.each(["web", "Discord"])(
      "lets another of the team take back a passed-on yes on %s",
      async (surface) => {
        const { g1, id } = await ask();
        saved(await say(captain, id));
        if (surface === "web")
          expect(saved(await say(alternate, id, "decline"))).toMatchObject({
            changed: true,
            current: { state: "asking", reply: "passed" },
          });
        else await undo(alternate, id);
        await takenBack(g1);
      },
    );

    it.each(["web", "Discord"])(
      "does not take back the sub's own yes on %s",
      async (surface) => {
        const { g1, id } = await ask();
        await inServer((sql) =>
          replyAsk(sql, id, "s1", "accept", NOW + 1, QUIET),
        );
        const at = await rows(g1);
        if (surface === "web")
          expect(saved(await say(alternate, id, "decline"))).toMatchObject({
            changed: false,
            current: { reply: "subbing" },
          });
        else await undo(alternate, id);
        expect(await rows(g1)).toEqual(at);
      },
    );

    it.each([
      ["In", "Discord"],
      ["In", "their own page"],
      ["I’m in", "Discord"],
      ["I’m in", "their own page"],
    ])(
      "keeps a passed-on yes the sub then says %s to themselves, on %s",
      async (button, surface) => {
        const { g1, id } = await ask();
        saved(await say(captain, id));
        const member = button === "In";
        if (member)
          await inServer((sql) =>
            sql.exec(
              "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 's1', 'm', 0)",
            ),
          );
        const me = actor("100000000000000880", "s1", member ? [teamRole] : []);
        if (surface === "Discord") {
          const {
            guild_id: _g,
            member: _m,
            ...rest
          } = interaction({
            type: 3,
            data: {
              custom_id: member
                ? `tm:dm:${guildId}:gd:${g1}:in`
                : `tm:dm:${guildId}:${id}:sub-accept`,
            },
          });
          pressedBy(me.roles);
          await workshop().handleDm({
            ...rest,
            user: { id: me.id, username: "s1" },
          });
        } else {
          const version = await inServer(
            (sql) =>
              sql
                .exec<{ version: number }>(
                  "SELECT version FROM availability WHERE game_id = ? AND person_id = 's1'",
                  g1,
                )
                .one().version,
          );
          const out = await workshop().playerAction(me, {
            requestId: uuid(),
            ...(member
              ? {
                  action: "answer",
                  gameId: g1,
                  status: "in",
                  confirmed: true,
                  expectedVersion: version,
                }
              : { action: "sub-reply", askId: id, reply: "accept" }),
          } as never);
          expect(out).toHaveProperty("result");
        }
        const at = await rows(g1);
        expect(at.people[0]).toMatchObject({ answered_by: null });
        expect(at.answers).toMatchObject([{ status: "in", set_by: "s1" }]);
        await undo(alternate, id);
        expect(await rows(g1)).toEqual(at);
      },
    );

    it("takes a no from an Alternate and asks the next one", async () => {
      const { g1, id } = await ask();
      expect(saved(await say(alternate, id, "decline"))).toMatchObject({
        changed: true,
        current: {
          state: "asking",
          reply: "passed",
          current: { personId: "s2" },
        },
      });
      const { people, answers } = await rows(g1);
      expect(people[0]).toMatchObject({ state: "declined" });
      expect(people[0]?.answered_by).toBeTruthy();
      expect(people[1]).toMatchObject({ state: "asked", answered_by: null });
      expect(answers).toEqual([]);
    });

    it("is for a Captain, an Alternate or a manager of the game's team", async () => {
      const { g1, id } = await ask();
      const before = await rows(g1);
      expect(code(await say(player, id))).not.toBe("saved");
      expect(code(await say(rival, id))).not.toBe("saved");
      // His own team, and an ask that is not its.
      expect(code(await say(rival, id, "accept", { team: "t2" }))).toBe(
        "unknown-game",
      );
      expect(code(await say(captain, id, "maybe"))).toBe("bad-input");
      // Nobody can answer for one who was not asked yet, or never.
      for (const personId of ["s2", "p1"])
        expect(code(await say(captain, id, "accept", { personId }))).toBe(
          "bad-input",
        );
      expect(await rows(g1)).toEqual(before);
      expect(saved(await say(manager, id)).changed).toBe(true);
    });

    it("takes a no and then a yes for anyone asked together", async () => {
      const { g1, id } = await ask("all");
      expect(saved(await say(captain, id, "decline"))).toMatchObject({
        changed: true,
        current: { state: "asking", reply: "passed" },
      });
      expect(
        saved(await say(captain, id, "accept", { personId: "s2" })),
      ).toMatchObject({
        changed: true,
        current: { state: "filled", reply: "subbing" },
      });
      const { people } = await rows(g1);
      expect(people.map((one) => one.state)).toEqual([
        "declined",
        "accepted",
        "taken",
      ]);
    });

    it("lets the sub's own answer stand when it came first", async () => {
      const { g1, id } = await ask();
      await inServer((sql) =>
        replyAsk(sql, id, "s1", "decline", NOW + 1, QUIET),
      );
      expect(saved(await say(captain, id))).toMatchObject({
        changed: false,
        current: { reply: "passed" },
      });
      const at = await rows(g1);
      expect(at.people[0]).toMatchObject({
        state: "declined",
        answered_by: null,
      });
      expect(at.answers).toEqual([]);
    });

    it("seats him once when two say it at the same time, or one request comes twice", async () => {
      const { g1, id } = await ask("all");
      const body = {
        requestId: uuid(),
        team: "t1",
        action: "ask-reply",
        askId: id,
        personId: "s1",
        reply: "accept",
      };
      const out = await Promise.all([
        workshop().gamedaySubAction(captain, body),
        workshop().gamedaySubAction(captain, body),
        workshop().gamedaySubAction(alternate, { ...body, requestId: uuid() }),
        workshop().gamedaySubAction(alternate, {
          ...body,
          personId: "s2",
          requestId: uuid(),
        }),
      ]);
      const [first, again, other, late] = out.map((one) =>
        saved(asOutcome(one)),
      );
      expect(again).toEqual(first);
      expect(first).toMatchObject({ changed: true });
      expect(other).toMatchObject({
        changed: false,
        current: { reply: "subbing" },
      });
      expect(late).toMatchObject({ current: { reply: "taken" } });
      const { log, people } = await rows(g1);
      expect(log).toBe(1);
      expect(people.filter((one) => one.state === "accepted")).toHaveLength(1);
    });

    /** What waits to be sent to s1. */
    const waiting = () =>
      inServer((sql) =>
        sql
          .exec<{ id: string; message: string; next_attempt: number }>(
            "SELECT id, message, next_attempt FROM notices WHERE user_id = '100000000000000880'",
          )
          .toArray(),
      );
    /** Delivers what is due and gives back the texts Discord was sent. */
    const deliver = async (to = "100000000000000880") => {
      const sent: string[] = [];
      outbound.mockImplementation(async (url, init) => {
        // A request with its ticket goes as a form.
        const body = init?.body;
        const text = String(
          body instanceof FormData ? body.get("payload_json") : body,
        );
        // A Captain's list for the day goes out beside these (captain-day.test.ts).
        if (String(url).endsWith("/messages") && !text.includes(":list-"))
          sent.push(text);
        return Response.json({ id: "900000000000000001" });
      });
      await inServer((sql) => {
        // The asker's own message goes beside these and is not counted here.
        sql.exec("DELETE FROM notices WHERE id LIKE 'sub-cap:%'");
        sql.exec("UPDATE notices SET next_attempt = 0 WHERE user_id = ?", to);
      });
      await runInDurableObject(workshop(), (instance) =>
        (instance as unknown as { schedule(): Promise<void> }).schedule(),
      );
      await runDurableObjectAlarm(workshop());
      return sent;
    };

    it("tells the sub who said yes for them, with a way to say no", async () => {
      const { id } = await ask();
      saved(await say(captain, id));
      const [message, ...more] = await waiting();
      expect(more).toEqual([]);
      expect(message?.id).toMatch(/^game:g-t1:answered:/);
      // Long enough for a correction, as for every answer marked for someone.
      expect(message?.next_attempt).toBe(NOW * 1000 + 90_000);
      expect(message?.message).toContain("Cap marked you in");
      expect(message?.message).toContain(`:${id}:sub-decline`);
      // The buttons of a member's answer are not theirs to press.
      expect(message?.message).not.toContain("af:g-t1");
      // Said again, it is one message still.
      saved(await say(alternate, id));
      expect(await waiting()).toEqual([message]);
      const sent = await deliver();
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain("marked you in");
      expect(await waiting()).toEqual([]);
    });

    it("takes no yes over the sub's own no when they cannot be told", async () => {
      allowNoControl();
      const { g1 } = await seed();
      await fill();
      const round = async () => {
        const start = saved(
          await act(captain, {
            action: "ask-start",
            game: g1,
            kind: "skater",
            mode: "all",
            personIds: ["s1"],
          }),
        ) as { current: { askId: string } };
        return start.current.askId;
      };
      // Three yeses are told and each is answered with a no; a fourth message would be one too many for a day.
      for (let i = 1; i <= 3; i++) {
        vi.setSystemTime((NOW + i * 600) * 1000);
        const id = await round();
        saved(await say(captain, id));
        expect(await waiting()).toHaveLength(1);
        await inServer((sql) => {
          sql.exec("DELETE FROM notices WHERE user_id = '100000000000000880'");
          replyAsk(sql, id, "s1", "decline", NOW + i * 600 + 60, QUIET);
        });
        saved(await act(captain, { action: "ask-stop", askId: id }));
      }
      vi.setSystemTime((NOW + 2400) * 1000);
      const id = await round();
      const before = await rows(g1);
      expect(await say(captain, id)).toMatchObject({
        error: "This request is out of date.",
      });
      expect(await rows(g1)).toEqual(before);
      expect(
        (await read(captain, g1)).asks.find((one) => one.askId === id)?.state,
      ).toBe("asking");
    });

    it("keeps a yes nobody can tell the sub about, and says so", async () => {
      const { g1, id } = await ask();
      await inServer((sql) =>
        sql.exec(
          "INSERT OR REPLACE INTO dm_channels (user_id, channel_id, checked_at, blocked_at) VALUES ('100000000000000880', 'dm', 1, 1)",
        ),
      );
      expect(saved(await say(captain, id))).toMatchObject({
        changed: true,
        current: { reply: "subbing", told: false },
      });
      expect((await rows(g1)).answers).toMatchObject([{ status: "in" }]);
      expect((await waiting()).filter((n) => /:answered:/.test(n.id))).toEqual(
        [],
      );
    });

    it("tells the sub at night, before the request itself went out", async () => {
      allowNoControl();
      const { g1 } = await seed();
      await fill();
      // 11 PM in Los Angeles: the request waits for the morning.
      const night = Date.parse("2030-01-02T07:00:00Z");
      vi.setSystemTime(night);
      const start = saved(
        await act(captain, {
          action: "ask-start",
          game: g1,
          kind: "skater",
          mode: "all",
          personIds: ["s1"],
        }),
      ) as { current: { askId: string } };
      const id = start.current.askId;
      const [request] = await waiting();
      expect(request?.id).toMatch(/^sub:/);
      expect(request?.next_attempt).toBe(Date.parse("2030-01-02T16:00:00Z"));
      saved(await say(captain, id));
      const [message, ...more] = await waiting();
      expect(more).toEqual([]);
      expect(message?.id).toMatch(/^game:g-t1:answered:/);
      expect(message?.next_attempt).toBe(night + 90_000);
    });

    it("tells the sub when the lineup goes out after the yes", async () => {
      const { g1 } = await seed();
      allowNoControl();
      await fill();
      vi.setSystemTime((GAME - 5 * 3600) * 1000);
      await inServer((sql) => {
        // Nobody waits, so all three who said In count.
        sql.exec("UPDATE availability SET wait_seq = NULL");
        saveGameSettings(sql, "t1", { max_skaters: null });
        sql.exec("UPDATE availability SET wait_seq = NULL");
      });
      const start = saved(
        await act(captain, {
          action: "ask-start",
          game: g1,
          kind: "skater",
          mode: "all",
          personIds: ["s1"],
        }),
      ) as { current: { askId: string } };
      saved(await say(captain, start.current.askId));
      await workshop().submitGameday(captain, {
        opId: uuid(),
        action: "roster-rebuild",
        gameId: g1,
        expectedRevision: null,
      });
      const { revision } = await inServer((sql) =>
        sql
          .exec<{ revision: number }>(
            "SELECT revision FROM rosters WHERE game_id = ?",
            g1,
          )
          .one(),
      );
      expect(
        await workshop().submitGameday(captain, {
          opId: uuid(),
          action: "roster-publish",
          gameId: g1,
          expectedRevision: revision,
        }),
      ).not.toHaveProperty("error");
      expect((await waiting()).map((one) => one.id)).toEqual([
        expect.stringMatching(/^game:g-t1:answered:/),
      ]);
    });

    it("tells nobody of a no said for them", async () => {
      const { id } = await ask();
      saved(await say(captain, id, "decline"));
      expect(
        (await waiting()).filter((one) => one.id.includes(":answered:")),
      ).toEqual([]);
    });

    /** What the sub answers for themselves. */
    const own = async (
      askId: string,
      reply: "accept" | "decline",
      who = "s1",
      requestId: ReturnType<typeof uuid> = uuid(),
    ) => {
      const said = await workshop().playerAction(
        actor(`10000000000000088${SUBS.indexOf(who)}`, who, []),
        { requestId, action: "sub-reply", askId, reply },
      );
      return "result" in said ? (said.result as { state: string }).state : said;
    };
    const answerIn = (gameId: string, personId: string) =>
      inServer(
        (sql) =>
          sql
            .exec<{ status: string }>(
              "SELECT status FROM availability WHERE game_id = ? AND person_id = ?",
              gameId,
              personId,
            )
            .toArray()[0]?.status,
      );
    /** The request is out and s1 was marked In in a drafted lineup, hours before the game. */
    const drafted = async () => {
      const { g1 } = await seed();
      allowNoControl();
      await fill();
      vi.setSystemTime((GAME - 5 * 3600) * 1000);
      await inServer((sql) => {
        // Nobody waits, so all three who said In count.
        sql.exec("UPDATE availability SET wait_seq = NULL");
        saveGameSettings(sql, "t1", { max_skaters: null });
        sql.exec("UPDATE availability SET wait_seq = NULL");
      });
      const start = saved(
        await act(captain, {
          action: "ask-start",
          game: g1,
          kind: "skater",
          mode: "order",
          personIds: SUBS,
        }),
      ) as { current: { askId: string } };
      const id = start.current.askId;
      saved(await say(captain, id));
      await workshop().submitGameday(captain, {
        opId: uuid(),
        action: "roster-rebuild",
        gameId: g1,
        expectedRevision: null,
      });
      const { revision } = await inServer((sql) =>
        sql
          .exec<{ revision: number }>(
            "SELECT revision FROM rosters WHERE game_id = ?",
            g1,
          )
          .one(),
      );
      const publish = () =>
        workshop().submitGameday(captain, {
          opId: uuid(),
          action: "roster-publish",
          gameId: g1,
          expectedRevision: revision,
        });
      return { g1, id, publish };
    };
    const places = (gameId: string) =>
      inServer((sql) =>
        sql
          .exec<{ person_id: string | null; vacated_by: string | null }>(
            "SELECT person_id, vacated_by FROM roster_slots WHERE game_id = ? AND (person_id = 's1' OR vacated_by = 's1')",
            gameId,
          )
          .toArray(),
      );

    it("takes the sub's own no over a yes said for them, and asks the next", async () => {
      const { g1, id } = await ask();
      saved(await say(captain, id));
      vi.setSystemTime(Date.now() + 60_000);
      const later = Math.floor(Date.now() / 1000);
      expect(await own(id, "decline")).toBe("passed");
      const at = await rows(g1);
      expect(at.people).toEqual([
        { person_id: "s1", state: "declined", answered_by: null },
        { person_id: "s2", state: "asked", answered_by: null },
        { person_id: "s3", state: "waiting", answered_by: null },
      ]);
      expect(at.answers).toEqual([
        { status: "out", guest: 1, source: "dm", set_by: "s1" },
      ]);
      const view = await read(captain, g1);
      expect(view.asks[0]).toMatchObject({
        state: "asking",
        upPersonId: "s2",
        acceptedBy: null,
      });
      expect(stateOf(view, id)).toEqual({ s1: "no", s2: "asked" });
      expect(view.asks[0]).toMatchObject({
        askedPeople: expect.arrayContaining([
          expect.objectContaining({ personId: "s1", state: "no", at: later }),
        ]),
      });
      // Said again, or said for them once more, nothing changes.
      expect(await own(id, "decline")).toBe("passed");
      saved(await say(captain, id));
      expect(await rows(g1)).toEqual(at);
      // The next one's request goes out; the message about the yes does not any more.
      const sent = await deliver();
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain("sub-accept");
      expect(await waiting()).toEqual([]);
    });

    it("gives those asked together their request back", async () => {
      const { g1, id } = await ask("all");
      saved(await say(captain, id));
      expect(stateOf(await read(captain, g1), id)).toEqual({
        s1: "yes",
        s2: "no-reply",
        s3: "no-reply",
      });
      await own(id, "decline");
      expect(stateOf(await read(captain, g1), id)).toEqual({
        s1: "no",
        s2: "asked",
        s3: "asked",
      });
      expect(await own(id, "accept", "s2")).toBe("subbing");
    });

    it("asks nobody a second time when they are in another request for the game", async () => {
      const { g1, id } = await ask("order");
      saved(await say(captain, id));
      saved(
        await act(captain, {
          action: "ask-start",
          game: g1,
          kind: "skater",
          mode: "all",
          personIds: ["s2"],
        }),
      );
      await own(id, "decline");
      const view = await read(captain, g1);
      expect(view.asks.find((one) => one.askId === id)).toMatchObject({
        state: "asking",
        upPersonId: "s3",
      });
      expect(
        await inServer(
          (sql) =>
            sql
              .exec<{ n: number }>(
                "SELECT COUNT(*) AS n FROM notices WHERE user_id = '100000000000000881'",
              )
              .one().n,
        ),
      ).toBe(1);
    });

    it("leaves the request closed when a waiting player moved up", async () => {
      const { g1, id } = await ask();
      saved(await say(captain, id));
      await inServer((sql) => {
        saveGameSettings(sql, "t1", { max_skaters: 2 });
      });
      await own(id, "decline");
      expect(await answerIn(g1, "s1")).toBe("out");
      const view = await read(captain, g1);
      expect(view.asks[0]).toMatchObject({ state: "ended", acceptedBy: null });
      expect(stateOf(view, id)).toEqual({ s1: "no" });
    });

    it("keeps the sub's own yes in place of the one said for them", async () => {
      const { g1, id } = await ask();
      saved(await say(captain, id));
      expect(await own(id, "accept")).toBe("subbing");
      const at = await rows(g1);
      expect(at.people[0]).toEqual({
        person_id: "s1",
        state: "accepted",
        answered_by: null,
      });
      expect(at.answers).toEqual([
        { status: "in", guest: 1, source: "dm", set_by: "s1" },
      ]);
      // They know: the message about it is not sent.
      expect(await deliver()).toEqual([]);
      // The same button again changes nothing; the other one is their no, and it counts.
      expect(await own(id, "accept")).toBe("subbing");
      expect(await rows(g1)).toEqual(at);
      expect(await own(id, "decline")).toBe("passed");
      expect(await answerIn(g1, "s1")).toBe("out");
      expect((await rows(g1)).people).toMatchObject([
        { state: "declined", answered_by: null },
        { state: "asked" },
        { state: "waiting" },
      ]);
    });

    it("takes a sub's no after their own yes, and counts both presses once", async () => {
      const { g1, id } = await ask();
      const same = uuid();
      await own(id, "accept");
      await Promise.all([
        own(id, "decline", "s1", same),
        own(id, "decline", "s1", same),
      ]);
      expect(await answerIn(g1, "s1")).toBe("out");
      const at = await rows(g1);
      expect(at.log).toBe(2);
      expect(at.people.map((one) => one.state)).toEqual([
        "declined",
        "asked",
        "waiting",
      ]);
    });

    it("lets a no stand that comes while the yes is still on its way", async () => {
      const { g1, id } = await ask();
      expect(
        await Promise.all([own(id, "accept"), own(id, "decline")]),
      ).toEqual(["passed", "passed"]);
      const at = await rows(g1);
      expect(at.answers).toEqual([]);
      expect(at.people.map((one) => one.state)).toEqual([
        "declined",
        "asked",
        "waiting",
      ]);
    });

    it("takes the sub's own yes after a no said for them while the spot is open", async () => {
      const { g1, id } = await ask();
      saved(await say(captain, id, "decline"));
      // Said for them again, the no stands.
      expect(saved(await say(captain, id))).toMatchObject({
        changed: false,
        current: { reply: "passed" },
      });
      expect(await own(id, "accept")).toBe("subbing");
      const at = await rows(g1);
      expect(at.people).toEqual([
        { person_id: "s1", state: "accepted", answered_by: null },
        { person_id: "s2", state: "taken", answered_by: null },
        { person_id: "s3", state: "waiting", answered_by: null },
      ]);
      expect(at.answers).toEqual([
        { status: "in", guest: 1, source: "dm", set_by: "s1" },
      ]);
      expect(await read(captain, g1)).toMatchObject({
        asks: [{ state: "filled", acceptedBy: { personId: "s1" } }],
      });
    });

    it("refuses that yes once the spot is gone or the request is stopped", async () => {
      const { g1, id } = await ask();
      saved(await say(captain, id, "decline"));
      await own(id, "accept", "s2");
      expect(await own(id, "accept")).toBe("taken");
      expect(await answerIn(g1, "s1")).toBeUndefined();
      const second = await ask();
      saved(await say(captain, second.id, "decline"));
      saved(await act(captain, { action: "ask-stop", askId: second.id }));
      expect(await own(second.id, "accept")).toBe("closed");
      expect(await answerIn(second.g1, "s1")).toBeUndefined();
    });

    it("lets a sub confirm the no said for them", async () => {
      const { g1, id } = await ask();
      saved(await say(captain, id, "decline"));
      expect(await own(id, "decline")).toBe("passed");
      expect((await rows(g1)).people[0]).toEqual({
        person_id: "s1",
        state: "declined",
        answered_by: null,
      });
      // Now it is theirs, and it stands.
      expect(await own(id, "accept")).toBe("passed");
    });

    it("frees their place in a published lineup and tells the Captains", async () => {
      const { g1, id, publish } = await drafted();
      expect(await publish()).not.toHaveProperty("error");
      expect(await places(g1)).toEqual([{ person_id: "s1", vacated_by: null }]);
      await own(id, "decline");
      expect(await places(g1)).toEqual([{ person_id: null, vacated_by: "s1" }]);
      const alerts = await inServer((sql, storage) => {
        sql.exec(
          "INSERT OR REPLACE INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt) VALUES (?, 'game-card', '1', '2', 0, 0, 0)",
          `game:${g1}:card`,
        );
        detectAlerts({ storage, sql } as never, GAME - 5 * 3600);
        return sql
          .exec<{ kind: string }>(
            "SELECT kind FROM ca_alerts WHERE kind = 'late-out' AND resolved_at IS NULL",
          )
          .toArray();
      });
      expect(alerts).toEqual([{ kind: "late-out" }]);
    });

    it("ends with the sub out and in no place when their no meets the lineup going out", async () => {
      for (const first of ["no", "publish"]) {
        const { g1, id, publish } = await drafted();
        const no = () => own(id, "decline");
        await Promise.all(
          first === "no" ? [no(), publish()] : [publish(), no()],
        );
        expect(await answerIn(g1, "s1")).toBe("out");
        expect((await places(g1)).filter((one) => one.person_id)).toEqual([]);
        expect((await rows(g1)).people[0]).toEqual({
          person_id: "s1",
          state: "declined",
          answered_by: null,
        });
      }
    });

    it.for([
      ["s1", "s2"],
      ["s2", "s1"],
    ])(
      "gives the spot to one when the own yes of %s meets another's",
      async (order) => {
        const { g1, id } = await ask("all");
        saved(await say(captain, id, "decline"));
        const said = await Promise.all(
          order.map((who) => own(id, "accept", who)),
        );
        expect(said.sort()).toEqual(["subbing", "taken"]);
        const { people } = await rows(g1);
        expect(people.filter((one) => one.state === "accepted")).toHaveLength(
          1,
        );
        const inNow = await Promise.all(
          ["s1", "s2"].map((who) => answerIn(g1, who)),
        );
        expect(inNow.filter((one) => one === "in")).toHaveLength(1);
      },
    );

    it("counts the same press once", async () => {
      const { g1, id } = await ask();
      saved(await say(captain, id));
      const same = uuid();
      await Promise.all([
        own(id, "decline", "s1", same),
        own(id, "decline", "s1", same),
        own(id, "decline"),
      ]);
      const at = await rows(g1);
      expect(at.log).toBe(2);
      expect(at.people.map((one) => one.state)).toEqual([
        "declined",
        "asked",
        "waiting",
      ]);
    });

    it("sends each message once when the object restarts before it goes", async () => {
      const { id } = await ask();
      saved(await say(captain, id));
      await evictDurableObject(workshop());
      expect(await deliver()).toHaveLength(1);
      expect(await deliver()).toEqual([]);
      await own(id, "decline");
      await evictDurableObject(workshop());
      expect(await deliver("100000000000000881")).toHaveLength(1);
      expect(await deliver("100000000000000881")).toEqual([]);
    });

    describe("a sub who is Out since their yes", () => {
      /** On the team since the ask, the sub says Out like any member. */
      const outSince = async () => {
        const { g1, id } = await ask("all");
        expect(await own(id, "accept")).toBe("subbing");
        await inServer((sql) =>
          sql.exec(
            "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 's1', 'm', 0)",
          ),
        );
        const version = await inServer(
          (sql) =>
            sql
              .exec<{ version: number }>(
                "SELECT version FROM availability WHERE game_id = ? AND person_id = 's1'",
                g1,
              )
              .one().version,
        );
        await workshop().playerAction(
          actor("100000000000000880", "s1", [teamRole]),
          {
            requestId: uuid(),
            action: "answer",
            gameId: g1,
            status: "out",
            confirmed: true,
            expectedVersion: version,
          } as never,
        );
        expect(await answerIn(g1, "s1")).toBe("out");
        return { g1, id };
      };

      it.each(["accept", "decline"])(
        "stays Out when a Captain passes on %s",
        async (reply) => {
          const { g1, id } = await outSince();
          const before = await rows(g1);
          expect(saved(await say(captain, id, reply))).toMatchObject({
            changed: false,
            current: { reply: "passed" },
          });
          expect(await rows(g1)).toEqual(before);
        },
      );

      it("takes the spot again by their own word, not after blocking who asked", async () => {
        const { g1, id } = await outSince();
        await inServer((sql) =>
          sql.exec(
            "INSERT INTO person_blocks (id, owner, target, source, blocked_at) VALUES ('b9', '100000000000000880', ?, 'player', 0)",
            captain.id,
          ),
        );
        expect(await own(id, "accept")).toBe("closed");
        expect(await answerIn(g1, "s1")).toBe("out");
        await inServer((sql) => sql.exec("DELETE FROM person_blocks"));
        expect(await own(id, "accept")).toBe("subbing");
        expect(await answerIn(g1, "s1")).toBe("in");
      });

      it("is not asked again after a no when an older press was carried along", async () => {
        const { g1, id } = await ask("all");
        expect(await own(id, "accept")).toBe("subbing");
        await inServer((sql) =>
          sql.exec(
            "UPDATE sub_ask_people SET tapped_at = 5 WHERE ask_id = ? AND person_id = 's1'",
            id,
          ),
        );
        expect(await own(id, "decline")).toBe("passed");
        expect((await rows(g1)).people[0]).toMatchObject({ state: "declined" });
      });
    });

    describe("a tap on a filled spot that opens again", () => {
      const second = "100000000000000881";
      const queued = (to: string) =>
        inServer((sql) =>
          sql
            .exec<{ id: string; next_attempt: number }>(
              // The request, not the edit of one already held.
              "SELECT id, next_attempt FROM notices WHERE user_id = ? AND id LIKE 'sub:%'",
              to,
            )
            .toArray(),
        );
      /** All three got their request, and s1 took the spot. */
      const taken = async () => {
        const made = await ask("all");
        expect(await deliver()).toHaveLength(3);
        expect(await own(made.id, "accept")).toBe("subbing");
        return made;
      };

      it("asks who tapped once more, and nobody else", async () => {
        const { g1, id } = await taken();
        for (let n = 0; n < 2; n++)
          expect(await own(id, "accept", "s2")).toBe("taken");
        expect(await queued(second)).toEqual([]);
        await own(id, "decline");
        expect(stateOf(await read(captain, g1), id)).toEqual({
          s1: "no",
          s2: "asked",
          s3: "asked",
        });
        // Its own id: Discord would take the first one's for a repeat.
        expect((await queued(second)).map((one) => one.id)).toEqual([
          `sub:${id}:${second}:2`,
        ]);
        expect(await queued("100000000000000882")).toEqual([]);
        await evictDurableObject(workshop());
        const [sent, ...more] = await deliver(second);
        expect(sent).toContain(`${id}:sub-accept`);
        expect(more).toEqual([]);
        expect(await deliver(second)).toEqual([]);
        expect(await own(id, "accept", "s2")).toBe("subbing");
      });

      it("waits for the morning, as a first request does", async () => {
        const { id } = await taken();
        await own(id, "accept", "s2");
        const night = Date.parse("2030-01-02T07:00:00Z");
        vi.setSystemTime(night);
        await own(id, "decline");
        expect((await queued(second))[0]?.next_attempt).toBe(
          Date.parse("2030-01-02T16:00:00Z"),
        );
      });

      it("asks a sub whose no was said for them and who then tapped", async () => {
        const { g1, id } = await taken();
        await inServer((sql) =>
          sql.exec(
            "UPDATE sub_ask_people SET state = 'declined', answered_by = 's3' WHERE person_id = 's2'",
          ),
        );
        expect(await own(id, "accept", "s2")).toBe("taken");
        await own(id, "decline");
        expect(await queued(second)).toHaveLength(1);
        expect((await rows(g1)).people[1]).toEqual({
          person_id: "s2",
          state: "asked",
          answered_by: null,
        });
      });

      it("does not ask one who said no after the spot was filled", async () => {
        const { g1, id } = await taken();
        await own(id, "decline", "s2");
        await own(id, "decline");
        expect(stateOf(await read(captain, g1), id)).toEqual({
          s1: "no",
          s2: "no",
          s3: "asked",
        });
        expect(await queued(second)).toEqual([]);
      });

      it("leaves the one who taps with a place or a request, whichever press is first", async () => {
        for (const first of ["tap", "no"]) {
          const { g1, id } = await taken();
          const tap = () => own(id, "accept", "s2");
          const no = () => own(id, "decline");
          await Promise.all(first === "tap" ? [tap(), no()] : [no(), tap()]);
          const state = (await rows(g1)).people[1]?.state;
          expect(await queued(second)).toHaveLength(state === "asked" ? 1 : 0);
          expect(["asked", "accepted"]).toContain(state);
          expect(await answerIn(g1, "s1")).toBe("out");
        }
      });
    });

    it("refuses an answer that cannot be passed on in the usual words", async () => {
      const { g1, id } = await ask();
      const limit = (owner: string, target: string) =>
        inServer((sql) => {
          sql.exec("DELETE FROM person_blocks");
          sql.exec(
            "INSERT INTO person_blocks (id, owner, target, source, blocked_at) VALUES ('b9', ?, ?, 'player', 0)",
            owner,
            target,
          );
        });
      await limit("100000000000000880", alternate.id);
      const at = await rows(g1);
      // What someone who was never asked gets.
      const never = await act(alternate, {
        action: "ask-reply",
        askId: id,
        personId: "s3",
        reply: "accept",
      });
      expect(never).toMatchObject({ error: "This request is out of date." });
      for (const reply of ["accept", "decline"])
        expect(await say(alternate, id, reply)).toEqual(never);
      expect(await rows(g1)).toEqual(at);
      expect((await read(alternate, g1)).asks[0]?.state).toBe("asking");
      // Once the spot is filled they read what everyone reads.
      await own(id, "decline");
      await own(id, "accept", "s2");
      expect(saved(await say(alternate, id))).toMatchObject({
        changed: false,
        current: saved(await say(captain, id)).current,
      });
      const second = await ask();
      await limit("100000000000000880", captain.id);
      expect(await say(alternate, second.id)).toEqual(never);
    });
  });

  it("shows an ask of everyone: yes, no, taken and timed out", async () => {
    allowNoControl();
    const { g1 } = await seed();
    await fill();
    const a = saved(
      await act(captain, {
        action: "ask-start",
        game: g1,
        kind: "skater",
        mode: "all",
        personIds: ["s1", "s2"],
      }),
    ) as { current: { askId: string } };
    let view = await read(captain, g1);
    expect(stateOf(view, a.current.askId)).toEqual({
      s1: "asked",
      s2: "asked",
    });
    expect(view.asks[0]).toMatchObject({ upPersonId: null, next: [] });
    await inServer((sql) =>
      replyAsk(sql, a.current.askId, "s2", "accept", NOW + 60, QUIET),
    );
    view = await read(captain, g1);
    expect(stateOf(view, a.current.askId)).toEqual({
      s1: "no-reply",
      s2: "yes",
    });
    expect(view.asks[0]?.acceptedBy).toMatchObject({
      personId: "s2",
      numeral: "11",
    });
    const b = saved(
      await act(captain, {
        action: "ask-start",
        game: g1,
        kind: "skater",
        mode: "all",
        personIds: ["s1", "s3"],
      }),
    ) as { current: { askId: string } };
    await inServer((sql) =>
      replyAsk(sql, b.current.askId, "s1", "decline", NOW + 120, QUIET),
    );
    await inServer((sql) => advanceAsks(sql, GAME - 60, QUIET));
    view = await read(captain, g1);
    expect(stateOf(view, b.current.askId)).toEqual({
      s1: "no",
      s3: "no-reply",
    });
    expect(view.asks.find((x) => x.askId === b.current.askId)?.state).toBe(
      "ended",
    );
  });

  it("adds, moves and removes a sub, each bumping the version once", async () => {
    await seed();
    const version = await fill();
    expect(version).toBe(3);
    saved(
      await act(captain, {
        action: "move",
        personId: "s3",
        position: "W",
        to: 1,
        expectedVersion: 3,
      }),
    );
    let view = await read();
    expect(view.list.map((s) => s.personId)).toEqual(["s3", "s1", "s2"]);
    expect(view.version).toBe(4);
    saved(
      await act(alternate, {
        action: "remove",
        personId: "s1",
        expectedVersion: 4,
      }),
    );
    view = await read();
    expect(view.list.map((s) => s.personId)).toEqual(["s3", "s2"]);
    expect(view.version).toBe(5);
    saved(
      await act(captain, {
        action: "sub-list-save",
        expectedVersion: 5,
        list: [{ personId: "s2", position: "D" }],
      }),
    );
    expect((await read()).version).toBe(6);
    const same = saved(
      await act(captain, {
        action: "add",
        personId: "s2",
        position: "D",
        expectedVersion: 6,
      }),
    );
    expect(same).toMatchObject({ changed: false });
    expect((await read()).version).toBe(6);
    expect(
      code(
        await act(captain, {
          action: "move",
          personId: "s2",
          position: "D",
          to: 4,
          expectedVersion: 6,
        }),
      ),
    ).toBe("bad-input");
    expect(
      code(
        await act(captain, {
          action: "add",
          personId: "p2",
          position: "W",
          expectedVersion: 6,
        }),
      ),
    ).toBe("bad-input");
    expect(code(await act(captain, { action: "remove", personId: "s2" }))).toBe(
      "bad-input",
    );
  });

  it("refuses a stale version with the fresh list, for move, add, remove and save", async () => {
    await seed();
    await fill();
    saved(
      await act(alternate, {
        action: "move",
        personId: "s3",
        position: "W",
        to: 1,
        expectedVersion: 3,
      }),
    );
    const stale = [
      { action: "move", personId: "s1", position: "W", to: 3 },
      { action: "add", personId: "sx", position: "W" },
      { action: "remove", personId: "s2" },
      { action: "sub-list-save", list: [] },
    ];
    for (const body of stale) {
      const out = (await act(captain, { ...body, expectedVersion: 3 })) as {
        result?: { conflict?: { current: View } };
      };
      const conflict = out.result?.conflict as { current: View } | undefined;
      expect(conflict?.current.version).toBe(4);
      expect(conflict?.current.list.map((s) => s.personId)).toEqual([
        "s3",
        "s1",
        "s2",
      ]);
    }
    expect((await read()).list).toHaveLength(3);
  });

  it("catches a Discord add between a Game Day read and a Game Day move", async () => {
    await seed();
    await fill();
    const seen = (await read()).version;
    await inServer((sql) => {
      const list = [
        { personId: "s1", position: "W" },
        { personId: "s2", position: "W" },
        { personId: "s3", position: "W" },
      ];
      saveTeamSubs(
        sql,
        { personId: "cap", rank: () => "captain" },
        "t1",
        withSub(list, "sx", "D"),
        NOW,
      );
    });
    const out = (await act(captain, {
      action: "move",
      personId: "s3",
      position: "W",
      to: 1,
      expectedVersion: seen,
    })) as {
      result: { conflict?: { current: View } };
    };
    expect(out.result.conflict?.current.list.map((s) => s.personId)).toContain(
      "sx",
    );
    expect((await read()).list.map((s) => s.personId)).toEqual([
      "s1",
      "s2",
      "s3",
      "sx",
    ]);
  });

  it("replays a shared sub removal only for its original team across a restart", async () => {
    await seed();
    await addPeople();
    for (const team of ["t1", "t2"]) {
      saved(
        await act(manager, {
          action: "add",
          team,
          personId: "s1",
          position: "W",
          expectedVersion: 0,
        }),
      );
    }
    const body = {
      action: "remove",
      team: "t1",
      personId: "s1",
      expectedVersion: 1,
      requestId: uuid(),
    };
    const first = saved(await act(manager, body));
    await evictDurableObject(workshop());
    expect(saved(await act(manager, body))).toEqual(first);
    expect(await act(manager, { ...body, team: "t2" })).toMatchObject({
      code: "bad-input",
    });
    expect((await read(manager)).list).toEqual([]);
    const other = asRead(
      await workshop().gamedaySubs(manager, { team: "t2", game: null }),
    ).view as unknown as View;
    expect(other.version).toBe(1);
    expect(other.list.map((row) => row.personId)).toEqual(["s1"]);
  });

  it("writes once for a replayed request id and once for a double add", async () => {
    await seed();
    await addPeople();
    const body = {
      requestId: uuid(),
      team: "t1",
      action: "add",
      personId: "s1",
      position: "W",
      expectedVersion: 0,
    };
    const first = saved(
      asOutcome(await workshop().gamedaySubAction(captain, body)),
    );
    expect(
      saved(asOutcome(await workshop().gamedaySubAction(captain, body))),
    ).toEqual(first);
    expect((await read()).version).toBe(1);
    const both = await Promise.all([
      act(captain, {
        action: "add",
        personId: "s2",
        position: "W",
        expectedVersion: 1,
      }),
      act(alternate, {
        action: "add",
        personId: "s2",
        position: "W",
        expectedVersion: 1,
      }),
    ]);
    expect(
      both.filter((o) => "result" in o && "saved" in o.result),
    ).toHaveLength(1);
    expect(
      both.filter((o) => "result" in o && "conflict" in o.result),
    ).toHaveLength(1);
    const view = await read();
    expect(view.list.map((s) => s.personId)).toEqual(["s1", "s2"]);
    expect(view.version).toBe(2);
  });

  it("a replayed request whose first result was a conflict gets the same conflict and writes nothing", async () => {
    await seed();
    await addPeople();
    const body = {
      requestId: uuid(),
      team: "t1",
      action: "add",
      personId: "s1",
      position: "W",
      expectedVersion: 5,
    };
    const first = asOutcome(await workshop().gamedaySubAction(captain, body));
    expect(first).toHaveProperty("result.conflict");
    saved(
      await act(captain, {
        action: "add",
        personId: "s2",
        position: "W",
        expectedVersion: 0,
      }),
    );
    const again = asOutcome(await workshop().gamedaySubAction(captain, body));
    expect(again).toEqual(first);
    const view = await read();
    expect(view.list.map((s) => s.personId)).toEqual(["s2"]);
    expect(view.version).toBe(1);
  });

  it("a merge between a read and a whole-list save gives a conflict and no duplicate", async () => {
    await seed();
    await addPeople();
    saved(
      await act(captain, {
        action: "add",
        personId: "s1",
        position: "W",
        expectedVersion: 0,
      }),
    );
    const seen = await read();
    await inServer((sql) => {
      sql.exec("INSERT INTO people (id, name, number) VALUES ('pz', 'Pz', '')");
      linkAccount(
        sql,
        "100000000000000880",
        "pz",
        { name: "account", number: "account", team: "account" },
        "cap",
        NOW,
      );
    });
    const out = (await act(captain, {
      action: "sub-list-save",
      expectedVersion: seen.version,
      list: [{ personId: "s1", position: "W" }],
    })) as { result: { conflict?: { current: View } } };
    expect(out.result.conflict?.current.list.map((s) => s.personId)).toEqual([
      "pz",
    ]);
    expect((await read()).list.map((s) => s.personId)).toEqual(["pz"]);
    expect(
      await inServer(
        (sql) =>
          sql
            .exec("SELECT COUNT(*) AS n FROM team_subs WHERE team_id = 't1'")
            .one().n,
      ),
    ).toBe(1);
    await inServer((sql) =>
      expect(() =>
        saveTeamSubs(
          sql,
          { personId: "cap", rank: () => "captain" },
          "t1",
          [{ personId: "s1", position: "W" }],
          NOW,
        ),
      ).toThrow("Player not found."),
    );
  });

  it("a listed sub who joins the team blocks nothing and is gone from the read", async () => {
    await seed();
    await fill();
    await inServer((sql) =>
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 's2'",
        JSON.stringify([teamRole]),
      ),
    );
    const view = await read();
    expect(view.list.map((s) => s.personId)).toEqual(["s1", "s3"]);
    saved(
      await act(captain, {
        action: "move",
        personId: "s3",
        position: "W",
        to: 1,
        expectedVersion: view.version,
      }),
    );
    const after = await read();
    expect(after.list.map((s) => s.personId)).toEqual(["s3", "s1"]);
    expect(after.version).toBe(view.version + 1);
    expect(
      await inServer(
        (sql) =>
          sql
            .exec("SELECT COUNT(*) AS n FROM team_subs WHERE person_id = 's2'")
            .one().n,
      ),
    ).toBe(0);
    await inServer((sql) =>
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 's3'",
        JSON.stringify([teamRole]),
      ),
    );
    saved(
      await act(captain, {
        action: "remove",
        personId: "s1",
        expectedVersion: after.version,
      }),
    );
    expect((await read()).list).toEqual([]);
  });

  it("removes the sub list and its version with the team", async () => {
    await seed();
    await fill();
    const counts = await inServer((sql) => {
      sql.exec("UPDATE games SET status = 'cancelled' WHERE team_id = 't1'");
      removeTeamGames(sql, "t1");
      return ["team_subs", "team_sub_lists"].map(
        (t) =>
          sql.exec(`SELECT COUNT(*) AS n FROM ${t} WHERE team_id = 't1'`).one()
            .n,
      );
    });
    expect(counts).toEqual([0, 0]);
  });

  it("names the people skipped without a message, so the names add up to the count", async () => {
    await seed();
    await addPeople();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('k1', 'g-t1', 'skater', 'all', 'asking', 'cap', 1)",
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id, person_id, seq, state, asked_at, until) VALUES ('k1', 's1', 1, 'asked', 5, ?)",
        GAME,
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id, person_id, seq, state) VALUES ('k1', 's2', 2, 'expired')",
      );
    });
    const ask = (await read(captain, "g-t1")).asks[0] as View["asks"][number];
    expect(ask.of).toBe(2);
    expect(ask.askedPeople.map((p) => p.personId)).toEqual(["s1"]);
    expect(ask.skipped.map((p) => p.personId)).toEqual(["s2"]);
  });

  it("reads the same version and list after a restart mid-sequence", async () => {
    await seed();
    await addPeople();
    saved(
      await act(captain, {
        action: "add",
        personId: "s1",
        position: "W",
        expectedVersion: 0,
      }),
    );
    const before = await read();
    await evictDurableObject(workshop());
    expect(await read()).toEqual(before);
    saved(
      await act(captain, {
        action: "add",
        personId: "s2",
        position: "W",
        expectedVersion: before.version,
      }),
    );
    await evictDurableObject(workshop());
    const after = await read();
    expect(after.version).toBe(before.version + 1);
    expect(after.list.map((s) => s.personId)).toEqual(["s1", "s2"]);
  });

  it("opens the read and the actions to a Captain, an Alternate and a manager for the team only", async () => {
    const { g1 } = await seed();
    await addPeople();
    for (const who of [captain, alternate, manager])
      expect((await read(who, g1)).addable.length).toBeGreaterThan(0);
    for (const who of [player, rival]) {
      for (const game of [g1, undefined])
        expect(
          asRead(
            await workshop().gamedaySubs(who, {
              team: "t1",
              game: game ?? null,
            }),
          ).code,
        ).toBeTruthy();
      for (const body of [
        { action: "add", personId: "s1", position: "W", expectedVersion: 0 },
        {
          action: "move",
          personId: "s1",
          position: "W",
          to: 1,
          expectedVersion: 0,
        },
        { action: "remove", personId: "s1", expectedVersion: 0 },
      ])
        expect(code(await act(who, body))).toBeTruthy();
    }
    expect((await read()).list).toEqual([]);
    saved(
      await act(manager, {
        action: "add",
        personId: "s1",
        position: "W",
        expectedVersion: 0,
      }),
    );
  });
});

describe("the routes", () => {
  const mockDiscord = (roles: string[]) =>
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles, user: { username: "Me" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
  const call = async (path: string, body?: Record<string, unknown>) => {
    const session = await signedIn({ id: userId, name: "Me" });
    const join = path.includes("?") ? "&" : "?";
    return SELF.fetch(`https://sharpen.example${path}${join}guild=${guildId}`, {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: session.cookie,
        Origin: "https://sharpen.example",
        "Content-Type": "application/json",
        "X-CSRF-Token": session.csrf,
      },
      body: body && JSON.stringify(body),
    });
  };

  it("names the channel a lineup posts to, only to a Captain who can view it", async () => {
    vi.setSystemTime(Date.now() + 61_000);
    const { g1 } = await seed();
    const channel = "100000000000000555";
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec(
        "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt) VALUES (?, 'team', ?, 0, 0, 0)",
        `game:${g1}:card`,
        channel,
      );
    });
    let view = String(1n << 10n);
    const mock = (roles: string[]) =>
      outbound.mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith(`/members/${userId}`))
          return Response.json({ roles, user: { username: "Me" } });
        if (url.endsWith("/roles"))
          return Response.json([
            { id: guildId, name: "everyone", permissions: view },
          ]);
        if (url.endsWith("/channels"))
          return Response.json([{ id: channel, name: "ice-owls", type: 0 }]);
        if (url.endsWith(`/guilds/${guildId}`))
          return Response.json({ owner_id: "100000000000000099" });
        throw new Error("Unexpected network request");
      });
    const read = async () =>
      (
        await call(`/api/gameday/bench/lineup-channel?team=t1&game=${g1}`)
      ).json();
    mock([teamRole]);
    expect(await read()).toEqual({ channel: null });
    mock([teamRole, captainRole]);
    expect(await read()).toEqual({ channel: "ice-owls" });
    view = "0";
    // Reads that come together share what Discord said.
    vi.setSystemTime(Date.now() + 4_000);
    expect(await read()).toEqual({ channel: null });
  });

  it("answers a player with the refusal and a null number, and a Captain with the data", async () => {
    vi.setSystemTime(Date.now() + 61_000);
    const { g1 } = await seed();
    mockDiscord([teamRole]);
    const denied = await call(`/api/gameday/bench/duties?team=t1&game=${g1}`);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: "not-captain" });
    const noRecord = await call(
      "/api/gameday/bench/reliability?team=t1&person=p1",
    );
    expect(noRecord.status).toBe(403);
    expect(await noRecord.json()).toMatchObject({ code: "not-captain" });
    const noPhone = await call("/api/gameday/bench/phone?team=t1&person=p1");
    expect(noPhone.status).toBe(200);
    expect(await noPhone.json()).toEqual(NOBODY);
    const refused = await call("/api/gameday/bench/action", {
      requestId: uuid(),
      team: "t1",
      game: g1,
      action: "move-up",
      personId: "p3",
    });
    expect(refused.status).toBe(403);
    mockDiscord([teamRole, captainRole]);
    const ok = await call(`/api/gameday/bench/waitlist?team=t1&game=${g1}`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({
      bench: { skaters: { in: 1, max: 1 } },
    });
    const phone = await call("/api/gameday/bench/phone?team=t1&person=p1");
    expect(await phone.json()).toMatchObject({ phone: "+14035550100" });
    const moved = await call("/api/gameday/bench/action", {
      requestId: uuid(),
      team: "t1",
      game: g1,
      action: "move-up",
      personId: "p3",
    });
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({
      saved: true,
      current: { place: 1 },
    });
  });
});

describe("Add player and a Captain's phone number", () => {
  const NUMBER = "+14035550177";
  const TYPED = "(403) 555-0177";
  const people = (who: Actor, input: Record<string, unknown>) =>
    workshop().gamedayPeopleAction(who, { requestId: uuid(), ...input });
  const add = {
    team: "t1",
    action: "player-add",
    name: "Cole",
    jersey: "18",
    kind: "skater",
    position: "W",
    phone: TYPED,
  };
  /** Everything the server keeps that a number could leak into. */
  const traces = () =>
    inServer((sql) =>
      JSON.stringify([
        sql.exec("SELECT * FROM gameday_ops").toArray(),
        sql.exec("SELECT * FROM team_audit").toArray(),
        sql.exec("SELECT * FROM mutations").toArray(),
      ]),
    );
  const phoneOf = async (who: Actor, person: string) =>
    asRead(await workshop().playerPhone(who, { team: "t1", person }));

  it("adds a player with a number, a kind and a first position, and the answer never has the number", async () => {
    await seed();
    const out = saved(asOutcome(await people(captain, add)));
    // More than three digits of it: the player's random id may well hold "555".
    expect(JSON.stringify(out)).not.toMatch(/555\D?0177/);
    const { current } = out as { current: { personId: string } };
    expect(out).toMatchObject({
      current: { name: "Cole", jersey: "18", kind: "skater" },
    });
    expect(await phoneOf(captain, current.personId)).toMatchObject({
      phone: NUMBER,
    });
    const kept = await inServer((sql) => ({
      ranks: sql
        .exec<{ position: string; rank: number }>(
          "SELECT position, rank FROM position_ranks WHERE person_id = ? ORDER BY rank",
          current.personId,
        )
        .toArray()
        .map((r) => `${r.position}${r.rank}`),
      onTeam: sql
        .exec(
          "SELECT 1 FROM team_players WHERE team_id = 't1' AND person_id = ?",
          current.personId,
        )
        .toArray().length,
    }));
    expect(kept).toEqual({ ranks: ["W1", "C2", "D3"], onTeam: 1 });
  });

  it("a Goalie needs no position; a Skater does", async () => {
    await seed();
    saved(
      asOutcome(
        await people(captain, {
          ...add,
          kind: "goalie",
          position: undefined,
          phone: "",
        }),
      ),
    );
    const out = asOutcome(
      await people(captain, {
        ...add,
        name: "Dee",
        jersey: "19",
        position: "",
      }),
    );
    expect(out).toMatchObject({ code: "bad-input", field: "position" });
  });

  it("refuses bad input on the field it belongs to and adds nobody", async () => {
    await seed();
    const before = await inServer(
      (sql) =>
        sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM people").one().n,
    );
    for (const [over, field] of [
      [{ name: "  " }, "name"],
      [{ jersey: "100" }, "jersey"],
      [{ kind: "winger" }, "kind"],
      [{ position: "G" }, "position"],
      [{ phone: "12345" }, "phone"],
    ] as const)
      expect(
        asOutcome(await people(captain, { ...add, ...over })),
      ).toMatchObject({ code: "bad-input", field });
    // A number someone has, and a name the team has, until the Captain says add anyway.
    saved(asOutcome(await people(captain, add)));
    expect(
      asOutcome(await people(captain, { ...add, name: "Other" })),
    ).toMatchObject({ field: "jersey" });
    expect(
      asOutcome(await people(captain, { ...add, jersey: "20" })),
    ).toMatchObject({ field: "force" });
    saved(
      asOutcome(await people(captain, { ...add, jersey: "20", confirm: true })),
    );
    const after = await inServer(
      (sql) =>
        sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM people").one().n,
    );
    expect(after - before).toBe(2);
  });

  it("opens only for a Captain, an Alternate and a manager acting for the team", async () => {
    await seed();
    for (const who of [player, rival]) {
      expect(code(asOutcome(await people(who, add)))).toBe("not-captain");
      expect(
        code(
          asOutcome(
            await people(who, {
              team: "t1",
              action: "phone-set",
              personId: "p1",
              phone: TYPED,
            }),
          ),
        ),
      ).toBe("not-captain");
    }
    const stranger = actor("100000000000000777", "Nobody", []);
    expect(code(asOutcome(await people(stranger, add)))).toBe("not-captain");
    saved(asOutcome(await people(alternate, add)));
    saved(
      asOutcome(
        await people(manager, { ...add, name: "Rae", jersey: "21", phone: "" }),
      ),
    );
    const count = await inServer(
      (sql) =>
        sql
          .exec("SELECT COUNT(*) AS n FROM people WHERE origin = 'manual'")
          .one().n,
    );
    expect(count).toBe(2);
  });

  it("shows the number only to the team's Captains, Alternates and acting manager", async () => {
    await seed();
    for (const who of [captain, alternate, manager])
      expect(await phoneOf(who, "p1")).toMatchObject({ phone: "+14035550100" });
    for (const who of [player, rival])
      expect(await phoneOf(who, "p1")).toEqual(NOBODY);
    // A request with no session never reaches the Workshop: the route answers 401.
    const response = await SELF.fetch(
      `https://sharpen.example/api/gameday/bench/phone?team=t1&person=p1&guild=${guildId}`,
    );
    expect(response.status).toBe(401);
    expect(await response.text()).not.toMatch(/555\D?0100/);
  });

  it("a Captain sets, changes and clears a number; someone else's change is audited without it", async () => {
    await seed();
    const set = (phone: string | null, who = captain) =>
      people(who, { team: "t1", action: "phone-set", personId: "p2", phone });
    saved(asOutcome(await set(TYPED)));
    expect(await phoneOf(captain, "p2")).toMatchObject({ phone: NUMBER });
    saved(asOutcome(await set("403-555-0188", alternate)));
    saved(asOutcome(await set(null, manager)));
    expect(await phoneOf(captain, "p2")).toMatchObject({ phone: null });
    const audit = await inServer((sql) =>
      sql
        .exec<{ after: string }>(
          "SELECT after FROM team_audit WHERE subject = 'phone' AND person_id = 'p2' ORDER BY rowid",
        )
        .toArray()
        .map((r) => r.after),
    );
    expect(audit).toEqual(["set", "changed", "cleared"]);
    const kept = await traces();
    for (const digits of ["5550177", "5550188", "555-0188", "555-0177"])
      expect(kept).not.toContain(digits);
    expect(asOutcome(await set("not a number"))).toMatchObject({
      code: "bad-input",
      field: "phone",
    });
  });

  it("refuses a Captain, an Alternate and a manager once the player refused, and says who saved a number", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000260', 'p2', '[]')",
      );
      setPhone(sql, "p2", "p2", "", 1, {
        roles: { captainRoleId: "c", alternateRoleId: "a" },
      });
    });
    for (const who of [captain, alternate, manager])
      expect(
        asOutcome(
          await people(who, {
            team: "t1",
            action: "phone-set",
            personId: "p2",
            phone: TYPED,
          }),
        ),
      ).toMatchObject({
        error: PHONE_REFUSED,
        code: "bad-input",
        field: "phone",
      });
    await inServer((sql) =>
      setPhone(sql, "p2", "p2", TYPED, 2, {
        roles: { captainRoleId: "c", alternateRoleId: "a" },
      }),
    );
    saved(
      asOutcome(
        await people(alternate, {
          team: "t1",
          action: "phone-set",
          personId: "p2",
          phone: "403-555-0188",
        }),
      ),
    );
    const source = await inServer((sql) =>
      sql
        .exec<{ set_role: string }>(
          "SELECT set_role FROM person_phone_meta WHERE person_id = 'p2'",
        )
        .one(),
    );
    expect(source.set_role).toBe("alternate");
    const told = await inServer((sql) =>
      sql
        .exec<{ message: string }>(
          "SELECT message FROM notices WHERE id LIKE 'phone-set:%'",
        )
        .toArray(),
    );
    expect(told).toHaveLength(1);
    expect(told[0]?.message).toContain("Alt saved your phone number");
  });

  it("queues no DM for a new player added with a number, who has no account", async () => {
    await seed();
    saved(asOutcome(await people(captain, add)));
    const told = await inServer((sql) =>
      sql.exec("SELECT id FROM notices WHERE id LIKE 'phone-set:%'").toArray(),
    );
    expect(told).toEqual([]);
  });

  it("caps the players a team adds by hand", async () => {
    await seed();
    await inServer((sql) => {
      for (let n = 0; n < 60; n++) {
        sql.exec(
          "INSERT INTO people (id, name, number, origin) VALUES (?, ?, '', 'manual')",
          `m${n}`,
          `Hand ${n}`,
        );
        sql.exec(
          "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', ?, 'x', 0)",
          `m${n}`,
        );
      }
    });
    expect(asOutcome(await people(captain, add))).toMatchObject({
      error: "This team has the most players it can add by hand.",
      code: "bad-input",
    });
    expect(await traces()).not.toContain("5550177");
  });

  it("a Captain of one team cannot read or set the number of a team they only play on", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number) VALUES ('two', 'Two', '')",
      );
      sql.exec(
        "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000250', 'two', ?)",
        JSON.stringify([teamRole, otherRole, captainRole]),
      );
      sql.exec(
        "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t1', 'two', 'player', 'test', 0), ('t2', 'two', 'captain', 'test', 0)",
      );
    });
    const two = actor("100000000000000250", "Two", [
      teamRole,
      otherRole,
      captainRole,
    ]);
    expect(await phoneOf(two, "p1")).toEqual({
      phone: null,
      discordId: null,
      discordName: null,
    });
    expect(
      code(
        asOutcome(
          await people(two, {
            team: "t1",
            action: "phone-set",
            personId: "p1",
            phone: TYPED,
          }),
        ),
      ),
    ).toBe("not-captain");
    expect(await traces()).not.toContain("5550177");
  });

  it("a replay of a request id by another actor runs under that actor's own access", async () => {
    await seed();
    const requestId = uuid();
    const body = {
      team: "t1",
      action: "phone-set",
      personId: "p1",
      phone: TYPED,
    };
    const send = (who: Actor) =>
      workshop().gamedayPeopleAction(who, { requestId, ...body });
    saved(asOutcome(await send(captain)));
    expect(code(asOutcome(await send(rival)))).toBe("not-captain");
    expect(code(asOutcome(await send(player)))).toBe("not-captain");
  });

  it("the audit row names who changed the number", async () => {
    await seed();
    saved(
      asOutcome(
        await people(captain, {
          team: "t1",
          action: "phone-set",
          personId: "p2",
          phone: TYPED,
        }),
      ),
    );
    const row = await inServer((sql) =>
      sql
        .exec<{ actor_id: string }>(
          "SELECT actor_id FROM team_audit WHERE subject = 'phone' AND person_id = 'p2'",
        )
        .one(),
    );
    expect(row.actor_id).toBe("cap");
  });

  it("will not set the number of a person who is not on the team", async () => {
    await seed();
    for (const person of ["sx", "nobody"])
      expect(
        asOutcome(
          await people(captain, {
            team: "t1",
            action: "phone-set",
            personId: person,
            phone: TYPED,
          }),
        ),
      ).toMatchObject({ code: "unknown-game" });
    expect(await traces()).not.toContain("5550177");
  });

  it("keeps the number out of the ledger, the audit, the players read and the lineup snapshot", async () => {
    const { g1 } = await seed();
    saved(asOutcome(await people(captain, add)));
    saved(
      asOutcome(
        await people(captain, {
          team: "t1",
          action: "phone-set",
          personId: "p3",
          phone: TYPED,
        }),
      ),
    );
    const kept = await traces();
    expect(kept).not.toContain("5550177");
    expect(kept).not.toContain(NUMBER);
    const reads = JSON.stringify([
      await workshop().gamedayPlayers(captain, "t1"),
      await workshop().gamedayGame(captain, g1, null),
    ]);
    expect(reads).not.toContain("5550177");
  });

  it("applies a request delivered twice once, also after a restart, and refuses a changed body", async () => {
    await seed();
    const input = { requestId: uuid(), ...add };
    const first = saved(
      asOutcome(await workshop().gamedayPeopleAction(captain, input)),
    );
    expect(
      saved(asOutcome(await workshop().gamedayPeopleAction(captain, input))),
    ).toEqual(first);
    await evictDurableObject(workshop());
    expect(
      saved(asOutcome(await workshop().gamedayPeopleAction(captain, input))),
    ).toEqual(first);
    expect(
      await inServer(
        (sql) =>
          sql.exec("SELECT COUNT(*) AS n FROM people WHERE name = 'Cole'").one()
            .n,
      ),
    ).toBe(1);
    // The same request id with another number is not the same request.
    expect(
      code(
        asOutcome(
          await workshop().gamedayPeopleAction(captain, {
            ...input,
            phone: "403-555-0199",
          }),
        ),
      ),
    ).toBe("bad-input");
    expect(await traces()).not.toContain("5550199");
  });

  it("is refused while the server is paused", async () => {
    await seed();
    await inServer((_, storage) => storage.kv.put("suspended", true));
    expect(asOutcome(await people(captain, add))).toHaveProperty("error");
    await inServer((_, storage) => storage.kv.delete("suspended"));
  });
});

describe("Sync now", () => {
  const sync = (who: Actor, team = "t1", requestId = uuid()) =>
    workshop().gamedayLeagueAction(who, {
      requestId,
      team,
      action: "sync-now",
    });

  it("refuses a player and another team's Captain", async () => {
    await seed();
    expect(code(asOutcome(await sync(player)))).toBe("not-captain");
    expect(code(asOutcome(await sync(rival)))).toBe("not-captain");
  });

  it("answers a Captain of a team with no league link with the server's sentence", async () => {
    await seed();
    const out = asOutcome(await sync(captain));
    expect(out).toMatchObject({ error: LEAGUE_NOT_FOLLOWING });
  });

  it("lets a manager press it for the team", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('t1', 'khl', 'm', 0) ON CONFLICT(team_id) DO UPDATE SET source = excluded.source",
      );
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', '9941', '2132', '1', 'm', 1)",
      );
    });
    const out = asOutcome(await sync(manager));
    expect(out).not.toMatchObject({ error: LEAGUE_NOT_FOLLOWING });
    expect(code(out)).not.toBe("not-captain");
  });
});

describe("Remove from team", () => {
  const people = (who: Actor, input: Record<string, unknown>) =>
    workshop().gamedayPeopleAction(who, {
      requestId: uuid(),
      team: "t1",
      action: "player-remove",
      ...input,
    });
  const handAdded = async () => {
    await seed();
    const out = saved(
      asOutcome(
        await workshop().gamedayPeopleAction(captain, {
          requestId: uuid(),
          team: "t1",
          action: "player-add",
          name: "Cole",
          jersey: "18",
          kind: "skater",
          position: "W",
        }),
      ),
    ) as { current: { personId: string } };
    return out.current.personId;
  };
  const count = (query: string, ...bindings: SqlStorageValue[]) =>
    inServer((sql) => sql.exec<{ n: number }>(query, ...bindings).one().n);

  it("takes a hand-added player off the team and clears their duties and opt-ins in coming games only", async () => {
    const personId = await handAdded();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO duty_optins (team_id, person_id, duty, at) VALUES ('t1', ?, 'beer', 0)",
        personId,
      );
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES ('g-t1', 'beer', ?, 'x', 0)",
        personId,
      );
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES ('g-past', 't1', ?, ?, 'America/Los_Angeles', '2029-12-30', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        NOW - 86400,
        NOW - 82800,
      );
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES ('g-past', 'pucks', ?, 'x', 0)",
        personId,
      );
    });
    saved(asOutcome(await people(captain, { personId })));
    expect(
      await count(
        "SELECT COUNT(*) n FROM team_players WHERE team_id = 't1' AND person_id = ?",
        personId,
      ),
    ).toBe(0);
    expect(
      await count(
        "SELECT COUNT(*) n FROM duty_optins WHERE person_id = ?",
        personId,
      ),
    ).toBe(0);
    expect(
      await count(
        "SELECT COUNT(*) n FROM game_duties WHERE game_id = 'g-t1' AND person_id = ?",
        personId,
      ),
    ).toBe(0);
    expect(
      await count(
        "SELECT COUNT(*) n FROM game_duties WHERE game_id = 'g-past' AND person_id = ?",
        personId,
      ),
    ).toBe(1);
  });

  it("lets a manager remove them, and refuses a player and another team's Captain", async () => {
    const personId = await handAdded();
    expect(code(asOutcome(await people(player, { personId })))).toBe(
      "not-captain",
    );
    expect(code(asOutcome(await people(rival, { personId })))).toBe(
      "not-captain",
    );
    saved(asOutcome(await people(manager, { personId })));
  });

  it("refuses a league player with no account, and keeps them on the team", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO people (id, name, number, origin) VALUES ('lg', 'Lee', '', 'league')",
      );
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'lg', 'x', 0)",
      );
    });
    expect(asOutcome(await people(captain, { personId: "lg" }))).toMatchObject({
      error: REMOVE_LEAGUE_REFUSAL,
    });
    expect(
      await count("SELECT COUNT(*) n FROM team_players WHERE person_id = 'lg'"),
    ).toBe(1);
  });

  it("answers a player with an account with the account refusal", async () => {
    await seed();
    await inServer((sql) =>
      sql.exec(
        "INSERT OR IGNORE INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'p1', 'x', 0)",
      ),
    );
    const out = asOutcome(await people(captain, { personId: "p1" }));
    expect(out).toMatchObject({ error: REMOVE_ACCOUNT_REFUSAL });
  });
});
