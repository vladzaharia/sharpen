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
import { signCookie } from "../src/auth";
import { teamModule } from "../src/team/module";
import { errorControls } from "../src/workshop";
import { guildId, sessionCookie, userId, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const captainRole = "100000000000000041";
const alternateRole = "100000000000000042";
const managerRole = "100000000000000043";
const teamRole = "100000000000000031";
const operatorRole = "100000000000000044";
const rivalRole = "100000000000000032";
const owner = "100000000000000099";

async function server() {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
      operatorRoleId: operatorRole,
    });
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
}

const csrf = "captain-surfaces-csrf";
type Who = { roles: string[]; admin?: boolean };
const ranks: Record<string, Who> = {
  player: { roles: [teamRole] },
  captain: { roles: [teamRole, captainRole] },
  alternate: { roles: [teamRole, alternateRole] },
  rival: { roles: [rivalRole, captainRole] },
  sharpener: { roles: [operatorRole] },
  manager: { roles: [managerRole] },
  both: { roles: [teamRole, captainRole, managerRole] },
  administrator: { roles: [], admin: true },
};
const restricted = ["player", "captain", "alternate", "rival", "sharpener"];
const allowed = ["manager", "both", "administrator"];

/** A signed-in request from someone of this rank. */
async function call(
  rank: string,
  path: string,
  body?: Record<string, unknown>,
) {
  const who = ranks[rank] as Who;
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/members/${userId}`))
      return Response.json({ roles: who.roles, user: { username: "Skater" } });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: "0" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: who.admin ? userId : owner });
    throw new Error("Unexpected network request");
  });
  const cookie = sessionCookie(
    await signCookie(
      { id: userId, name: "Skater", csrf, expires: Date.now() + 600000 },
      "test-session-secret-at-least-32-characters",
    ),
  );
  return SELF.fetch(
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
}

const newGame = {
  action: "game-add",
  teamId: "t1",
  date: "2030-01-15",
  time: "19:00",
  opponent: "Visitors",
  rink: "Rink 1",
};
const ONLY_MANAGER = { error: "Only a manager can do this." };

const reads = [
  "/api/team/games",
  "/api/team/overview-games",
  "/api/team/game?id=x",
  "/api/team/team?id=t1",
  "/api/team/players?team=t1",
];

describe("the dashboard routes by rank", () => {
  // The harness resets storage after every test, so each one sets the server up again.
  beforeEach(server);
  const overview = "/api/team/overview";

  it.each(restricted)("refuses %s the reads and actions", async (rank) => {
    for (const path of [overview, ...reads]) {
      // A Sharpener's own navigation reads the overview.
      if (rank === "sharpener" && path === overview) {
        expect([rank, path, (await call(rank, path)).status]).toEqual([
          rank,
          path,
          200,
        ]);
        continue;
      }
      const response = await call(rank, path);
      expect([rank, path, response.status]).toEqual([rank, path, 403]);
      expect(await response.json()).toEqual({
        error: "Only a manager can see this.",
      });
    }
    // Exactly the one message, and nothing is written.
    expectLogs("request_failed:input");
    for (const action of [
      newGame,
      { action: "sync-now", teamId: "t1" },
      { action: "player-link", id: "x" },
    ]) {
      const response = await call(rank, "/api/team/action", action);
      expect([rank, action.action, response.status]).toEqual([
        rank,
        action.action,
        400,
      ]);
      expect(await response.json()).toEqual(ONLY_MANAGER);
    }
  });

  it("gives a manager the Overview's two team reads and refuses the dashboard read", async () => {
    for (const path of [overview, "/api/team/overview-games"])
      expect([path, (await call("manager", path)).status]).toEqual([path, 200]);
    expect((await call("manager", "/api/dashboard")).status).toBe(403);
  });

  it.each(allowed)("answers %s the reads and the game action", async (rank) => {
    for (const path of [
      overview,
      ...reads.filter((read) => !read.includes("game?")),
    ]) {
      const response = await call(rank, path);
      expect([rank, path, response.status === 403]).toEqual([
        rank,
        path,
        false,
      ]);
    }
    expect([
      rank,
      (await call(rank, "/api/team/action", newGame)).status,
    ]).toEqual([rank, 200]);
  });

  it.each(["player", "captain", "alternate"])(
    "keeps %s the reads that refuse inside",
    async (rank) => {
      expect([rank, (await call(rank, "/api/team/me")).status]).toEqual([
        rank,
        200,
      ]);
      expect(
        (await call(rank, "/api/team/discipline?team=t1")).status,
      ).not.toBe(403);
    },
  );

  it("leaves team setup to managers and administrators", async () => {
    expectLogs("request_failed:input");
    for (const action of [
      { action: "team-save", name: "Ice Owls" },
      { action: "team-delete", id: "t1" },
    ]) {
      const refused = await call("sharpener", "/api/profile-action", action);
      expect([action.action, refused.status]).toEqual([action.action, 400]);
      expect(await refused.json()).toEqual(ONLY_MANAGER);
    }
    for (const rank of ["manager", "administrator"])
      expect(
        (
          await call(rank, "/api/profile-action", {
            action: "team-save",
            name: `${rank} team`,
          })
        ).status,
      ).toBe(200);
    const list = await call("sharpener", "/api/teams");
    expect(list.status).toBe(403);
    expect(await list.json()).toEqual({
      error: "Only a manager can see this.",
    });
  });

  it("requires a manager for team logo changes and previews", async () => {
    for (const [path, body] of [
      ["/api/team-logo", { teamName: "Owls" }],
      ...["team-logo-retry", "team-logo-source", "team-logo-remove"].map(
        (action) => ["/api/profile-action", { action, teamId: "t1" }] as const,
      ),
    ] as const) {
      const denied = await call("sharpener", path, body);
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({
        error: "Only a manager can change this.",
      });
    }
    expect(
      outbound.mock.calls.some(([url]) => String(url).includes("/emojis")),
    ).toBe(false);
    expect((await call("sharpener", "/api/logo-image?team=t1")).status).toBe(
      403,
    );
    expect((await call("manager", "/api/logo-image?team=t1")).status).toBe(404);
    expect(
      (
        await call("manager", "/api/profile-action", {
          action: "team-logo-remove",
          teamId: "t1",
        })
      ).status,
    ).toBe(200);
  });

  it.each([
    ["captain", 200],
    ["alternate", 200],
    ["both", 200],
    ["player", 403],
  ])("gives %s Game Day today as %i", async (rank, status) => {
    // Game Day opens for a team that has a game.
    await call("manager", "/api/team/action", newGame);
    expect((await call(rank, "/api/gameday/today")).status).toBe(status);
  });

  it("keeps a Captain's own team scope on the actions that have no Discord or Game Day screen", async () => {
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec("INSERT OR IGNORE INTO teams (id, name) VALUES ('t2', 'Red')");
      sql.exec(
        "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t2', ?, 'test', 0)",
        rivalRole,
      );
      sql.exec(
        "INSERT OR REPLACE INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES ('r1', NULL, 't1', 'result', 'game:x', 'rink', '{\"league\":\"A\",\"yours\":\"B\"}', 1, 1)",
      );
    });
    const made = await call("manager", "/api/team/action", newGame);
    const gameId = ((await made.json()) as { id?: string; gameId?: string })
      .gameId;
    expectLogs("request_failed:input");
    const retry = { action: "post-retry", id: gameId ?? "x", key: "k" };
    const decide = { action: "league-decide", id: "r1", decision: "keep" };
    for (const action of [retry, decide]) {
      const rival = await call("rival", "/api/team/action", action);
      expect([action.action, rival.status]).toEqual([action.action, 400]);
      const { error } = (await rival.json()) as { error: string };
      expect(error).not.toBe(ONLY_MANAGER.error);
    }
    // The team's own Captain gets past the refusal.
    const own = await call("captain", "/api/team/action", retry);
    expect(((await own.json()) as { error?: string }).error).not.toBe(
      ONLY_MANAGER.error,
    );
    const decided = (await (
      await call("captain", "/api/team/action", decide)
    ).json()) as { error?: string };
    expect(decided.error ?? "").not.toMatch(/Only a/);
  });
});

describe("Discord links", () => {
  it("sends a Captain to Game Day and a manager to the league", () => {
    const urls = (manager: boolean) =>
      JSON.stringify(errorControls("tm:alert:abc:apply", manager));
    expect(urls(false)).toContain("https://gameday.sharpen.here/");
    expect(urls(false)).not.toContain("/league");
    expect(urls(true)).toContain("/league");
    expect(urls(true)).not.toContain("https://gameday.sharpen.here/");
    // Without an actor to ask, the refusal offers the profile and no dashboard link.
    const unknown = JSON.stringify(errorControls("tm:alert:abc:apply"));
    expect(unknown).toContain("profile:view");
    expect(unknown).not.toMatch(/gameday\.sharpen|\/league/);
  });
});

describe("the profile", () => {
  it("tells the page who holds Game Day", async () => {
    await server();
    const captain = await workshop().profileModules({
      id: userId,
      name: "Skater",
      roles: [teamRole, captainRole],
      permissions: "0",
    });
    expect(captain).toMatchObject({ settings: false, gameday: true });
    const manager = await workshop().profileModules({
      id: userId,
      name: "Skater",
      roles: [managerRole],
      permissions: "0",
    });
    expect(manager).toMatchObject({ settings: true, gameday: false });
  });

  it("tells the page who is a manager, which a Sharpener role does not make", async () => {
    await server();
    const manager = async (roles: string[], permissions = "0") =>
      (
        await workshop().profileModules({
          id: userId,
          name: "Skater",
          roles,
          permissions,
        })
      ).manager;
    expect({
      manager: await manager([managerRole]),
      sharpener: await manager([operatorRole]),
      administrator: await manager([], "8"),
      captain: await manager([teamRole, captainRole]),
      player: await manager([teamRole]),
    }).toEqual({
      manager: true,
      sharpener: false,
      administrator: true,
      captain: false,
      player: false,
    });
  });
});
