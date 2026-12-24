import { runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  LEAGUE_NOT_FOLLOWING,
  LEAGUE_NOT_OFFERED,
  SETTINGS_STALE,
} from "../src/copy";
import type { Actor } from "../src/settings";
import { LEAGUE_SOURCES } from "../src/team/league/sources";
import { teamModule } from "../src/team/module";
import { admin, failure, guildId, userId, workshop } from "./helpers";
import { SCHEDULE_ONLY, withScheduleOnlySource } from "./schedule-only-source";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";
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
const person = (n: number, roles: string[]): Actor => ({
  id: `1000000000000002${String(n).padStart(2, "0")}`,
  name: `Player ${n}`,
  roles,
  permissions: "0",
});
const captain = person(1, [teamRole, captainRole]);
const player = person(2, [teamRole]);
const manager = person(3, [managerRole]);
const rival = person(4, [otherRole, captainRole]);
/** A Captain who is also a manager keeps the dashboard. */
const lead = person(5, [teamRole, captainRole, managerRole]);
const ONLY_MANAGER = "Only a manager can do this.";

async function server(on: boolean) {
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
      team: {
        quietStart: "22:00",
        quietEnd: "08:00",
      },
    });
    state.storage.kv.put("modules", { team: { on, at: 0, by: "test" } });
  });
}
const register = (actor: Actor) =>
  workshop().profileMutation(actor, {
    requestId: crypto.randomUUID(),
    action: "profile-save",
    name: actor.name,
    number: "9",
    team: "Independent",
    preferredHollow: "radius-1_2",
    currentHollow: "radius-1_2",
    currentHollowConfirmed: true,
  });
const send = (who: Actor, body: Record<string, unknown>, requestId?: string) =>
  workshop().submitTeam(who, {
    requestId: requestId ?? crypto.randomUUID(),
    ...body,
  });
const refused = async (who: Actor, body: Record<string, unknown>) => {
  const outcome = await send(who, body);
  return "error" in outcome ? outcome.error : "";
};
const section = async (
  who: Actor,
  id: string,
  values: Record<string, unknown>,
) => {
  const outcome = await workshop().submitSettings(who, guildId, {
    requestId: crypto.randomUUID(),
    action: "settings-section",
    section: id,
    values,
  });
  return "error" in outcome ? outcome.error : "";
};
const gameCount = () =>
  runInDurableObject(
    workshop(),
    (_, state) =>
      state.storage.sql
        .exec<{ n: number }>("SELECT COUNT(*) n FROM games")
        .one().n,
  );
const newGame = (teamId: string) => ({
  action: "game-add",
  teamId,
  date: "2030-01-15",
  time: "19:00",
  opponent: "Visitors",
  rink: "Rink 1",
});

describe("team action dispatcher", () => {
  it("refuses everything while Teams is off", async () => {
    await server(false);
    for (const action of ["game-add", "rank-set", "positions"])
      expect(await refused(admin, { action })).toBe("Teams are off.");
    expect(await section(admin, "teams", { autoRollover: true })).toContain(
      "Teams are off",
    );
  });

  it("checks the tier of each game write", async () => {
    await server(true);
    for (const who of [captain, player, manager, rival, lead])
      await register(who);
    // Captains and Alternates work in Discord and Game Day: the dashboard route is for managers.
    expect(await refused(player, newGame("t1"))).toBe(ONLY_MANAGER);
    expect(await refused(rival, newGame("t1"))).toBe(ONLY_MANAGER);
    expect(await refused(captain, newGame("t1"))).toBe(ONLY_MANAGER);
    expect(await gameCount()).toBe(0);
    const added = await send(lead, newGame("t1"));
    expect(added).toMatchObject({ result: { saved: true } });
    const gameId = (added as { result: { gameId: string } }).result.gameId;
    for (const action of [
      { action: "game-cancel", id: gameId },
      { action: "game-edit", id: gameId, rink: "Rink 2" },
      { action: "game-restore", id: gameId },
      { action: "game-delete", id: gameId },
      { action: "result-enter", id: gameId, goalsFor: 1, goalsAgainst: 0 },
      { action: "sync-now", teamId: "t1" },
      { action: "settings-team", teamId: "t1", useDefaults: true },
    ])
      for (const who of [captain, rival])
        expect(await refused(who, action), action.action).toBe(ONLY_MANAGER);
    expect(
      await refused(lead, { action: "game-edit", id: gameId, rink: "Rink 2" }),
    ).toBe("");
    expect(await refused(lead, { action: "game-cancel", id: gameId })).toBe("");
    expect(await refused(manager, { action: "game-restore", id: gameId })).toBe(
      "",
    );
    expect(await refused(manager, { action: "game-cancel", id: gameId })).toBe(
      "",
    );
    expect(await refused(manager, { action: "game-delete", id: gameId })).toBe(
      "",
    );
    expect(await gameCount()).toBe(0);
    expect(await refused(manager, newGame("t2"))).toBe("");
  });

  it("leaves a Captain the actions that have no Discord or Game Day screen yet", async () => {
    await server(true);
    await register(captain);
    // These reach their own checks, not the manager refusal.
    for (const action of ["post-retry", "league-decide"])
      expect(await refused(captain, { action, id: "gone" }), action).not.toBe(
        ONLY_MANAGER,
      );
  });

  it("answers a duplicate request once", async () => {
    await server(true);
    await register(lead);
    const id = crypto.randomUUID();
    const first = await send(lead, newGame("t1"), id);
    const again = await send(lead, newGame("t1"), id);
    expect(again).toEqual(first);
    expect(await gameCount()).toBe(1);
    expect(await refused(lead, { ...newGame("t1"), requestId: "x" })).toBe(
      "This request is out of date.",
    );
  });

  it("refuses the team settings actions that moved to settings sections", async () => {
    await server(true);
    for (const action of [
      "settings-defaults",
      "quiet-hours",
      "alerts-channel",
      "season-auto",
      "league-scope",
    ])
      expect(await refused(admin, { action }), action).not.toBe("");
  });
  it("refuses an unknown action and a stale edit of a deleted game", async () => {
    await server(true);
    await register(lead);
    expect(await refused(lead, { action: "nope" })).toBe("Unknown action.");
    expect(await refused(lead, { action: "game-edit", id: "gone" })).toBe(
      "Game not found.",
    );
  });

  it("limits quiet hours and server defaults to managers, and team settings to the team's C/A", async () => {
    await server(true);
    for (const who of [captain, manager, rival, lead]) await register(who);
    const hours = { quietStart: "23:00", quietEnd: "07:00" };
    expect(await section(captain, "time", hours)).toContain("manager");
    expect(await section(manager, "time", hours)).toBe("");
    const stored = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.kv.get<{ team: { quietStart: string } }>("settings")?.team
          .quietStart,
    );
    expect(stored).toBe("23:00");
    expect(
      await section(captain, "teams", { messages: { max_lines: 2 } }),
    ).toContain("manager");
    expect(
      await section(manager, "teams", { messages: { max_lines: 2 } }),
    ).toBe("");
    const own = {
      action: "settings-team",
      teamId: "t1",
      patch: { max_lines: 3 },
    };
    expect(await refused(rival, own)).toBe(ONLY_MANAGER);
    expect(await refused(captain, own)).toBe(ONLY_MANAGER);
    expect(await refused(lead, own)).toBe("");
    expect(
      await refused(lead, {
        action: "settings-team",
        teamId: "t1",
        useDefaults: true,
      }),
    ).toBe("");
  });

  it("does not save one team's messages over a colleague's", async () => {
    await server(true);
    const save = (value: number, opened: number) =>
      refused(manager, {
        action: "settings-team",
        teamId: "t1",
        patch: { max_lines: value },
        base: { max_lines: opened, min_dressed: 1 },
      });
    await refused(manager, {
      action: "settings-team",
      teamId: "t1",
      useDefaults: true,
    });
    expect(
      await refused(manager, {
        action: "settings-team",
        teamId: "t1",
        patch: { max_lines: 3 },
      }),
    ).toBe("");
    expect(await save(2, 4)).toBe(SETTINGS_STALE);
    // Only the changed columns are compared.
    expect(await save(2, 3)).toBe("");
  });

  it("moves rank and positions writes here and still answers the old names", async () => {
    await server(true);
    await register(player);
    const personId = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ person_id: string }>(
            "SELECT person_id FROM profiles WHERE discord_id = ?",
            player.id,
          )
          .one().person_id,
    );
    const set = { teamId: "t1", personId, rank: "alternate" };
    expect(await refused(captain, { action: "rank-set", ...set })).not.toBe("");
    expect(await refused(admin, { action: "rank-set", ...set })).toBe("");
    expect(
      await refused(admin, { action: "rank-clear", teamId: "t1", personId }),
    ).toBe("");
    expect(
      await failure((w) =>
        w.profileMutation(admin, {
          requestId: crypto.randomUUID(),
          action: "team-rank-set",
          ...set,
        }),
      ),
    ).toBe("");
    const positions = { kind: "skater", C: 1, W: 2, D: 3 };
    expect(await refused(player, { action: "positions", positions })).toBe("");
    expect(
      await failure((w) =>
        w.profileMutation(player, {
          requestId: crypto.randomUUID(),
          action: "positions-save",
          positions,
        }),
      ),
    ).toBe("");
  });
});

describe("deleting a team that has games", () => {
  const remove = (id: string) =>
    failure((w) =>
      w.profileMutation(admin, {
        requestId: crypto.randomUUID(),
        action: "team-delete",
        id,
      }),
    );
  it("refuses while a game is still to be played, then deletes the finished ones with the team", async () => {
    await server(true);
    await register(lead);
    const added = await send(lead, newGame("t1"));
    const gameId = (added as { result: { gameId: string } }).result.gameId;
    expect(await remove("t1")).toBe(
      "Finish or cancel this team's games first.",
    );
    expect(await gameCount()).toBe(1);
    await send(lead, { action: "game-cancel", id: gameId });
    expect(await remove("t1")).toBe("");
    expect(await gameCount()).toBe(0);
    const teams = await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("SELECT 1 FROM teams WHERE id = 't1'").toArray(),
    );
    expect(teams).toHaveLength(0);
  });
});

describe("team routes while Teams is off", () => {
  const call = async (
    path: string,
    method = "GET",
    extra: Record<string, unknown> = {},
  ) => {
    vi.setSystemTime(Date.now() + 61_000);
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Skater" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "32" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
    const session = await signedIn({ id: userId, name: "Skater" });
    return SELF.fetch(`https://sharpen.example${path}&guild=${guildId}`, {
      method,
      headers: {
        Cookie: session.cookie,
        ...(method === "POST"
          ? {
              Origin: "https://sharpen.example",
              "Content-Type": "application/json",
              "X-CSRF-Token": session.csrf,
            }
          : {}),
      },
      ...(method === "POST"
        ? {
            body: JSON.stringify({
              requestId: crypto.randomUUID(),
              action: "game-add",
              ...extra,
            }),
          }
        : {}),
    });
  };
  it("answers 400 Teams are off on every route", async () => {
    await server(false);
    const routes: [string, string][] = [
      ["/api/team/overview?", "GET"],
      ["/api/team/games?", "GET"],
      ["/api/team/game?id=x", "GET"],
      ["/api/team/team?id=t1", "GET"],
      ["/api/team/season?id=77", "GET"],
      ["/api/team/action?", "POST"],
    ];
    for (const [path, method] of routes) {
      expectLogs("request_failed:input");
      const response = await call(path, method);
      expect([path, response.status]).toEqual([path, 400]);
      expect(await response.json()).toMatchObject({
        error: "Teams are off.",
      });
    }
  });
  it("opts into complete calendar searches without changing the legacy game list", async () => {
    await server(true);
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(`WITH RECURSIVE season(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM season WHERE n<301)
        INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, source, opponent,created_at,updated_at)
        SELECT 'g'||n, 't1', n, n+1, 'America/Los_Angeles', '2026-12-09','12:00','manual', CASE n WHEN 301 THEN 'Orcas' ELSE 'Wolves' END,0,0 FROM season`);
    });
    const response = await call(
      "/api/team/games?calendar=1&when=past&q=orcas&team=t1&page=2",
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      games: [{ id: "g301" }],
      page: { past: 1, upcoming: 0, pages: 1, number: 1 },
    });
    const legacy = await call("/api/team/games?when=past&q=orcas&team=t1");
    const body = await legacy.json<{ page?: unknown; games: unknown[] }>();
    expect(body.page).toBeUndefined();
    expect(body.games).toHaveLength(300);
  });

  it("names the field of a refused action", async () => {
    await server(true);
    expectLogs("request_failed:input");
    const response = await call("/api/team/action?", "POST");
    expect(response.status).toBe(400);
    const body = (await response.json()) as { field?: string };
    expect(typeof body.field).toBe("string");
  });

  it("refuses, on the league route, a source that takes a link on any host, for an administrator too", async () => {
    await server(true);
    const sources = LEAGUE_SOURCES as unknown as Record<string, unknown>;
    sources.cal = {
      ...LEAGUE_SOURCES.khl,
      id: "cal",
      hosts: { perLink: true },
    };
    try {
      expectLogs("request_failed:input");
      const response = await call("/api/team/league-source?", "POST", {
        teamId: "t1",
        source: "cal",
      });
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: string }).error).toBe(
        "Choose a league.",
      );
    } finally {
      delete sources.cal;
    }
  });

  it("refuses sync and a roster upload through the routes where the team's league does not offer them", async () => {
    await server(true);
    await register(manager);
    const seed = (source: string | null) =>
      runInDurableObject(workshop(), (_, state) => {
        state.storage.sql.exec("DELETE FROM team_league_sources");
        if (source)
          state.storage.sql.exec(
            "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('t1', ?, 'test', 0)",
            source,
          );
      });
    const upload = async (kind: string) => {
      const outcome = await workshop().teamUpload(manager, {
        requestId: crypto.randomUUID(),
        teamId: "t1",
        kind,
        text: "x",
      });
      return "error" in outcome ? outcome.error : "";
    };
    // No league: a stale Sync now press is answered in words about the task.
    await seed(null);
    expect(await refused(manager, { action: "sync-now", teamId: "t1" })).toBe(
      LEAGUE_NOT_FOLLOWING,
    );
    // A league that reads a schedule only: no roster file.
    await withScheduleOnlySource(async () => {
      await seed(SCHEDULE_ONLY);
      expect(await upload("roster")).toBe(LEAGUE_NOT_OFFERED);
      expect(await upload("schedule")).not.toBe(LEAGUE_NOT_OFFERED);
      // A league with a source but no linked team: Sync now is refused too.
      expect(await refused(manager, { action: "sync-now", teamId: "t1" })).toBe(
        LEAGUE_NOT_FOLLOWING,
      );
    });
  });

  it("lets only an administrator set the fetch scope, and a quiet hours save keeps it", async () => {
    await server(true);
    for (const who of [captain, manager]) await register(who);
    // The choice only means something while a team follows a league.
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES ('fetcher', 'Fetcher')",
      );
      state.storage.sql.exec(
        "INSERT OR REPLACE INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('fetcher', 'khl', 'test', 0)",
      );
    });
    const scope = (who: Actor, value: string) =>
      section(who, "teams", { fetchScope: value });
    expect(await scope(manager, "schedule")).toContain("administrator");
    expect(await scope(admin, "everything")).toContain("Pick");
    expect(await scope(admin, "schedule")).toBe("");
    expect(
      await section(manager, "time", {
        quietStart: "23:00",
        quietEnd: "07:00",
      }),
    ).toBe("");
    const stored = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.kv.get<{ team: { fetchScope: string } }>("settings")?.team
          .fetchScope,
    );
    expect(stored).toBe("schedule");
  });

  it("checks the tier of a league decision on the server", async () => {
    await server(true);
    for (const who of [captain, player, manager]) await register(who);
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT OR REPLACE INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES ('r1', NULL, 't1', 'edited', 'game:x', 'rink', '{\"league\":\"A\",\"yours\":\"B\"}', 1, 1)",
      );
    });
    const decide = (decision: string) => ({
      action: "league-decide",
      id: "r1",
      decision,
    });
    expect(await refused(player, decide("keep"))).toContain("manager");
    expect(await refused(captain, decide("keep"))).toContain("manager");
    expect(await refused(manager, decide("later"))).toContain("Keep ours");
    expect(await refused(manager, decide("keep"))).toBe("");
    expect(await refused(manager, decide("keep"))).toContain("Already");
  });

  it("shows the League page to managers only", async () => {
    await server(true);
    for (const who of [captain, manager]) await register(who);
    expect(await workshop().teamLeague(captain)).toBeNull();
    expect(await workshop().teamLeague(manager)).toBeNull();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "INSERT OR REPLACE INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('t1', 'khl', 'test', 0)",
      ),
    );
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES ('r-zone', NULL, 't1', 'edited', 'game:x', 'time', ?, 1, 1)",
        JSON.stringify({
          key: "1797125400",
          source: "league",
          league: "2026-12-12 20:30",
          yours: "2026-12-12 21:00",
        }),
      );
    });
    expect(await workshop().teamLeague(manager)).toMatchObject({
      connection: { admin: false, scope: "full" },
      teams: [],
      held: [{ id: "r-zone", leagueAt: 1797125400 }],
    });
  });
});
