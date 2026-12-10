import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => {
  restore();
  vi.useRealTimers();
});

const teamRole = "100000000000000031";
const otherRole = "100000000000000032";
const captainRole = "100000000000000041";
const managerRole = "100000000000000043";
const operatorRole = "100000000000000044";
const actor = (id: string, roles: string[], permissions = "0"): Actor => ({
  id,
  name: id,
  roles,
  permissions,
});
const manager = actor("100000000000000205", [managerRole]);
const administrator = actor("100000000000000206", [], "8");
const refused = [
  ["a player", actor("100000000000000207", [teamRole])],
  [
    "a Captain who is not a manager",
    actor("100000000000000208", [teamRole, captainRole]),
  ],
  ["a Sharpener", actor("100000000000000209", [operatorRole])],
  ["a member with no role", actor("100000000000000210", [])],
] as const;
const at = (iso: string) => Date.parse(iso) / 1000;
const GAME = "g".repeat(36);
const OTHER = "h".repeat(36);

const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    run(state.storage.sql, state.storage),
  );

async function seed(teamOn = true) {
  await workshop().bootstrap(guildId);
  await inServer((sql, storage) => {
    for (const table of ["games", "team_roles", "teams"])
      sql.exec(`DELETE FROM ${table}`);
    for (const [id, name, role] of [
      ["t1", "Blue Team", teamRole],
      ["t2", "Red Team", otherRole],
    ]) {
      sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, name);
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        id,
        role,
      );
    }
    for (const [id, team, startsAt] of [
      [GAME, "t1", at("2030-01-02T05:30:00Z")],
      [OTHER, "t2", at("2030-01-02T06:30:00Z")],
    ] as const)
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, rink, locker_room, jersey, source, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '21:30', 'Wolves', 'Rink 2', '3', 'dark', 'manual', 'scheduled', 0, 0)`,
        id,
        team,
        startsAt,
        startsAt + 3600,
      );
    storage.kv.put("guild-id", guildId);
    storage.kv.put("settings", {
      ...(storage.kv.get<object>("settings") ?? {}),
      timeZone: "America/Los_Angeles",
      managerRoleIds: [managerRole],
      captainRoleId: captainRole,
      operatorRoleId: operatorRole,
    });
    storage.kv.put(
      "modules",
      teamOn ? { team: { on: true, at: 0, by: "test" } } : {},
    );
  });
  vi.setSystemTime(at("2030-01-01T20:00:00Z") * 1000);
}

describe("the manager's overview read", () => {
  it.each([
    ["a manager", manager],
    ["an administrator", administrator],
  ])(
    "gives %s every team's games and the likely-suspension count",
    async (_, who) => {
      await seed();
      const view = await workshop().teamManagerOverview(who);
      expect(view).toEqual({
        today: "2030-01-01",
        teams: [
          { id: "t1", name: "Blue Team", logo: null },
          { id: "t2", name: "Red Team", logo: null },
        ],
        games: [
          expect.objectContaining({ id: GAME, teamId: "t1" }),
          expect.objectContaining({ id: OTHER, teamId: "t2" }),
        ],
        likelySuspensions: 0,
      });
    },
  );

  it("matches the games the operator's Overview reads", async () => {
    await seed();
    const { likelySuspensions: _, ...rest } =
      (await workshop().teamManagerOverview(manager)) ?? {};
    expect(rest).toEqual(await workshop().teamOverviewGames(manager));
  });

  it("carries no sharpening keys and no contact details", async () => {
    await seed();
    const view = await workshop().teamManagerOverview(manager);
    const keys = new Set<string>();
    const walk = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object")
        for (const [key, inner] of Object.entries(value)) {
          keys.add(key);
          walk(inner);
        }
    };
    walk(view);
    expect([...keys].sort()).toEqual(
      [
        "counts",
        "date",
        "games",
        "id",
        "in",
        "jersey",
        "kind",
        "likelySuspensions",
        "lineup",
        "lockerRoom",
        "logo",
        "maybe",
        "name",
        "noReply",
        "opponent",
        "out",
        "postFailed",
        "rink",
        "startsAt",
        "teamId",
        "teams",
        "time",
        "today",
      ].sort(),
    );
    for (const key of keys)
      expect(key).not.toMatch(
        /ring|session|hollow|request|equipment|phone|email|roles?$/i,
      );
  });

  it.each(refused)("refuses %s", async (_, who) => {
    await seed();
    expect(await workshop().teamManagerOverview(who)).toBeNull();
  });

  it("is gated while the team module is off", async () => {
    await seed(false);
    await expect(workshop().teamManagerOverview(manager)).rejects.toThrow();
  });
});
