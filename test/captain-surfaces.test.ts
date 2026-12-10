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
    });
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
}

const csrf = "captain-surfaces-csrf";
/** A signed-in request from someone who holds exactly these roles. */
async function call(roles: string[], path: string, method = "GET") {
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/members/${userId}`))
      return Response.json({ roles, user: { username: "Skater" } });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: "0" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request");
  });
  const cookie = `sharpen_session=${await signCookie({ id: userId, name: "Skater", csrf, expires: Date.now() + 600000 }, "test-session-secret-at-least-32-characters")}`;
  const post = method === "POST";
  return SELF.fetch(
    `https://sharpen.example${path}${path.includes("?") ? "&" : "?"}guild=${guildId}`,
    {
      method,
      headers: {
        Cookie: cookie,
        ...(post
          ? {
              Origin: "https://sharpen.example",
              "Content-Type": "application/json",
              "X-CSRF-Token": csrf,
            }
          : {}),
      },
      ...(post
        ? {
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              action: "game-add",
              teamId: "t1",
              date: "2030-01-15",
              time: "19:00",
              opponent: "Visitors",
              rink: "Rink 1",
            }),
          }
        : {}),
    },
  );
}

const reads = [
  "/api/team/overview",
  "/api/team/games",
  "/api/team/game?id=x",
  "/api/team/team?id=t1",
  "/api/team/players?team=t1",
];

describe("/api/team reads by rank", () => {
  it("refuses a Captain or Alternate who holds no manager role", async () => {
    await server();
    for (const roles of [
      [teamRole, captainRole],
      [teamRole, alternateRole],
    ])
      for (const path of reads) {
        const response = await call(roles, path);
        expect([path, response.status]).toEqual([path, 403]);
        expect(await response.json()).toMatchObject({
          error: "Only a manager can see this.",
        });
      }
  });

  it("answers a manager, and a Captain who is also a manager", async () => {
    await server();
    for (const roles of [[managerRole], [teamRole, captainRole, managerRole]])
      for (const path of reads.filter((read) => !read.includes("game?"))) {
        const response = await call(roles, path);
        expect([
          path,
          response.status < 400 || response.status === 404,
        ]).toEqual([path, true]);
        expect(response.status).not.toBe(403);
      }
  });

  it("keeps a player's own games, and does not close the discipline read behind the manager refusal", async () => {
    await server();
    const own = await call([teamRole, captainRole], "/api/team/me");
    expect(own.status).toBe(200);
    const discipline = await call(
      [teamRole, captainRole],
      "/api/team/discipline?team=t1",
    );
    expect(discipline.status).not.toBe(403);
  });
});

describe("/api/team/action by rank", () => {
  it("refuses a Captain, accepts a Captain who is also a manager", async () => {
    await server();
    expectLogs("request_failed:input");
    const refused = await call(
      [teamRole, captainRole],
      "/api/team/action",
      "POST",
    );
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({
      error: "Only a manager can do this.",
    });
    const allowed = await call(
      [teamRole, captainRole, managerRole],
      "/api/team/action",
      "POST",
    );
    expect(allowed.status).toBe(200);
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
