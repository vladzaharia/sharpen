import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { type AppContext, appGrants } from "../src/core/apps";
import { confirm } from "../src/core/links";
import { runMigrations } from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import type { Actor, Settings } from "../src/settings";
import { addGame } from "../src/team/games";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { localInstant } from "../src/team/timing";
import { admin, guildId, namespace, workshop } from "./helpers";

const settings = {
  captainRoleId: "cap",
  alternateRoleId: "alt",
  timeZone: "America/Los_Angeles",
} as Settings;
/** 2030-03-17 in the server's zone. */
const now = 1_900_000_000;
const person = (id: string, name: string, roles: string[]): Actor => ({
  id: `1000000000000000${id}`,
  name,
  roles,
  permissions: "0",
});
const captain = person("60", "Kim Rivers", ["b", "cap"]);
const pat = person("61", "Pat Jones", ["b"]);
const sam = person("62", "Sam Lee", ["b"]);
let sequence = 0;

/** A server with Blue and Purple, a session with reservations and each team's next game. */
function lines(
  actor: Actor,
  {
    modules = ["team", "sharpening"],
    sharpener = false,
    answered = [] as Actor[],
    others = [pat],
    pairs = 0,
    session = "20:15",
  } = {},
) {
  return runInDurableObject(
    namespace().getByName(`facts-${sequence++}`),
    async (_, state) => {
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      const profiles = new Profiles(sql);
      const blue = profiles.saveTeam({ name: "Blue Team" });
      const purple = profiles.saveTeam({ name: "Purple Team" });
      confirm(sql, "team-role", blue, "b", "admin");
      confirm(sql, "team-role", purple, "p", "admin");
      // Purple's silent player is nothing to Blue's Captain.
      for (const one of [actor, captain, ...others, person("69", "Ash", ["p"])])
        profiles.ensure(one);
      const staff = {
        access: { manager: true },
        rank: () => null,
        actorId: actor.id,
      };
      const add = (teamId: string, date: string, opponent: string) =>
        addGame(sql, staff, settings.timeZone, now, {
          teamId,
          date,
          time: "21:00",
          opponent,
        });
      const game = add(blue, "2030-03-19", "Northshore");
      add(purple, "2030-03-20", "Wolves");
      for (const one of answered)
        sql.exec(
          `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
            SELECT ?, person_id, 'in', 'web', person_id, 0, 0 FROM profiles WHERE discord_id = ?`,
          game.id,
          one.id,
        );
      sql.exec(
        "INSERT INTO sessions (id, config) VALUES ('s', ?)",
        JSON.stringify({
          startsAt: localInstant("2030-03-18", session, settings.timeZone),
        }),
      );
      for (let slot = 0; slot < pairs; slot++)
        sql.exec(
          "INSERT INTO reservations (session_id, slot, user_id, hollow_id) VALUES ('s', ?, ?, 'h')",
          slot,
          String(slot),
        );
      const { apps } = appGrants({
        sql,
        settings,
        actor,
        access: { sharpener, tier: sharpener ? "sharpener" : "member" },
        modules: new Set(modules),
        now,
      } as unknown as AppContext);
      return Object.fromEntries(
        apps.map(({ id, grant }) => [id, grant.context]),
      );
    },
  );
}

describe("what each app says is waiting", () => {
  it("names the one player of a Captain's own team who has not replied", async () => {
    const result = await lines(captain, { answered: [captain] });
    expect(result.gameday).toBe("Pat has not replied");
    expect(result.player).not.toContain("Pat");
  });

  it("counts several, and says the usual line once all have replied", async () => {
    const several = await lines(captain, { others: [pat, sam] });
    expect(several.gameday).toBe("3 have not replied");
    const all = await lines(captain, { answered: [captain, pat] });
    expect(all.gameday).toContain("Blue Team vs Northshore");
  });

  it("gives a player, a guest and a server without teams no names", async () => {
    for (const actor of [pat, person("63", "Guest", [])]) {
      const result = await lines(actor, { answered: [captain] });
      expect(result.gameday).toBeUndefined();
      expect(result.sharpening).toBeUndefined();
      expect(Object.values(result).join()).not.toContain("replied");
    }
    const off = await lines(captain, {
      modules: ["sharpening"],
      sharpener: true,
      pairs: 5,
    });
    expect(off.gameday).toBeUndefined();
    expect(off.sharpening).toBe("Walk-in");
  });

  it("counts a sharpener's pairs before the game after the next session", async () => {
    const five = await lines(captain, { sharpener: true, pairs: 5 });
    expect(five.sharpening).toBe("5 pairs before Northshore");
    const one = await lines(captain, { sharpener: true, pairs: 1 });
    expect(one.sharpening).toBe("1 pair before Northshore");
  });

  it("counts for the Front Office what its own home lists", async () => {
    await workshop().bootstrap(guildId);
    const office = async () =>
      (await workshop().apps(admin)).apps.find(({ id }) => id === "dashboard")
        ?.grant.context;
    expect(await office()).toBe("Administrator");
    await runInDurableObject(workshop(), async (_, state) => {
      for (const hollow of ["a", "b"])
        state.storage.sql.exec(
          "INSERT INTO requests (user_id, hollow_id, note, created_at) VALUES ('u', ?, '', 0)",
          hollow,
        );
    });
    const home = await workshop().officeHome(admin);
    expect(home?.sharpening?.requests).toBe(2);
    expect(await office()).toBe("2 to fix");
  });
});
