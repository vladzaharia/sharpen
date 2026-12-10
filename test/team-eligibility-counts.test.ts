import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { unmarkedLineup } from "../src/team/gameday";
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
const utc = (iso: string) => Date.parse(iso) / 1000;
const GAME = utc("2030-01-03T20:00:00Z");
const AFTER = utc("2030-01-03T18:30:00Z");

const inServer = <T>(run: (core: Core, sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

/** Blue Team, a game on 3 January, and two players In: Pat (account 1) is suspended for it, Kim (account 2) is not. */
async function world() {
  await inServer((_, sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      ROLE,
    );
    sql.exec(
      "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at) VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-03', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)",
      GAME,
      GAME + 3600,
    );
    for (const [id, name, account] of [
      ["pat", "Pat", "100000000000000051"],
      ["kim", "Kim", "100000000000000052"],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        account,
        id,
        JSON.stringify([ROLE]),
      );
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('g1', ?, 'in', 'card', ?, 1, 1)",
        id,
        id,
      );
    }
    sql.exec(
      `INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at)
       VALUES ('s1', 'pat', 't1', 'entered', 'active', '2030-01-01', 1, 'test', 1)`,
    );
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      captainRoleId: "",
      alternateRoleId: "",
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
  });
}

describe("a suspended In is not In", () => {
  it("is left out of All Showed while no lineup exists", async () => {
    await world();
    expect(await inServer((_, sql) => unmarkedLineup(sql, "g1"))).toEqual([
      "kim",
    ]);
  });

  it("gets no game-day DM, which goes to the players who are In", async () => {
    await world();
    const queued = await inServer((core) => planNotices(core, AFTER));
    expect(queued).toBe(1);
    const users = await inServer((_, sql) =>
      sql
        .exec<{ user_id: string }>("SELECT user_id FROM notices")
        .toArray()
        .map((row) => row.user_id),
    );
    expect(users).toEqual(["100000000000000052"]);
  });
});
