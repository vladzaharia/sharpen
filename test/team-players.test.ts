import { runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import type { Actor } from "../src/settings";
import { DM_ID } from "../src/team/dm";
import type { Who } from "../src/team/games";
import {
  isStrongMatch,
  NAME_EVIDENCE,
  nameScore,
  refreshPlayerSuggestions,
  scoreCandidate,
  teamMembership,
} from "../src/team/league/matching";
import { teamModule } from "../src/team/module";
import {
  applyPlayerAction,
  claimPlayer,
  dismissClaim,
  playersView,
} from "../src/team/players";
import { linkSection } from "../src/team/players-card";
import { matchTick } from "../src/team/players-discord";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import {
  admin,
  failure,
  guildId,
  interaction,
  namespace,
  userId,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

// Invented people and synthetic league ids only.
const LEAGUE = "990001";
const SEASON = "990100";
const KRAKEN_BLUE = "920001";
const KRAKEN_RED = "920002";
const BLUE_ROLE = "200000000000000001";
const RED_ROLE = "200000000000000002";
const CAPTAIN_ROLE = "200000000000000010";
const MANAGER_ROLE = "200000000000000011";
const USER_B = "100000000000000402";
const CAPTAIN = "100000000000000403";
const MANAGER = "100000000000000404";
const USER_E = "100000000000000405";
const target = (player: string) => `khl:${LEAGUE}:${player}`;
const text = (value: unknown) => JSON.stringify(value);

type Sql = SqlStorage;
function base(sql: Sql) {
  for (const [id, name, role, ref, leagueTeam] of [
    ["blue", "Blue Team", BLUE_ROLE, KRAKEN_BLUE, "Kraken Blue"],
    ["red", "Red Team", RED_ROLE, KRAKEN_RED, "Kraken Red"],
  ] as const) {
    sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, name);
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
      id,
      role,
    );
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, ?, ?, 'test', 1)",
      id,
      LEAGUE,
      SEASON,
      ref,
    );
    sql.exec(
      "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', ?, ?, ?, ?, 1)",
      LEAGUE,
      SEASON,
      ref,
      leagueTeam,
    );
  }
}
function rostered(
  sql: Sql,
  leagueTeam: string,
  player: string,
  name: string,
  number: string,
) {
  sql.exec(
    "INSERT OR IGNORE INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', ?, ?, ?, 1)",
    LEAGUE,
    player,
    name,
  );
  sql.exec(
    "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', ?, ?, ?, ?, ?, 1, 1)",
    LEAGUE,
    SEASON,
    leagueTeam,
    player,
    number,
  );
}
function person(
  sql: Sql,
  id: string,
  name: string,
  number = "",
  discordId?: string,
  roles: string[] = [],
) {
  sql.exec(
    "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
    id,
    name,
    number,
  );
  if (discordId)
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
      discordId,
      id,
      JSON.stringify(roles),
    );
}
const manager: Who = {
  access: { manager: true },
  actorId: MANAGER,
  rank: () => null,
};
const captainOf = (teamId: string): Who => ({
  access: { manager: false },
  actorId: CAPTAIN,
  rank: (id) => (id === teamId ? "captain" : null),
});
const playerOnly: Who = {
  access: { manager: false },
  actorId: USER_B,
  rank: () => "player",
};
const act = (sql: Sql, who: Who, payload: Record<string, unknown>) =>
  applyPlayerAction({ sql, who, now: 1_800_000_000 }, payload);
const links = (sql: Sql) =>
  sql
    .exec<{ person_id: string; player_ref: string }>(
      "SELECT person_id, player_ref FROM player_league_links ORDER BY person_id",
    )
    .toArray()
    .map((row) => `${row.person_id}=${row.player_ref}`);
const rowOf = (sql: Sql, who: Who, personId: string) =>
  playersView(sql, who)?.players.find((row) => row.personId === personId);

let sequence = 0;
function inServer<T>(run: (sql: Sql) => T): Promise<T> {
  return runInDurableObject(
    namespace().getByName(`team-players-${sequence++}`),
    (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      base(state.storage.sql);
      return run(state.storage.sql);
    },
  );
}

describe("the strong-match rule", () => {
  it("needs two of number, name and role, or last season alone", () => {
    expect(isStrongMatch([])).toBe(false);
    for (const one of ["name", "number", "role"])
      expect(isStrongMatch([one])).toBe(false);
    expect(isStrongMatch(["name", "number"])).toBe(true);
    expect(isStrongMatch(["name", "role"])).toBe(true);
    expect(isStrongMatch(["number", "role"])).toBe(true);
    expect(isStrongMatch(["name", "number", "role"])).toBe(true);
    expect(isStrongMatch(["last-season"])).toBe(true);
  });

  it("counts a name as evidence from 0.6 on, and on either side of it exactly", () => {
    const pairs: [string, string][] = [
      ["Jane Doe", "Jane Doe"],
      ["J. Doe", "Jane Doe"],
      ["Theodore Brandt", "Theo Brandt"],
      ["Mike Rowan", "Michael Rowan"],
      ["Jose Núñez Jr.", "Jose Nunez"],
      ["Jane Dole", "Jane Doe"],
      ["Janet Dorne", "Jane Doe"],
      ["Sam Ilves", "Jane Doe"],
    ];
    const scores = pairs.map(([a, b]) => nameScore(a, b));
    expect(scores.slice(0, 5)).toEqual([1, 0.8, 0.7, 1, 1]);
    expect(scores.some((s) => s < NAME_EVIDENCE)).toBe(true);
    expect(scores.some((s) => s >= NAME_EVIDENCE)).toBe(true);
    for (const [index, [a, b]] of pairs.entries()) {
      const scored = scoreCandidate(
        { id: "p", names: [a], number: "", role: true },
        { name: b, number: "" },
        false,
      );
      expect(scored?.evidence.includes("name") ?? false).toBe(
        (scores[index] ?? 0) >= NAME_EVIDENCE,
      );
    }
  });

  it("never lets a number decide, and caps a common name without the role", () => {
    const player = { name: "Jane Doe", number: "17" };
    const far = { id: "p", names: ["Sam Ilves"], number: "17", role: false };
    expect(scoreCandidate(far, player, false)).toBeNull();
    // Role and number with a faint name is a candidate, strong by the rule.
    const faint = scoreCandidate(
      { id: "p", names: ["Jan Dorsey"], number: "017", role: true },
      player,
      false,
    );
    expect(faint?.evidence).toEqual(["number", "role"]);
    expect(isStrongMatch(faint?.evidence ?? [])).toBe(true);
    const nameOnly = { id: "p", names: ["Jane Doe"], number: "", role: false };
    expect(scoreCandidate(nameOnly, player, false)).toEqual({
      confidence: 1,
      evidence: ["name"],
    });
    expect(scoreCandidate(nameOnly, player, true)?.confidence).toBe(0.6);
    expect(isStrongMatch(["name"])).toBe(false);
  });
});

describe("suggestions", () => {
  it("suggests, links nothing on its own, and puts only strong ones in Confirm N", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_BLUE, "900002", "Theo Brandt", "4");
      rostered(sql, KRAKEN_BLUE, "900003", "Sam Ilves", "9");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pb", "Theodore Brandt", "", USER_B, []);
      const added = refreshPlayerSuggestions(sql);
      expect(added).toEqual([
        { personId: "pa", targetRef: target("900001") },
        { personId: "pb", targetRef: target("900002") },
      ]);
      expect(links(sql)).toEqual([]);
      // A second pass finds nothing new and changes nothing.
      expect(refreshPlayerSuggestions(sql)).toEqual([]);
      const view = playersView(sql, manager);
      expect(view?.strong).toEqual({
        count: 1,
        teams: [{ id: "blue", name: "Blue Team", count: 1 }],
      });
      const jane = rowOf(sql, manager, "pa");
      expect(jane?.status).toBe("review");
      expect(jane?.suggestions[0]).toMatchObject({
        ref: target("900001"),
        evidence: ["name", "number", "role"],
        strong: true,
        url: `https://krakenhockeyleague.com/player/900001/home/?team=${KRAKEN_BLUE}&season=${SEASON}`,
      });
      expect(rowOf(sql, manager, "pb")?.suggestions[0]?.strong).toBe(false);
      const sam = view?.players.find(
        (row) => row.key === `league:${target("900003")}`,
      );
      expect(sam?.status).toBe("league-only");
      expect(
        act(sql, manager, { action: "player-confirm-strong" }),
      ).toMatchObject({
        confirmed: 1,
      });
      expect(links(sql)).toEqual(["pa=900001"]);
      expect(rowOf(sql, manager, "pb")?.status).toBe("review");
    }));

  it("keeps a dismissed suggestion dismissed on the next pass", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900002", "Theo Brandt", "4");
      person(sql, "pb", "Theodore Brandt", "", USER_B, []);
      refreshPlayerSuggestions(sql);
      dismissClaim(sql, "pb", target("900002"), USER_B);
      expect(refreshPlayerSuggestions(sql)).toEqual([]);
      expect(rowOf(sql, manager, "pb")).toBeUndefined();
    }));
});

describe("conflicts", () => {
  it("shows two people for one league player and never settles it in bulk", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
      person(sql, "pd", "Mika Rowan", "22", USER_B, [RED_ROLE]);
      person(sql, "pe", "Mika Rowan", "", USER_E, []);
      refreshPlayerSuggestions(sql);
      for (const [id, other] of [
        ["pd", "pe"],
        ["pe", "pd"],
      ] as const) {
        const row = rowOf(sql, manager, id);
        expect(row?.status).toBe("conflict");
        expect(row?.suggestions[0]?.others.map((o) => o.personId)).toEqual([
          other,
        ]);
      }
      expect(playersView(sql, manager)?.strong.count).toBe(0);
      expect(
        act(sql, manager, { action: "player-confirm-strong" }),
      ).toMatchObject({
        confirmed: 0,
      });
      expect(
        act(sql, manager, {
          action: "player-link",
          items: [{ personId: "pd" }, { personId: "pe" }],
        }),
      ).toMatchObject({
        confirmed: 0,
        conflicts: 2,
        message: "0 confirmed. 2 have a conflict.",
      });
      expect(links(sql)).toEqual([]);
      // A person picks one by name.
      act(sql, manager, {
        action: "player-link",
        items: [{ personId: "pd", targetRef: target("900011") }],
      });
      expect(links(sql)).toEqual(["pd=900011"]);
    }));

  it("shows one person for two league players, to a Captain who sees only one of them too", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900004", "Alex Fenn", "5");
      rostered(sql, KRAKEN_RED, "900012", "Alexander Fenn", "8");
      person(sql, "pf", "Alex Fenn", "5", USER_B, [BLUE_ROLE]);
      person(sql, "pc", "Cara Lind", "", CAPTAIN, [BLUE_ROLE, CAPTAIN_ROLE]);
      refreshPlayerSuggestions(sql);
      expect(rowOf(sql, manager, "pf")?.suggestions).toHaveLength(2);
      expect(rowOf(sql, manager, "pf")?.status).toBe("conflict");
      const blue = captainOf("blue");
      const seen = rowOf(sql, blue, "pf");
      expect(seen?.suggestions.map((s) => s.ref)).toEqual([target("900004")]);
      expect(seen?.status).toBe("conflict");
      expect(playersView(sql, blue)?.strong.count).toBe(0);
      act(sql, blue, { action: "player-confirm-strong" });
      expect(links(sql)).toEqual([]);
    }));

  it("refuses to move a link silently, from either side", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_BLUE, "900005", "Jane Dorne", "18");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pg", "Jane Doe", "", USER_B, []);
      const link = (personId: string, player: string, move = false) =>
        act(sql, manager, {
          action: "player-link",
          items: [{ personId, targetRef: target(player) }],
          move,
        });
      link("pa", "900001");
      expect(() => link("pg", "900001")).toThrow("Linked to Jane Doe.");
      expect(() => link("pa", "900005")).toThrow(
        "Jane Doe is linked to another league player.",
      );
      expect(links(sql)).toEqual(["pa=900001"]);
      link("pg", "900001", true);
      expect(links(sql)).toEqual(["pg=900001"]);
      link("pg", "900005", true);
      expect(links(sql)).toEqual(["pg=900005"]);
      expect(
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM team_audit WHERE subject = 'link:player-league'",
          )
          .one().n,
      ).toBe(4);
    }));
});

describe("D17 membership", () => {
  it("flags the role, the league roster and the manual roster apart", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      person(sql, "pa", "Jane Doe", "17", userId, []);
      person(sql, "pb", "Theo Brandt", "", USER_B, [BLUE_ROLE]);
      person(sql, "pm", "Rae Holm");
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('pa', 'khl', ?, '900001', 'test', 1)",
        LEAGUE,
      );
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('blue', 'pm', 'test', 1)",
      );
      const flags = Object.fromEntries(
        teamMembership(sql, "blue").map((m) => [m.personId, m]),
      );
      expect(flags.pa).toMatchObject({
        discord: false,
        league: true,
        manual: false,
      });
      expect(flags.pb).toMatchObject({
        discord: true,
        league: false,
        manual: false,
      });
      expect(flags.pm).toMatchObject({
        discord: false,
        league: false,
        manual: true,
      });
      expect(teamMembership(sql, "red")).toEqual([]);
      const section = linkSection(
        { storage: { sql } } as unknown as Core,
        "pa",
      );
      expect(section.lines.join("\n")).toContain("Blue Team · No access");
      expect(section.buttons).toEqual([
        expect.objectContaining({
          label: "Ask for Access",
          custom_id: "tm:me:blue:ask-access",
        }),
      ]);
      expect(
        linkSection({ storage: { sql } } as unknown as Core, "pb").buttons,
      ).toEqual([]);
    }));
});

describe("claims", () => {
  it("links at once only with the role, a 0.6 name and no competing claim", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_BLUE, "900002", "Theo Brandt", "4");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pb", "Theodore Brandt", "", USER_B, []);
      refreshPlayerSuggestions(sql);
      expect(
        claimPlayer(sql, "pb", target("900002"), { id: USER_B, roles: [] }, 1),
      ).toBe("claimed");
      expect(rowOf(sql, manager, "pb")?.suggestions[0]?.claim).toBe(true);
      // Never for a league player the member was not suggested for.
      expect(() =>
        claimPlayer(
          sql,
          "pb",
          target("900001"),
          { id: USER_B, roles: [BLUE_ROLE] },
          1,
        ),
      ).toThrow("This control is no longer available.");
      expect(
        claimPlayer(
          sql,
          "pa",
          target("900001"),
          { id: userId, roles: [BLUE_ROLE] },
          1,
        ),
      ).toBe("linked");
      expect(links(sql)).toEqual(["pa=900001"]);
    }));

  it("turns a second claim for the same player into a conflict", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
      person(sql, "pd", "Mika Rowan", "22", USER_B, []);
      person(sql, "pe", "Mika Rowan", "", USER_E, [RED_ROLE]);
      refreshPlayerSuggestions(sql);
      expect(
        claimPlayer(sql, "pd", target("900011"), { id: USER_B, roles: [] }, 1),
      ).toBe("claimed");
      // Role and name, but someone else claimed it first.
      expect(
        claimPlayer(
          sql,
          "pe",
          target("900011"),
          { id: USER_E, roles: [RED_ROLE] },
          1,
        ),
      ).toBe("claimed");
      expect(links(sql)).toEqual([]);
      expect(rowOf(sql, manager, "pe")?.status).toBe("conflict");
    }));
});

describe("access on the Players page", () => {
  it("shows a Captain their own teams and a manager every team", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pd", "Mika Rowan", "22", USER_B, [RED_ROLE]);
      refreshPlayerSuggestions(sql);
      expect(playersView(sql, playerOnly)).toBeNull();
      const blue = playersView(sql, captainOf("blue"));
      expect(blue?.teams.map((t) => t.id)).toEqual(["blue"]);
      expect(blue?.players.map((row) => row.personId)).toEqual(["pa"]);
      expect(
        playersView(sql, manager)
          ?.players.map((row) => row.personId)
          .sort(),
      ).toEqual(["pa", "pd"]);
    }));

  it("checks every action per tier and team", () =>
    inServer((sql) => {
      rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
      rostered(sql, KRAKEN_BLUE, "900003", "Sam Ilves", "9");
      rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
      person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
      person(sql, "pd", "Mika Rowan", "22", USER_B, [RED_ROLE]);
      refreshPlayerSuggestions(sql);
      const blue = captainOf("blue");
      const item = (personId: string, player: string) => ({
        items: [{ personId, targetRef: target(player) }],
      });
      for (const [who, payload, message] of [
        [
          blue,
          { action: "player-link", ...item("pd", "900011") },
          "Only a Captain",
        ],
        [
          blue,
          { action: "player-dismiss", ...item("pd", "900011") },
          "Only a Captain",
        ],
        [
          blue,
          { action: "player-add", targetRef: target("900011") },
          "Only a Captain",
        ],
        [
          blue,
          {
            action: "player-unlink",
            personId: "pa",
            targetRef: target("900001"),
          },
          "Only a manager",
        ],
        [
          blue,
          { action: "player-ignore", subjects: ["person:pa"] },
          "Only a manager",
        ],
        [
          blue,
          {
            action: "season-link",
            teamId: "blue",
            seasonRef: "1",
            leagueTeamRef: "2",
          },
          "Only a manager",
        ],
        [
          playerOnly,
          { action: "player-link", ...item("pa", "900001") },
          "Only a Captain",
        ],
        [playerOnly, { action: "player-confirm-strong" }, ""],
      ] as const) {
        if (message) expect(() => act(sql, who, payload)).toThrow(message);
        else act(sql, who, payload);
      }
      expect(links(sql)).toEqual([]);
      act(sql, blue, { action: "player-link", ...item("pa", "900001") });
      const added = act(sql, blue, {
        action: "player-add",
        targetRef: target("900003"),
      });
      expect(links(sql)).toEqual(
        [`${added.personId}=900003`, "pa=900001"].sort(),
      );
      act(sql, manager, {
        action: "player-unlink",
        personId: "pa",
        targetRef: target("900001"),
      });
      act(sql, manager, { action: "player-ignore", subjects: ["person:pd"] });
      expect(rowOf(sql, manager, "pd")).toBeUndefined();
      expect(
        playersView(sql, manager, { status: "ignored" })?.players.map(
          (r) => r.personId,
        ),
      ).toEqual(["pd"]);
    }));
});

/** The real server: teams on, seeded, with Discord answering only the member lookups. */
async function liveServer() {
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    base(sql);
    rostered(sql, KRAKEN_BLUE, "900001", "Jane Doe", "17");
    rostered(sql, KRAKEN_RED, "900011", "Mika Rowan", "22");
    person(sql, "pa", "Jane Doe", "17", userId, [BLUE_ROLE]);
    person(sql, "pb", "Theo Brandt", "", USER_B, []);
    person(sql, "pd", "Mika Rowan", "22", CAPTAIN, [RED_ROLE]);
    person(sql, "pe", "Mika Rowan", "", USER_E, [RED_ROLE]);
    person(sql, "pm", "Rae Holm", "", MANAGER, [MANAGER_ROLE]);
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("settings", {
      ...(state.storage.kv.get<object>("settings") ?? {}),
      captainRoleId: CAPTAIN_ROLE,
      managerRoleIds: [MANAGER_ROLE],
    });
  });
  vi.setSystemTime(Date.now() + 61_000);
  const roles: Record<string, string[]> = {
    [userId]: [BLUE_ROLE],
    [USER_B]: [],
    [CAPTAIN]: [RED_ROLE, CAPTAIN_ROLE],
    [USER_E]: [RED_ROLE],
    [MANAGER]: [MANAGER_ROLE],
  };
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    const member = url.match(/\/members\/(\d+)$/)?.[1];
    if (member)
      return Response.json({
        roles: roles[member] ?? [],
        user: { id: member, username: "Skater" },
      });
    if (url.endsWith("/roles"))
      return Response.json(
        [BLUE_ROLE, RED_ROLE, CAPTAIN_ROLE, MANAGER_ROLE].map((id) => ({
          id,
          name: "r",
          permissions: "0",
        })),
      );
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request in test");
  });
  return roles;
}
async function teamsOn() {
  for (const state of ["setup", "on"])
    expect(
      await failure((w) =>
        w.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "module-state",
          state,
        }),
      ),
    ).toBe("");
}
const tick = () =>
  runInDurableObject(workshop(), (_, state) =>
    matchTick({ storage: state.storage } as unknown as Core),
  );
const notices = () =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql
      .exec<{ id: string; user_id: string; message: string }>(
        "SELECT id, user_id, message FROM notices WHERE module = 'team' ORDER BY id",
      )
      .toArray(),
  );
const storedLinks = () =>
  runInDurableObject(workshop(), (_, state) => links(state.storage.sql));
const dmPress = (customId: string, user: string, id?: string) => {
  const {
    guild_id: _g,
    member: _m,
    ...rest
  } = interaction({
    type: 3,
    data: { custom_id: customId },
    message: { id: "100000000000000060", flags: 0 } as never,
    ...(id ? { id } : {}),
  });
  return { ...rest, user: { id: user, username: "Skater" } };
};
const customIds = (message: string) =>
  [...message.matchAll(/"custom_id":"([^"]+)"/g)].map((m) => m[1] as string);

describe("Is this you?", () => {
  it("asks each member once, with ids that fit the DM grammar, and again never after a restart", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    const sent = await notices();
    expect(sent.map((n) => n.user_id).sort()).toEqual(
      [CAPTAIN, USER_E, userId].sort(),
    );
    const jane = sent.find((n) => n.user_id === userId);
    const ids = customIds(jane?.message ?? "");
    expect(ids).toEqual([
      `tm:dm:${guildId}:${target("900001")}:claim`,
      `tm:dm:${guildId}:${target("900001")}:not-me`,
    ]);
    for (const id of ids) {
      expect(id).toMatch(DM_ID);
      expect(id.length).toBeLessThanOrEqual(100);
    }
    expect(jane?.message).toContain("Is this you?");
    expect(jane?.message).toContain("Kraken Blue roster");
    expect(jane?.message).toContain("Kraken Hockey League");
    expect(jane?.message).toContain(
      `https://krakenhockeyleague.com/player/900001/home/?team=${KRAKEN_BLUE}&season=${SEASON}`,
    );
    expect(jane?.message).not.toContain("/hlm/");
    // A later wake, in a fresh call on the same storage, sends nothing again.
    await tick();
    expect(await notices()).toHaveLength(3);
  });

  it("refuses a forwarded or guessed claim and links only the member it was sent to, once", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    const claim = `tm:dm:${guildId}:${target("900001")}:claim`;
    // Theo forwards nothing he was asked about: refused, nothing linked.
    const forged = await workshop().handleDm(dmPress(claim, USER_B));
    expect(text(forged)).toContain("no longer available");
    expect(await storedLinks()).toEqual([]);
    const id = "100000000000009001";
    const first = await workshop().handleDm(dmPress(claim, userId, id));
    expect(text(first)).toContain("Linked as");
    const again = await workshop().handleDm(dmPress(claim, userId, id));
    expect(again).toBeDefined();
    expect(await storedLinks()).toEqual(["pa=900001"]);
    const audits = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM team_audit WHERE subject = 'link:player-league'",
          )
          .one().n,
    );
    expect(audits).toBe(1);
  });

  it("links one of two members who claim the same player at once", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    const claim = `tm:dm:${guildId}:${target("900011")}:claim`;
    const replies = await Promise.all([
      workshop().handleDm(dmPress(claim, CAPTAIN)),
      workshop().handleDm(dmPress(claim, USER_E)),
    ]);
    const linked = await storedLinks();
    expect(linked).toHaveLength(1);
    expect(["pd=900011", "pe=900011"]).toContain(linked[0]);
    // The other member is refused, never linked as well.
    expect(
      replies.map(text).filter((r) => r.includes("Linked as")),
    ).toHaveLength(1);
    expect(
      replies.map(text).filter((r) => /Already linked to someone else/.test(r)),
    ).toHaveLength(1);
    const loser = replies.map(text).find((r) => !r.includes("Linked as"));
    expect(loser).not.toContain("no longer available");
    expect(loser).toContain("Already linked to someone else");
    expect(loser).toContain("League Profile");
  });

  it("tells the member a player is linked to that Not Me changes nothing", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    const subject = target("900001");
    await workshop().handleDm(
      dmPress(`tm:dm:${guildId}:${subject}:claim`, userId),
    );
    expect(await storedLinks()).toEqual(["pa=900001"]);
    const reply = await workshop().handleDm(
      dmPress(`tm:dm:${guildId}:${subject}:not-me`, userId),
    );
    expect(text(reply)).toContain("Already linked to you");
    expect(text(reply)).not.toContain("Not linked");
    expect(await storedLinks()).toEqual(["pa=900001"]);
  });

  it("dismisses on Not Me and stays quiet after", async () => {
    await liveServer();
    await teamsOn();
    await tick();
    const reply = await workshop().handleDm(
      dmPress(`tm:dm:${guildId}:${target("900001")}:not-me`, userId),
    );
    expect(text(reply)).toContain("Not linked");
    await tick();
    expect(await storedLinks()).toEqual([]);
    expect(await notices()).toHaveLength(3);
    const open = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec(
            "SELECT 1 FROM link_suggestions WHERE subject_id = 'pa' AND dismissed_at IS NULL",
          )
          .toArray().length,
    );
    expect(open).toBe(0);
  });
});

describe("/api/team/players and the team action route", () => {
  const actor = (id: string, roles: string[]): Actor => ({
    id,
    name: "Skater",
    roles,
    permissions: "0",
  });

  it("is behind the Teams gate and refused to a member", async () => {
    expectLogs("request_failed:input");
    await liveServer();
    const csrf = "players-csrf";
    const cookie = `sharpen_session=${await signCookie({ id: USER_B, name: "Skater", csrf, expires: Date.now() + 600000 }, "test-session-secret-at-least-32-characters")}`;
    const get = () =>
      SELF.fetch(`https://sharpen.example/api/team/players?guild=${guildId}`, {
        headers: { Cookie: cookie },
      });
    const off = await get();
    expect(off.status).toBeGreaterThanOrEqual(400);
    expect(text(await off.json())).toContain("Teams are off.");
    await teamsOn();
    expect((await get()).status).toBe(403);
  });

  it("reads per team and writes idempotently on the team action route", async () => {
    const roles = await liveServer();
    await teamsOn();
    await tick();
    const captain = actor(CAPTAIN, roles[CAPTAIN] ?? []);
    const boss = actor(MANAGER, roles[MANAGER] ?? []);
    expect(await workshop().teamPlayers(actor(USER_B, []), {})).toBeNull();
    const red = await workshop().teamPlayers(captain, {});
    expect(red?.teams.map((t) => t.id)).toEqual(["red"]);
    expect(
      red?.players.every((row) =>
        [
          ...row.teams,
          ...row.leagueTeams,
          ...row.suggestions.map((s) => s.teamId),
        ].includes("red"),
      ),
    ).toBe(true);
    expect((await workshop().teamPlayers(boss, {}))?.teams).toHaveLength(2);
    const refused = await workshop().submitTeam(captain, {
      requestId: crypto.randomUUID(),
      action: "player-link",
      items: [{ personId: "pa", targetRef: target("900001") }],
    });
    expect(refused).toMatchObject({
      error: expect.stringContaining("Only a Captain"),
    });
    const payload = {
      requestId: crypto.randomUUID(),
      action: "player-link",
      items: [{ personId: "pd", targetRef: target("900011") }],
    };
    const first = await workshop().submitTeam(captain, payload);
    const replay = await workshop().submitTeam(captain, payload);
    expect(replay).toEqual(first);
    expect(await storedLinks()).toEqual(["pd=900011"]);
    expect(
      await workshop().submitTeam(captain, {
        requestId: crypto.randomUUID(),
        action: "player-unlink",
        personId: "pd",
        targetRef: target("900011"),
      }),
    ).toEqual({ error: "Only a manager can do this." });
  });
});
