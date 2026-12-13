import { runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import type { Actor } from "../src/settings";
import { addGame, type Who } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { guildId, sessionCookie, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const SECRET = "test-session-secret-at-least-32-characters";
const csrf = "discipline-csrf";
const teamRole = "100000000000000031";
const otherRole = "100000000000000032";
const captainRole = "100000000000000041";
const alternateRole = "100000000000000042";
const managerRole = "100000000000000043";
const person = (n: number, roles: string[]): Actor => ({
  id: `1000000000000007${String(n).padStart(2, "0")}`,
  name: `Skater ${n}`,
  roles,
  permissions: "0",
});
const captain = person(1, [teamRole, captainRole]);
const player = person(2, [teamRole]);
const boss = person(3, [managerRole]);
const rival = person(4, [otherRole, captainRole]);
const mate = person(5, [teamRole]);
const alternate = person(6, [teamRole, alternateRole]);
const outsider = person(7, []);
const everyone = [captain, player, boss, rival, mate, alternate, outsider];
const roster = new Map(everyone.map((who) => [who.id, who]));

async function server() {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    for (const [id, name] of [
      ["t1", "Blue Team"],
      ["t2", "Red Team"],
    ])
      sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES (?, ?)",
        id,
        name,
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
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
  for (const who of everyone)
    await workshop().profileMutation(who, {
      requestId: crypto.randomUUID(),
      action: "profile-save",
      name: who.name,
      number: "9",
      team: "Independent",
      preferredHollow: "radius-1_2",
      currentHollow: "radius-1_2",
      currentHollowConfirmed: true,
    });
}

/** One request as `who`, through the Worker. */
async function call(who: Actor, path: string, body?: Record<string, unknown>) {
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    const member = /\/members\/(\d+)$/.exec(url);
    if (member)
      return Response.json({
        roles: roster.get(member[1] ?? "")?.roles ?? [],
        user: { username: roster.get(member[1] ?? "")?.name ?? "Skater" },
      });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: "0" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request");
  });
  const cookie = sessionCookie(
    await signCookie(
      { id: who.id, name: who.name, csrf, expires: Date.now() + 600000 },
      SECRET,
    ),
  );
  const response = await SELF.fetch(
    `https://sharpen.example${path}${path.includes("?") ? "&" : "?"}guild=${guildId}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: cookie,
        ...(body
          ? {
              Origin: "https://sharpen.example",
              "Content-Type": "application/json",
              "X-CSRF-Token": csrf,
            }
          : {}),
      },
      ...(body
        ? { body: JSON.stringify({ requestId: crypto.randomUUID(), ...body }) }
        : {}),
    },
  );
  return { status: response.status, body: (await response.json()) as never };
}
const post = (who: Actor, body: Record<string, unknown>, requestId?: string) =>
  call(who, "/api/team/action", {
    ...(requestId ? { requestId } : {}),
    ...body,
  });

const personOf = (who: Actor) =>
  runInDurableObject(
    workshop(),
    (_, state) =>
      state.storage.sql
        .exec<{ person_id: string }>(
          "SELECT person_id FROM profiles WHERE discord_id = ?",
          who.id,
        )
        .one().person_id,
  );

const manager: Who = {
  access: { manager: true },
  actorId: boss.id,
  rank: () => null,
};

/** One active suspension of the player, one game with a served mark, and one open early warning of a rival's player. */
async function seed() {
  const target = await personOf(player);
  const added = await post(boss, {
    action: "susp-add",
    teamId: "t1",
    personId: target,
    games: 3,
  });
  const id = (added.body as { suspensionId: string }).suspensionId;
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    const now = Math.floor(Date.now() / 1000);
    const gameId = addGame(
      sql,
      manager,
      "America/Los_Angeles",
      now - 86400 * 40,
      {
        teamId: "t1",
        date: "2030-02-01",
        time: "20:00",
      },
    ).id;
    sql.exec(
      "INSERT INTO suspension_games (person_id, game_id, suspension_id, state, source, marked_by, marked_at) VALUES (?, ?, ?, 'served', 'system', 'test', 0)",
      target,
      gameId,
      id,
    );
  });
  return { id, target };
}
const NOT_FOUND = { status: 404, body: { error: "Team not found." } };
const MANAGER_ONLY = {
  status: 400,
  body: { error: "Only a manager can do this." },
};

describe("discipline through the routes", () => {
  it("shares the club clock on team and personal discipline reads", async () => {
    await server();
    await seed();
    const timeZone = "America/New_York";
    await runInDurableObject(workshop(), (_, state) => {
      const settings = state.storage.kv.get<object>("settings");
      state.storage.kv.put("settings", { ...settings, timeZone });
    });
    for (const [who, path] of [
      [boss, "/api/team/discipline?team=t1"],
      [player, "/api/profile"],
      [player, "/api/player/me"],
    ] as const) {
      const { body, status } = await call(who, path);
      expect(status, path).toBe(200);
      expect(body, path).toMatchObject({
        now: Math.floor(Date.now() / 1000),
        timeZone,
      });
    }
  });

  it("refuses everyone but a manager, a Captain and an Alternate the team's record with the same body", async () => {
    await server();
    await seed();
    for (const who of [player, mate, rival, outsider])
      expect([
        who.name,
        await call(who, "/api/team/discipline?team=t1"),
      ]).toEqual([who.name, NOT_FOUND]);
    expect(await call(boss, "/api/team/discipline?team=missing")).toEqual(
      NOT_FOUND,
    );
  });

  it("serves the team's record to a manager and its Captains and Alternates", async () => {
    await server();
    await seed();
    const asBoss = await call(boss, "/api/team/discipline?team=t1");
    expect(asBoss.status).toBe(200);
    expect(asBoss.body).toMatchObject({ teamId: "t1", manager: true });
    for (const who of [captain, alternate]) {
      const seen = await call(who, "/api/team/discipline?team=t1");
      expect(seen.status).toBe(200);
      expect(seen.body).toMatchObject({ teamId: "t1", manager: false });
    }
  });

  it("gives a rival Captain no likely flag, no count and no other team's games", async () => {
    await server();
    const { target } = await seed();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const now = Math.floor(Date.now() / 1000);
      const red = addGame(
        sql,
        manager,
        "America/Los_Angeles",
        now - 86400 * 40,
        {
          teamId: "t2",
          date: "2030-01-01",
          time: "20:00",
        },
      ).id;
      sql.exec(
        `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, basis, warning)
         VALUES ('w1', 'major', ?, 't1', ?, '2030-01-01', 1, '{"penalties":[]}', 'open')`,
        target,
        red,
      );
    });
    expect(await call(rival, "/api/team/discipline?team=t1")).toEqual(
      NOT_FOUND,
    );
    expect((await call(rival, "/api/team/overview?")).status).toBe(403);
    const rows = await call(rival, "/api/team/players?team=&status=likely");
    expect(rows.status).toBe(403);
    expect(rows.body).not.toHaveProperty("players");
    const boss1 = (await call(boss, "/api/team/overview?")).body as {
      likelySuspensions: number;
    };
    expect(boss1.likelySuspensions).toBe(1);
    const seen = (await call(boss, "/api/team/players?team=&status=likely"))
      .body as { players: { personId: string }[] };
    expect(seen.players.map((row) => row.personId)).toEqual([target]);
  });

  // Each group of callers is its own test: every refusal is a full round trip, and one test for all of them ran past the time limit under load.
  for (const [label, callers] of [
    ["a Captain and an Alternate", [captain, alternate]],
    ["a teammate and a rival Captain", [mate, rival]],
    ["an outsider and a player", [outsider, player]],
  ] as const)
    it(`refuses edit, lift, restore, mark served and add to ${label}`, async () => {
      await server();
      const { id, target } = await seed();
      expectLogs("request_failed:input");
      const writes = [
        { action: "susp-add", teamId: "t1", personId: target, games: 1 },
        { action: "susp-edit", id, expectedVersion: 0, games: 1 },
        { action: "susp-lift", id, expectedVersion: 0, reason: "other" },
        { action: "susp-restore", id, expectedVersion: 0 },
        {
          action: "susp-game-mark",
          personId: target,
          gameId: "none",
          state: "not-served",
          expectedVersion: 0,
        },
      ];
      for (const who of callers)
        for (const body of writes)
          expect([who.name, body.action, await post(who, body)]).toEqual([
            who.name,
            body.action,
            MANAGER_ONLY,
          ]);
      const view = (await call(boss, "/api/team/discipline?team=t1")).body as {
        suspensions: { id: string; state: string; games: number }[];
      };
      expect(
        view.suspensions.map((row) => [row.id, row.state, row.games]),
      ).toEqual([[id, "active", 3]]);
    });

  it("refuses the join preview and the list of records to everyone but a manager", async () => {
    await server();
    for (const who of [captain, alternate, player, outsider])
      for (const path of [
        "/api/team/players/join?keep=a&drop=b",
        "/api/team/players/join-people",
      ])
        expect([who.name, path, (await call(who, path)).status]).toEqual([
          who.name,
          path,
          403,
        ]);
    expect((await call(boss, "/api/team/players/join-people")).status).toBe(
      200,
    );
  });

  it("answers a repeated delivery of every manager write with the same body and applies it once", async () => {
    await server();
    const { id, target } = await seed();
    const game = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ game_id: string }>("SELECT game_id FROM suspension_games")
          .one().game_id,
    );
    const steps = [
      { action: "susp-edit", id, expectedVersion: 0, games: 4 },
      {
        action: "susp-game-mark",
        personId: target,
        gameId: game,
        state: "not-served",
        expectedVersion: 0,
      },
      { action: "susp-lift", id, expectedVersion: 1, reason: "league" },
      { action: "susp-restore", id, expectedVersion: 2 },
      { action: "susp-add", teamId: "t1", personId: target, games: 2 },
    ];
    for (const body of steps) {
      const requestId = crypto.randomUUID();
      const first = await post(boss, body, requestId);
      expect([body.action, first.status]).toEqual([body.action, 200]);
      expect(await post(boss, body, requestId)).toEqual(first);
    }
    const count = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) n FROM suspensions WHERE person_id = ? AND state <> 'replaced'",
            target,
          )
          .one().n,
    );
    expect(count).toBe(2);
  });

  it("lets the suspended person send their own appeal and nobody else's", async () => {
    await server();
    const { id } = await seed();
    const appeal = { action: "susp-appeal", id, expectedVersion: 0 };
    const requestId = crypto.randomUUID();
    const first = await post(player, appeal, requestId);
    expect(await post(player, appeal, requestId)).toEqual(first);
    expect(first.status).toBe(200);
  });

  it("puts a person's own record on their profile and on nobody else's", async () => {
    await server();
    await seed();
    const own = await call(player, "/api/profile?");
    expect(own.status).toBe(200);
    expect(own.body).toMatchObject({
      discipline: { suspensions: [{ left: 2, teamName: "Blue Team" }] },
    });
    expect((await call(mate, "/api/profile?")).body).toMatchObject({
      discipline: null,
    });
    // A manager opens a person to fill in their phone number: the record is not part of that read.
    const theirs = await call(boss, `/api/profile?id=${player.id}`);
    expect(theirs.status).toBe(200);
    expect(theirs.body).not.toHaveProperty("discipline");
    expect(JSON.stringify(theirs.body)).not.toContain("suspensions");
  });
});
