import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NUDGE_QUIET } from "../src/copy";
import type { Core } from "../src/core/module";
import { activityGame, deviceAgenda } from "../src/mobile/agenda";
import { defaults, planned } from "../src/mobile/planner";
import { teamModule } from "../src/team/module";
import { cardPostId } from "../src/team/posts";
import { nudgeWords } from "../web/apps/gameday/nudge-words";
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
const actor = (
  id: string,
  name: string,
  roles: string[],
  permissions = "0",
) => ({
  id,
  name,
  roles,
  permissions,
});
const skater = actor(userId, "Skater", [teamRole, captainRole]);
const alt = actor("100000000000000008", "Alt", [teamRole, alternateRole]);
const rival = actor("100000000000000009", "Rival", [otherRole, captainRole]);
const member = actor("100000000000000010", "Member", [teamRole]);
const sharpener = actor("100000000000000011", "Sharpener", [
  teamRole,
  sharpenerRole,
]);
const manager = actor("100000000000000012", "Manager", [managerRole]);
const administrator = actor("100000000000000013", "Admin", [], "32");
const nowSeconds = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const inServer = <T>(run: (sql: SqlStorage, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );

// Dates far ahead, so they stay in the future: the fall-back and spring-forward Sundays of 2040.
const ON = "2040-01-12";
const AMBIGUOUS = { date: "2040-11-04", time: "01:30" };
const MISSING = { date: "2040-03-11", time: "02:30" };
const input = {
  teamId: "t1",
  kind: "scrimmage",
  date: ON,
  time: "20:30",
  opponent: "Wolves",
  rink: "Rink 2",
};

async function seed() {
  await inServer((sql) => {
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
      [skater, "cap"],
      [alt, "alt"],
      [rival, "riv"],
      [member, "mem"],
      [sharpener, "sharp"],
      [manager, "man"],
      [administrator, "adm"],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", person, who.name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
    }
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    const hour = (n: number) =>
      `${String((new Date().getUTCHours() - 8 + 24 + n) % 24).padStart(2, "0")}:00`;
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      operatorRoleId: sharpenerRole,
      managerRoleIds: [managerRole],
      team: { state: "on", quietStart: hour(3), quietEnd: hour(4) },
    });
  });
}

type Who = ReturnType<typeof actor>;
const op = (who: Who, body: Record<string, unknown>, opId?: string) =>
  workshop().submitGameday(who, {
    opId: opId ?? crypto.randomUUID(),
    ...body,
  });
/** The dashboard route is for managers, so the reference is the same person held as a manager too. */
const dashboard = (who: Who, body: Record<string, unknown>) =>
  workshop().submitTeam(
    { ...who, roles: [...who.roles, managerRole] },
    { requestId: crypto.randomUUID(), ...body },
  );
type Saved = {
  saved: true;
  changed: boolean;
  current: Record<string, unknown> | null;
  revision: number;
};
const saved = async (outcome: ReturnType<typeof op>) => {
  const value = await outcome;
  if ("error" in value) throw new Error(`${value.code}: ${value.error}`);
  return value.result as Saved;
};
const refused = async (outcome: ReturnType<typeof op>) => {
  const value = await outcome;
  if (!("error" in value)) throw new Error("expected a refusal");
  return value as { error: string; code: string; field?: string };
};

/** A game's stored columns without the ids and clocks that differ between two games made alike. */
const stored = (gameId: string) =>
  inServer((sql) => {
    const row = sql
      .exec<Record<string, SqlStorageValue>>(
        "SELECT * FROM games WHERE id = ?",
        gameId,
      )
      .one();
    for (const column of [
      "id",
      "created_at",
      "updated_at",
      "gameday_revision",
      "league_hash",
      "moved_at",
    ])
      delete row[column];
    const changes = sql
      .exec<Record<string, SqlStorageValue>>(
        "SELECT field, before, after, actor_id FROM game_changes WHERE game_id = ? ORDER BY rowid",
        gameId,
      )
      .toArray();
    return { row, changes };
  });
const field = (outcome: object) => (outcome as { field?: string }).field;
const count = () =>
  inServer(
    (sql) => sql.exec<{ n: number }>("SELECT COUNT(*) n FROM games").one().n,
  );
const gameStatus = (gameId: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ status: string }>(
          "SELECT status FROM games WHERE id = ?",
          gameId,
        )
        .one().status,
  );

/** A game made through the dashboard, the reference every Game Day op is compared with. */
const made = async (body: Record<string, unknown> = {}) => {
  const outcome = await dashboard(skater, {
    action: "game-add",
    ...input,
    ...body,
  });
  if ("error" in outcome) throw new Error(outcome.error);
  return (outcome.result as { gameId: string }).gameId;
};

describe("Live Activity game reads", () => {
  const start = Date.parse("2040-01-13T06:30:00Z") / 1000;
  const end = start + 75 * 60;
  const trip = {
    start,
    end,
    zone: "America/Los_Angeles",
    practice: true,
    place: "Rink 2",
    final: false,
    dressMinutes: 0,
  };
  // A player's card also gets what their own game page shows.
  const playing = {
    ...trip,
    facts: { jersey: "dark", room: "Locker room 5" },
  };
  const setup = async () => {
    await seed();
    const id = await made();
    await inServer((sql) => {
      sql.exec(
        `UPDATE games SET starts_at = ?, ends_at = ?, kind = 'practice',
           dress_minutes = 0, rink = ?, note = 'Private notes',
           jersey = 'dark', locker_room = '5' WHERE id = ?`,
        start,
        end,
        " Rink\n2 ",
        id,
      );
      sql.exec(
        "INSERT INTO availability(game_id,person_id,status,source,set_by,set_at,first_set_at) VALUES(?,'mem','in','card','mem',0,0)",
        id,
      );
    });
    return id;
  };
  const read = (
    id: string,
    app: "player" | "gameday",
    now: number,
    rank: "captain" | "alternate" | "player" | null = app === "player"
      ? "player"
      : "alternate",
  ) =>
    inServer((sql, core) =>
      activityGame(
        {
          sql,
          core,
          now,
          actorId: app === "player" ? member.id : alt.id,
          actorName: "Member",
          personId: app === "player" ? "mem" : "alt",
          rank: (teamId) => (teamId === "t1" ? rank : null),
          zone: trip.zone,
          teamOn: true,
        },
        app,
        id,
      ),
    );

  it("reads only one game in seconds and stops when a player loses access, their seat or attendance", async () => {
    const id = await setup();
    expect(await read(id, "player", start)).toEqual(playing);
    // A room typed freely never leaves in a push.
    const room = (value: string) =>
      inServer((sql) => {
        sql.exec("UPDATE games SET locker_room=? WHERE id=?", value, id);
      });
    await room("Ask Jo");
    expect(await read(id, "player", start)).toEqual({
      ...trip,
      facts: { jersey: "dark" },
    });
    await room("5");
    expect(await read(`game-${id}`, "player", start)).toBeNull();
    expect(await read(crypto.randomUUID(), "player", start)).toBeNull();
    expect(await read(id, "player", start, null)).toBeNull();
    await inServer((sql) => {
      sql.exec("UPDATE games SET starts_at = ? WHERE id = ?", start + 0.5, id);
    });
    expect(await read(id, "player", start)).toBeNull();
    await inServer((sql) => {
      sql.exec("UPDATE games SET starts_at = ? WHERE id = ?", start, id);
    });
    for (const [status, waiting, reconfirm] of [
      ["out", null, 0],
      ["maybe", null, 0],
      ["in", 1, 0],
      ["in", null, 1],
      ["in", null, 0],
    ] as const) {
      await inServer((sql) => {
        sql.exec(
          "UPDATE availability SET status=?, wait_seq=?, reconfirm=? WHERE game_id=? AND person_id='mem'",
          status,
          waiting,
          reconfirm,
          id,
        );
      });
      expect(await read(id, "player", start)).toEqual(
        status === "in" && !waiting && !reconfirm ? playing : null,
      );
    }
    for (const mark of ["no_show", "excused", "late", "here"]) {
      await inServer((sql) => {
        sql.exec(
          `INSERT OR REPLACE INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at)
          VALUES (?,'mem',?,'roll-call','alt',?)`,
          id,
          mark,
          start,
        );
      });
      expect(await read(id, "player", start)).toEqual(
        mark === "late" || mark === "here" ? playing : null,
      );
    }
  });

  it("shares only the presence of published lines with a captain on the bench", async () => {
    const id = await setup();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO rosters(game_id,updated_at,state,published_at,published_slots) VALUES(?,?,'published',?,?)",
        id,
        start,
        start - 10,
        JSON.stringify([{ slot: "L1C", personId: "mem" }]),
      );
    });
    expect(await read(id, "player", start)).toEqual(playing);
    expect(await read(id, "gameday", start - 1)).not.toHaveProperty(
      "hasLineup",
    );
    expect((await read(id, "gameday", start))?.hasLineup).toBe(true);
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET roll_call_confirmed_at = ? WHERE id = ?",
        start - 5,
        id,
      );
    });
    expect(await read(id, "gameday", start - 1)).toEqual({
      ...trip,
      teamTask: "bench",
      hasLineup: true,
    });
    await inServer((sql) => {
      sql.exec("UPDATE rosters SET paused = 1 WHERE game_id = ?", id);
    });
    expect(await read(id, "gameday", start)).toEqual({
      ...trip,
      teamTask: "bench",
    });
  });

  it("limits counts to active roll call and preserves the trip through an early final and midnight", async () => {
    const id = await setup();
    expect(await read(id, "gameday", start, "player")).toBeNull();
    expect(await read(id, "gameday", start, null)).toBeNull();
    expect(await read(id, "gameday", start - 3 * 3600 - 1)).toEqual(trip);
    const roll = (await read(id, "gameday", start - 3 * 3600))?.roll;
    expect(roll).toMatchObject({ active: true, arrived: 0, expected: 1 });
    expect(await read(id, "gameday", start, "captain")).toEqual({
      ...trip,
      roll,
    });
    expect(await read(id, "gameday", end)).toEqual({
      ...trip,
      teamTask: "attendance",
    });
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET roll_call_confirmed_at = ? WHERE id = ?",
        start,
        id,
      );
    });
    expect(await read(id, "gameday", start)).toEqual({
      ...trip,
      teamTask: "bench",
    });
    expect(await read(id, "gameday", end)).toEqual({
      ...trip,
      teamTask: "mvp",
    });
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO game_awards(game_id,person_id,set_by,set_at) VALUES(?,'mem','alt',?)",
        id,
        end,
      );
    });
    expect(await read(id, "gameday", end, "captain")).toEqual({
      ...trip,
      teamTask: "complete",
    });
    expect(await read(id, "player", end)).toEqual(playing);
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET status = 'final', roll_call_confirmed_at = NULL WHERE id = ?",
        id,
      );
    });
    for (const app of ["player", "gameday"] as const) {
      expect(await read(id, app, start - 1)).toBeNull();
      const finished = {
        ...trip,
        final: true,
        ...(app === "gameday"
          ? { teamTask: "attendance" }
          : { facts: { jersey: "dark" } }),
      };
      expect(await read(id, app, end - 60)).toEqual(finished);
      expect(await read(id, app, end + 20 * 60)).toEqual(finished);
      expect(await read(id, app, end + 11 * 3600)).toBeNull();
    }
    for (const status of ["cancelled", "postponed", "forfeit"]) {
      await inServer((sql) => {
        sql.exec("UPDATE games SET status = ? WHERE id = ?", status, id);
      });
      expect(await read(id, "player", start)).toBeNull();
      expect(await read(id, "gameday", start)).toBeNull();
    }
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET status = 'scheduled', time_issue = 'time' WHERE id = ?",
        id,
      );
    });
    expect(await read(id, "gameday", start)).toBeNull();
    await inServer((sql) => {
      sql.exec("UPDATE games SET time_issue = NULL WHERE id = ?", id);
      sql.exec("UPDATE teams SET archived_at = ? WHERE id = 't1'", start);
    });
    expect(await read(id, "player", start)).toBeNull();
    expect(await read(id, "gameday", start)).toBeNull();
  });
});

describe("Device calendars", () => {
  it("keeps the Stride return trip and Rally wrap-up distinct across midnight and the final", async () => {
    await seed();
    const gameId = await made();
    const starts = Date.parse("2040-01-13T06:30:00Z") / 1000;
    const ends = starts + 75 * 60; // 11:45 PM at the rink
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ?, jersey = 'dark', locker_room = '5' WHERE id = ?",
        starts,
        ends,
        gameId,
      );
      sql.exec(
        "INSERT INTO availability(game_id,person_id,status,source,set_by,set_at,first_set_at) VALUES(?,'mem','in','card','mem',0,0)",
        gameId,
      );
    });
    const read = (
      now: number,
      app: "player" | "gameday" = "player",
      personId = "mem",
    ) =>
      inServer((sql, core) => {
        const agenda = deviceAgenda(
          {
            sql,
            core,
            now,
            personId,
            actorId: personId === "mem" ? member.id : alt.id,
            actorName: personId,
            rank: (id) =>
              id === "t1"
                ? personId === "mem"
                  ? "player"
                  : "alternate"
                : null,
            zone: "America/Los_Angeles",
            teamOn: true,
            sharpeningOn: false,
            iceOn: false,
          },
          app,
          guildId,
          now * 1000,
        );
        return (
          agenda &&
          planned(agenda, defaults(app)).plans.find(
            (p) => p.id === `game-${gameId}`,
          )
        );
      });
    expect(await read(starts)).toMatchObject({
      opponent: "Wolves",
      confirmed: true,
      include: true,
      jersey: "dark",
      room: "5",
    });
    const afterMidnight = ends + 20 * 60;
    const returning = await read(afterMidnight);
    expect(returning).toMatchObject({
      confirmed: true,
      include: false,
      headHome: (ends + 25 * 60) * 1000,
      back: (ends + 50 * 60) * 1000,
    });
    expect(returning).not.toHaveProperty("opponent");
    expect(returning).not.toHaveProperty("jersey");
    expect(returning).not.toHaveProperty("room");
    expect(await read(afterMidnight, "player", "alt")).toBeUndefined();
    expect(await read(afterMidnight, "gameday")).toBeNull();
    const rally = await read(afterMidnight, "gameday", "alt");
    expect(rally).toMatchObject({
      captain: true,
      confirmed: true,
      include: false,
      path: `/apps/gameday/${gameId}?guild=${guildId}&team=t1`,
      teamTask: "attendance",
    });
    for (const name of [
      "headHome",
      "back",
      "leave",
      "arrive",
      "pack",
      "roll",
      "bench",
      "published",
      "room",
      "jersey",
      "spot",
      "final",
    ])
      expect(rally).not.toHaveProperty(name);
    await inServer((sql) => {
      sql.exec("UPDATE games SET status = 'final' WHERE id = ?", gameId);
    });
    expect(await read(afterMidnight)).toEqual({ ...returning, final: true });
    expect(await read(afterMidnight, "gameday", "alt")).toEqual({
      ...rally,
      final: true,
    });
    expect(await read(ends - 60, "gameday", "alt")).toEqual({
      ...rally,
      final: true,
    });
    expect(await read(ends + 50 * 60)).toBeUndefined();
    // A playing captain can finish attendance even after arriving home.
    expect(await read(ends + 50 * 60, "gameday", "alt")).toMatchObject({
      teamTask: "attendance",
      include: false,
    });
    expect(await read(ends + 60 * 60, "gameday", "alt")).toBeUndefined();
    await inServer((sql) => {
      sql.exec(
        "UPDATE availability SET reconfirm = 1 WHERE game_id = ?",
        gameId,
      );
    });
    expect(await read(afterMidnight)).toBeUndefined();
    expect(await read(afterMidnight, "gameday", "alt")).toEqual({
      ...rally,
      final: true,
    });
    await inServer((sql) => {
      sql.exec("UPDATE games SET status = 'forfeit' WHERE id = ?", gameId);
    });
    expect(await read(afterMidnight, "gameday", "alt")).toBeUndefined();
  });
  it("keeps bench sheets on the right game and excludes paused publications", async () => {
    await seed();
    const ids = [
      await made(),
      await made({ date: "2040-01-13" }),
      await made({ date: "2040-01-14" }),
    ];
    const now = nowSeconds();
    await inServer((sql) => {
      for (const [day, id] of ids.entries()) {
        const start = now + (day + 1) * DAY;
        sql.exec(
          "UPDATE games SET starts_at=?,ends_at=? WHERE id=?",
          start,
          start + 3600,
          id,
        );
        sql.exec(
          "INSERT INTO rosters(game_id,updated_at,state,published_at,published_slots,paused) VALUES(?,?,'published',?,?,?)",
          id,
          now,
          now - 5 - day,
          JSON.stringify([
            { slot: "L1C", personId: day === 0 ? "mem" : "alt" },
          ]),
          Number(day === 2),
        );
      }
    });
    const rally = await workshop().mobileAgenda(alt, "gameday");
    const plans = ids.map(
      (id) => rally?.entries.find((e) => e.gameId === id)?.plan,
    );
    expect(plans[0]?.bench?.[0]).toContain("Member");
    expect(plans[1]?.bench?.[0]).toContain("Alt");
    expect(plans[1]?.published).toBe((now - 6) * 1000);
    expect(plans[2]).toBeDefined();
    expect(plans[2]).not.toHaveProperty("bench");
  });
  it("limits Rally to leadership seats and sends only published lines and aggregates", async () => {
    await seed();
    const gameId = await made();
    const now = nowSeconds();
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET starts_at=?,ends_at=?, note='Private notes',dress_minutes=15, jersey='dark',locker_room='5' WHERE id=?",
        now + 1800,
        now + 5400,
        gameId,
      );
      sql.exec("UPDATE people SET number='18' WHERE id='mem'");
      sql.exec(
        "INSERT INTO rosters(game_id,updated_at,state,published_at,published_slots) VALUES(?,?,'published',?,?)",
        gameId,
        now,
        now - 10,
        JSON.stringify([{ slot: "L1C", personId: "mem" }]),
      );
      sql.exec(
        "INSERT INTO roster_slots(game_id,slot,person_id,position,line) VALUES(?,'L1C','alt','C',1)",
        gameId,
      );
    });
    const read = (who: Who, app: "player" | "gameday") =>
      workshop().mobileAgenda(who, app);
    expect(await read(member, "gameday")).toBeNull();
    expect(await read(manager, "gameday")).toBeNull();
    const rally = await read(alt, "gameday");
    const stride = await read(alt, "player");
    const player = await read(member, "player");
    expect(rally?.scope).toMatch(/^[a-f0-9]{32}$/);
    expect(rally?.scope).toBe(stride?.scope);
    expect(rally?.scope).not.toBe(player?.scope);
    expect((await read(rival, "gameday"))?.entries).toEqual([]);
    expect(rally?.entries[0]).toMatchObject({
      dressMinutes: 15,
      plan: {
        captain: true,
        confirmed: true,
        bench: ["Line 1 · #18 Member"],
        published: (now - 10) * 1000,
        roll: { active: true, arrived: 0, expected: 0 },
      },
    });
    expect(JSON.stringify(rally)).not.toContain("Private notes");
    expect(rally?.entries[0]).not.toHaveProperty("role");
    expect(rally?.entries[0]?.plan).not.toHaveProperty("spot");
    const plan = player?.entries[0]?.plan;
    expect(plan).toMatchObject({
      id: `game-${gameId}`,
      title: "Blue Team vs Wolves",
      place: "Rink 2",
      room: "5",
      jersey: "dark",
      confirmed: false,
      cancelled: false,
    });
    expect(plan?.reply).toMatch(/^[a-f0-9]{32}$/);
    expect(plan).not.toHaveProperty("bench");
    expect(stride?.entries[0]?.plan).not.toHaveProperty("captain");
    expect(stride?.entries[0]?.plan).not.toHaveProperty("roll");
    expect((await read(skater, "gameday"))?.entries[0]?.plan.captain).toBe(
      true,
    );
    // The same member keeps access to another team, then loses leadership.
    expect(
      (await read({ ...alt, roles: [otherRole, alternateRole] }, "gameday"))
        ?.entries,
    ).toEqual([]);
    expect(await read({ ...alt, roles: [teamRole] }, "gameday")).toBeNull();
    expect(JSON.stringify(player)).not.toContain("Private notes");
    await saved(op(skater, { action: "game-edit", gameId, rink: "West" }));
    const moved = (await read(member, "player"))?.entries[0]?.plan;
    expect(moved?.id).toBe(plan?.id);
    expect(moved?.reply).not.toBe(plan?.reply);
    await saved(op(skater, { action: "game-cancel", gameId }));
    const off = (await read(member, "player"))?.entries[0]?.plan;
    expect(off).toMatchObject({ id: plan?.id, cancelled: true });
    expect(off).not.toHaveProperty("reply");
    const cancelled = (await read(alt, "gameday"))?.entries[0]?.plan;
    expect(cancelled).toMatchObject({ cancelled: true, confirmed: false });
    expect(cancelled).not.toHaveProperty("bench");
    expect(cancelled).not.toHaveProperty("captain");
  });
});

describe("Game Day game actions", () => {
  describe("add", () => {
    it("stores what the dashboard stores for the same input", async () => {
      await seed();
      const viaDashboard = await made();
      const result = await saved(op(skater, { action: "game-add", ...input }));
      const gameId = result.current?.gameId as string;
      expect(result).toMatchObject({ saved: true, changed: true });
      expect(gameId).not.toBe(viaDashboard);
      expect(await stored(gameId)).toEqual(await stored(viaDashboard));
    });

    it("lets an Alternate add and refuses a Captain of another team", async () => {
      await seed();
      expect(
        (await saved(op(alt, { action: "game-add", ...input }))).changed,
      ).toBe(true);
      expect(
        await refused(op(rival, { action: "game-add", ...input })),
      ).toMatchObject({ code: "not-captain" });
      expect(await count()).toBe(1);
    });

    it("refuses what the dashboard refuses, with the same message and field", async () => {
      await seed();
      const cases: Record<string, unknown>[] = [
        AMBIGUOUS,
        MISSING,
        { date: "2020-01-12" },
        { kind: "league" },
        { minutes: 5 },
        { date: "soon" },
      ];
      for (const change of cases) {
        const body = { action: "game-add", ...input, ...change };
        const expected = await dashboard(skater, body);
        if (!("error" in expected))
          throw new Error(`dashboard accepted ${JSON.stringify(change)}`);
        expect(await refused(op(skater, body))).toMatchObject({
          code: "bad-input",
          error: expected.error,
          ...(field(expected) ? { field: field(expected) } : {}),
        });
      }
      expect(await count()).toBe(0);
    });

    it("refuses a time that happens twice until the abbreviation is chosen", async () => {
      await seed();
      const body = { action: "game-add", ...input, ...AMBIGUOUS };
      const first = await refused(op(skater, body));
      expect(first).toMatchObject({ code: "bad-input", field: "pick" });
      expect(first.error).toMatch(/Pick P[SD]T or P[SD]T/);
      const result = await saved(op(skater, { ...body, pick: "PST" }));
      expect(result.changed).toBe(true);
    });

    it("refuses a time that does not exist", async () => {
      await seed();
      expect(
        await refused(op(skater, { action: "game-add", ...input, ...MISSING })),
      ).toMatchObject({ code: "bad-input", field: "time" });
    });

    it("asks before adding next to a league game and adds on force", async () => {
      await seed();
      await inServer((sql) => {
        const starts = Date.UTC(2040, 0, 13, 4, 30) / 1000;
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
           VALUES ('league-1', 't1', ?, ?, 'America/Los_Angeles', ?, '20:30', 'Wolves', 'league', 'scheduled', 0, 0)`,
          starts,
          starts + 3600,
          ON,
        );
      });
      const refusal = await refused(
        op(skater, { action: "game-add", ...input }),
      );
      expect(refusal).toMatchObject({ code: "bad-input", field: "force" });
      expect(
        (await saved(op(skater, { action: "game-add", ...input, force: true })))
          .changed,
      ).toBe(true);
    });

    it("never creates a second game when the same op is replayed", async () => {
      await seed();
      const opId = crypto.randomUUID();
      const first = await saved(
        op(skater, { action: "game-add", ...input }, opId),
      );
      const again = await saved(
        op(skater, { action: "game-add", ...input }, opId),
      );
      expect(again).toEqual(first);
      expect(await count()).toBe(1);
      // Another op is another game.
      await saved(op(skater, { action: "game-add", ...input }));
      expect(await count()).toBe(2);
    });

    it("lets the same op id be retried after a refusal", async () => {
      await seed();
      const opId = crypto.randomUUID();
      const body = { action: "game-add", ...input, ...AMBIGUOUS };
      expect(await refused(op(skater, body, opId))).toMatchObject({
        field: "pick",
      });
      expect(
        (await saved(op(skater, { ...body, pick: "PDT" }, opId))).changed,
      ).toBe(true);
      expect(await count()).toBe(1);
    });
  });

  describe("edit", () => {
    const patch = {
      time: "19:00",
      rink: "Rink 4",
      minutes: 90,
      opponent: "Hawks",
    };

    it("keeps the team’s dressed-by offset through a move and lets an Alternate clear it", async () => {
      await seed();
      const gameId = await made();
      const change = (dressMinutes: unknown) =>
        op(alt, { action: "game-edit", gameId, dressMinutes });
      for (const value of [181, -1, 2.5, "10", false])
        expect(await refused(change(value))).toMatchObject({
          code: "bad-input",
          field: "dressMinutes",
        });
      expect(
        await refused(
          op(member, { action: "game-edit", gameId, dressMinutes: 5 }),
        ),
      ).toHaveProperty("error");
      await saved(change(15));
      expect(await saved(change(15))).toMatchObject({ changed: false });
      await saved(op(skater, { action: "game-edit", gameId, time: "19:00" }));
      expect((await stored(gameId)).row).toMatchObject({
        dress_minutes: 15,
        local_time: "19:00",
      });
      await saved(change(0));
      expect((await stored(gameId)).row.dress_minutes).toBe(0);
      await saved(change(null));
      expect((await stored(gameId)).row.dress_minutes).toBeNull();
    });

    it("stores what the dashboard stores for the same change", async () => {
      await seed();
      const a = await made();
      const b = await made();
      const viaDashboard = await dashboard(skater, {
        action: "game-edit",
        id: a,
        ...patch,
      });
      expect("error" in viaDashboard).toBe(false);
      const result = await saved(
        op(skater, { action: "game-edit", gameId: b, ...patch }),
      );
      expect(result).toMatchObject({ saved: true, changed: true });
      expect(await stored(b)).toEqual(await stored(a));
    });

    it("refuses what the dashboard refuses", async () => {
      await seed();
      const a = await made();
      const cases: Record<string, unknown>[] = [
        { date: AMBIGUOUS.date, time: AMBIGUOUS.time },
        { date: MISSING.date, time: MISSING.time },
        { date: "2020-01-12" },
        { kind: "league" },
        { minutes: 500 },
      ];
      for (const change of cases) {
        const expected = await dashboard(skater, {
          action: "game-edit",
          id: a,
          ...change,
        });
        if (!("error" in expected))
          throw new Error(`dashboard accepted ${JSON.stringify(change)}`);
        expect(
          await refused(
            op(skater, { action: "game-edit", gameId: a, ...change }),
          ),
        ).toMatchObject({
          code: "bad-input",
          error: expected.error,
          ...(field(expected) ? { field: field(expected) } : {}),
        });
      }
    });

    it("is a no-op when replayed, and when nothing changes", async () => {
      await seed();
      const a = await made();
      const opId = crypto.randomUUID();
      const body = { action: "game-edit", gameId: a, rink: "Rink 9" };
      const first = await saved(op(skater, body, opId));
      expect(await saved(op(skater, body, opId))).toEqual(first);
      const before = await stored(a);
      expect((await saved(op(skater, body))).changed).toBe(false);
      expect(await stored(a)).toEqual(before);
    });

    it("sets the locker room", async () => {
      await seed();
      const a = await made();
      await saved(
        op(skater, { action: "game-edit", gameId: a, lockerRoom: "LR5" }),
      );
      expect(
        await inServer((sql) =>
          sql
            .exec<{ locker_room: string }>(
              "SELECT locker_room FROM games WHERE id = ?",
              a,
            )
            .one(),
        ),
      ).toEqual({ locker_room: "LR5" });
    });

    it("refuses a cancelled game and an unknown one", async () => {
      await seed();
      const a = await made();
      await saved(op(skater, { action: "game-cancel", gameId: a }));
      expect(
        await refused(
          op(skater, { action: "game-edit", gameId: a, rink: "x" }),
        ),
      ).toMatchObject({
        code: "bad-input",
        error: "This game can't be changed.",
      });
      expect(
        await refused(op(skater, { action: "game-edit", gameId: "nope" })),
      ).toMatchObject({ code: "not-captain" });
    });
  });

  describe("cancel and restore", () => {
    it("cancels and restores as the dashboard does", async () => {
      await seed();
      const a = await made();
      const b = await made();
      await dashboard(skater, { action: "game-cancel", id: a });
      const cancelled = await saved(
        op(skater, { action: "game-cancel", gameId: b }),
      );
      expect(cancelled).toMatchObject({ saved: true, changed: true });
      expect(await gameStatus(b)).toBe("cancelled");
      expect(await stored(b)).toEqual(await stored(a));

      await dashboard(skater, { action: "game-restore", id: a });
      const back = await saved(
        op(skater, { action: "game-restore", gameId: b }),
      );
      expect(back.changed).toBe(true);
      expect(await gameStatus(b)).toBe("scheduled");
      expect(await stored(b)).toEqual(await stored(a));
    });

    it("answers a replayed cancel and a cancel of a cancelled game as no-ops", async () => {
      await seed();
      const a = await made();
      const opId = crypto.randomUUID();
      const first = await saved(
        op(skater, { action: "game-cancel", gameId: a }, opId),
      );
      expect(first.changed).toBe(true);
      expect(
        await saved(op(skater, { action: "game-cancel", gameId: a }, opId)),
      ).toEqual(first);
      const changes = (await stored(a)).changes;
      const second = await saved(
        op(skater, { action: "game-cancel", gameId: a }),
      );
      expect(second.changed).toBe(false);
      expect((await stored(a)).changes).toEqual(changes);
    });

    it("refuses a restore of a game that is not cancelled", async () => {
      await seed();
      const a = await made();
      const expected = await dashboard(skater, {
        action: "game-restore",
        id: a,
      });
      if (!("error" in expected)) throw new Error("dashboard accepted it");
      expect(
        await refused(op(skater, { action: "game-restore", gameId: a })),
      ).toMatchObject({ code: "bad-input", error: expected.error });
    });

    it("lets an Alternate cancel and restore", async () => {
      await seed();
      const a = await made();
      await saved(op(alt, { action: "game-cancel", gameId: a }));
      expect(await gameStatus(a)).toBe("cancelled");
      await saved(op(alt, { action: "game-restore", gameId: a }));
      expect(await gameStatus(a)).toBe("scheduled");
    });
  });

  describe("who may", () => {
    it("refuses a member, a sharpener and the other team's Captain", async () => {
      await seed();
      const a = await made();
      const bodies = [
        { action: "game-add", ...input },
        { action: "game-edit", gameId: a, rink: "x" },
        { action: "game-cancel", gameId: a },
        { action: "game-restore", gameId: a },
        { action: "game-nudge", gameId: a },
      ];
      for (const who of [member, sharpener, rival])
        for (const body of bodies)
          expect(await refused(op(who, body))).toMatchObject({
            code: "not-captain",
          });
      expect(await gameStatus(a)).toBe("scheduled");
      expect(await count()).toBe(1);
    });

    it("lets a manager and an administrator act on a team they hold no seat on, as themselves", async () => {
      await seed();
      const a = await made();
      for (const who of [manager, administrator]) {
        const added = await saved(op(who, { action: "game-add", ...input }));
        const gameId = added.current?.gameId as string;
        expect(added).toMatchObject({ saved: true, changed: true });
        await saved(op(who, { action: "game-edit", gameId, rink: "Rink 9" }));
        await saved(op(who, { action: "game-cancel", gameId }));
        expect(await gameStatus(gameId)).toBe("cancelled");
        await saved(op(who, { action: "game-restore", gameId }));
        expect(await gameStatus(gameId)).toBe("scheduled");
        const actors = await inServer((sql) =>
          sql
            .exec<{ actor_id: string }>(
              "SELECT DISTINCT actor_id FROM game_changes WHERE game_id = ?",
              gameId,
            )
            .toArray()
            .map((row) => row.actor_id),
        );
        expect(actors).toEqual([who.id]);
      }
      // The same rules as a Captain's: a cancelled game refuses an edit.
      await saved(op(manager, { action: "game-cancel", gameId: a }));
      expect(
        await refused(
          op(manager, { action: "game-edit", gameId: a, rink: "x" }),
        ),
      ).toMatchObject({ code: expect.any(String) });
    });

    it("refuses a Captain pairing the game with a team they do not lead", async () => {
      await seed();
      expect(
        await refused(
          op(skater, {
            action: "game-add",
            ...input,
            opponent: undefined,
            opponentTeamId: "t2",
          }),
        ),
      ).toMatchObject({ code: "not-captain" });
      expect(await count()).toBe(0);
    });

    it("is refused while Teams is off", async () => {
      await seed();
      const a = await made();
      await teamsOff();
      expect(
        await refused(op(skater, { action: "game-cancel", gameId: a })),
      ).toMatchObject({ code: "teams-off" });
    });
  });

  describe("nudge", () => {
    const silent = (n: number) =>
      inServer((sql) => {
        for (let at = 0; at < n; at += 1) {
          const id = `s${at}`;
          sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, id);
          sql.exec(
            "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
            `1000000000000003${String(at).padStart(2, "0")}`,
            id,
            JSON.stringify([teamRole]),
          );
        }
      });
    const soon = async () => {
      const startsAt = nowSeconds() + 3 * DAY;
      return inServer((sql) => {
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
           VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2040-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
          startsAt,
          startsAt + 3600,
        );
        sql.exec(
          "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active) VALUES (?, 'game-card', 'c', 'm1', ?, 0, 0, 'team', 'g1', 1)",
          cardPostId("g1"),
          (startsAt + 3600) * 1000,
        );
        // The seeded team members have answered; only the silent players are left.
        for (const person of ["cap", "alt", "mem", "sharp"])
          sql.exec(
            `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
             VALUES ('g1', ?, 'in', 'card', ?, 0, 0)`,
            person,
            person,
          );
        return "g1";
      });
    };
    const notices = () =>
      inServer((sql) =>
        sql
          .exec<{ id: string }>(
            "SELECT id FROM notices WHERE id LIKE '%:nudge:%' ORDER BY id",
          )
          .toArray()
          .map((row) => row.id),
      );
    const reach = async (g: string) => {
      const value = await workshop().gamedayGame(skater, g, null);
      return (value.game as { nudgeable: string[] }).nudgeable;
    };

    it("lists the people a nudge would reach, and queues one message each", async () => {
      await seed();
      await silent(3);
      const g = await soon();
      expect((await reach(g)).filter((id) => id.startsWith("s"))).toHaveLength(
        3,
      );
      const result = await saved(
        op(skater, { action: "game-nudge", gameId: g }),
      );
      expect(result).toMatchObject({
        saved: true,
        changed: true,
        current: { queued: 3, quiet: false },
      });
      const sent = await notices();
      expect(sent).toHaveLength(3);
      // Nobody is nudged twice for a start time: the list shrinks to nobody.
      expect((await reach(g)).filter((id) => id.startsWith("s"))).toHaveLength(
        0,
      );
    });

    it("is a no-op when replayed and sends nobody a second nudge for another op", async () => {
      await seed();
      await silent(2);
      const g = await soon();
      const opId = crypto.randomUUID();
      const first = await saved(
        op(skater, { action: "game-nudge", gameId: g }, opId),
      );
      expect(first.changed).toBe(true);
      expect(
        await saved(op(skater, { action: "game-nudge", gameId: g }, opId)),
      ).toEqual(first);
      const again = await saved(op(alt, { action: "game-nudge", gameId: g }));
      expect(again).toMatchObject({ changed: false, current: { queued: 0 } });
      expect(await notices()).toHaveLength(2);
    });

    it("nudges the people who have not answered, never the ones who have", async () => {
      await seed();
      await silent(2);
      const g = await soon();
      await inServer((sql) =>
        sql.exec(
          `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
           VALUES (?, 's0', 'in', 'card', 's0', 0, 0)`,
          g,
        ),
      );
      const result = await saved(
        op(skater, { action: "game-nudge", gameId: g }),
      );
      expect(result.current).toMatchObject({ queued: 1 });
    });

    it("nudges one named player, once, and records when", async () => {
      await seed();
      await silent(2);
      const g = await soon();
      const before = await workshop().gamedayGame(skater, g, null);
      const { revision } = before.game as { revision: number };
      const body = { action: "game-nudge", gameId: g, personId: "s0" };
      const opId = crypto.randomUUID();
      const first = await saved(op(skater, body, opId));
      expect(first).toMatchObject({ changed: true, current: { queued: 1 } });
      expect(await saved(op(skater, body, opId))).toEqual(first);
      expect(await saved(op(alt, body))).toMatchObject({ changed: false });
      expect(await notices()).toHaveLength(1);
      const after = await workshop().gamedayGame(skater, g, revision);
      const { people } = after.game as {
        people: { id: string; nudgedAt: number | null }[];
      };
      const nudged = Object.fromEntries(people.map((p) => [p.id, p.nudgedAt]));
      expect(nudged.s0).toEqual(expect.any(Number));
      expect(nudged.s1).toBeNull();
    });

    it("refuses a named player who answered, is not on the team or is the sender", async () => {
      await seed();
      await silent(1);
      const g = await soon();
      const [sender] = await inServer((sql) =>
        sql
          .exec<{ id: string }>(
            "SELECT person_id AS id FROM profiles WHERE discord_id = ?",
            skater.id,
          )
          .toArray(),
      );
      for (const [personId, error] of [
        ["mem", "That player has already answered."],
        ["nobody", "That player is not on this team."],
        [7, "That player is not on this team."],
        [sender?.id, "You cannot nudge yourself."],
      ])
        expect(
          await refused(
            op(skater, { action: "game-nudge", gameId: g, personId }),
          ),
        ).toMatchObject({ code: "bad-input", error });
      expect(
        await refused(
          op(member, { action: "game-nudge", gameId: g, personId: "s0" }),
        ),
      ).toMatchObject({ code: "not-captain" });
      expect(await notices()).toHaveLength(0);
    });

    it("refuses a cancelled game and one that has started", async () => {
      await seed();
      await silent(1);
      const g = await soon();
      await saved(op(skater, { action: "game-cancel", gameId: g }));
      expect(
        await refused(op(skater, { action: "game-nudge", gameId: g })),
      ).toMatchObject({ code: "game-closed" });
      expect(await notices()).toHaveLength(0);
    });

    it("refuses a game that has started", async () => {
      await seed();
      await silent(1);
      const g = await soon();
      await inServer((sql) =>
        sql.exec(
          "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = ?",
          nowSeconds() - 600,
          nowSeconds() + 3000,
          g,
        ),
      );
      expect(
        await refused(op(skater, { action: "game-nudge", gameId: g })),
      ).toMatchObject({ code: "game-closed" });
      expect(await notices()).toHaveLength(0);
    });

    it("queues nothing and says it is quiet when quiet hours leave no time", async () => {
      await seed();
      await silent(2);
      const g = await soon();
      await runInDurableObject(workshop(), (_, state) => {
        const hour = (n: number) =>
          `${String((new Date().getUTCHours() - 8 + 24 + n) % 24).padStart(2, "0")}:00`;
        const settings =
          state.storage.kv.get<Record<string, unknown>>("settings");
        state.storage.kv.put("settings", {
          ...settings,
          team: { state: "on", quietStart: hour(-3), quietEnd: hour(3) },
        });
      });
      await inServer((sql) =>
        sql.exec(
          "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = ?",
          nowSeconds() + 1800,
          nowSeconds() + 5400,
          g,
        ),
      );
      const result = await saved(
        op(skater, { action: "game-nudge", gameId: g }),
      );
      expect(result.current).toMatchObject({ queued: 0, quiet: true });
      expect(await notices()).toHaveLength(0);
      expect(nudgeWords(result, "America/Los_Angeles")).toBe(NUDGE_QUIET);
    });

    it("tells a nudge that reached nobody from one held for quiet hours", () => {
      expect(nudgeWords({ current: { queued: 0, quiet: false } }, "UTC")).toBe(
        "Already nudged",
      );
      expect(nudgeWords({ current: { queued: 2, quiet: false } }, "UTC")).toBe(
        "Nudged 2 players",
      );
    });

    it("reaches the game through an id a merge replaced", async () => {
      await seed();
      await silent(2);
      const g = await soon();
      await inServer((sql) =>
        sql.exec(
          "INSERT INTO gameday_ops (id, result, created_at) VALUES ('redirect:old-game', ?, 0)",
          JSON.stringify({ to: g }),
        ),
      );
      const result = await saved(
        op(skater, { action: "game-nudge", gameId: "old-game" }),
      );
      expect(result.current).toMatchObject({ queued: 2 });
    });
  });
});

describe("Game Day game actions on a league game, a paused server and a merged id", () => {
  const leagueGame = (id: string, status = "scheduled", edited = "[]") =>
    inServer((sql) => {
      const startsAt = nowSeconds() + 3 * DAY;
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, edited, created_at, updated_at)
         VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2040-01-01', '12:00', 'Wolves', 'league', ?, ?, 0, 0)`,
        id,
        startsAt,
        startsAt + 3600,
        status,
        edited,
      );
      return id;
    });
  const snapshotOf = async (g: string) =>
    (await workshop().gamedayGame(skater, g, null)).game as {
      restorable: boolean;
    };
  const calledOffIds = async () => {
    const today = await workshop().gamedayToday(skater);
    return (
      today.view?.calledOff.map((game) => ({
        id: game.id,
        restorable: game.restorable,
      })) ?? []
    );
  };

  it("edits, cancels and restores a league game as the dashboard does", async () => {
    await seed();
    const a = await leagueGame("la");
    const b = await leagueGame("lb");
    await dashboard(skater, { action: "game-edit", id: a, rink: "Rink 4" });
    await saved(op(skater, { action: "game-edit", gameId: b, rink: "Rink 4" }));
    expect(await stored(b)).toEqual(await stored(a));
    expect((await stored(b)).row.edited).toContain("rink");

    await dashboard(skater, { action: "game-cancel", id: a });
    await saved(op(skater, { action: "game-cancel", gameId: b }));
    expect(await stored(b)).toEqual(await stored(a));
    expect((await stored(b)).row.edited).toContain("status");
    expect((await snapshotOf(b)).restorable).toBe(true);

    await dashboard(skater, { action: "game-restore", id: a });
    await saved(op(skater, { action: "game-restore", gameId: b }));
    expect(await stored(b)).toEqual(await stored(a));
  });

  it("refuses to restore a game the league cancelled, and does not offer it", async () => {
    await seed();
    const a = await leagueGame("la", "cancelled");
    const b = await leagueGame("lb", "cancelled");
    const expected = await dashboard(skater, { action: "game-restore", id: a });
    if (!("error" in expected)) throw new Error("dashboard accepted it");
    expect(
      await refused(op(skater, { action: "game-restore", gameId: b })),
    ).toMatchObject({ code: "bad-input", error: expected.error });
    expect((await snapshotOf(b)).restorable).toBe(false);
    expect(await calledOffIds()).toEqual(
      expect.arrayContaining([{ id: b, restorable: false }]),
    );
    const mine = await made();
    await saved(op(skater, { action: "game-cancel", gameId: mine }));
    expect(await calledOffIds()).toEqual(
      expect.arrayContaining([{ id: mine, restorable: true }]),
    );
  });

  it("refuses every op while the server is paused", async () => {
    await seed();
    const a = await made();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 0 }),
    );
    // Called inside the object: a refusal thrown across the stub is reported as unhandled.
    const refusals = await runInDurableObject(workshop(), async (instance) => {
      const said: string[] = [];
      for (const body of [
        { action: "game-add", ...input },
        { action: "game-edit", gameId: a, rink: "x" },
        { action: "game-cancel", gameId: a },
        { action: "game-restore", gameId: a },
        { action: "game-nudge", gameId: a },
      ])
        try {
          await instance.submitGameday(skater, {
            opId: crypto.randomUUID(),
            ...body,
          });
          said.push("accepted");
        } catch (error) {
          said.push(error instanceof Error ? error.message : "unknown");
        }
      return said;
    });
    expect(refusals).toHaveLength(5);
    for (const message of refusals) expect(message).toContain("paused");
    expect(await gameStatus(a)).toBe("scheduled");
    expect(await count()).toBe(1);
  });

  it("edits and cancels through an id a merge replaced", async () => {
    await seed();
    const a = await made();
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO gameday_ops (id, result, created_at) VALUES ('redirect:old-game', ?, 0)",
        JSON.stringify({ to: a }),
      ),
    );
    await saved(
      op(skater, { action: "game-edit", gameId: "old-game", rink: "Rink 9" }),
    );
    expect((await stored(a)).row.rink).toBe("Rink 9");
    await saved(op(skater, { action: "game-cancel", gameId: "old-game" }));
    expect(await gameStatus(a)).toBe("cancelled");
  });
});

describe("Game Day result-enter", () => {
  const started = async () => {
    await seed();
    const gameId = await made();
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = ?",
        nowSeconds() - 3600,
        nowSeconds() + 3600,
        gameId,
      ),
    );
    return gameId;
  };
  const score = (gameId: string, goalsFor: number, goalsAgainst: number) => ({
    action: "result-enter",
    gameId,
    goalsFor: String(goalsFor),
    goalsAgainst: String(goalsAgainst),
    decidedIn: "REG",
  });
  const goals = (gameId: string) =>
    inServer((sql) =>
      sql
        .exec<{ goals_for: number | null; goals_against: number | null }>(
          "SELECT goals_for, goals_against FROM games WHERE id = ?",
          gameId,
        )
        .one(),
    );
  const changes = (gameId: string) =>
    inServer(
      (sql) =>
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) n FROM game_changes WHERE game_id = ?",
            gameId,
          )
          .one().n,
    );

  it("enters a first result and edits it on the score the device saw", async () => {
    const gameId = await started();
    const first = await saved(
      op(skater, { ...score(gameId, 3, 2), expected: null }),
    );
    expect(first).toMatchObject({ changed: true });
    expect(first.current).toMatchObject({ goalsFor: 3, goalsAgainst: 2 });
    const edit = await saved(
      op(alt, {
        ...score(gameId, 3, 4),
        expected: { goalsFor: 3, goalsAgainst: 2, decidedIn: "REG" },
      }),
    );
    expect(edit.current).toMatchObject({ goalsFor: 3, goalsAgainst: 4 });
  });

  it("answers a stale write with the server's result and writes nothing", async () => {
    const gameId = await started();
    await saved(op(skater, { ...score(gameId, 3, 2), expected: null }));
    const before = await changes(gameId);
    const answer = await op(alt, { ...score(gameId, 1, 5), expected: null });
    expect(answer).toMatchObject({
      result: {
        conflict: { current: { goalsFor: 3, goalsAgainst: 2 }, by: "Skater" },
      },
    });
    expect(await goals(gameId)).toEqual({ goals_for: 3, goals_against: 2 });
    expect(await changes(gameId)).toBe(before);
  });

  it("is one change when the same delivery arrives twice", async () => {
    const gameId = await started();
    const id = crypto.randomUUID();
    const body = { ...score(gameId, 2, 1), expected: null };
    const one = await saved(op(skater, body, id));
    const again = await saved(op(skater, body, id));
    expect(again).toEqual(one);
    expect(await goals(gameId)).toEqual({ goals_for: 2, goals_against: 1 });
    const rows = await inServer(
      (sql) =>
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) n FROM game_changes WHERE game_id = ? AND field LIKE 'goals%'",
            gameId,
          )
          .one().n,
    );
    expect(rows).toBeLessThanOrEqual(2);
  });

  it("refuses a player and another team's Captain, and writes nothing", async () => {
    const gameId = await started();
    for (const who of [member, rival])
      expect(
        await refused(op(who, { ...score(gameId, 9, 0), expected: null })),
      ).toMatchObject({ code: "not-captain" });
    expect(await goals(gameId)).toEqual({
      goals_for: null,
      goals_against: null,
    });
  });

  it("lets a manager enter a result for the team", async () => {
    const gameId = await started();
    const out = await saved(
      op(manager, { ...score(gameId, 5, 1), expected: null }),
    );
    expect(out.current).toMatchObject({ goalsFor: 5, goalsAgainst: 1 });
    expect(await goals(gameId)).toEqual({ goals_for: 5, goals_against: 1 });
  });

  it("refuses a hand entry over a result the league published, and keeps the league's score", async () => {
    const gameId = await started();
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET goals_for = 4, goals_against = 4, decided_in = 'REG', result_source = 'league', status = 'final' WHERE id = ?",
        gameId,
      ),
    );
    const out = await refused(
      op(skater, {
        ...score(gameId, 9, 0),
        expected: { goalsFor: 4, goalsAgainst: 4, decidedIn: "REG" },
      }),
    );
    expect(out.error).toBe("The league's result is in.");
    expect(await goals(gameId)).toEqual({ goals_for: 4, goals_against: 4 });
  });
});
