import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import type { Actor } from "../src/settings";
import {
  applyDisciplineAction,
  disciplineView,
  sittingOut,
  todayIn,
} from "../src/team/discipline";
import { ownDiscipline } from "../src/team/discipline-own";
import { addGame, type Who } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const NOW = Date.UTC(2026, 11, 9, 20) / 1000;
const BEFORE = NOW - 30 * 86400;
const EARLIER = Date.UTC(2025, 8, 1) / 1000;
const ZONE = "America/Los_Angeles";
const clock = { now: NOW, zone: ZONE };
const manager: Who = {
  access: { manager: true },
  actorId: "100000000000000300",
  rank: () => null,
};
const lead = (teamId: string): Who => ({
  access: { manager: false },
  actorId: "100000000000000301",
  rank: (id) => (id === teamId ? "captain" : null),
});
const member: Who = {
  access: { manager: false },
  actorId: "100000000000000302",
  rank: () => "player",
};

let sequence = 0;
function inServer<T>(
  run: (ctx: { sql: SqlStorage; blue: string; red: string }) => T,
) {
  return runInDurableObject(
    namespace().getByName(`team-discipline-web-${sequence++}`),
    (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      const teams = new Profiles(sql);
      const blue = teams.saveTeam({ name: "Blue Team" });
      const red = teams.saveTeam({ name: "Red Team" });
      for (const [n, role] of [
        [1, "200000000000000001"],
        [2, "200000000000000001"],
        [3, "200000000000000002"],
      ] as const) {
        sql.exec(
          "INSERT INTO people (id, name) VALUES (?, ?)",
          `p${n}`,
          `Skater ${n}`,
        );
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
          `10000000000000040${n}`,
          `p${n}`,
          JSON.stringify([role]),
        );
      }
      for (const [team, role] of [
        [blue, "200000000000000001"],
        [red, "200000000000000002"],
      ])
        sql.exec(
          "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
          team,
          role,
        );
      return run({ sql, blue, red });
    },
  );
}
const act = (sql: SqlStorage, who: Who, payload: Record<string, unknown>) =>
  applyDisciplineAction(
    { sql, who, personId: undefined, now: NOW, zone: ZONE },
    payload,
  );
const game = (sql: SqlStorage, teamId: string, date: string) =>
  addGame(sql, manager, ZONE, date < "2026-01-01" ? EARLIER : BEFORE, {
    teamId,
    date,
    time: "20:00",
  }).id;
let events = 0;
function event(
  sql: SqlStorage,
  input: {
    kind: string;
    personId: string;
    teamId: string;
    gameId: string;
    date: string;
    warning: string | null;
    penalties?: string[];
  },
) {
  sql.exec(
    `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, basis, warning)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    `e${events++}`,
    input.kind,
    input.personId,
    input.teamId,
    input.gameId,
    input.date,
    JSON.stringify({ penalties: input.penalties ?? [] }),
    input.warning,
  );
}
function penalty(sql: SqlStorage, gameId: string, teamId: string, id: string) {
  sql.exec(
    `INSERT INTO penalties (id, game_id, team_id, period, clock, infraction, seconds, class, source, pim_mismatch, entered_by, created_at)
     VALUES (?, ?, ?, '2', '10:12', 'Tripping', 120, 'minor', 'league', 1, 'test', 0)`,
    id,
    gameId,
    teamId,
  );
}

describe("everyone sitting out", () => {
  it("names each of a person's teams once, though one name is part of another's", () =>
    inServer(({ sql, blue, red }) => {
      sql.exec("UPDATE teams SET name = 'Barn Owls' WHERE id = ?", blue);
      sql.exec("UPDATE teams SET name = 'Owls' WHERE id = ?", red);
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'p1'",
        JSON.stringify(["200000000000000001", "200000000000000002"]),
      );
      for (const date of ["2026-12-01", "2026-12-02"])
        act(sql, manager, {
          action: "susp-add",
          teamId: blue,
          personId: "p1",
          date,
          games: 1,
        });
      expect(sittingOut(sql, manager, clock)?.suspended.map((row) => row.team)).toEqual([
        "Barn Owls, Owls",
      ]);
    }));
});

describe("the record the Discipline panel reads", () => {
  it("counts the window, lists open warnings with their penalties and keeps each team to its own", () =>
    inServer(({ sql, blue, red }) => {
      const g1 = game(sql, blue, "2026-11-20");
      const g2 = game(sql, blue, "2026-12-01");
      const g3 = game(sql, blue, "2025-10-01");
      const g4 = game(sql, red, "2026-12-02");
      penalty(sql, g2, blue, "pen1");
      event(sql, {
        kind: "three-penalty",
        personId: "p1",
        teamId: blue,
        gameId: g1,
        date: "2026-11-20",
        warning: "dismissed",
      });
      event(sql, {
        kind: "major",
        personId: "p1",
        teamId: blue,
        gameId: g2,
        date: "2026-12-01",
        warning: "open",
        penalties: ["pen1"],
      });
      event(sql, {
        kind: "major",
        personId: "p1",
        teamId: blue,
        gameId: g3,
        date: "2025-10-01",
        warning: null,
      });
      event(sql, {
        kind: "major",
        personId: "p2",
        teamId: blue,
        gameId: g2,
        date: "2026-12-01",
        warning: "withdrawn",
      });
      event(sql, {
        kind: "major",
        personId: "p3",
        teamId: red,
        gameId: g4,
        date: "2026-12-02",
        warning: "open",
      });
      const view = disciplineView(sql, manager, blue, clock);
      expect(view?.record).toEqual([
        {
          personId: "p1",
          name: "Skater 1",
          threePenalty: 1,
          majors: 1,
          likely: true,
        },
      ]);
      expect(view?.warnings).toHaveLength(1);
      expect(view?.warnings[0]).toMatchObject({
        personId: "p1",
        penalties: [
          {
            period: "2",
            clock: "10:12",
            infraction: "Tripping",
            class: "minor",
            seconds: 120,
            source: "league",
            sheetDiffers: true,
          },
        ],
      });
      expect(
        disciplineView(sql, manager, red, clock)?.record.map(
          (row) => row.personId,
        ),
      ).toEqual(["p3"]);
    }));

  it("shows nobody a record they may not read", () =>
    inServer(({ sql, blue, red }) => {
      const g = game(sql, blue, "2026-12-01");
      event(sql, {
        kind: "major",
        personId: "p1",
        teamId: blue,
        gameId: g,
        date: "2026-12-01",
        warning: "open",
      });
      expect(disciplineView(sql, member, blue, clock)).toBeNull();
      expect(disciplineView(sql, lead(red), blue, clock)).toBeNull();
      expect(disciplineView(sql, manager, "missing", clock)).toBeNull();
      expect(disciplineView(sql, lead(blue), blue, clock)?.record).toHaveLength(
        1,
      );
    }));
});

describe("what a suspension is for and would cost", () => {
  it("names the heaviest penalty behind a suspension and none for one a manager typed", () =>
    inServer(({ sql, blue }) => {
      const g = game(sql, blue, "2026-12-01");
      sql.exec(
        `INSERT INTO penalties (id, game_id, team_id, period, clock, infraction, seconds, class, source, pim_mismatch, entered_by, created_at)
         VALUES ('fight', ?, ?, '3', '04:00', 'Fighting', 300, 'major', 'league', 0, 'test', 0)`,
        g,
        blue,
      );
      const add = (personId: string) =>
        act(sql, manager, {
          action: "susp-add",
          teamId: blue,
          personId,
          date: "2026-12-01",
          games: 1,
        }).suspensionId as string;
      const fought = add("p1");
      add("p2");
      event(sql, {
        kind: "major",
        personId: "p1",
        teamId: blue,
        gameId: g,
        date: "2026-12-01",
        warning: "published",
        penalties: ["fight"],
      });
      sql.exec("UPDATE discipline_events SET suspension_id = ?", fought);
      expect(
        Object.fromEntries(
          disciplineView(sql, manager, blue, clock)?.suspensions.map((row) => [
            row.personId,
            row.kind,
          ]) ?? [],
        ),
      ).toEqual({ p1: "Fighting", p2: null });
    }));

  it("lists the games a warning's suspension would take after those already owed", () =>
    inServer(({ sql, blue }) => {
      const past = game(sql, blue, "2026-12-01");
      const next = ["2026-12-13", "2026-12-20", "2026-12-27"].map((date) =>
        game(sql, blue, date),
      );
      act(sql, manager, {
        action: "susp-add",
        teamId: blue,
        personId: "p1",
        date: "2026-12-02",
        games: 1,
      });
      event(sql, {
        kind: "major",
        personId: "p1",
        teamId: blue,
        gameId: past,
        date: "2026-12-01",
        warning: "open",
      });
      sql.exec("UPDATE discipline_events SET minimum = 2");
      const view = () => disciplineView(sql, manager, blue, clock);
      expect(view()?.warnings[0]).toMatchObject({
        games: 2,
        wouldMiss: next.slice(1),
      });
      expect(Object.keys(view()?.games ?? {})).toEqual(
        expect.arrayContaining(next),
      );
      sql.exec("UPDATE discipline_events SET open_ended = 1");
      expect(view()?.warnings[0]).toMatchObject({
        games: null,
        wouldMiss: [next[1]],
      });
    }));
});

describe("a person's own discipline", () => {
  it("is their games left, next covered game, appeal and counts, and nothing for anyone without a record", () =>
    inServer(({ sql, blue }) => {
      const g1 = game(sql, blue, "2026-12-02");
      const g2 = game(sql, blue, "2026-12-16");
      event(sql, {
        kind: "major",
        personId: "p1",
        teamId: blue,
        gameId: g1,
        date: "2026-12-02",
        warning: null,
      });
      const id = act(sql, manager, {
        action: "susp-add",
        teamId: blue,
        personId: "p1",
        date: "2026-12-05",
        games: 3,
      }).suspensionId as string;
      const own = ownDiscipline(sql, "p1", NOW, ZONE);
      expect(own).toMatchObject({
        majors: 1,
        threePenalty: 0,
        next: { gameId: g2, teamName: "Blue Team" },
        suspensions: [{ id, left: 3, teamName: "Blue Team" }],
      });
      expect(ownDiscipline(sql, "p2", NOW, ZONE)).toBeNull();
      expect(ownDiscipline(sql, "p3", NOW, ZONE)).toBeNull();
      act(sql, manager, {
        action: "susp-add",
        teamId: blue,
        personId: "p2",
        date: "2026-12-01",
        openEnded: true,
      });
      expect(
        ownDiscipline(sql, "p2", NOW, ZONE)?.suspensions[0]?.left,
      ).toBeNull();
      expect(todayIn(NOW, ZONE).toString()).toBe("2026-12-09");
    }));
});

describe("workshop", () => {
  const teamRole = "100000000000000031";
  const otherRole = "100000000000000032";
  const captainRole = "100000000000000041";
  const managerRole = "100000000000000043";
  const person = (n: number, roles: string[]): Actor => ({
    id: `1000000000000006${String(n).padStart(2, "0")}`,
    name: `Skater ${n}`,
    roles,
    permissions: "0",
  });
  const captain = person(1, [teamRole, captainRole]);
  const player = person(2, [teamRole]);
  const mate = person(5, [teamRole]);
  const boss = person(3, [managerRole]);
  const rival = person(4, [otherRole, captainRole]);
  const outsider = person(6, []);
  const everyone = [captain, player, mate, boss, rival, outsider];

  async function server(on = true) {
    await workshop().bootstrap("100000000000000001");
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
      );
      sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES ('t2', 'Red Team')",
      );
      for (const [team, role] of [
        ["t1", teamRole],
        ["t2", otherRole],
      ])
        sql.exec(
          "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
          team,
          role,
        );
      const stored = state.storage.kv.get<object>("settings") ?? {};
      state.storage.kv.put("settings", {
        ...stored,
        captainRoleId: captainRole,
        alternateRoleId: "100000000000000042",
        managerRoleIds: [managerRole],
      });
      state.storage.kv.put("modules", { team: { on, at: 0, by: "test" } });
    });
    for (const who of everyone)
      await workshop().profileMutation(who, {
        requestId: crypto.randomUUID(),
        action: "profile-save",
        name: who.name,
        number: "9",
        team: "Independent",
        preferredHollow: "radius-1_2",
        currentHollow: "radius-1_2",
        currentHollowConfirmed: true,
      });
  }
  const personId = (actor: Actor) =>
    runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ person_id: string }>(
            "SELECT person_id FROM profiles WHERE discord_id = ?",
            actor.id,
          )
          .one().person_id,
    );
  const send = (
    who: Actor,
    body: Record<string, unknown>,
    requestId?: string,
  ) =>
    workshop().submitTeam(who, {
      requestId: requestId ?? crypto.randomUUID(),
      ...body,
    });
  async function suspend(target: Actor, games = 3) {
    const out = await send(boss, {
      action: "susp-add",
      teamId: "t1",
      personId: await personId(target),
      games,
    });
    return (out as { result: { suspensionId: string } }).result.suspensionId;
  }

  it("shows a record per rank: managers all, Captains their team's, nobody else anything", async () => {
    await server();
    await suspend(player);
    expect(await workshop().teamDiscipline(player, "t1")).toBeNull();
    expect(await workshop().teamDiscipline(mate, "t1")).toBeNull();
    expect(await workshop().teamDiscipline(rival, "t1")).toBeNull();
    expect(await workshop().teamDiscipline(outsider, "t1")).toBeNull();
    expect(await workshop().teamDiscipline(boss, "missing")).toBeNull();
    expect(
      (await workshop().teamDiscipline(boss, "t1"))?.suspensions,
    ).toHaveLength(1);
    expect(
      (await workshop().teamDiscipline(captain, "t1"))?.suspensions,
    ).toHaveLength(1);
  });

  it("gives a person only their own record on the profile", async () => {
    await server();
    await suspend(player, 2);
    expect(await workshop().profileDiscipline(player)).toMatchObject({
      suspensions: [{ left: 2, teamName: "Blue Team" }],
    });
    for (const other of [mate, captain, boss, rival, outsider])
      expect(await workshop().profileDiscipline(other)).toBeNull();
  });

  it("leaves the profile section out while Teams is off", async () => {
    await server(false);
    expect(await workshop().profileDiscipline(player)).toBeUndefined();
  });

  it("counts likely suspensions for managers only", async () => {
    await server();
    const target = await personId(player);
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const day = todayIn(Math.floor(Date.now() / 1000), ZONE)
        .subtract({ days: 2 })
        .toString();
      const id = addGame(
        sql,
        manager,
        ZONE,
        Math.floor(Date.now() / 1000) - 30 * 86400,
        {
          teamId: "t1",
          date: day,
          time: "20:00",
        },
      ).id;
      event(sql, {
        kind: "major",
        personId: target,
        teamId: "t1",
        gameId: id,
        date: day,
        warning: "open",
      });
    });
    expect((await workshop().teamOverview(boss)).likelySuspensions).toBe(1);
    for (const other of [captain, player, mate, rival, outsider])
      expect(
        (await workshop().teamOverview(other)).likelySuspensions,
      ).toBeNull();
    const filtered = await workshop().teamPlayers(boss, {
      team: "",
      status: "likely",
    });
    expect(filtered?.players.map((row) => row.personId)).toEqual([target]);
  });

  it("applies a repeated delivery once", async () => {
    await server();
    const target = await personId(player);
    const body = {
      action: "susp-add",
      teamId: "t1",
      personId: target,
      games: 2,
    };
    const requestId = crypto.randomUUID();
    const one = await send(boss, body, requestId);
    const two = await send(boss, body, requestId);
    expect(two).toEqual(one);
    const id = (one as { result: { suspensionId: string } }).result
      .suspensionId;
    const appeal = { action: "susp-appeal", id, expectedVersion: 0 };
    const again = crypto.randomUUID();
    const first = await send(captain, appeal, again);
    expect(await send(captain, appeal, again)).toEqual(first);
    const rows = await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql
        .exec<{ n: number; version: number }>(
          "SELECT COUNT(*) n, MAX(version) version FROM suspensions WHERE person_id = ?",
          target,
        )
        .one(),
    );
    expect(rows.n).toBe(1);
  });

  it("refuses every discipline write while the server is paused", async () => {
    await server();
    const target = await personId(player);
    const id = await suspend(player);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 0 }),
    );
    const refused = { error: "Sharpen is paused on this server." };
    for (const body of [
      { action: "susp-add", teamId: "t1", personId: target, games: 1 },
      { action: "susp-lift", id, expectedVersion: 0, reason: "other" },
      { action: "susp-appeal", id, expectedVersion: 0 },
      { action: "susp-restore", id, expectedVersion: 0 },
    ])
      expect(await send(boss, body)).toMatchObject(refused);
  });
});
