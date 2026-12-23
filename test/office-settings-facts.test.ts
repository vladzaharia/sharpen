import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Access } from "../src/core/access";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { assigned } from "../src/core/sections";
import { Profiles } from "../src/profiles";
import { DEFAULT_SETTINGS } from "../src/settings";
import { settingsFacts } from "../src/settings-facts";
import { saveDefault } from "../src/team/defaults";
import { LEAGUE_SOURCE_IDS } from "../src/team/league/sources";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import {
  channelNames,
  leagueWords,
  roleNames,
} from "../web/apps/office/settings-facts";
import { namespace } from "./helpers";

let sequence = 0;
async function inServer<T>(run: (storage: DurableObjectStorage) => T) {
  const stub = namespace().getByName(`office-settings-facts-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    return run(state.storage);
  });
}

describe("the roles and channels a row names", () => {
  const roles = [
    { id: "1", name: "Manager" },
    { id: "2", name: "Captain" },
    { id: "3", name: "Coach" },
    { id: "4", name: "Sharpener" },
  ];

  it("names the first two roles and counts the rest", () => {
    expect(roleNames(["1", "2", "3", "4"], roles)).toBe(
      "@Manager, @Captain, 2 more",
    );
    expect(roleNames(["1"], roles)).toBe("@Manager");
    expect(roleNames(["9"], roles)).toBe("Unknown role");
  });

  it("names every channel once, and says when one is gone", () => {
    const channels = [{ id: "7", name: "games" }];
    expect(channelNames(["7", "8", "9"], channels)).toBe(
      "#games, Unknown channel",
    );
  });

  it("says None when nothing is set", () => {
    expect(roleNames([], roles)).toBe("None");
    expect(channelNames([], [])).toBe("None");
  });

  it("gives nothing to a person who may not see the field", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      managerRoleIds: ["1"],
      captainRoleId: "2",
    };
    const nobody = {
      administrator: false,
      manager: false,
      sharpener: false,
      organizer: false,
      captain: false,
      alternate: false,
    } as Access;
    const on = { enabledModules: ["team" as const] };
    expect(assigned(settings, nobody, on).roles).toEqual([]);
    expect(assigned(settings, { ...nobody, manager: true }, on).roles).toEqual([
      "1",
      "2",
    ]);
  });
});

describe("the league on the settings index", () => {
  it("names the league and counts the linked teams", async () => {
    await inServer(({ sql }) => {
      const blue = new Profiles(sql).saveTeam({ name: "Blue Team" });
      new Profiles(sql).saveTeam({ name: "Red Team" });
      expect(settingsFacts(sql, DEFAULT_SETTINGS).league).toEqual({
        off: false,
        name: null,
        linked: 0,
      });
      const source = LEAGUE_SOURCE_IDS[0] as string;
      saveDefault(sql, "league", source, 0, "m", 1, "2026-12-22");
      // A link for a registered source sets the team's source too.
      sql.exec(
        `INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at)
         VALUES (?, ?, 'l', 's', 't', 'm', 1)`,
        blue,
        source,
      );
      expect(settingsFacts(sql, DEFAULT_SETTINGS).league).toMatchObject({
        linked: 1,
        name: expect.any(String),
      });
    });
  });

  it("says so", () => {
    expect(leagueWords({ off: true, name: "City", linked: 2 })).toBe(
      "Updates are off",
    );
    expect(leagueWords({ off: false, name: "City", linked: 1 })).toBe(
      "City, 1 team",
    );
    expect(leagueWords({ off: false, name: null, linked: 0 })).toBe("None");
  });
});
