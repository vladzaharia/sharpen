import { runInDurableObject, SELF } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { guildId, teamsOff, userId, workshop } from "./helpers";
import { signedIn, type TestSession } from "./session";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const otherRole = "100000000000000032";
const captainRole = "100000000000000041";
const alternateRole = "100000000000000042";
const managerRole = "100000000000000043";
const operatorRole = "100000000000000044";
const adminRole = "100000000000000045";
const actor = (id: string, name: string, roles: string[]): Actor => ({
  id,
  name,
  roles,
  permissions: "0",
});
const captain = actor("100000000000000201", "Cap", [teamRole, captainRole]);
const alternate = actor("100000000000000202", "Alt", [teamRole, alternateRole]);
const player = actor(userId, "Skater", [teamRole]);
const rival = actor("100000000000000204", "Rival", [otherRole, captainRole]);
const manager = actor("100000000000000205", "Boss", [managerRole]);
const PEOPLE: [Actor, string, string][] = [
  [captain, "cap", "9"],
  [alternate, "alt", "17"],
  [player, "me", "12"],
  [rival, "riv", "4"],
  [manager, "mgr", ""],
];
const HOUR = 3600;
const at = (iso: string) => Date.parse(iso) / 1000;

const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    run(state.storage.sql, state.storage),
  );

async function seed() {
  await workshop().bootstrap(guildId);
  await inServer((sql, storage) => {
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
    for (const [who, person, number] of PEOPLE) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number) VALUES (?, ?, ?)",
        person,
        who.name,
        number,
      );
      sql.exec(
        "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
    }
    // A player with no Discord account, added to the roster by hand.
    sql.exec(
      "INSERT OR IGNORE INTO people (id, name, number, origin) VALUES ('sub', 'Sub', '31', 'manual')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'sub', 'test', 0)",
    );
    // Two listed subs: one not on the team, and the player above, who has joined it.
    sql.exec(
      "INSERT OR IGNORE INTO people (id, name, number) VALUES ('listed', 'Listed', '8')",
    );
    for (const [seq, person] of [
      [1, "listed"],
      [2, "sub"],
    ] as const)
      sql.exec(
        "INSERT OR IGNORE INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES ('t1', ?, 'W', ?, 'test', 0)",
        person,
        seq,
      );
    storage.kv.put("guild-id", guildId);
    const stored = storage.kv.get<object>("settings") ?? {};
    storage.kv.put("settings", {
      ...stored,
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
      operatorRoleId: operatorRole,
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
    storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
}

let games = 0;
const game = (startsAt: number, teamId = "t1", extra: object = {}) =>
  inServer((sql) => {
    const id = `g${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      teamId,
      startsAt,
      startsAt + HOUR,
    );
    for (const [column, value] of Object.entries(extra))
      sql.exec(
        `UPDATE games SET ${column} = ? WHERE id = ?`,
        value as SqlStorageValue,
        id,
      );
    return id;
  });
const answer = (gameId: string, personId: string, status: string) =>
  inServer((sql) =>
    sql.exec(
      "INSERT INTO availability (game_id, person_id, status, set_by, set_at, first_set_at, source) VALUES (?, ?, ?, ?, 0, 0, 'web')",
      gameId,
      personId,
      status,
      personId,
    ),
  );
const snapshot = async (who: Actor, id: string) => {
  const read = await workshop().gamedayGame(who, id, null);
  if (!read.game || "unchanged" in read.game) throw new Error("no snapshot");
  return read.game;
};
const home = async (who: Actor, team = "t1") => {
  const read = await workshop().gamedayHome(who, team);
  if (!read.view) throw new Error(read.error ?? "no view");
  return read.view;
};

it("shows the same team marks across club games without granting the opponent’s roster", async () => {
  await seed();
  const now = at("2030-01-01T20:00:00Z");
  vi.setSystemTime(now * 1000);
  await inServer((sql) => {
    sql.exec("UPDATE teams SET label_color = '#C3E8DE' WHERE id = 't1'");
    sql.exec(
      "UPDATE teams SET label_color = '#112233', logo_emoji_id = '123456789012345678' WHERE id = 't2'",
    );
  });
  const opponent = {
    opponent_team_id: "t2",
    opponent: "Red Team",
    home: 0,
    locker_room: "3",
    jersey: "light",
  };
  const id = await game(now + HOUR, "t1", opponent);
  const tomorrow = await game(now + 25 * HOUR, "t1", opponent);
  const practice = await game(now + 49 * HOUR, "t1", {
    kind: "practice",
    opponent: "",
  });
  const mark = {
    opponentLogo: "/team-logos/123456789012345678.png",
    opponentColor: "#112233",
  };
  const own = { id: "t1", logo: null, color: "#C3E8DE" };
  const rally = await home(captain);
  expect(rally.teams).toMatchObject([own]);
  expect(rally.team).toMatchObject(own);
  expect(rally.today).toMatchObject({ id, team: own, home: false, ...mark });
  expect(await snapshot(captain, id)).toMatchObject({ team: own, ...mark });
  expect(rally.upcoming).toMatchObject([
    { id: tomorrow, ...mark, home: false, lockerRoom: "3", jersey: "light" },
    { id: practice, home: null, opponentLogo: null, opponentColor: null },
  ]);
  expect(await workshop().player(player, "game", { id })).toMatchObject({
    game: {
      teamColor: own.color,
      home: false,
      teamLogo: null,
      opponentColor: mark.opponentColor,
      opponentTeamLogo: mark.opponentLogo,
    },
  });
  expect(await workshop().player(player, "me")).toMatchObject({ teams: [own] });
  // Front Office's list of games carries the same logo.
  expect((await workshop().teamGamesView(manager, {})).games).toContainEqual(
    expect.objectContaining({ id, opponentLogo: mark.opponentLogo }),
  );
  expect((await workshop().teamOverview(manager)).teams).toMatchObject([
    own,
    { id: "t2", logo: mark.opponentLogo, color: mark.opponentColor },
  ]);
  expect((await workshop().teamOverview(captain)).teams).toMatchObject([own]);
  const office = await workshop().teamOverviewGames(manager);
  expect(office.teams[0]).toMatchObject(own);
  expect(office.games[0]).toMatchObject({
    id,
    home: false,
    endsAt: now + 2 * HOUR,
    ...mark,
  });
  expect(await workshop().teamGame(manager, id)).toMatchObject({
    colours: { team: own.color, opponent: mark.opponentColor },
    opponentTeam: { logo_emoji_id: "123456789012345678" },
  });
  expect((await workshop().gamedayHome(captain, "t2")).view).toBeFalsy();
});

describe("home: today is the date in the server's time zone", () => {
  // [name, now, date, game a starts, game b starts, which is today, where the other one is listed]
  const cases: [string, string, string, string, string, "a" | "b", string][] = [
    // Local midnight on 2030-01-02 in Los Angeles is 08:00 UTC.
    [
      "the last minute of a day",
      "2030-01-02T07:59:00Z",
      "2030-01-01",
      "2030-01-02T07:59:30Z",
      "2030-01-02T08:00:00Z",
      "a",
      "upcoming",
    ],
    [
      "local midnight",
      "2030-01-02T08:00:00Z",
      "2030-01-02",
      "2030-01-02T07:59:30Z",
      "2030-01-02T08:00:00Z",
      "b",
      "played",
    ],
    // 2027-03-14 has 23 hours: it ends at 07:00 UTC.
    [
      "the short day at spring forward",
      "2027-03-14T12:00:00Z",
      "2027-03-14",
      "2027-03-15T06:59:30Z",
      "2027-03-15T07:00:00Z",
      "a",
      "upcoming",
    ],
    // 2027-11-07 has 25 hours: it ends at 08:00 UTC.
    [
      "the long day at fall back",
      "2027-11-07T12:00:00Z",
      "2027-11-07",
      "2027-11-08T07:59:30Z",
      "2027-11-08T08:00:00Z",
      "a",
      "upcoming",
    ],
  ];
  it.each(cases)("%s", async (_, now, date, a, b, today, other) => {
    await seed();
    const ids = { a: await game(at(a)), b: await game(at(b)) };
    vi.setSystemTime(at(now) * 1000);
    const view = await home(captain);
    expect(view.date).toBe(date);
    expect(view.today?.id).toBe(ids[today]);
    expect(view.today?.date).toBe(date);
    const rest = ids[today === "a" ? "b" : "a"];
    expect(view[other as "upcoming" | "played"].map((g) => g.id)).toEqual([
      rest,
    ]);
  });
});

describe("home: a game across midnight", () => {
  it("stays today's until it is over and wrapped up, and only then is played", async () => {
    await seed();
    // 23:30 to 00:45 in Los Angeles: it starts on 2030-01-01 and ends on 2030-01-02.
    const id = await game(at("2030-01-02T07:30:00Z"), "t1", {
      ends_at: at("2030-01-02T08:45:00Z"),
    });
    const read = async (now: string) => {
      vi.setSystemTime(at(now) * 1000);
      const view = await home(captain);
      return [view.date, view.today?.id, view.played.map((g) => g.id)];
    };
    // In progress, after midnight, and wrap-up still open: the current game of /today too.
    expect(await read("2030-01-02T07:45:00Z")).toEqual(["2030-01-01", id, []]);
    expect(await read("2030-01-02T08:15:00Z")).toEqual(["2030-01-02", id, []]);
    expect(await read("2030-01-02T09:00:00Z")).toEqual(["2030-01-02", id, []]);
    const today = await workshop().gamedayToday(captain);
    expect(today.view?.games.map((g) => g.id)).toEqual([id]);
    // Wrapped up, it ended today: still today's.
    await inServer((sql) => {
      sql.exec("UPDATE games SET roll_call_confirmed_at = 1 WHERE id = ?", id);
      sql.exec(
        "INSERT INTO game_awards (game_id, award, person_id, set_by, set_at) VALUES (?, 'mvp', 'me', 'cap', 1)",
        id,
      );
    });
    expect(await read("2030-01-02T09:00:00Z")).toEqual(["2030-01-02", id, []]);
    // The next day it is played.
    expect(await read("2030-01-03T09:00:00Z")).toEqual([
      "2030-01-03",
      undefined,
      [id],
    ]);
  });
});

describe("home: standing", () => {
  it("counts answers, no replies, the lineup, the goalie and who a nudge reaches", async () => {
    await seed();
    vi.setSystemTime(at("2030-01-01T20:00:00Z") * 1000);
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES ('me', '', 'goalie', 'self', 'me', 0)",
      ),
    );
    const answered = await game(at("2030-01-03T18:00:00Z"));
    const silent = await game(at("2030-01-04T18:00:00Z"));
    // Within 18 hours, so its lineup can be built; after local midnight, so it is not today.
    const lined = await game(at("2030-01-02T08:30:00Z"));
    const called = await game(at("2030-01-06T18:00:00Z"), "t1", {
      status: "cancelled",
    });
    await answer(answered, "me", "in");
    await answer(answered, "cap", "out");
    await answer(lined, "me", "in");
    await answer(lined, "cap", "in");
    await answer(lined, "alt", "in");
    const op = (body: Record<string, unknown>) =>
      workshop().submitGameday(captain, {
        opId: crypto.randomUUID(),
        gameId: lined,
        ...body,
      }) as Promise<{ result: { current: { revision: number } } }>;
    const built = await op({
      action: "roster-rebuild",
      expectedRevision: null,
    });
    await op({
      action: "roster-publish",
      expectedRevision: built.result.current.revision,
    });

    const view = await home(alternate);
    const standing = Object.fromEntries(
      view.upcoming.map((g) => [g.id, g.standing]),
    );
    // Four on the team: Cap, Alt and Skater have accounts, Sub does not.
    expect(standing[answered]).toMatchObject({
      in: 1,
      skaters: 0,
      skatersOf: 3,
      goalie: expect.any(String),
      noReply: 2,
      lineup: null,
      hasGoalie: true,
    });
    expect(standing[silent]).toMatchObject({
      in: 0,
      skaters: 0,
      skatersOf: 3,
      goalie: null,
      noReply: 4,
      lineup: null,
      hasGoalie: false,
    });
    expect(standing[lined]).toMatchObject({
      in: 3,
      skaters: 2,
      noReply: 1,
      lineup: "published",
      hasGoalie: true,
    });
    expect(standing[answered]?.goalie).toBe(standing[lined]?.goalie);
    // A Maybe is neither a skater who is in nor one without a reply.
    await answer(silent, "cap", "maybe");
    expect(
      (await home(alternate)).upcoming.find((g) => g.id === silent)?.standing,
    ).toMatchObject({ in: 0, skaters: 0, skatersOf: 3, noReply: 3 });
    expect(view.calledOff.map((g) => g.id)).toEqual([called]);
    expect(view.upcoming.map((g) => g.id)).toEqual([lined, answered, silent]);
    expect(view.players).toBe(4);
    // A listed sub who joined the team is not counted as a sub.
    expect(view.subs).toBe(1);
    // The people a nudge reaches are the ones the game's own snapshot says it would.
    for (const id of [answered, silent, lined]) {
      const game = await snapshot(alternate, id);
      expect(standing[id]?.nudge.people.map((p) => p.id).sort()).toEqual(
        [...(game.nudgeable ?? [])].sort(),
      );
      expect(standing[id]?.nudge.count).toBe(game.nudgeable.length);
    }
    expect(standing[silent]?.nudge.count).toBeGreaterThan(0);
    // The goalie who stands in the lineup is named before the answer too.
    await inServer((sql) =>
      sql.exec(
        "DELETE FROM availability WHERE game_id = ? AND person_id = 'me'",
        lined,
      ),
    );
    expect(
      (await home(alternate)).upcoming.find((g) => g.id === lined)?.standing,
    ).toMatchObject({
      goalie: standing[lined]?.goalie,
      goalieSilent: true,
    });
  });

  it("lists the last games played with their result and what wrap-up is left", async () => {
    await seed();
    vi.setSystemTime(at("2030-02-10T12:00:00Z") * 1000);
    const won = await game(at("2030-02-05T18:00:00Z"), "t1", {
      status: "final",
      goals_for: 4,
      goals_against: 2,
      decided_in: "REG",
      result: "W",
      result_source: "league",
    });
    const open = await game(at("2030-02-07T18:00:00Z"));
    const view = await home(captain);
    expect(view.played.map((g) => g.id)).toEqual([open, won]);
    expect(view.played[1]).toMatchObject({
      result: {
        goalsFor: 4,
        goalsAgainst: 2,
        decidedIn: "REG",
        result: "W",
        source: "league",
      },
      wrapUp: true,
    });
    expect(view.played[0]?.result).toBeNull();
  });
});

describe("home: facts for the page", () => {
  it("reads letters, last games, nudge times, this week and open duties, for Captains only", async () => {
    await seed();
    vi.setSystemTime(at("2030-01-09T20:00:00Z") * 1000);
    // Ten games with attendance, one without and one called off: the last eight that count are read.
    const past: string[] = [];
    for (let day = 10; day >= 1; day--)
      past.push(
        await game(at("2030-01-08T20:00:00Z") - day * 86400, "t1", {
          roll_call_confirmed_at: 1,
        }),
      );
    await game(at("2030-01-08T18:00:00Z"));
    await game(at("2030-01-08T19:00:00Z"), "t1", { status: "cancelled" });
    const next = await game(at("2030-01-10T18:00:00Z"));
    await game(at("2030-01-13T18:00:00Z"));
    await game(at("2030-01-15T18:00:00Z"));
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES (?, 'me', 'late', 'roll-call', 'cap', 1)",
        past.at(-1),
      );
      sql.exec(
        "INSERT INTO nudges (game_id, person_id, at, by) VALUES (?, 'me', 1000, 'cap')",
        next,
      );
      sql.exec("INSERT INTO team_duty_own (team_id) VALUES ('t1')");
      sql.exec(
        "INSERT INTO team_duties (team_id, duty) VALUES ('t1', 'water'), ('t1', 'pucks')",
      );
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES (?, 'water', 'me', 'cap', 1)",
        next,
      );
    });

    const view = await home(captain);
    // Monday the 7th to Sunday the 13th.
    expect(view.weekGames).toBe(4);
    expect(view.upcoming[0]?.standing).toMatchObject({
      duties: 2,
      openDuties: 1,
    });
    const read = await snapshot(captain, next);
    expect(read.recentGames).toHaveLength(8);
    expect(read.recentGames).toEqual(
      [...read.recentGames].sort((a, b) => a - b),
    );
    const person = (id: string) => read.people.find((p) => p.id === id);
    expect(person("me")).toMatchObject({
      mark: null,
      nudgedAt: 1000,
      played: [false, false, false, false, false, false, false, true],
    });
    expect(person("cap")).toMatchObject({ mark: "captain", nudgedAt: null });
    expect(person("alt")?.mark).toBe("alternate");

    for (const read of [
      await workshop().gamedayHome(player, "t1"),
      await workshop().gamedayGame(player, next, null),
    ]) {
      expect(read).toMatchObject({ code: "not-captain" });
      expect(JSON.stringify(read)).not.toMatch(/nudgedAt|recentGames/);
    }
  });
});

describe("home: record", () => {
  it("counts the season's decided games, and is null before the first", async () => {
    await seed();
    vi.setSystemTime(at("2030-01-09T20:00:00Z") * 1000);
    expect((await home(captain)).record).toBeNull();
    let day = 1;
    for (const result of ["W", "W", "L", "OTL", "T", null])
      await game(at("2030-01-08T20:00:00Z") - day++ * 86400, "t1", { result });
    await game(at("2030-01-01T18:00:00Z"), "t1", {
      result: "W",
      kind: "scrimmage",
    });
    expect((await home(captain)).record).toBe("2–1–1–1");
  });
});

describe("Rally Calendar", () => {
  it("lists the whole selected range, never other teams, archived rows or private notes", async () => {
    await seed();
    const now = at("2030-01-12T20:00:00Z");
    vi.setSystemTime(now * 1000);
    const ids = [];
    for (let i = -8; i <= 16; i++) {
      const id = await game(now + i * 86400, "t1", {
        note: "private game note",
        ...(i === -8 && {
          status: "final",
          goals_for: 3,
          goals_against: 2,
          decided_in: "OT",
          result_source: "ca",
          result: "W",
        }),
        ...(i === 12 && { kind: "practice", rink: "North", opponent: "" }),
        ...(i === 14 && { status: "cancelled" }),
        ...(i === 15 && { status: "postponed", source: "league" }),
      });
      ids.push(id);
    }
    await game(now, "t2");
    await game(now, "t1", { archived_at: 1 });
    await game(at("2030-02-01T08:00:00Z"));
    await answer(ids[9] as string, "alt", "in");
    const input = { team: "t1", from: "2030-01-01", to: "2030-01-31" };
    const { view } = await workshop().gamedayCalendar(alternate, input);
    expect(view?.games.map((item) => item.id)).toEqual(ids);
    expect(view?.games[0]).toMatchObject({
      result: {
        goalsFor: 3,
        goalsAgainst: 2,
        decidedIn: "OT",
        unofficial: true,
      },
      wrapUp: true,
    });
    expect(view?.games[9]?.standing).toMatchObject({ in: 1 });
    expect(view?.games[20]).toMatchObject({
      kind: "practice",
      rink: "North",
      opponentLogo: null,
    });
    expect(view?.games[22]).toMatchObject({
      status: "cancelled",
      restorable: true,
      standing: null,
    });
    expect(view?.games[23]).toMatchObject({
      status: "postponed",
      restorable: false,
    });
    expect(JSON.stringify(view)).not.toMatch(
      /private game note|discordId|personId|answers|nudgeable|people|phone/,
    );
    expect(
      (await workshop().gamedayCalendar(manager, { ...input, team: "t2" })).view
        ?.games,
    ).toHaveLength(1);
    const foreign = await workshop().gamedayCalendar(rival, input);
    expect(foreign).toEqual(await workshop().gamedayCalendar(player, input));
    expect(foreign.code).toBe("not-captain");
    await inServer((sql) =>
      sql.exec("DELETE FROM team_roles WHERE team_id = 't1'"),
    );
    expect(await workshop().gamedayCalendar(alternate, input)).toEqual(foreign);
  });

  it.each([
    ["2027-03-14", "2027-03-14T08:00:00Z", "2027-03-15T07:00:00Z"],
    ["2027-11-07", "2027-11-07T07:00:00Z", "2027-11-08T08:00:00Z"],
  ])(
    "includes an ongoing overnight game in %s and respects both local midnights",
    async (day, first, after) => {
      await seed();
      const start = at(first);
      vi.setSystemTime((start + 30) * 1000);
      const overnight = await game(start - HOUR / 2);
      await game(start - HOUR / 2, "t1", { status: "cancelled" });
      await game(start - HOUR);
      const last = await game(at(after) - 1);
      await game(at(after));
      const read = async () =>
        (
          await workshop().gamedayCalendar(captain, {
            team: "t1",
            from: day,
            to: day,
          })
        ).view?.games.map(({ id }) => id);
      expect(await read()).toEqual([overnight, last]);
      vi.setSystemTime((start + HOUR / 2) * 1000);
      expect(await read()).toEqual([last]);
    },
  );
});

describe("home: attention", () => {
  it("lists the open alerts of the team with the ids the game's own alerts carry", async () => {
    await seed();
    vi.setSystemTime(at("2030-03-01T12:00:00Z") * 1000);
    const g = await game(at("2030-03-03T18:00:00Z"));
    const other = await game(at("2030-03-03T18:00:00Z"), "t2");
    await inServer((sql) => {
      const alert = (
        id: string,
        team: string,
        gameId: string,
        kind: string,
        resolved: number | null,
        created: number,
      ) =>
        sql.exec(
          "INSERT INTO ca_alerts (id, team_id, game_id, kind, detail, mention, resolved_at, created_at) VALUES (?, ?, ?, ?, '{}', 0, ?, ?)",
          id,
          team,
          gameId,
          kind,
          resolved,
          created,
        );
      alert("a1", "t1", g, "cant-post", null, 1);
      alert("a2", "t1", g, "sheet-differs", null, 2);
      alert("a3", "t1", g, "below-min", 5, 3);
      alert("a4", "t2", other, "cant-post", null, 4);
    });
    const view = await home(captain);
    expect(view.attention.map((a) => [a.id, a.kind, a.gameId])).toEqual([
      ["a1", "cant-post", g],
      ["a2", "sheet-differs", g],
    ]);
    const own = await snapshot(captain, g);
    expect(own.alerts.map((a) => a.id)).toEqual(["a1", "a2"]);
  });
});

describe("players", () => {
  it("groups by position with rank, jersey, contact and suspension, and no phone or reason", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES ('cap', '', 'goalie', 'self', 'cap', 0)",
      );
      for (const [position, rank] of [
        ["C", 1],
        ["W", 2],
      ] as const)
        sql.exec(
          "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES ('me', ?, ?, 'self', 'me', 0)",
          position,
          rank,
        );
      sql.exec(
        "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, note, entered_by, created_at) VALUES ('s1', 'me', 't1', 'entered', 'active', '2030-01-01', 2, 'private reason', 'cap', 0)",
      );
      sql.exec(
        "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at) VALUES ('s2', 'alt', 't1', 'entered', 'lifted', '2030-01-01', 2, 'cap', 0)",
      );
    });
    // Alt blocked the bot's messages: an account, but no way to reach them.
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, 'c', 1, 1)",
        alternate.id,
      ),
    );
    // Sub has no account but a phone number on file: reachable, and the number is not in the read.
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO person_phones (person_id, phone, set_by, set_at) VALUES ('sub', '+15550100', 'cap', 1)",
      ),
    );
    const read = await workshop().gamedayPlayers(captain, "t1");
    const view = read.view;
    expect(JSON.stringify(view)).not.toContain("5550100");
    expect(view?.count).toBe(4);
    expect(view?.groups).toEqual([
      {
        kind: "skater",
        position: "C",
        players: [
          {
            personId: "me",
            name: "Skater",
            number: "12",
            rank: "player",
            positions: ["C", "W"],
            hasContact: true,
            suspended: true,
            removable: false,
            known: { discord: "", league: null, missing: null },
          },
        ],
      },
      {
        kind: "goalie",
        position: "G",
        players: [
          {
            personId: "cap",
            name: "Cap",
            number: "9",
            rank: "captain",
            positions: ["G"],
            hasContact: true,
            suspended: false,
            removable: false,
            known: { discord: "", league: null, missing: null },
          },
        ],
      },
      {
        kind: null,
        position: null,
        players: [
          {
            personId: "alt",
            name: "Alt",
            number: "17",
            rank: "alternate",
            positions: [],
            hasContact: false,
            suspended: false,
            removable: false,
            known: { discord: "", league: null, missing: null },
          },
          {
            personId: "sub",
            name: "Sub",
            number: "31",
            rank: null,
            positions: [],
            hasContact: true,
            suspended: false,
            removable: true,
            known: { discord: null, league: null, missing: "discord" },
          },
        ],
      },
    ]);
    expect(JSON.stringify(view)).not.toMatch(/private reason|phone/i);
  });
});

describe("Game Day team reads: who may open which team", () => {
  const team = {
    team: { id: "t1", name: "Blue Team" },
    teams: expect.any(Array),
  };
  const expected = {
    home: team,
    calendar: { team: team.team, games: expect.any(Array) },
    players: team,
    rules: { entries: [], canEdit: false, canBind: false },
    discipline: { teamId: "t1", open: [] },
  };
  const pages = Object.keys(expected);
  const origin = new URL(publicUrl("/apps/gameday", CANONICAL_ORIGIN)).origin;
  let session: TestSession;
  const REFUSED = {
    error: "Captains and Alternates only.",
    code: "not-captain",
  };
  let roles: string[] = [];
  // Use one session per scenario. A rank change must take effect after the
  // role cache expires, even when the player stays signed in.
  const signInAt = async (time: string) => {
    vi.setSystemTime(at(time) * 1000);
    await seed();
    session = await signedIn({ id: userId, name: "Skater" });
  };
  const call = async (path: string, body?: Record<string, unknown>) => {
    const join = path.includes("?") ? "&" : "?";
    return SELF.fetch(`${origin}${path}${join}guild=${guildId}`, {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: session.cookie,
        Origin: origin,
        "Content-Type": "application/json",
        "X-CSRF-Token": session.csrf,
      },
      body: body && JSON.stringify(body),
    });
  };
  const as = async (who: string[], path: string, body?: object) => {
    roles = who;
    // The member's roles are cached for a minute: step past it.
    vi.setSystemTime(Date.now() + 61_000);
    return call(path, body as Record<string, unknown> | undefined);
  };

  beforeEach(() => {
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles, user: { username: "Skater" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
          { id: adminRole, name: "Admin", permissions: "8" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
  });

  it("lets Captains and Alternates of the team and any manager read and act, and refuses everyone else the same way", async () => {
    await signInAt("2030-04-01T12:00:00Z");
    const g = await game(Date.now() / 1000 - HOUR);
    const mark = {
      opId: "",
      action: "attendance-mark",
      gameId: g,
      personId: "alt",
      status: "here",
      expectedVersion: null,
    };
    const ranks: [string, string[], boolean, boolean][] = [
      // name, live roles, may read t1, may act on t1
      ["administrator", [adminRole], true, true],
      ["manager", [managerRole], true, true],
      ["captain", [teamRole, captainRole], true, true],
      ["alternate", [teamRole, alternateRole], true, true],
      ["captain of another team", [otherRole, captainRole], false, false],
      ["sharpener", [operatorRole], false, false],
      ["player", [teamRole], false, false],
    ];
    for (const [name, who, reads, acts] of ranks) {
      await inServer((sql) => sql.exec("DELETE FROM attendance"));
      // Roles are cached for a minute: the first request of a rank loads them, the rest reuse them.
      let first = true;
      const asRank = (path: string, body?: object) => {
        if (!first) return call(path, body as Record<string, unknown>);
        first = false;
        return as(who, path, body);
      };
      for (const [path, view] of Object.entries(expected)) {
        const response = await asRank(`/api/gameday/${path}?team=t1`);
        if (reads) {
          expect(response.status, `${name} ${path}`).toBe(200);
          expect(await response.json()).toMatchObject({
            ...view,
            guildId,
            viewer: { discordId: userId },
            csrf: session.csrf,
          });
        } else {
          expect(response.status, `${name} ${path}`).toBe(403);
          expect(await response.json(), `${name} ${path}`).toEqual(REFUSED);
        }
      }
      const action = await asRank("/api/gameday/action", {
        ...mark,
        opId: crypto.randomUUID(),
      });
      if (acts) expect(action.status, `${name} action`).toBe(200);
      else {
        expect(action.status, `${name} action`).toBe(403);
        expect(await action.json(), `${name} action`).toEqual(REFUSED);
      }
    }
  });

  it("validates calendar dates, duplicate parameters and permissions before reading fixtures", async () => {
    await signInAt("2030-01-01T12:00:00Z");
    const path = "/api/gameday/calendar?team=t1&from=2030-01-01";
    for (const query of [
      "&to=2030-02-26",
      "&to=2030-02-30",
      "&to=2029-12-31",
      "&to=",
      "&to=2030-1-3",
      "&from=2030-02-02",
      "&to=2030-01-01&to=2030-01-02",
    ]) {
      const read = await as([teamRole, captainRole], path + query);
      expect(read.status, query).toBe(400);
      expect(await read.json()).toMatchObject({ code: "bad-input" });
    }
    expect((await as([managerRole], `${path}&team=t2`)).status).toBe(403);
    const ok = await as([teamRole, alternateRole], `${path}&to=2030-02-25`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({
      from: "2030-01-01",
      to: "2030-02-25",
      games: [],
      now: expect.any(Number),
    });
    expect((await as([teamRole], `${path}&to=bad`)).status).toBe(403);
  });

  it("follows a newly created practice through a month change, cancellation, and restoration", async () => {
    await signInAt("2030-01-01T12:00:00Z");
    const read = async (day: string) => {
      const response = await call(
        `/api/gameday/calendar?team=t1&from=${day}&to=${day}`,
      );
      expect(response.status).toBe(200);
      return ((await response.json()) as { games: { id: string }[] }).games;
    };
    const act = (action: string, fields: object) =>
      as([teamRole, alternateRole], "/api/gameday/action", {
        action,
        opId: crypto.randomUUID(),
        ...fields,
      });
    const added = await act("game-add", {
      teamId: "t1",
      kind: "practice",
      date: "2030-02-28",
      time: "23:30",
      minutes: 90,
      rink: "North",
    });
    expect(added.status).toBe(200);
    const [practice] = await read("2030-02-28");
    expect(practice).toMatchObject({ kind: "practice", rink: "North" });
    const gameId = practice?.id;
    expect(
      (
        await act("game-edit", {
          gameId,
          date: "2030-03-14",
          time: "17:15",
          rink: "South",
        })
      ).status,
    ).toBe(200);
    expect(await read("2030-02-28")).toEqual([]);
    expect(await read("2030-03-14")).toMatchObject([
      { id: gameId, rink: "South", date: "2030-03-14" },
    ]);
    expect((await act("game-cancel", { gameId })).status).toBe(200);
    expect(await read("2030-03-14")).toMatchObject([
      { id: gameId, status: "cancelled", restorable: true },
    ]);
    expect((await act("game-restore", { gameId })).status).toBe(200);
    expect(await read("2030-03-14")).toMatchObject([
      { id: gameId, status: "scheduled", restorable: false },
    ]);
  });

  it("returns open suspensions to the team's Alternate without the private note", async () => {
    await signInAt("2030-04-01T12:00:00Z");
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, note, entered_by, created_at) VALUES ('s1', 'cap', 't1', 'entered', 'active', '2030-03-31', 2, 'private reason', 'mgr', 0)",
      ),
    );
    const response = await as(
      [teamRole, alternateRole],
      "/api/gameday/discipline?team=t1",
    );
    expect(response.status).toBe(200);
    const view = await response.json();
    expect(view).toMatchObject({
      teamId: "t1",
      open: [{ personId: "cap", games: 2, remaining: 2 }],
    });
    expect(JSON.stringify(view)).not.toContain("private reason");
  });

  it("answers a team that is not yours, one that does not exist and none named with the same refusal", async () => {
    await signInAt("2030-04-02T12:00:00Z");
    for (const path of pages)
      for (const query of ["?team=t2", "?team=nope", "", "?team="]) {
        const response = await as(
          [teamRole, captainRole],
          `/api/gameday/${path}${query}`,
        );
        expect(response.status, `${path}${query}`).toBe(403);
        expect(await response.json(), `${path}${query}`).toEqual(REFUSED);
      }
  });

  it("opens any team to a manager, one at a time, and lists them to switch between", async () => {
    await signInAt("2030-04-03T12:00:00Z");
    const seen: string[] = [];
    for (const team of ["t1", "t2"]) {
      const response = await as(
        [managerRole],
        `/api/gameday/home?team=${team}`,
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        team: { id: string };
        teams: { id: string }[];
      };
      seen.push(body.team.id);
      expect(body.teams.map((t) => t.id)).toEqual(["t1", "t2"]);
    }
    expect(seen).toEqual(["t1", "t2"]);
    // The today read lists the same teams, and a manager has no game of their own there.
    const today = await as([managerRole], "/api/gameday/today");
    expect(today.status).toBe(200);
    expect(await today.json()).toMatchObject({
      games: [],
      teams: [{ id: "t1" }, { id: "t2" }],
    });
    // A Captain's list is their own team only.
    const mine = await as([teamRole, captainRole], "/api/gameday/home?team=t1");
    expect(
      ((await mine.json()) as { teams: { id: string }[] }).teams.map(
        (t) => t.id,
      ),
    ).toEqual(["t1"]);
  });

  it("refuses an archived team by URL to a manager, as the switch leaves it out", async () => {
    await signInAt("2030-04-04T12:00:00Z");
    await inServer((sql) =>
      sql.exec("UPDATE teams SET archived_at = 1 WHERE id = 't2'"),
    );
    for (const path of pages) {
      const response = await as([managerRole], `/api/gameday/${path}?team=t2`);
      expect(response.status, path).toBe(403);
      expect(await response.json(), path).toEqual(REFUSED);
    }
    const open = await as([managerRole], "/api/gameday/home?team=t1");
    expect(
      ((await open.json()) as { teams: { id: string }[] }).teams.map(
        (t) => t.id,
      ),
    ).toEqual(["t1"]);
    await inServer((sql) =>
      sql.exec("UPDATE teams SET archived_at = NULL WHERE id = 't2'"),
    );
  });

  it("answers teams-off to a manager, before any team is read", async () => {
    await signInAt("2030-04-05T12:00:00Z");
    await teamsOff();
    for (const path of pages) {
      const response = await as([managerRole], `/api/gameday/${path}?team=t1`);
      expect(await response.json(), path).toMatchObject({ code: "teams-off" });
      expect(response.ok, path).toBe(false);
    }
  });
});
