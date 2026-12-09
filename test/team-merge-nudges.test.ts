import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import type { Who } from "../src/team/games";
import { applyMergeAction } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { planNotices } from "../src/team/nudges";
import { guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ROLE = "100000000000000031";
const ACCOUNT = "100000000000000041";
const MANAGER = "100000000000000504";
const utc = (iso: string) => Date.parse(iso) / 1000;
const GAME = utc("2030-01-03T20:00:00Z");
const BEFORE = utc("2030-01-03T08:00:00Z");
const AFTER = utc("2030-01-03T18:30:00Z");
const manager: Who = {
  access: { manager: true },
  actorId: MANAGER,
  rank: () => null,
};

const inServer = <T>(run: (core: Core, sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

describe("Unlink after a merge", () => {
  it("sends nobody a second nudge or game-day DM", async () => {
    await inServer((_, sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
        ROLE,
      );
      sql.exec("INSERT INTO people (id, name) VALUES ('pa', 'Jane D')");
      sql.exec("INSERT INTO people (id, name) VALUES ('px', 'Jane Doe')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'pa', ?)",
        ACCOUNT,
        JSON.stringify([ROLE]),
      );
      sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at) VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-03', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)",
        GAME,
        GAME + 3600,
      );
    });
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("guild-id", guildId);
      state.storage.kv.put("settings", {
        timeZone: "America/Los_Angeles",
        captainRoleId: "",
        alternateRoleId: "",
        team: { state: "on", quietStart: "22:00", quietEnd: "08:00" },
      });
    });
    const run = (core: Core, now: number) => planNotices(core, now);
    const merged = await inServer((core, sql) => {
      applyMergeAction(
        { sql, who: manager, now: BEFORE },
        {
          action: "player-merge",
          personId: "px",
          discordId: ACCOUNT,
        },
      );
      // The account answers Maybe after the merge and is nudged.
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('g1', 'px', 'maybe', 'web', ?, ?, ?)",
        ACCOUNT,
        BEFORE + 1,
        BEFORE + 1,
      );
      return run(core, AFTER);
    });
    expect(merged).toBeGreaterThan(0);
    await inServer((core, sql) => {
      applyMergeAction(
        { sql, who: manager, now: AFTER + 1 },
        { action: "player-account-unlink", discordId: ACCOUNT },
      );
      // The earlier DMs have gone out.
      sql.exec("DELETE FROM notices");
      expect(run(core, AFTER + 2)).toBe(0);
      expect(
        sql.exec("SELECT 1 FROM availability WHERE person_id = 'pa'").toArray(),
      ).toHaveLength(1);
    });
  });
});
