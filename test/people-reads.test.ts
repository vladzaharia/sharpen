import { runInDurableObject, SELF } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { leagueRowRef } from "../src/people/ref";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

// Invented people and synthetic league ids only.
const LEAGUE = "990001";
const SEASON = "990100";
const TEAM_ROLE = "200000000000000001";
const CAPTAIN_ROLE = "200000000000000010";
const ALTERNATE_ROLE = "200000000000000011";
const MANAGER_ROLE = "200000000000000012";
const OPERATOR_ROLE = "200000000000000013";
const LINKED = "100000000000000501";
const actor = (name: string, roles: string[], permissions = "0"): Actor => ({
  id: userId,
  name,
  roles,
  permissions,
});
const manager = actor("Manager", [MANAGER_ROLE]);
const sharpener = actor("Sharpener", [OPERATOR_ROLE]);
const both = actor("Both", [MANAGER_ROLE, OPERATOR_ROLE]);
const captain = actor("Captain", [TEAM_ROLE, CAPTAIN_ROLE]);
const alternate = actor("Alternate", [TEAM_ROLE, ALTERNATE_ROLE]);
const player = actor("Player", [TEAM_ROLE]);
const unheld = leagueRowRef(`league:khl:${LEAGUE}:5`);

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
// Storage starts empty in every test.
beforeEach(async () => {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_instance, state) => {
    const sql = state.storage.sql;
    state.storage.kv.put("settings", {
      ...(state.storage.kv.get<object>("settings") ?? {}),
      captainRoleId: CAPTAIN_ROLE,
      alternateRoleId: ALTERNATE_ROLE,
      managerRoleIds: [MANAGER_ROLE],
      operatorRoleId: OPERATOR_ROLE,
    });
    sql.exec("INSERT INTO teams (id, name) VALUES ('blue', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('blue', ?, 'test', 0)",
      TEAM_ROLE,
    );
    sql.exec(
      "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl', ?, ?, 0, 1)",
      LEAGUE,
      SEASON,
    );
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('blue', 'khl', ?, ?, '920001', 'test', 1)",
      LEAGUE,
      SEASON,
    );
    sql.exec(
      "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', ?, ?, '920001', 'Kraken Blue', 1)",
      LEAGUE,
      SEASON,
    );
    for (const [ref, name, number] of [
      ["1", "C. Linked", "87"],
      ["5", "Jo Unheld", "55"],
    ]) {
      sql.exec(
        "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', ?, ?, ?, 1)",
        LEAGUE,
        ref,
        name,
      );
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', ?, ?, '920001', ?, ?, 1, 1)",
        LEAGUE,
        SEASON,
        ref,
        number,
      );
    }
    sql.exec(
      "INSERT INTO people (id, name, number, origin) VALUES ('cy', 'Cy Linked', '', 'manual'), ('was', 'Old Cy', '', 'manual')",
    );
    sql.exec("UPDATE people SET merged_into = 'cy' WHERE id = 'was'");
    sql.exec(
      "INSERT INTO members (id, name, avatar) VALUES (?, 'cylinked', NULL)",
      LINKED,
    );
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles, registered_at) VALUES (?, 'cy', ?, 1)",
      LINKED,
      JSON.stringify([TEAM_ROLE]),
    );
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('cy', 'khl', ?, '1', 'test', 1)",
      LEAGUE,
    );
  });
});
afterAll(() => restore());

const modules = (team: boolean, sharpening: boolean) =>
  runInDurableObject(workshop(), (_instance, state) => {
    state.storage.kv.put("modules", {
      team: { on: team, at: 0, by: "test" },
      sharpening: { on: sharpening, at: 0, by: "test" },
    });
  });
const see = async (who: Actor) => {
  const list = await workshop().peopleList(who, {});
  if (!list) return "refused";
  return {
    league: list.halves.league,
    sharpening: "sync" in list && list.people[0]?.currentHollow !== undefined,
  };
};
const full = { league: true, sharpening: false };
const half = { league: false, sharpening: true };

describe("who reads People", () => {
  it.each([
    [true, true, full, half, { league: true, sharpening: true }],
    [true, false, full, "refused", full],
    [false, true, "refused", half, half],
    [false, false, "refused", "refused", "refused"],
  ] as const)(
    "with Team %s and Sharpening %s",
    async (team, sharpening, asManager, asSharpener, asBoth) => {
      await modules(team, sharpening);
      expect(await see(manager)).toEqual(asManager);
      expect(await see(sharpener)).toEqual(asSharpener);
      expect(await see(both)).toEqual(asBoth);
      for (const who of [captain, alternate, player]) {
        expect(await see(who)).toBe("refused");
        expect(await workshop().peoplePerson(who, "cy")).toEqual({
          refused: 403,
        });
        expect(await workshop().peopleMatches(who)).toBeNull();
      }
      await modules(true, true);
    },
  );

  it("tells a sharpener nothing a team or league knows", async () => {
    await modules(true, true);
    for (const asked of [
      {},
      { sort: "number", team: "blue" },
      { q: "kraken" },
      { q: "87" },
      { q: "unheld" },
      { show: "letters", known: "league-only" },
    ]) {
      const list = await workshop().peopleList(sharpener, asked);
      const text = JSON.stringify({ ...list, teams: [] });
      expect(text).not.toMatch(
        /Kraken|Unheld|C\. Linked|"87"|"letters"|"stats"|"positions"/,
      );
    }
    expect(
      (await workshop().peopleList(sharpener, { q: "kraken" }))?.total,
    ).toBe(0);
    expect((await workshop().peopleList(sharpener, { q: "87" }))?.total).toBe(
      0,
    );
    expect(
      (await workshop().peopleList(sharpener, { team: "blue" }))?.total,
    ).toBe(0);
    expect((await workshop().peopleList(sharpener, {}))?.counts).toEqual({
      registered: 1,
    });
    expect(await workshop().peopleMatches(sharpener)).toBeNull();
    expect(await workshop().peoplePerson(sharpener, unheld)).toEqual({
      refused: 404,
    });
    const one = await workshop().peoplePerson(sharpener, "cy");
    expect(one).not.toHaveProperty("record");
  });

  it("answers any way of naming a person with the ref they have now", async () => {
    await modules(true, true);
    const refs = async (ref: string) => {
      const found = await workshop().peoplePerson(manager, ref);
      return "refused" in found ? found.refused : found.ref;
    };
    expect(await refs("cy")).toBe("cy");
    expect(await refs("was")).toBe("cy");
    expect(await refs(LINKED)).toBe("cy");
    expect(await refs(unheld)).toBe(unheld);
    expect(await refs(leagueRowRef(`league:khl:${LEAGUE}:1`))).toBe("cy");
    expect(await refs("league-0000000000000000")).toBe(404);
    expect(await refs("nobody")).toBe(404);
    const found = await workshop().peoplePerson(manager, "cy");
    expect(found).toMatchObject({
      person: { teams: ["blue"], number: "87" },
      record: { personId: "cy" },
    });
    expect(await workshop().peopleMatches(manager)).toMatchObject({
      matches: [],
    });
  });

  it("is served to a manager and refused to a player", async () => {
    await modules(true, true);
    const read = async (path: string, roles: string[]) => {
      vi.setSystemTime(Date.now() + 61_000);
      outbound.mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith(`/members/${userId}`))
          return Response.json({ roles, user: { username: "Skater" } });
        if (url.endsWith("/roles"))
          return Response.json(
            [guildId, TEAM_ROLE, MANAGER_ROLE].map((id) => ({
              id,
              name: id,
              permissions: "0",
            })),
          );
        if (url.endsWith(`/guilds/${guildId}`))
          return Response.json({ owner_id: "100000000000000099" });
        throw new Error("Unexpected network request");
      });
      const session = await signedIn({ id: userId, name: "Skater" });
      return SELF.fetch(
        `https://sharpen.example${path}${path.includes("?") ? "&" : "?"}guild=${guildId}`,
        { headers: { Cookie: session.cookie } },
      );
    };
    const list = await read("/api/people?show=players", [MANAGER_ROLE]);
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({
      total: 2,
      csrf: expect.any(String),
    });
    expect(
      (await read("/api/people/person?ref=x", [MANAGER_ROLE])).status,
    ).toBe(404);
    expect((await read("/api/people/matches", [MANAGER_ROLE])).status).toBe(
      200,
    );
    for (const path of [
      "/api/people",
      "/api/people/person?ref=cy",
      "/api/people/matches",
    ])
      expect((await read(path, [TEAM_ROLE])).status).toBe(403);
  });
});
