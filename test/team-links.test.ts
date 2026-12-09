import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { clear, confirm, markConflict, suggest } from "../src/core/links";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { teamModal, teamsMessage } from "../src/discord-profiles";
import { Profiles } from "../src/profiles";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

let sequence = 0;
/** A fresh server with the team tables, and two teams. */
async function inServer<T>(
  run: (sql: SqlStorage, profiles: Profiles, teams: [string, string]) => T,
): Promise<T> {
  const stub = namespace().getByName(`team-links-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const profiles = new Profiles(state.storage.sql);
    const blue = profiles.saveTeam({ name: "Blue" });
    const red = profiles.saveTeam({ name: "Red" });
    return run(state.storage.sql, profiles, [blue, red]);
  });
}
const rows = (sql: SqlStorage, query: string, ...bindings: unknown[]) =>
  sql.exec(query, ...(bindings as [])).toArray();
const refused = (run: () => unknown, message: string) =>
  expect(run).toThrow(message);

describe("team links", () => {
  it("lets one team hold many roles and refuses a role another team holds", () =>
    inServer((sql, _, [blue, red]) => {
      confirm(sql, "team-role", blue, "role-a", "actor");
      confirm(sql, "team-role", blue, "role-b", "actor");
      refused(
        () => confirm(sql, "team-role", red, "role-a", "actor"),
        "That role belongs to Blue.",
      );
      expect(() =>
        sql.exec(
          "INSERT INTO team_roles VALUES (?, 'role-a', 'x', 0, NULL)",
          red,
        ),
      ).toThrow();
      expect(
        rows(sql, "SELECT role_id FROM team_roles WHERE team_id = ?", blue),
      ).toHaveLength(2);
    }));

  it("keeps one channel per team and one team per channel", () =>
    inServer((sql, _, [blue, red]) => {
      confirm(sql, "team-channel", blue, "chan-a", "actor");
      refused(
        () => confirm(sql, "team-channel", red, "chan-a", "actor"),
        "That channel belongs to Blue.",
      );
      expect(() =>
        sql.exec("UPDATE teams SET channel_id = 'chan-a' WHERE id = ?", red),
      ).toThrow();
      confirm(sql, "team-channel", blue, "chan-b", "actor");
      expect(
        rows(sql, "SELECT channel_id FROM teams WHERE id = ?", blue),
      ).toEqual([{ channel_id: "chan-b" }]);
      markConflict(sql, "team-channel", blue, "deleted");
      expect(
        rows(sql, "SELECT channel_conflict c FROM teams WHERE id = ?", blue),
      ).toEqual([{ c: "deleted" }]);
      confirm(sql, "team-channel", blue, "chan-b", "actor");
      expect(
        rows(sql, "SELECT channel_conflict c FROM teams WHERE id = ?", blue),
      ).toEqual([{ c: null }]);
      clear(sql, "team-channel", blue, "actor");
      expect(
        rows(sql, "SELECT channel_id FROM teams WHERE id = ?", blue),
      ).toEqual([{ channel_id: null }]);
    }));

  it("records conflicts, audits each change and clears suggestions on confirm", () =>
    inServer((sql, _, [blue]) => {
      suggest(sql, "team-role", blue, [
        { targetRef: "role-a", confidence: 0.9, evidence: ["name"] },
        { targetRef: "role-b", confidence: 0.4, evidence: ["role"] },
      ]);
      suggest(sql, "team-role", blue, [
        { targetRef: "role-a", confidence: 0.8, evidence: ["name"] },
      ]);
      expect(rows(sql, "SELECT target_ref FROM link_suggestions")).toEqual([
        { target_ref: "role-a" },
      ]);
      confirm(sql, "team-role", blue, "role-a", "actor");
      expect(rows(sql, "SELECT * FROM link_suggestions")).toEqual([]);
      markConflict(sql, "team-role", blue, "deleted", "role-a");
      expect(rows(sql, "SELECT conflict FROM team_roles")).toEqual([
        { conflict: "deleted" },
      ]);
      clear(sql, "team-role", blue, "actor");
      expect(rows(sql, "SELECT * FROM team_roles")).toEqual([]);
      expect(
        rows(sql, "SELECT subject, before, after FROM team_audit ORDER BY id"),
      ).toEqual([
        { subject: "link:team-role", before: null, after: "role-a" },
        { subject: "link:team-role", before: "role-a", after: null },
      ]);
    }));

  it("keeps a dismissed suggestion dismissed", () =>
    inServer((sql, _, [blue]) => {
      suggest(sql, "team-role", blue, [
        { targetRef: "role-a", confidence: 0.9, evidence: ["name"] },
      ]);
      sql.exec(
        "UPDATE link_suggestions SET dismissed_by = 'm', dismissed_at = 1",
      );
      suggest(sql, "team-role", blue, [
        { targetRef: "role-a", confidence: 0.5, evidence: ["name"] },
      ]);
      expect(
        rows(sql, "SELECT dismissed_at d, confidence c FROM link_suggestions"),
      ).toEqual([{ d: 1, c: 0.9 }]);
    }));

  it("refuses a merged-away player as a link subject or target", () =>
    inServer((sql) => {
      sql.exec(
        "INSERT INTO people (id, merged_into) VALUES ('keep', NULL), ('gone', 'keep')",
      );
      refused(
        () =>
          suggest(sql, "player-account", "gone", [
            { targetRef: "100000000000000009", confidence: 1, evidence: [] },
          ]),
        "That player was merged.",
      );
      refused(
        () =>
          suggest(sql, "player-league", "keep", [
            { targetRef: "gone", confidence: 1, evidence: [] },
          ]),
        "That player was merged.",
      );
    }));
});

describe("team roles in the profile code", () => {
  it("writes team_roles, leaves role_id alone and keeps roles when a save sends none", () =>
    inServer((sql, profiles, [blue]) => {
      profiles.saveTeam(
        { id: blue, name: "Blue", roleId: "100000000000000011" },
        "actor",
      );
      expect(rows(sql, "SELECT role_id, confirmed_by FROM team_roles")).toEqual(
        [{ role_id: "100000000000000011", confirmed_by: "actor" }],
      );
      expect(rows(sql, "SELECT role_id FROM teams WHERE id = ?", blue)).toEqual(
        [{ role_id: null }],
      );
      profiles.saveTeam({ id: blue, name: "Blue Team" });
      expect(profiles.teams().find((t) => t.id === blue)?.role_ids).toEqual([
        "100000000000000011",
      ]);
      expect(JSON.stringify(teamsMessage(profiles.teams()))).toContain(
        "<@&100000000000000011>",
      );
      profiles.saveTeam({ id: blue, name: "Blue Team", roleId: null });
      expect(rows(sql, "SELECT * FROM team_roles")).toEqual([]);
      profiles.saveTeam({
        id: blue,
        roleId: "100000000000000011",
        name: "Blue Team",
      });
      profiles.deleteTeam(blue);
      expect(rows(sql, "SELECT * FROM team_roles")).toEqual([]);
    }));

  it("an empty roleId leaves the roles, null clears them", () =>
    inServer((sql, profiles, [blue]) => {
      profiles.saveTeam({
        id: blue,
        name: "Blue",
        roleId: "100000000000000011",
      });
      profiles.saveTeam({ id: blue, name: "Blue", roleId: "" });
      expect(rows(sql, "SELECT role_id FROM team_roles")).toHaveLength(1);
      profiles.saveTeam({ id: blue, name: "Blue", roleId: null });
      expect(rows(sql, "SELECT * FROM team_roles")).toEqual([]);
    }));

  it("sets, changes, keeps all roles when unchanged, and refuses an invalid or held role", () =>
    inServer((sql, profiles, [blue, red]) => {
      const ids = () =>
        rows(
          sql,
          "SELECT role_id FROM team_roles WHERE team_id = ? ORDER BY confirmed_at, role_id",
          blue,
        ).map((r) => r.role_id);
      profiles.saveTeam({
        id: blue,
        name: "Blue",
        roleId: "100000000000000011",
      });
      expect(ids()).toEqual(["100000000000000011"]);
      profiles.saveTeam({
        id: blue,
        name: "Blue",
        roleId: "100000000000000012",
      });
      expect(ids()).toEqual(["100000000000000012"]);
      confirm(sql, "team-role", blue, "100000000000000013", "actor");
      expect(ids()).toHaveLength(2);
      const first = profiles.teams().find((t) => t.id === blue)?.role_ids[0];
      profiles.saveTeam({ id: blue, name: "Blue", roleId: first });
      expect(ids()).toHaveLength(2);
      expect(() =>
        profiles.saveTeam({ id: blue, name: "Blue", roleId: "nope" }),
      ).toThrow("Choose a Discord role.");
      profiles.saveTeam({ id: red, name: "Red", roleId: "100000000000000014" });
      expect(() =>
        profiles.saveTeam({
          id: blue,
          name: "Blue",
          roleId: "100000000000000014",
        }),
      ).toThrow();
    }));

  it("the team modal has one role select defaulting to the first role", () => {
    const team = {
      id: "t",
      name: "Blue",
      role_ids: ["100000000000000011", "100000000000000012"],
      logo_emoji_id: null,
      logo_emoji_name: null,
      label_color: "#C3E8DE",
    };
    const modal = JSON.stringify(teamModal(team as never).data);
    expect(modal.match(/"type":6/g)).toHaveLength(1);
    expect(modal).toContain("100000000000000011");
    expect(modal).not.toContain("100000000000000012");
    expect(JSON.stringify(teamModal().data)).toContain('"type":6');
  });
});

describe("core-0002-people-teams", () => {
  const migration = CORE_MIGRATIONS.find(
    (m) => m.name === "core-0002-people-teams",
  );
  it("backfills team_roles from role_id and keeps role_id, rerunning safely", async () => {
    const stub = namespace().getByName("team-links-backfill");
    await runInDurableObject(stub, async (_, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "INSERT INTO teams (id, name, role_id, logo_emoji_id, logo_emoji_name) VALUES ('t1', 'Old', '100000000000000021', '100000000000000022', 'old')",
      );
      sql.exec("DELETE FROM team_roles");
      sql.exec("DELETE FROM _migrations WHERE name = 'core-0002-people-teams'");
      sql.exec("UPDATE teams SET logo_source = 'league'");
      runMigrations(state.storage, migration ? [migration] : []);
      expect(
        rows(sql, "SELECT team_id, role_id, confirmed_by FROM team_roles"),
      ).toEqual([
        {
          team_id: "t1",
          role_id: "100000000000000021",
          confirmed_by: "migration",
        },
      ]);
      expect(rows(sql, "SELECT role_id, logo_source FROM teams")).toEqual([
        { role_id: "100000000000000021", logo_source: "league" },
      ]);
    });
  });

  it("accepts the previous version's SQL on the migrated schema", async () => {
    const stub = namespace().getByName("team-links-previous");
    await runInDurableObject(stub, async (_, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "INSERT INTO teams (id, name, role_id, logo_emoji_id, logo_emoji_name, label_color) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, role_id=excluded.role_id, logo_emoji_id=excluded.logo_emoji_id, logo_emoji_name=excluded.logo_emoji_name, label_color=excluded.label_color",
        "t1",
        "Old",
        "100000000000000031",
        null,
        null,
        "#C3E8DE",
      );
      sql.exec("INSERT INTO members(id, name) VALUES ('m1', 'Mia')");
      sql.exec("INSERT INTO people(id) VALUES ('p1')");
      sql.exec(
        "INSERT INTO profiles(discord_id, person_id, roles) VALUES ('m1', 'p1', '[]')",
      );
      expect(
        rows(sql, "SELECT * FROM teams ORDER BY name COLLATE NOCASE"),
      ).toHaveLength(1);
      expect(
        rows(
          sql,
          `SELECT profiles.*, members.name AS discord_name, members.avatar, people.name, people.number, people.team_id, people.team_override
           FROM profiles JOIN people ON people.id=profiles.person_id JOIN members ON members.id=profiles.discord_id WHERE discord_id=?`,
          "m1",
        ),
      ).toHaveLength(1);
      expect(
        rows(
          sql,
          "SELECT profiles.discord_id FROM profiles JOIN members ON members.id=profiles.discord_id JOIN people ON people.id=profiles.person_id LEFT JOIN teams ON teams.id=people.team_id",
        ),
      ).toHaveLength(1);
    });
  });
});
