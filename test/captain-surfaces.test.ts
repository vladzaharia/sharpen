import { runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import { teamModule } from "../src/team/module";
import { errorControls } from "../src/workshop";
import { guildId, userId, workshop } from "./helpers";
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
  const cookie = `sharpen_session=${await signCookie({ id: userId, name: "Skater", csrf, expires: Date.now() + 600000 }, "test-session-secret-at-least-32-characters")}`;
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
  "/api/team/game?id=x",
  "/api/team/team?id=t1",
  "/api/team/players?team=t1",
];

describe("the dashboard routes by rank", () => {
  it("refuses each rank its own reads and actions", async () => {
    await server();
    for (const rank of restricted)
      for (const path of ["/api/team/overview", ...reads]) {
        // A Sharpener's own navigation reads the overview.
        if (rank === "sharpener" && path === "/api/team/overview") {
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
    for (const rank of allowed)
      for (const path of [
        "/api/team/overview",
        ...reads.filter((read) => !read.includes("game?")),
      ]) {
        const response = await call(rank, path);
        expect([rank, path, response.status === 403]).toEqual([
          rank,
          path,
          false,
        ]);
      }
    // A player's own games, and the reads that refuse inside, stay open to their holders.
    for (const rank of ["player", "captain", "alternate"]) {
      expect([rank, (await call(rank, "/api/team/me")).status]).toEqual([
        rank,
        200,
      ]);
      expect(
        (await call(rank, "/api/team/discipline?team=t1")).status,
      ).not.toBe(403);
    }

    // Actions: every restricted rank is refused with exactly the one message, and nothing is written.
    expectLogs("request_failed:input");
    for (const rank of restricted)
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
    for (const rank of allowed)
      expect([
        rank,
        (await call(rank, "/api/team/action", newGame)).status,
      ]).toEqual([rank, 200]);

    // Team setup is manager and administrator work, not a Sharpener's.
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

    // Game Day is theirs: a Captain and an Alternate read it, others are not Captains.
    for (const rank of ["captain", "alternate", "both"])
      expect([rank, (await call(rank, "/api/gameday/today")).status]).toEqual([
        rank,
        200,
      ]);
    expect((await call("player", "/api/gameday/today")).status).toBe(403);
  });

  it("keeps a Captain's own team scope on the actions that have no Discord or Game Day screen", async () => {
    await server();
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
    expect(urls(false)).toContain("/apps/gameday");
    expect(urls(false)).not.toContain("/league");
    expect(urls(true)).toContain("/league");
    expect(urls(true)).not.toContain("/apps/gameday");
    // Without an actor to ask, the refusal offers the profile and no dashboard link.
    const unknown = JSON.stringify(errorControls("tm:alert:abc:apply"));
    expect(unknown).toContain("profile:view");
    expect(unknown).not.toMatch(/apps\/gameday|\/league/);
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
});
