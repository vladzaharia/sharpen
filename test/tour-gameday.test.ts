import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RALLY_TOURS } from "../src/core/tours/rally";
import { teamModule } from "../src/team/module";
import { guildId, teamsOff, userId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

/** The whole answer for somebody with these tours and nothing done yet. */
const only = (available: readonly string[]) => ({
  available,
  progress: {},
  news: {},
  ranks: expect.any(Array),
});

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

  it("reserves each team task for the selected team's Captains and Alternates", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const view = { surface: "gameday", team: "t1" };
    const read = (who: typeof captain) =>
      workshop().tours(who, undefined, view);
    const expected = [TOUR, ...RALLY_TOURS.map(({ id }) => id)].sort();
    expect(expected).toEqual([
      "gameday-captain",
      "rallyGoalie",
      "rallyLine",
      "rallyReplies",
      "rallyRoll",
      "rallyScore",
    ]);
    for (const actor of [captain, alternate]) {
      const offer = await read(actor);
      expect([...offer.available].sort(), actor.name).toEqual(expected);
      for (const { id, version } of RALLY_TOURS) {
        const payload = {
          ...view,
          ...body("started"),
          tour: id,
          version,
          scope: offer.scope,
        };
        expect(await workshop().submitTour(actor, payload), id).toHaveProperty(
          "result",
        );
        expect(
          await workshop().submitTour(manager, payload),
          id,
        ).toHaveProperty("error");
        expect(await workshop().submitTour(rival, payload), id).toHaveProperty(
          "error",
        );
      }
      expect(Object.keys((await read(actor)).progress).sort()).toEqual(
        RALLY_TOURS.map(({ id }) => id).sort(),
      );
    }
    expect((await read(manager)).available).toEqual([TOUR]);
    expect((await read(manager)).progress).toEqual({});
    expect((await read(rival)).available).toEqual([]);
  });

  it("binds the selected team and rechecks the live grant before every save", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const blue = { surface: "gameday", team: "t1" };
    const red = { ...blue, team: "t2" };
    const read = (who: typeof captain, view = blue) =>
      workshop().tours(who, undefined, view);
    const first = await read(captain);
    expect(first.scope).toBeTruthy();
    expect(first.available).toContain(TOUR);
    expect(await read(captain, red)).toEqual(only([]));
    const completed = { ...blue, ...body("done"), scope: first.scope };
    const save = (who: typeof captain, values: Record<string, unknown>) =>
      workshop().submitTour(who, values);
    const replies = await Promise.all([
      save(captain, completed),
      save(captain, completed),
      save(captain, { ...completed, ...body("started") }),
    ]);
    for (const reply of replies) expect(reply).toHaveProperty("result");
    expect((await read(captain)).progress[TOUR]?.status).toBe("done");
    expect((await read(alternate)).progress).toEqual({});
    expect((await workshop().tours(captain)).progress).toEqual({});
    const demoted = { ...captain, roles: [teamRole] };
    expect(await read(demoted)).toEqual(only([]));
    expect(await save(demoted, completed)).toHaveProperty("error");
    expect(await save(captain, { ...completed, ...red })).toHaveProperty(
      "error",
    );
    // A manager can choose either team, never reuse progress across them.
    expect(await save(manager, completed)).toHaveProperty("result");
    expect((await read(manager)).progress[TOUR]?.status).toBe("done");
    expect((await read(manager, red)).progress).toEqual({});
    expect(await save(manager, { ...completed, ...red })).toHaveProperty(
      "error",
    );
    await teamsOff();
    expect(await read(captain)).toEqual(only([]));
    expect(await save(captain, completed)).toHaveProperty("error");
  });

  it("keeps Stride progress private to the signed-in player and their current profile", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const view = { surface: "player" };
    const first = await workshop().tours(player, undefined, view);
    expect(first.scope).toBeTruthy();
    expect(first.available).toContain("strideMessages");
    expect(first.available).not.toContain(TOUR);
    const record = {
      ...view,
      ...body("done"),
      tour: "strideMessages",
      scope: first.scope,
    };
    expect(await workshop().submitTour(player, record)).toHaveProperty(
      "result",
    );
    expect(
      (await workshop().tours(player, undefined, view)).progress.strideMessages
        ?.status,
    ).toBe("done");
    expect((await workshop().tours(captain, undefined, view)).progress).toEqual(
      {},
    );
    expect(await workshop().submitTour(captain, record)).toHaveProperty(
      "error",
    );
    expect(
      await workshop().submitTour(player, { ...record, surface: "dashboard" }),
    ).toHaveProperty("error");
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "INSERT INTO people (id, name) VALUES ('replacement', 'New player')",
      );
      sql.exec(
        "UPDATE profiles SET person_id = 'replacement' WHERE discord_id = ?",
        player.id,
      );
    });
    const next = await workshop().tours(player, undefined, view);
    expect(next.scope).not.toEqual(first.scope);
    expect(next.progress).toEqual({});
    expect(await workshop().submitTour(player, record)).toHaveProperty("error");
    await teamsOff();
    expect(
      (await workshop().tours(player, undefined, view)).available,
    ).not.toContain("strideMessages");
    expect(
      await workshop().submitTour(player, { ...record, scope: next.scope }),
    ).toHaveProperty("error");
  });

  it("uses the selected game's team and refuses progress after role loss, cancellation or a team change", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const both = { ...player, roles: [teamRole, otherRole] };
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const start = Math.floor(Date.now() / 1000) + 3600;
      sql.exec(
        "UPDATE profiles SET roles=? WHERE discord_id=?",
        JSON.stringify(both.roles),
        player.id,
      );
      for (const [id, team] of [
        ["blue", "t1"],
        ["next", "t1"],
        ["red", "t2"],
      ] as const)
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '15:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
          id,
          team,
          start,
          start + 3600,
        );
    });
    const view = (game: string) => ({ surface: "player", game });
    const read = (game: string, who = both) =>
      workshop().tours(who, undefined, view(game));
    const offered = await read("blue");
    expect(offered.available).toContain("strideAnswer");
    expect((await read("unknown")).available).not.toContain("strideAnswer");
    const record = {
      ...view("blue"),
      ...body("done"),
      tour: "strideAnswer",
      scope: offered.gameScope,
    };
    expect(await workshop().submitTour(both, record)).toHaveProperty("result");
    expect((await read("next")).progress.strideAnswer?.status).toBe("done");
    const other = await read("red");
    expect(other.available).toContain("strideAnswer");
    expect(other.gameScope).not.toBe(offered.gameScope);
    expect(other.progress.strideAnswer).toBeUndefined();
    expect(
      await workshop().submitTour(both, { ...record, ...view("red") }),
    ).toHaveProperty("error");
    expect(
      await workshop().submitTour(both, { ...record, scope: offered.scope }),
    ).toHaveProperty("error");
    const demoted = { ...both, roles: [otherRole] };
    expect((await read("blue", demoted)).progress.strideAnswer).toBeUndefined();
    expect(await workshop().submitTour(demoted, record)).toHaveProperty(
      "error",
    );
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "UPDATE games SET status='cancelled' WHERE id='blue'",
      ),
    );
    expect((await read("blue")).available).not.toContain("strideAnswer");
    expect(await workshop().submitTour(both, record)).toHaveProperty("error");
    expect((await read("next")).progress.strideAnswer?.status).toBe("done");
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
