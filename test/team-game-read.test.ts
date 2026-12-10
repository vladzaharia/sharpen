import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { failure, guildId, userId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000041";
const alternateRole = "100000000000000042";
const managerRole = "100000000000000043";
const actor = (id: string, name: string, roles: string[]): Actor => ({
  id,
  name,
  roles,
  permissions: "0",
});
const captain = actor("100000000000000201", "Cap", [teamRole, captainRole]);
const alternate = actor("100000000000000202", "Alt", [teamRole, alternateRole]);
const player = actor(userId, "Skater", [teamRole]);
const manager = actor("100000000000000205", "Boss", [managerRole]);
const PEOPLE: [Actor, string, string][] = [
  [captain, "cap", "9"],
  [alternate, "alt", "17"],
  [player, "me", "12"],
];
const HOUR = 3600;
const START = Date.parse("2030-01-05T20:00:00Z") / 1000;

const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    run(state.storage.sql, state.storage),
  );

let games = 0;
async function seed() {
  await workshop().bootstrap(guildId);
  return inServer((sql, storage) => {
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name, label_color) VALUES ('t1', 'Blue Team', '#112233'), ('t2', 'Red Team', '#445566')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    for (const [who, person, number] of PEOPLE) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number) VALUES (?, ?, ?)",
        person,
        who.name,
        number,
      );
      sql.exec(
        "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
    }
    sql.exec(
      "INSERT OR IGNORE INTO people (id, name, number) VALUES ('sub', 'Sub', '31')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'sub', 'test', 0)",
    );
    storage.kv.put("guild-id", guildId);
    const stored = storage.kv.get<object>("settings") ?? {};
    storage.kv.put("settings", {
      ...stored,
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
    storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    const id = `rg${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, opponent_team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', 't2', ?, ?, 'America/Los_Angeles', '2030-01-05', '12:00', 'Red Team', 'manual', 'scheduled', 0, 0)`,
      id,
      START,
      START + HOUR,
    );
    return id;
  });
}
const answer = (
  gameId: string,
  personId: string,
  status: string,
  seq: number | null = null,
) =>
  inServer((sql) =>
    sql.exec(
      "INSERT INTO availability (game_id, person_id, status, set_by, set_at, first_set_at, source, wait_seq) VALUES (?, ?, ?, ?, 7, 7, 'web', ?)",
      gameId,
      personId,
      status,
      personId,
      seq,
    ),
  );
const read = (gameId: string, who: Actor = manager) =>
  workshop().teamGame(who, gameId);
const roster = async (gameId: string) =>
  Object.fromEntries(
    (await read(gameId)).roster.map((row) => [row.personId, row]),
  );

describe("game read: roster and counts", () => {
  it("carries each player's answer, mark, waitlist place and suspension", async () => {
    const id = await seed();
    await answer(id, "cap", "in");
    await answer(id, "alt", "maybe");
    await answer(id, "me", "in", 1);
    await answer(id, "sub", "in");
    await inServer((sql) =>
      sql.exec(
        `INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at)
         VALUES ('s1', 'sub', 't1', 'entered', 'active', '2029-12-31', 1, 'test', 1)`,
      ),
    );
    const rows = await roster(id);
    expect(rows.cap).toMatchObject({
      name: "Cap",
      number: "9",
      mark: "captain",
      answer: "in",
      answeredAt: 7,
      suspended: false,
    });
    expect(rows.alt).toMatchObject({ mark: "alternate", answer: "maybe" });
    expect(rows.me).toMatchObject({
      mark: null,
      answer: "waiting",
      place: 1,
    });
    expect(rows.sub).toMatchObject({ suspended: true, answer: "out" });
    const view = await read(id);
    expect(view.counts).toMatchObject({
      in: 1,
      noReply: 0,
      waitlist: { skaters: 1, goalies: 0 },
    });
    expect(view.counts.skaters.in).toBe(1);
  });

  it("lists answerers outside the team so rows match the counts", async () => {
    const id = await seed();
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES ('out1', 'Visitor', '77'), ('out2', 'Late', '88')",
      ),
    );
    await answer(id, "cap", "in");
    await answer(id, "out1", "in");
    await answer(id, "out2", "in", 1);
    const view = await read(id);
    const rows = Object.fromEntries(view.roster.map((r) => [r.personId, r]));
    expect(rows.out1).toMatchObject({
      kind: "sub",
      answer: "in",
      number: "77",
    });
    expect(rows.cap?.kind).toBe("member");
    expect(view.roster.filter((r) => r.answer === "in").length).toBe(
      view.counts.in,
    );
    expect(view.roster.filter((r) => r.answer === "waiting").length).toBe(
      view.counts.waitlist.skaters + view.counts.waitlist.goalies,
    );
    expect(view.counts.in).toBe(2);
  });

  it("marks a player with no answer", async () => {
    const id = await seed();
    expect((await roster(id)).cap).toMatchObject({
      answer: "none",
      answeredAt: null,
    });
  });
});

describe("game read: lineup", () => {
  const draft = (id: string) =>
    inServer((sql) => {
      sql.exec(
        "INSERT INTO rosters (game_id, state, updated_at) VALUES (?, 'draft', 1)",
        id,
      );
      sql.exec(
        "INSERT INTO roster_slots (game_id, slot, person_id, position, line, rank_used) VALUES (?, 'L1C', 'cap', 'C', 1, 1)",
        id,
      );
    });

  it("is null without a roster and never shows a draft", async () => {
    const id = await seed();
    expect((await read(id)).lineup).toBeNull();
    await draft(id);
    expect((await read(id)).lineup).toBeNull();
  });

  it("shows the published lineup by line, without ratings", async () => {
    const id = await seed();
    await draft(id);
    await inServer((sql) =>
      sql.exec(
        `UPDATE rosters SET state = 'published', published_at = 9,
         published_slots = '[{"slot":"L1C","personId":"cap","rankUsed":1},{"slot":"G1","personId":"me","rankUsed":2}]'
         WHERE game_id = ?`,
        id,
      ),
    );
    const lineup = (await read(id)).lineup;
    expect(lineup).toEqual({
      at: 9,
      lines: [
        {
          kind: "line",
          number: 1,
          slots: [{ slot: "L1C", label: "Line 1 center", personId: "cap" }],
        },
        {
          kind: "goal",
          number: 1,
          slots: [{ slot: "G1", label: "Goalie", personId: "me" }],
        },
      ],
    });
    expect(JSON.stringify(lineup)).not.toMatch(/rank/i);
  });
});

describe("game read: colours and access", () => {
  it("gives the stored crest colours, and null for an opponent that is not a team", async () => {
    const id = await seed();
    expect((await read(id)).colours).toEqual({
      team: "#112233",
      opponent: "#445566",
    });
    await inServer((sql) =>
      sql.exec("UPDATE games SET opponent_team_id = NULL WHERE id = ?", id),
    );
    expect((await read(id)).colours).toEqual({
      team: "#112233",
      opponent: null,
    });
  });

  it("is refused to a player as before", async () => {
    const id = await seed();
    expect(await failure((w) => w.teamGame(player, id))).toBe(
      "Only a Captain, an Alternate or a manager can see games.",
    );
    await expect(read(id, captain)).resolves.toHaveProperty("roster");
  });
});
