import { evictDurableObject, runInDurableObject, SELF } from "cloudflare:test";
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
import { teamModule } from "../src/team/module";
import { eveningBefore } from "../src/team/season-goal-evenings";
import { admin, guildId, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => {
  vi.useRealTimers();
});

const ZONE = "America/Los_Angeles";
const blueRole = "100000000000000031";
const redRole = "100000000000000032";
const captainRole = "100000000000000041";
const alternateRole = "100000000000000042";
const managerRole = "100000000000000043";
const actor = (id: string, name: string, roles: string[]): Actor => ({
  id,
  name,
  roles,
  permissions: "0",
});
const captain = actor("100000000000000201", "Cap", [blueRole, captainRole]);
const alternate = actor("100000000000000202", "Alt", [blueRole, alternateRole]);
const player = actor(userId, "Me", [blueRole]);
const rival = actor("100000000000000204", "Rival", [redRole, captainRole]);
const manager = actor("100000000000000205", "Boss", [managerRole]);
const PEOPLE: [Actor, string][] = [
  [captain, "cap"],
  [alternate, "alt"],
  [player, "me"],
  [rival, "riv"],
  [manager, "mgr"],
];
const at = (iso: string) => Date.parse(iso) / 1000;
/** Tuesday noon, before the first game's evening. */
const NOW = at("2030-01-01T20:00:00Z");

const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => run(state.storage.sql));
const alarm = () =>
  runInDurableObject(workshop(), (instance) => instance.alarm());

function addGame(
  sql: SqlStorage,
  id: string,
  team: string,
  date: string,
  status = "scheduled",
) {
  const starts = at(`${date}T20:00:00-08:00`);
  sql.exec(
    `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '20:00', 'Wolves', 'manual', ?, 0, 0)`,
    id,
    team,
    starts,
    starts + 3600,
    ZONE,
    date,
    status,
  );
}

const answerIn = (sql: SqlStorage, game: string, person: string) =>
  sql.exec(
    "INSERT INTO availability (game_id, person_id, status, set_by, set_at, first_set_at, source) VALUES (?, ?, 'in', ?, 0, 0, 'web')",
    game,
    person,
    person,
  );

/** Blue (t1) and Red (t2), each with one game on January 4th. */
async function seed() {
  vi.setSystemTime(NOW * 1000);
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const { sql, kv } = state.storage;
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team'), ('t2', 'Red Team')",
    );
    for (const [team, role] of [
      ["t1", blueRole],
      ["t2", redRole],
    ])
      sql.exec(
        "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    for (const [who, person] of PEOPLE) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number) VALUES (?, ?, '')",
        person,
        who.name,
      );
      sql.exec(
        "INSERT OR REPLACE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
    }
    kv.put("guild-id", guildId);
    kv.put("settings", {
      ...kv.get<object>("settings"),
      timeZone: ZONE,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
    });
    kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    for (const table of [
      "gameday_ops",
      "season_goals",
      "game_evening_counts",
      "availability",
      "games",
    ])
      sql.exec(`DELETE FROM ${table}`);
    addGame(sql, "g1", "t1", "2030-01-04");
    addGame(sql, "r1", "t2", "2030-01-04");
  });
}

const counts = () =>
  inServer((sql) =>
    sql
      .exec(
        "SELECT game_id, count, at FROM game_evening_counts ORDER BY game_id",
      )
      .toArray(),
  );

describe("the count the evening before", () => {
  it("is 6 PM team time, on both sides of a clock change", () => {
    expect(eveningBefore("2030-01-04", ZONE)).toBe(at("2030-01-04T02:00:00Z"));
    expect(eveningBefore("2030-03-11", ZONE)).toBe(at("2030-03-11T01:00:00Z"));
  });

  it("is written once per game however often the alarm rings", async () => {
    // Nothing answers for Discord here, so what the alarm posts is kept to retry.
    expectLogs("discord_delivery_retry");
    await seed();
    await inServer((sql) => {
      answerIn(sql, "g1", "cap");
      answerIn(sql, "g1", "me");
    });
    await alarm();
    expect(await counts()).toEqual([]);
    const due = eveningBefore("2030-01-04", ZONE);
    vi.setSystemTime(due * 1000);
    await alarm();
    await inServer((sql) => answerIn(sql, "g1", "alt"));
    await evictDurableObject(workshop());
    vi.setSystemTime((due + 60) * 1000);
    await alarm();
    expect(await counts()).toEqual([
      { game_id: "g1", count: 2, at: due },
      { game_id: "r1", count: 0, at: due },
    ]);
  });

  it("leaves a game whose evening has passed without one", async () => {
    await seed();
    vi.setSystemTime(at("2030-01-04T09:00:00-08:00") * 1000);
    await alarm();
    expect(await counts()).toEqual([]);
  });
});

type Outcome =
  { error: string; code: string } | { result: Record<string, unknown> };
const press = async (who: Actor, input: Record<string, unknown>) =>
  (await workshop().gamedayGoalAction(who, {
    team: "t1",
    season: "",
    requestId: crypto.randomUUID(),
    ...input,
  })) as Outcome;
const set = (who: Actor, kind: string, number: number) =>
  press(who, { action: "goal-set", kind, number });
const goals = () =>
  inServer((sql) =>
    sql
      .exec(
        "SELECT team_id, kind, number, set_by, version, removed_at IS NOT NULL AS removed FROM season_goals ORDER BY team_id, kind",
      )
      .toArray(),
  );
const final = (sql: SqlStorage, id: string, result: string) =>
  sql.exec(
    "UPDATE games SET status = 'final', result = ?, goals_for = 3, goals_against = 1 WHERE id = ?",
    result,
    id,
  );

describe("setting season goals", () => {
  it("is for the team's Captain, Alternate or a manager, and tells nobody else anything", async () => {
    await seed();
    let n = 6;
    for (const [who, kind] of [
      [captain, "wins"],
      [alternate, "points"],
      [manager, "gf"],
    ] as const)
      expect(await set(who, kind, n++)).toHaveProperty("result.changed", true);
    const refused = await set(rival, "ga", 3);
    expect(refused).toMatchObject({ code: "not-captain" });
    expect(await press(rival, { team: "nope", action: "goal-set" })).toEqual(
      refused,
    );
    expect(await set(player, "ga", 3)).toEqual(refused);
    // The letter went between reading the page and pressing.
    expect(await set({ ...captain, roles: [blueRole] }, "ga", 3)).toEqual(
      refused,
    );
    expect(await goals()).toHaveLength(3);
  });

  it("answers the same twice, survives a restart and refuses a stale version", async () => {
    await seed();
    const once = {
      action: "goal-set",
      kind: "wins",
      number: 8,
      requestId: crypto.randomUUID(),
    };
    const first = await press(captain, once);
    expect(first).toHaveProperty("result.changed", true);
    await evictDurableObject(workshop());
    expect(await press(captain, once)).toEqual(first);
    expect(await set(captain, "wins", 8)).toMatchObject({
      result: { changed: false },
    });
    const change = (number: number, version: number) =>
      press(captain, { action: "goal-change", kind: "wins", number, version });
    expect(await change(9, 1)).toMatchObject({
      result: { changed: true, current: { number: 9, version: 2 } },
    });
    expect(await change(10, 1)).toMatchObject({
      result: { conflict: { by: "Cap", current: { number: 9, version: 2 } } },
    });
    const remove = (version: number) =>
      press(captain, { action: "goal-remove", kind: "wins", version });
    expect(await remove(1)).toHaveProperty("result.conflict");
    expect(await remove(2)).toMatchObject({ result: { changed: true } });
    expect(await remove(2)).toMatchObject({ result: { changed: false } });
    expect(await set(captain, "wins", 6)).toMatchObject({
      result: { current: { version: 4 } },
    });
  });

  it("keeps one of two captains saving at once", async () => {
    await seed();
    const both = await Promise.all([
      set(captain, "wins", 8),
      set(alternate, "wins", 9),
    ]);
    expect(both.filter((o) => "result" in o && o.result.conflict)).toHaveLength(
      1,
    );
    expect(await goals()).toHaveLength(1);
  });

  it("holds three, each kind once, and only numbers still to be reached", async () => {
    await seed();
    await inServer((sql) => {
      final(sql, "g1", "W");
      addGame(sql, "g2", "t1", "2030-01-11");
    });
    expect(await set(captain, "wins", 1)).toMatchObject({
      error: "Already at 1",
    });
    expect(await set(captain, "pp", 5)).toHaveProperty("error");
    expect(await set(captain, "in", 12)).toMatchObject({
      error: "Not counted yet",
    });
    expect(await set(captain, "nonsense", 5)).toHaveProperty("error");
    expect(await set(captain, "gf", 4.25)).toHaveProperty("error");
    for (const [kind, number] of [
      ["wins", 5],
      ["gf", 4.5],
      ["ga", 2],
    ] as const)
      expect(await set(captain, kind, number)).toHaveProperty("result");
    expect(await set(captain, "points", 9)).toHaveProperty("error");
    expect(await goals()).toHaveLength(3);
    // Each team has its own.
    expect(await set(rival, "wins", 1)).toMatchObject({ code: "not-captain" });
    expect(
      await press(rival, {
        team: "t2",
        action: "goal-set",
        kind: "wins",
        number: 1,
      }),
    ).toHaveProperty("result.changed", true);
  });

  it("changes nothing after the last game", async () => {
    await seed();
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET provider = 'p', league_ref = 'l', season_ref = 's', game_ref = 'x', status = 'final', result = 'W' WHERE id = 'g1'",
      ),
    );
    expect(
      await press(captain, {
        season: "p:l:s",
        action: "goal-set",
        kind: "wins",
        number: 5,
      }),
    ).toMatchObject({ error: "The season is over" });
    expect(await set(captain, "wins", 5)).toMatchObject({
      code: "stale-page",
    });
  });
});

describe("removing a team", () => {
  it("takes its goals and counts and no other team's", async () => {
    await seed();
    await set(captain, "wins", 5);
    await press(rival, {
      team: "t2",
      action: "goal-set",
      kind: "wins",
      number: 5,
    });
    await inServer((sql) => final(sql, "g1", "L"));
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO game_evening_counts (game_id, team_id, local_date, count, at) VALUES ('g1','t1','2030-01-04',9,0), ('r1','t2','2030-01-04',7,0)",
      ),
    );
    await workshop().profileMutation(admin, {
      action: "team-delete",
      id: "t1",
      requestId: crypto.randomUUID(),
    });
    expect((await goals()).map((row) => row.team_id)).toEqual(["t2"]);
    expect(await counts()).toEqual([{ game_id: "r1", count: 7, at: 0 }]);
  });
});

describe("reading season goals", () => {
  const read = (who: Actor, team = "t1") =>
    workshop().player(who, "games", { team, segment: "goals" });

  it("is for the team, names who set each and follows a corrected result", async () => {
    await seed();
    await inServer((sql) => addGame(sql, "g2", "t1", "2030-01-11"));
    await set(alternate, "wins", 1);
    await inServer((sql) => final(sql, "g1", "W"));
    expect(await read(player)).toMatchObject({
      goals: {
        teamId: "t1",
        season: "",
        over: false,
        canEdit: false,
        goals: [
          {
            kind: "wins",
            number: 1,
            version: 1,
            setBy: "Alt",
            now: 1,
            played: 1,
            left: null,
            rate: null,
            state: "reached",
            reachedGame: "g1",
          },
        ],
      },
    });
    expect(await read(captain)).toMatchObject({ goals: { canEdit: true } });
    await inServer((sql) => final(sql, "g1", "L"));
    expect(await read(player)).toMatchObject({
      goals: { goals: [{ now: 0, state: "going", reachedGame: null }] },
    });
    await runInDurableObject(workshop(), async (instance) => {
      await expect(
        instance.player(rival, "games", { team: "t1", segment: "goals" }),
      ).rejects.toThrow("Team not found.");
    });
    expect(await read(rival, "t2")).toMatchObject({
      goals: { teamId: "t2", goals: [] },
    });
  });

  it("is for whoever may write them, and tells nobody else anything", async () => {
    await seed();
    await set(captain, "wins", 6);
    const mine = {
      goals: { teamId: "t1", canEdit: true, goals: [{ number: 6 }] },
    };
    expect(await read(manager)).toMatchObject(mine);
    expect(await read(alternate)).toMatchObject(mine);
    const refused = (who: Actor, team = "t1", segment = "goals") =>
      runInDurableObject(workshop(), (instance) =>
        expect(
          instance.player(who, "games", { team, segment }),
        ).rejects.toThrow("Team not found."),
      );
    const stranger = actor("100000000000000209", "Stranger", []);
    // Off the team: the record of having played for it is still there.
    const former = { ...player, roles: [] };
    for (const who of [
      stranger,
      former,
      rival,
      { ...captain, roles: [captainRole] },
    ])
      await refused(who);
    await refused(manager, "nope");
    // The manager's way in is for the goals only.
    await refused(manager, "t1", "results");
    for (const who of [stranger, former])
      expect(
        await workshop().player(who, "games", { segment: "goals" }),
      ).not.toHaveProperty("goals");
    await inServer((sql) =>
      sql.exec("UPDATE teams SET archived_at = 1 WHERE id = 't1'"),
    );
    await refused(manager);
    await inServer((sql) =>
      sql.exec("UPDATE teams SET archived_at = NULL WHERE id = 't1'"),
    );
  });

  it("tells who may set one where each kind stands, as the goal then counts", async () => {
    await seed();
    await inServer((sql) => {
      final(sql, "g1", "W");
      addGame(sql, "g2", "t1", "2030-01-11");
    });
    expect(await read(player)).not.toHaveProperty("goals.counts");
    const goalsOf = async () => {
      const reply = await read(captain);
      if (!reply || !("goals" in reply) || !reply.goals)
        throw new Error("None");
      return reply.goals;
    };
    const { counts = [], offered } = await goalsOf();
    expect(counts.map(({ kind }) => kind)).toEqual(offered);
    for (const [kind, number] of [
      ["wins", 6],
      ["gf", 4],
      ["ga", 2],
    ] as const)
      expect(await set(captain, kind, number)).toHaveProperty("result.saved");
    const { goals: held } = await goalsOf();
    expect(held).toHaveLength(3);
    for (const { kind, now, played, left, rate } of held)
      expect(counts).toContainEqual({ kind, now, played, left, rate });
    expect(held).toContainEqual(
      expect.objectContaining({ kind: "gf", now: 3 }),
    );
  });
});

describe("the route of season goals", () => {
  /** What Discord says of the signed-in person's roles. */
  const roles = (held: string[]) =>
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles: held, user: { username: "Me" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });

  it("saves for a Captain and refuses a player, a stale page and a number already there", async () => {
    await seed();
    await inServer((sql) => {
      final(sql, "g1", "W");
      addGame(sql, "g2", "t1", "2030-01-11");
    });
    const { cookie, csrf } = await signedIn({ id: userId, name: "Me" });
    const send = async (input: Record<string, unknown>, token = csrf) => {
      const response = await SELF.fetch(
        `https://sharpen.example/api/gameday/bench/goals?guild=${guildId}`,
        {
          method: "POST",
          headers: {
            Cookie: cookie,
            Origin: "https://sharpen.example",
            "Content-Type": "application/json",
            "X-CSRF-Token": token,
          },
          body: JSON.stringify({
            team: "t1",
            season: "",
            kind: "wins",
            requestId: crypto.randomUUID(),
            ...input,
          }),
        },
      );
      return { status: response.status, body: await response.json() };
    };
    roles([blueRole]);
    expect(await send({ action: "goal-set", number: 6 })).toMatchObject({
      status: 403,
      body: { code: "not-captain" },
    });
    vi.setSystemTime((NOW + 61) * 1000);
    roles([blueRole, captainRole]);
    expect(
      await send({ action: "goal-set", number: 6 }, "wrong"),
    ).toMatchObject({ body: { code: "stale-page" } });
    expect(await send({ action: "goal-set", number: 1 })).toMatchObject({
      status: 400,
      body: { error: "Already at 1", field: "number" },
    });
    expect(await goals()).toEqual([]);
    expect(await send({ action: "goal-set", number: 6 })).toMatchObject({
      status: 200,
      body: { saved: true, current: { number: 6, version: 1 } },
    });
    expect(
      await send({ action: "goal-change", number: 7, version: 1 }),
    ).toMatchObject({ body: { current: { number: 7, version: 2 } } });
    const stale = await send({ action: "goal-change", number: 8, version: 1 });
    expect(stale.body).toMatchObject({
      conflict: { current: { number: 7, version: 2 } },
    });
    expect(await goals()).toMatchObject([{ number: 7, version: 2 }]);
  });
});
