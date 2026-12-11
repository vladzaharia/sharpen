import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { teamModule } from "../src/team/module";
import { guildId, teamsOff, userId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const alternateRole = "100000000000000033";
const otherRole = "100000000000000034";
const sharpenerRole = "100000000000000035";
const managerRole = "100000000000000036";
const actor = (id: string, name: string, roles: string[]) => ({
  id,
  name,
  roles,
  permissions: "0",
});
const captain = actor(userId, "Captain", [teamRole, captainRole]);
const alternate = actor("100000000000000008", "Alt", [teamRole, alternateRole]);
const rival = actor("100000000000000009", "Rival", [otherRole, captainRole]);
const player = actor("100000000000000010", "Player", [teamRole]);
const sharpener = actor("100000000000000011", "Sharpener", [sharpenerRole]);
const manager = actor("100000000000000012", "Manager", [managerRole]);

const TOUR = "gameday-captain";
const body = (status: string) => ({
  requestId: crypto.randomUUID(),
  tour: TOUR,
  status,
  step: 0,
  version: 1,
});
const offered = async (who: ReturnType<typeof actor>) =>
  (await workshop().tours(who)).available;

async function seed() {
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    sql.exec(
      "INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team'), ('t2', 'Red Team')",
    );
    for (const [team, role] of [
      ["t1", teamRole],
      ["t2", otherRole],
    ])
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    for (const [who, person] of [
      [captain, "cap"],
      [alternate, "alt"],
      [rival, "riv"],
      [player, "pla"],
      [sharpener, "sha"],
      [manager, "man"],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", person, who.name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
    }
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("settings", {
      ...state.storage.kv.get<Record<string, unknown>>("settings"),
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      operatorRoleId: sharpenerRole,
      managerRoleIds: [managerRole],
      team: { state: "on" },
    });
  });
}

describe("the Game Day Captain tour", () => {
  it("is offered to a Captain, an Alternate and a manager, and to no one else", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    for (const who of [captain, alternate, rival, manager])
      expect(await offered(who), who.name).toContain(TOUR);
    for (const who of [player, sharpener])
      expect(await offered(who), who.name).not.toContain(TOUR);
  });

  it("keeps each person's own progress, and refuses a player and a plain sharpener", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const done = await workshop().submitTour(captain, body("done"));
    expect("error" in done).toBe(false);
    expect((await workshop().tours(captain)).progress[TOUR]?.status).toBe(
      "done",
    );
    // Another Captain, an Alternate and a manager start with nothing of theirs saved.
    for (const who of [alternate, rival, manager])
      expect((await workshop().tours(who)).progress[TOUR]).toBeUndefined();
    for (const who of [player, sharpener]) {
      expect(await workshop().submitTour(who, body("done")), who.name).toEqual({
        error: "Captains and Alternates only.",
      });
      expect((await workshop().tours(who)).progress[TOUR]).toBeUndefined();
    }
  });

  it("is gone when Teams is off", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    await teamsOff();
    expect(await workshop().submitTour(captain, body("done"))).toHaveProperty(
      "error",
    );
    expect((await workshop().tours(captain)).progress[TOUR]).toBeUndefined();
    expect(await offered(captain)).not.toContain(TOUR);
    expect(await offered(manager)).not.toContain(TOUR);
  });
});
