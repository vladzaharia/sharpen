import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Access } from "../src/core/access";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { assigned } from "../src/core/sections";
import { Profiles } from "../src/profiles";
import { DEFAULT_SETTINGS } from "../src/settings";
import { settingsFacts } from "../src/settings-facts";
import { saveDefault } from "../src/team/defaults";
import { addGame, type Who } from "../src/team/games";
import { LEAGUE_SOURCE_IDS } from "../src/team/league/sources";
import { turnOnCounts } from "../src/team/posts";
import { BOOK_IDS } from "../src/team/rules/books/books";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import {
  bookWords,
  channelNames,
  defaultWords,
  failedWords,
  leagueWords,
  messageWords,
  offerWords,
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
    await inServer((storage) => {
      const sql = storage.sql;
      const blue = new Profiles(sql).saveTeam({ name: "Blue Team" });
      new Profiles(sql).saveTeam({ name: "Red Team" });
      expect(
        settingsFacts(storage, DEFAULT_SETTINGS, true, true).league,
      ).toEqual({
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
      expect(
        settingsFacts(storage, DEFAULT_SETTINGS, true, true).league,
      ).toMatchObject({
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

describe("the last failed sync", () => {
  it("is the newest one that has not succeeded since", async () => {
    await inServer((storage) => {
      const sql = storage.sql;
      const blue = new Profiles(sql).saveTeam({ name: "Blue Team" });
      const log = (kind: string, outcome: string, at: number) =>
        sql.exec(
          "INSERT INTO league_sync_log (team_id, kind, outcome, at) VALUES (?, ?, ?, ?)",
          blue,
          kind,
          outcome,
          at,
        );
      const failed = (teams = true) =>
        settingsFacts(storage, DEFAULT_SETTINGS, teams, true).failedSync;
      expect(failed()).toBeNull();
      log("roster", "failed", 100);
      log("results", "failed", 200);
      expect(failed()).toEqual({ name: "Blue Team", at: 200_000 });
      expect(failed(false)).toBeNull();
      log("results", "applied", 300);
      expect(failed()).toEqual({ name: "Blue Team", at: 100_000 });
      log("roster", "retry", 400);
      expect(failed()).toBeNull();
      // A logo, a preview or a season probe is not a sync.
      for (const kind of ["logo", "preview", "season-probe"])
        log(kind, "failed", 450);
      expect(failed()).toBeNull();
      storage.kv.put("member-history", [
        { id: "1", at: 500_000, outcome: "Failed" },
      ]);
      expect(failed(false)).toEqual({ name: "Discord", at: 500_000 });
    });
  });

  it("says the time today and the day after that", () => {
    const zone = "America/Los_Angeles";
    const at = Date.UTC(2026, 11, 23, 0, 48);
    const words = (now: number) =>
      failedWords({ name: "Blue Team", at }, zone, now)?.replace(/\s/g, " ");
    expect(words(at + 60_000)).toBe("Blue Team failed at 4:48 PM");
    expect(words(at + 2 * 86_400_000)).toBe("Blue Team failed Tue Dec 22");
    expect(failedWords(null, zone, at)).toBeUndefined();
  });
});

describe("the rulebooks on", () => {
  it("counts them", async () => {
    await inServer((storage) => {
      const on = () =>
        settingsFacts(storage, DEFAULT_SETTINGS, true, true).rulebooks;
      expect(on()).toBe(0);
      storage.sql.exec(
        "INSERT INTO rulebooks_enabled (rulebook, set_by, set_at) VALUES (?, 'm', 1)",
        BOOK_IDS[0],
      );
      expect(on()).toBe(1);
    });
    expect(bookWords(2)).toBe("2 on");
    expect(bookWords(0)).toBe("None");
  });
});

describe("the team defaults", () => {
  it("says the maximums and the duties", () => {
    expect(
      defaultWords({ maxSkaters: 15, maxGoalies: 1, dutiesOn: ["a", "b"] }),
    ).toBe("15 skaters, 1 goalie, 2 duties");
    expect(
      defaultWords({ maxSkaters: null, maxGoalies: null, dutiesOn: [] }),
    ).toBe("No skater maximum, no goalie maximum, no duties");
  });

  it("is silent for a person who is not given them", () => {
    expect(defaultWords(undefined)).toBeUndefined();
  });
});

describe("when messages go out", () => {
  it("says the post and the reminder", () => {
    expect(messageWords({ open_days: 7, gameday: "noon" })).toBe(
      "7 days before, reminder at noon",
    );
    expect(messageWords({ open_days: 1, gameday: "3h" })).toBe(
      "1 day before, reminder 3 hours before",
    );
    expect(messageWords({ open_days: 0, gameday: "off" })).toBe(
      "Same day, no reminder",
    );
  });

  it("is silent while teams are off", () => {
    expect(messageWords(null)).toBeUndefined();
  });
});

describe("the offers", () => {
  it("says the days apart and the hours before", () => {
    expect(offerWords({ offerHoldDays: 14, offerSweepHours: 24 })).toBe(
      "14 days apart, 24 hours before",
    );
  });

  it("is silent when the values are not given", () => {
    expect(offerWords({})).toBeUndefined();
  });
});

describe("the posts that go out as Teams is switched on", () => {
  // 4 AM in Los Angeles: inside the quiet hours.
  const night = Date.UTC(2026, 11, 9, 12) / 1000;
  const noon = night + 8 * 3600;
  const manager: Who = {
    access: { manager: true },
    actorId: "m",
    rank: () => null,
  };

  it("counts only what the planner would send at once", async () => {
    await inServer((storage) => {
      const sql = storage.sql;
      storage.kv.put("settings", DEFAULT_SETTINGS);
      storage.kv.put("slot-verified", ["9"]);
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      sql.exec("UPDATE teams SET channel_id = '9', channel_confirmed_at = 1");
      addGame(sql, manager, "America/Los_Angeles", night, {
        teamId: team,
        date: "2026-12-12",
        time: "20:30",
        opponent: "Wolves",
        rink: "R",
      });
      const core = { storage, env: {} } as Parameters<typeof turnOnCounts>[0];
      expect(turnOnCounts(core, noon)).toMatchObject({ posts: 1, now: 1 });
      expect(turnOnCounts(core, night)).toMatchObject({ posts: 1, now: 0 });
      const game = sql.exec<{ id: string }>("SELECT id FROM games").one().id;
      sql.exec(
        "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject, message_id) VALUES (?, 'game-card', '9', 0, 0, 0, 'team', ?, 'sent')",
        `game:${game}:card`,
        game,
      );
      expect(turnOnCounts(core, noon)).toMatchObject({ now: 0 });
    });
  });
});

describe("the teams with Hone+ on the settings index", () => {
  it("lists them for an administrator only", async () => {
    await inServer((storage) => {
      const sql = storage.sql;
      const blue = new Profiles(sql).saveTeam({ name: "Blue Team" });
      new Profiles(sql).saveTeam({ name: "Red Team" });
      const plus = (administrator: boolean, teams = true) =>
        settingsFacts(storage, DEFAULT_SETTINGS, teams, administrator)
          .plusTeams;
      expect(plus(true)).toEqual([]);
      sql.exec(
        "INSERT INTO team_hone (team_id, plus_granted, plus_enabled) VALUES (?, 1, 0)",
        blue,
      );
      expect(plus(true)).toEqual([{ id: blue, name: "Blue Team", on: false }]);
      expect(plus(false)).toEqual([]);
      expect(plus(true, false)).toEqual([]);
    });
  });
});
