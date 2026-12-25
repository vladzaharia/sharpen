import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CA_REFUSAL } from "../src/team/gameday";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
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
const managerRole = "100000000000000036";
const actor = (id: string, name: string, roles: string[]) => ({
  id,
  name,
  roles,
  permissions: "0",
});
const captain = actor(userId, "Captain", [teamRole, captainRole]);
const second = actor("100000000000000014", "Second", [teamRole, captainRole]);
const alternate = actor("100000000000000008", "Alt", [teamRole, alternateRole]);
const rival = actor("100000000000000009", "Rival", [otherRole, captainRole]);
const player = actor("100000000000000010", "Player", [teamRole]);
const manager = actor("100000000000000012", "Manager", [managerRole]);
type Who = ReturnType<typeof actor>;

const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) => run(state.storage.sql));

beforeEach(async () => {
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
      [captain, "cap"],
      [second, "cap2"],
      [alternate, "alt"],
      [rival, "riv"],
      [player, "ply"],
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
    // A sub who is not on the team, a hand-added player without an account, and a merged record.
    sql.exec(
      "INSERT INTO people (id, name) VALUES ('sub', 'Sub'), ('hand', 'Hand'), ('gone', 'Gone')",
    );
    sql.exec("UPDATE people SET merged_into = 'ply' WHERE id = 'gone'");
    sql.exec(
      "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'hand', 'm', 0), ('t1', 'gone', 'm', 0)",
    );
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("settings", {
      ...state.storage.kv.get<Record<string, unknown>>("settings"),
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
      team: { state: "on", quietStart: "03:00", quietEnd: "04:00" },
    });
  });
});

const name = (
  who: Who,
  personId: string,
  rank: string = "alternate",
  teamId = "t1",
  opId: string = crypto.randomUUID(),
) =>
  workshop().submitGameday(who, {
    opId,
    action: "alternate-set",
    teamId,
    personId,
    rank,
  });
const changed = async (outcome: ReturnType<typeof name>) => {
  const value = await outcome;
  if ("error" in value) throw new Error(`${value.code}: ${value.error}`);
  return (value.result as { changed: boolean }).changed;
};
const audit = () =>
  inServer((sql) =>
    sql
      .exec(
        "SELECT person_id, before, after, actor_id, at > 0 AS timed FROM team_audit WHERE subject = 'rank' ORDER BY rowid",
      )
      .toArray(),
  );
const players = async () =>
  (await workshop().gamedayPlayers(captain, "t1")) as unknown as {
    view: {
      groups: { players: { personId: string; rank: string | null }[] }[];
    };
  };
const rankOf = async (personId: string) =>
  (await players()).view.groups
    .flatMap((group) => group.players)
    .find((row) => row.personId === personId)?.rank;

describe("a Captain names Alternates", () => {
  it("off and on again leaves the Alternate to the Discord role", async () => {
    expect(await rankOf("alt")).toBe("alternate");
    await name(captain, "alt", "player");
    await name(captain, "alt");
    expect(await rankOf("alt")).toBe("alternate");
    await inServer((sql) =>
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'alt'",
        JSON.stringify([teamRole]),
      ),
    );
    expect(await rankOf("alt")).toBe("player");
  });

  it("names one and takes it back, recorded as a manager's change is, once per op", async () => {
    const once = crypto.randomUUID();
    expect(await changed(name(captain, "ply", "alternate", "t1", once))).toBe(
      true,
    );
    expect(await rankOf("ply")).toBe("alternate");
    await name(captain, "ply", "alternate", "t1", once);
    expect(await changed(name(captain, "ply", "player"))).toBe(true);
    expect(await rankOf("ply")).toBe("player");
    expect(await audit()).toEqual([
      {
        person_id: "ply",
        before: null,
        after: "alternate",
        actor_id: captain.id,
        timed: 1,
      },
      {
        person_id: "ply",
        before: "alternate",
        after: null,
        actor_id: captain.id,
        timed: 1,
      },
    ]);
  });

  it("overrules a Discord role's letter and gives it back", async () => {
    expect(await rankOf("alt")).toBe("alternate");
    await name(captain, "alt", "player");
    expect(await rankOf("alt")).toBe("player");
    await name(captain, "alt");
    expect(await rankOf("alt")).toBe("alternate");
  });

  it("stores one change when two Captains press at one moment", async () => {
    const results = await Promise.all([
      changed(name(captain, "ply")),
      changed(name(second, "ply")),
    ]);
    expect(results.sort()).toEqual([false, true]);
    expect(await audit()).toHaveLength(1);
  });

  it.each([
    ["an Alternate", alternate, "t1"],
    ["a player", player, "t1"],
    ["a manager without the seat", manager, "t1"],
    ["a Captain of another team", rival, "t1"],
    ["a team that does not exist", captain, "nope"],
    ["another team", captain, "t2"],
  ])("refuses %s", async (_, who, team) => {
    expect(await name(who, "ply", "alternate", team)).toMatchObject({
      error: CA_REFUSAL,
      code: "not-captain",
    });
    expect(await audit()).toEqual([]);
  });

  it.each([
    ["a Captain", "cap2", "alternate", "Only a manager can change that."],
    ["themselves", "cap", "player", "Only a manager can change that."],
    ["a sub", "sub", "alternate", "Not on this team."],
    ["another team's person", "riv", "alternate", "Not on this team."],
    ["an unknown person", "who", "alternate", "Not on this team."],
    ["a person merged away", "gone", "alternate", "Not on this team."],
    [
      "somebody without an account",
      "hand",
      "alternate",
      "They have not signed in yet.",
    ],
    ["the letter Captain", "ply", "captain", "This request is out of date."],
  ])("refuses %s", async (_, personId, rank, error) => {
    expect(await name(captain, personId, rank)).toMatchObject({
      error,
      code: "bad-input",
    });
    expect(await audit()).toEqual([]);
  });

  it("leaves a manager's Captain letter that waits", async () => {
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t1', 'ply', 'captain', 'waiting:m', 0)",
      ),
    );
    expect(await name(captain, "ply")).toMatchObject({ code: "bad-input" });
    expect(await audit()).toEqual([]);
  });

  it("refuses a queued change after the Captain lost the letter", async () => {
    expect(await name({ ...captain, roles: [teamRole] }, "ply")).toMatchObject({
      code: "not-captain",
    });
  });
});
