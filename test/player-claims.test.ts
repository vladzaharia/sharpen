import { runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import type { PlayerCtx } from "../src/player/games";
import { playerRead } from "../src/player/home";
import type { PlayerMe } from "../src/player/views";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const LEAGUE = "990001";
const SEASON = "990100";
const LEAGUE_TEAM = "920001";
const TEAM_ROLE = "100000000000000031";
const CAPTAIN_ROLE = "100000000000000032";
const NOW = 1_800_000_000;
const WEEK = 7 * 86_400;
const target = (player: string) => `khl:${LEAGUE}:${player}`;
const people = {
  rookie: {
    id: "100000000000000601",
    name: "Rookie Bell",
    roles: [] as string[],
  },
  other: { id: "100000000000000602", name: "Other One", roles: [] as string[] },
  linked: {
    id: "100000000000000603",
    name: "Lee",
    roles: [] as string[],
  },
  captain: {
    id: "100000000000000604",
    name: "Cap",
    roles: [TEAM_ROLE, CAPTAIN_ROLE],
  },
};
type Name = keyof typeof people;
const actor = (n: Name): Actor => ({ ...people[n], permissions: "0" });
const act = (n: Name, body: Record<string, unknown>, requestId?: string) =>
  workshop().playerAction(actor(n), {
    requestId: requestId ?? crypto.randomUUID(),
    ...body,
  });
const refusal = async (...args: Parameters<typeof act>) => {
  const out = await act(...args);
  return "error" in out ? out.error : "";
};
const inServer = <T>(run: (sql: SqlStorage, state: DurableObjectState) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, state),
  );
const me = (n: Name, now = NOW) =>
  inServer((sql, state) => {
    const ctx: PlayerCtx = {
      core: { storage: state.storage } as Core,
      sql,
      actorId: people[n].id,
      actorName: people[n].name,
      personId: n,
      rank: () => null,
      now,
      zone: "America/Los_Angeles",
    };
    return playerRead(ctx, "me", {}) as PlayerMe;
  });

async function seed() {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    for (const table of [
      "link_suggestions",
      "player_league_links",
      "notices",
      "league_roster",
      "league_players",
      "league_teams",
      "team_league_links",
    ])
      sql.exec(`DELETE FROM ${table}`);
    for (const row of [...state.storage.kv.list({ prefix: "access-asked:" })])
      state.storage.kv.delete(row[0]);
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      TEAM_ROLE,
    );
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', ?, ?, ?, 'test', 1)",
      LEAGUE,
      SEASON,
      LEAGUE_TEAM,
    );
    sql.exec(
      "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', ?, ?, ?, 'Kraken Blue', 1)",
      LEAGUE,
      SEASON,
      LEAGUE_TEAM,
    );
    for (const [ref, name, number] of [
      ["900001", "Rookie Bell", "17"],
      ["900002", "Lee", "4"],
      ["900003", "Somebody Else", "9"],
    ]) {
      sql.exec(
        "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', ?, ?, ?, 1)",
        LEAGUE,
        ref,
        name,
      );
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', ?, ?, ?, ?, ?, 1, 1)",
        LEAGUE,
        SEASON,
        LEAGUE_TEAM,
        ref,
        number,
      );
    }
    for (const n of Object.keys(people) as Name[]) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number) VALUES (?, ?, '')",
        n,
        people[n].name,
      );
      sql.exec(
        "INSERT OR REPLACE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        people[n].id,
        n,
        JSON.stringify(people[n].roles),
      );
    }
    sql.exec(
      "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('player-league', 'rookie', ?, 1, '[\"name\"]', 'system', 1)",
      target("900001"),
    );
    // A suggestion for someone else's person never shows for the rookie.
    sql.exec(
      "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('player-league', 'other', ?, 1, '[\"name\"]', 'system', 1)",
      target("900003"),
    );
    // A member who is linked and holds no team role may ask for access.
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('linked', 'khl', ?, '900002', 'test', 1)",
      LEAGUE,
    );
    state.storage.kv.put("settings", {
      ...(state.storage.kv.get<object>("settings") ?? {}),
      captainRoleId: CAPTAIN_ROLE,
      alternateRoleId: "",
    });
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
}

const suggestion = (n: string, target_ref: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ dismissed_at: number | null; source: string }>(
          "SELECT dismissed_at, source FROM link_suggestions WHERE subject_id = ? AND target_ref = ?",
          n,
          target_ref,
        )
        .toArray()[0],
  );
const notices = () =>
  inServer(
    (sql) =>
      sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM notices WHERE module = 'team'",
        )
        .one().n,
  );

/** Open access request alerts: how a Captain hears of an ask. */
const accessAlerts = () =>
  inServer(
    (sql) =>
      sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM ca_alerts WHERE kind = 'access-request' AND resolved_at IS NULL",
        )
        .one().n,
  );

describe("league claims in the Player app", () => {
  beforeEach(async () => {
    vi.setSystemTime(NOW * 1000);
    await seed();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("the me read carries only my own open suggestions and my access asks", async () => {
    const rookie = await me("rookie");
    expect(rookie.leagueSuggestions).toEqual([
      expect.objectContaining({
        target: target("900001"),
        name: "Rookie Bell",
        numeral: "17",
        teamName: "Kraken Blue",
        claimed: false,
        contested: false,
      }),
    ]);
    expect(rookie.accessAsks).toEqual([]);
    const linked = await me("linked");
    expect(linked.leagueSuggestions).toEqual([]);
    expect(linked.accessAsks).toEqual([
      expect.objectContaining({
        teamId: "t1",
        teamName: "Blue Team",
        asked: false,
      }),
    ]);
    expect((await me("captain")).accessAsks).toEqual([]);
  });

  it("claim writes once on a replayed request and shows as waiting", async () => {
    const requestId = crypto.randomUUID();
    const first = await act(
      "rookie",
      { action: "league-claim", target: target("900001") },
      requestId,
    );
    expect(first).toEqual({ result: { claim: "claimed" } });
    expect(
      await act(
        "rookie",
        { action: "league-claim", target: target("900001") },
        requestId,
      ),
    ).toEqual(first);
    expect((await suggestion("rookie", target("900001")))?.source).toBe(
      "claim",
    );
    expect((await me("rookie")).leagueSuggestions[0]?.claimed).toBe(true);
  });

  it("claim links at once for a member who holds the role and matches the name", async () => {
    await inServer((sql) => {
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'rookie'",
        JSON.stringify([TEAM_ROLE]),
      );
    });
    const out = await workshop().playerAction(
      { ...actor("rookie"), roles: [TEAM_ROLE] },
      {
        requestId: crypto.randomUUID(),
        action: "league-claim",
        target: target("900001"),
      },
    );
    expect(out).toEqual({ result: { claim: "linked" } });
    expect((await me("rookie")).leagueSuggestions).toEqual([]);
  });

  it("two people suggested for one entry: the first claim is contested, then taken once it is linked to the other", async () => {
    const t = target("900003");
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('player-league', 'rookie', ?, 1, '[\"name\"]', 'system', 1)",
        t,
      ),
    );
    const shared = (await me("rookie")).leagueSuggestions.find(
      (row) => row.target === t,
    );
    expect(shared?.contested).toBe(true);
    expect(shared?.claimed).toBe(false);
    expect((await me("other")).leagueSuggestions[0]?.contested).toBe(true);

    expect(await act("rookie", { action: "league-claim", target: t })).toEqual({
      result: { claim: "contested" },
    });
    // Nothing is linked; the claim is recorded and the read says it is contested.
    expect(
      await inServer(
        (sql) =>
          sql
            .exec(
              "SELECT 1 FROM player_league_links WHERE player_ref = '900003'",
            )
            .toArray().length,
      ),
    ).toBe(0);
    expect((await suggestion("rookie", t))?.source).toBe("claim");
    expect((await suggestion("other", t))?.source).toBe("system");
    const after = (await me("rookie")).leagueSuggestions.find(
      (row) => row.target === t,
    );
    expect(after).toEqual(
      expect.objectContaining({ claimed: true, contested: true }),
    );

    // A manager links the entry to the other person (their own suggestion closes): the first claimant is told it is taken.
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('other', 'khl', ?, '900003', 'test', 1)",
        LEAGUE,
      );
      sql.exec(
        "UPDATE link_suggestions SET dismissed_at = 2 WHERE subject_id = 'other' AND target_ref = ?",
        t,
      );
    });
    expect(await act("rookie", { action: "league-claim", target: t })).toEqual({
      result: { claim: "taken" },
    });
    // Nobody else is suggested for it any more, so the read stops saying contested.
    expect(
      (await me("rookie")).leagueSuggestions.find((row) => row.target === t),
    ).toEqual(expect.objectContaining({ claimed: true, contested: false }));
  });

  it("not me dismisses once on a replayed request", async () => {
    const requestId = crypto.randomUUID();
    const first = await act(
      "rookie",
      { action: "league-not-me", target: target("900001") },
      requestId,
    );
    expect(first).toEqual({ result: { dismissed: true } });
    const at = (await suggestion("rookie", target("900001")))?.dismissed_at;
    expect(at).not.toBeNull();
    expect(
      await act(
        "rookie",
        { action: "league-not-me", target: target("900001") },
        requestId,
      ),
    ).toEqual(first);
    expect((await suggestion("rookie", target("900001")))?.dismissed_at).toBe(
      at,
    );
    expect((await me("rookie")).leagueSuggestions).toEqual([]);
  });

  it("refuses a target that is not my own suggestion and changes nothing", async () => {
    for (const action of ["league-claim", "league-not-me"]) {
      expect(
        await refusal("rookie", { action, target: target("900003") }),
      ).toBe("This control is no longer available.");
      expect(await refusal("rookie", { action, target: "nonsense" })).not.toBe(
        "",
      );
    }
    expect(
      (await suggestion("other", target("900003")))?.dismissed_at,
    ).toBeNull();
    expect((await suggestion("other", target("900003")))?.source).toBe(
      "system",
    );
  });

  it("uses the active Discord roles for access prompts and requests before a member sync", async () => {
    const member = { ...actor("linked"), roles: [TEAM_ROLE] };
    const profile = (await workshop().player(member, "me")) as PlayerMe;
    expect(profile.teams.map((team) => team.id)).toContain("t1");
    expect(profile.accessAsks).toEqual([]);
    const result = await workshop().playerAction(member, {
      requestId: crypto.randomUUID(),
      action: "access-ask",
      teamId: "t1",
    });
    expect(result).toMatchObject({
      error: "This control is no longer available.",
    });
    expect(await accessAlerts()).toBe(0);
  });

  it("gives confirmed players Stride access without roles and revokes it when removed", async () => {
    await inServer((sql) => {
      sql.exec("DELETE FROM team_roles");
      sql.exec(
        `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
        VALUES('game1','t1',?,?,'America/Los_Angeles','2027-01-16','00:00','Wolves','manual','scheduled',0,0)`,
        NOW + 3600,
        NOW + 7200,
      );
    });
    const teams = [{ id: "t1", name: "Blue Team" }];
    for (const view of ["home", "games"] as const) {
      expect(await workshop().player(actor("linked"), view)).toMatchObject({
        teams,
      });
    }
    expect(await workshop().player(actor("linked"), "schedule")).toMatchObject({
      items: [{ type: "game", game: { id: "game1" } }],
    });
    expect(await workshop().player(actor("linked"), "me")).toMatchObject({
      accessAsks: [],
    });
    expect(await workshop().player(actor("rookie"), "home")).toMatchObject({
      teams: [],
    });
    await inServer((sql) => {
      sql.exec("UPDATE league_roster SET removed_at=2");
    });
    expect(await workshop().player(actor("linked"), "home")).toMatchObject({
      teams: [],
    });
  });

  it("ask for access alerts the Captains once and shows as asked", async () => {
    const requestId = crypto.randomUUID();
    const first = await act(
      "linked",
      { action: "access-ask", teamId: "t1" },
      requestId,
    );
    expect(first).toEqual({ result: { asked: true } });
    const sent = await accessAlerts();
    expect(sent).toBe(1);
    expect(
      await act("linked", { action: "access-ask", teamId: "t1" }, requestId),
    ).toEqual(first);
    // Another request inside the week asks nobody again.
    expect(await act("linked", { action: "access-ask", teamId: "t1" })).toEqual(
      {
        result: { asked: false },
      },
    );
    expect(await accessAlerts()).toBe(sent);
    expect((await me("linked")).accessAsks[0]?.asked).toBe(true);
    // A week on, the ask is open again.
    expect((await me("linked", NOW + WEEK + 1)).accessAsks[0]?.asked).toBe(
      false,
    );
  });

  it("refuses an ask for a team I have access to or never linked to", async () => {
    expect(
      await refusal("rookie", { action: "access-ask", teamId: "t1" }),
    ).toBe("This control is no longer available.");
    expect(
      await refusal("captain", { action: "access-ask", teamId: "t1" }),
    ).toBe("This control is no longer available.");
    expect(await notices()).toBe(0);
    expect(await accessAlerts()).toBe(0);
  });

  it("is refused while the team module is off", async () => {
    await inServer((_, state) =>
      state.storage.kv.put("modules", {
        team: { on: false, at: 0, by: "test" },
      }),
    );
    for (const body of [
      { action: "league-claim", target: target("900001") },
      { action: "league-not-me", target: target("900001") },
      { action: "access-ask", teamId: "t1" },
    ])
      expect(await refusal("rookie", body)).not.toBe("");
    expect(
      (await suggestion("rookie", target("900001")))?.dismissed_at,
    ).toBeNull();
    expect((await suggestion("rookie", target("900001")))?.source).toBe(
      "system",
    );
  });
});
