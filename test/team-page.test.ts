import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Access } from "../src/core/access";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import { DEFAULT_SETTINGS } from "../src/settings";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import {
  acceptSuggestions,
  dismissSuggestion,
  isStrong,
  recordChannelCheck,
  saveChannel,
  saveRoles,
  teamLinks,
} from "../src/team-links";
import { namespace } from "./helpers";

const manager = { manager: true, sharpener: true } as Access;
const reader = { manager: false, sharpener: true } as Access;
const settings = { ...DEFAULT_SETTINGS, captainRoleId: "100000000000000900" };
const role = (n: number) => `1000000000000001${String(n).padStart(2, "0")}`;
const chan = (n: number) => `1000000000000002${String(n).padStart(2, "0")}`;

let sequence = 0;
async function inServer<T>(
  withTeams: boolean,
  run: (sql: SqlStorage, teams: [string, string]) => T,
): Promise<T> {
  const stub = namespace().getByName(`team-page-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    if (withTeams) runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    // The registered team module migrates every new server; a server without the tables is one it could not migrate.
    else
      for (const table of [
        "team_rank_overrides",
        "link_suggestions",
        "team_audit",
      ])
        state.storage.sql.exec(`DROP TABLE IF EXISTS ${table}`);
    const profiles = new Profiles(state.storage.sql);
    const blue = profiles.saveTeam({ name: "Blue" });
    const red = profiles.saveTeam({ name: "Red" });
    return run(state.storage.sql, [blue, red]);
  });
}
const view = (sql: SqlStorage, access = manager) =>
  teamLinks(sql, access, settings, []);
const stampOf = (sql: SqlStorage, id: string) =>
  view(sql).links.find((link) => link.id === id)?.stamp;
const suggestion = (
  sql: SqlStorage,
  kind: string,
  team: string,
  target: string,
  confidence: number,
  evidence: string[],
) =>
  sql.exec(
    "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES (?, ?, ?, ?, ?, 'system', 1)",
    kind,
    team,
    target,
    confidence,
    JSON.stringify(evidence),
  );

describe("team page links", () => {
  it("moves a role only when asked and refuses rank roles", () =>
    inServer(true, (sql, [blue, red]) => {
      saveRoles(sql, manager, settings, "a", {
        teamId: blue,
        roleIds: [role(1)],
        expected: stampOf(sql, blue),
      });
      const attempt = (move?: boolean) =>
        saveRoles(sql, manager, settings, "a", {
          teamId: red,
          roleIds: [role(1)],
          expected: stampOf(sql, red),
          move,
        });
      expect(() => attempt()).toThrow("That role belongs to Blue.");
      attempt(true);
      const links = view(sql).links;
      expect(links.find((l) => l.id === blue)?.roles).toEqual([]);
      expect(links.find((l) => l.id === red)?.roles.map((r) => r.id)).toEqual([
        role(1),
      ]);
      expect(() =>
        saveRoles(sql, manager, settings, "a", {
          teamId: red,
          roleIds: [settings.captainRoleId],
          expected: stampOf(sql, red),
        }),
      ).toThrow("A rank role cannot be a team role.");
    }));

  it("rejects a stale write and a reader's write", () =>
    inServer(true, (sql, [blue]) => {
      const before = stampOf(sql, blue);
      saveRoles(sql, manager, settings, "a", {
        teamId: blue,
        roleIds: [role(1)],
        expected: before,
      });
      expect(() =>
        saveRoles(sql, manager, settings, "b", {
          teamId: blue,
          roleIds: [role(2)],
          expected: before,
        }),
      ).toThrow(/^Changed by .* just now\.$/);
      expect(() =>
        saveChannel(
          sql,
          manager,
          "b",
          { teamId: blue, channelId: chan(1), expected: before },
          "ok",
        ),
      ).toThrow(/Changed by/);
      expect(() =>
        saveRoles(sql, reader, settings, "b", {
          teamId: blue,
          roleIds: [],
          expected: stampOf(sql, blue),
        }),
      ).toThrow("Only a manager");
      expect(view(sql, reader).manager).toBe(false);
    }));

  it("stores the channel permission state as a conflict and a check clears it", () =>
    inServer(true, (sql, [blue, red]) => {
      const save = (team: string, channelId: string, state: never) =>
        saveChannel(
          sql,
          manager,
          "a",
          { teamId: team, channelId, expected: stampOf(sql, team) },
          state,
        );
      const conflict = (team: string) =>
        view(sql).links.find((l) => l.id === team)?.channelConflict;
      save(blue, chan(1), "ok" as never);
      expect(conflict(blue)).toBeNull();
      save(blue, chan(2), "public" as never);
      expect(conflict(blue)).toBeNull();
      save(blue, chan(3), "no-access" as never);
      expect(conflict(blue)).toBe("no-access");
      recordChannelCheck(sql, manager, blue, "ok");
      expect(conflict(blue)).toBeNull();
      recordChannelCheck(sql, manager, blue, "missing");
      expect(conflict(blue)).toBe("deleted");
      expect(() => save(red, chan(3), "ok" as never)).toThrow(
        "That channel belongs to Blue.",
      );
    }));

  it("counts a team's scheduled posts through its game, whatever channel they are in", () =>
    inServer(true, (sql, [blue, red]) => {
      const save = (channelId: string | null) =>
        saveChannel(
          sql,
          manager,
          "a",
          { teamId: blue, channelId, expected: stampOf(sql, blue) },
          "ok",
        );
      for (const [team, game] of [
        [blue, "gb"],
        [red, "gr"],
      ] as const) {
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
           VALUES (?, ?, 9, 9, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
          game,
          team,
        );
        sql.exec(
          "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject) VALUES (?, 'x', ?, 9, 1, 1, 'team', ?)",
          `game:${game}:card`,
          chan(9),
          game,
        );
      }
      save(chan(1));
      const links = view(sql).links;
      expect(links.find((l) => l.id === blue)?.posts).toBe(1);
      expect(links.find((l) => l.id === red)?.posts).toBe(1);
      // Saving or clearing a channel leaves the posts to the resolver (`followChannels`).
      save(null);
      expect(
        sql
          .exec(
            "SELECT COUNT(*) n FROM posts WHERE channel_id = ? AND active = 1",
            chan(9),
          )
          .one().n,
      ).toBe(2);
    }));

  it("accepts only strong suggestions in bulk and skips taken targets", () =>
    inServer(true, (sql, [blue, red]) => {
      expect(isStrong(["role-access"], 0.1)).toBe(true);
      expect(isStrong(["name"], 0.95)).toBe(true);
      expect(isStrong(["name"], 0.9)).toBe(false);
      expect(isStrong(["role"], 0.75)).toBe(true);
      expect(isStrong(["number"], 1)).toBe(false);
      suggestion(sql, "team-role", blue, role(1), 1, ["name"]);
      suggestion(sql, "team-role", red, role(2), 0.5, ["number"]);
      suggestion(sql, "team-channel", blue, chan(1), 0.3, ["role-access"]);
      suggestion(sql, "team-channel", red, chan(1), 0.3, ["role-access"]);
      const open = view(sql).suggestions;
      expect(open.filter((s) => s.strong)).toHaveLength(3);
      const applied = acceptSuggestions(sql, manager, settings, "a", {
        ownChannels: [chan(1)],
        items: [...open]
          .sort((a, b) => Number(b.teamId === blue) - Number(a.teamId === blue))
          .map((s) => ({
            kind: s.kind,
            teamId: s.teamId,
            targetRef: s.targetRef,
          })),
      });
      expect(applied).toBe(2);
      const links = view(sql).links;
      expect(links.find((l) => l.id === blue)?.roles).toHaveLength(1);
      expect(links.find((l) => l.id === blue)?.channelId).toBe(chan(1));
      expect(links.find((l) => l.id === red)?.roles).toEqual([]);
      expect(links.find((l) => l.id === red)?.channelId).toBeNull();
      expect(() =>
        acceptSuggestions(sql, reader, settings, "a", { items: [] }),
      ).toThrow("Only a manager");
      dismissSuggestion(sql, manager, "a", {
        kind: "team-role",
        teamId: red,
        targetRef: role(2),
      });
      expect(view(sql).suggestions.some((s) => s.targetRef === role(2))).toBe(
        false,
      );
    }));

  it("refuses to accept a suggestion for a rank role", () =>
    inServer(true, (sql, [blue]) => {
      suggestion(sql, "team-role", blue, settings.captainRoleId, 1, ["name"]);
      expect(() =>
        acceptSuggestions(sql, manager, settings, "a", {
          items: [
            {
              kind: "team-role",
              teamId: blue,
              targetRef: settings.captainRoleId,
            },
          ],
        }),
      ).toThrow("A rank role cannot be a team role.");
      expect(view(sql).links.find((l) => l.id === blue)?.roles).toEqual([]);
    }));

  it("shows no suggestions and no checklist until the team tables and module exist", () =>
    inServer(false, (sql) => {
      const page = view(sql);
      expect(page.suggestions).toEqual([]);
      expect(page.setup).toBeNull();
      expect(page.links).toHaveLength(2);
      expect(() =>
        acceptSuggestions(sql, manager, settings, "a", { items: [] }),
      ).toThrow("There are no suggestions.");
      expect(() => dismissSuggestion(sql, manager, "a", {})).not.toThrow();
    }));

  it("shows the checklist only while no team of the registered module has a role", () =>
    inServer(true, (sql, [blue]) => {
      const teamModule = [{ id: "team" }] as never;
      expect(teamLinks(sql, manager, settings, []).setup).toBeNull();
      expect(teamLinks(sql, manager, settings, teamModule).setup).toEqual({
        captainRoleId: settings.captainRoleId,
        alternateRoleId: "",
      });
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, '100000000000000077', 'test', 0)",
        blue,
      );
      expect(teamLinks(sql, manager, settings, teamModule).setup).toBeNull();
    }));
});
