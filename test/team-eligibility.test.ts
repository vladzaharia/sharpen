import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/settings";
import { autoPublish } from "../src/team/auto-publish";
import {
  type AnswerInput,
  answer,
  answerCounts,
  answerOf,
  shownAnswers,
} from "../src/team/availability";
import {
  applyDisciplineAction,
  recountTeamPeople,
} from "../src/team/discipline";
import {
  AnswerAnywayError,
  applyApprovalAction,
  eligibility,
  gameIssues,
  type Issue,
  issuesHash,
  PublishIssuesError,
  SuspendedError,
  suspendedAmong,
} from "../src/team/eligibility";
import { gamedayHome } from "../src/team/gameday-home";
import { cancelGame, type Who } from "../src/team/games";
import { moveDependents } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { savePositions } from "../src/team/positions";
import { cardPostId } from "../src/team/posts";
import {
  ensureRoster,
  overMaximum,
  publishRoster,
  readRoster,
} from "../src/team/roster";
import { applyRuleAction } from "../src/team/rules/actions";
import { KHL_2026_09_15 } from "../src/team/rules/seed/khl-2026-09-15";
import { seedRules } from "../src/team/rules/store";
import { saveGameSettings } from "../src/team/settings";
import {
  benchCount,
  seated,
  settleSeats,
  waitlistPlace,
  suspendedAmong as waitlistSuspendedAmong,
} from "../src/team/waitlist";
import { channelId, guildId, workshop } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
import { expectLogs } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
const ZONE = "America/Los_Angeles";
const teamRole = "100000000000000031";
const otherRole = "100000000000000032";
const captainRole = "100000000000000041";
const managerRole = "100000000000000043";
const actor = (n: number, roles: string[]): Actor => ({
  id: `1000000000000002${String(n).padStart(2, "0")}`,
  name: `Player ${n}`,
  roles,
  permissions: "0",
});
const captain = actor(1, [teamRole, captainRole]);
const skater = actor(2, [teamRole]);
const manager = actor(3, [managerRole]);
const rival = actor(4, [otherRole, captainRole]);

const nowSeconds = () => Math.floor(Date.now() / 1000);
const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, state.storage),
  );

const asManager: Who = {
  access: { manager: true },
  actorId: "100000000000000300",
  rank: () => null,
};
const asCaptain = (teamId = "t1"): Who => ({
  access: { manager: false },
  actorId: "100000000000000301",
  rank: (id) => (id === teamId ? "captain" : null),
});
const asPlayer: Who = {
  access: { manager: false },
  actorId: "100000000000000302",
  rank: () => "player",
};

/** Teams on; Blue Team (t1) and Red Team (t2), a small lineup template. */
async function seed(shape = { max_lines: 1, max_pairs: 2, goalies: 1 }) {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Red Team')");
    for (const [team, role] of [
      ["t1", teamRole],
      ["t2", otherRole],
    ])
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    saveGameSettings(sql, "t1", shape);
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: "",
      managerRoleIds: [managerRole],
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
}

let games = 0;
/** A scheduled game of a team `days` from now; each lies later than the last, so suspensions cover them in order. */
const game = (
  teamId = "t1",
  days = 10 + games + 1,
  season: string | null = null,
) =>
  inServer((sql) => {
    const id = `g${++games}`;
    const startsAt = nowSeconds() + days * DAY;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, season_ref, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '12:00', 'Wolves', 'manual', 'scheduled', ?, 0, 0)`,
      id,
      teamId,
      startsAt,
      startsAt + 3600,
      ZONE,
      new Date((startsAt + 3600) * 1000).toISOString().slice(0, 10),
      season,
    );
    sql.exec(
      "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active) VALUES (?, 'game-card', ?, 'm1', ?, 0, 0, 'team', ?, 1)",
      cardPostId(id),
      channelId,
      (startsAt + 3600) * 1000,
      id,
    );
    return id;
  });

type Ranks = Partial<Record<"C" | "W" | "D" | "G", number>>;
const C: Ranks = { C: 1, W: 2 };
const W: Ranks = { W: 1, C: 2 };
const D: Ranks = { D: 1 };
const G: Ranks = { G: 1 };
let people = 0;
/** One line, two pairs and a goalie. */
const lineup = [C, W, W, D, D, D, D, G];

/** A player of Blue Team with first-choice positions; `gameId` has them answer In. */
const person = (
  ranks: Ranks = W,
  gameId: string | null = null,
  roles: string[] = [teamRole],
) =>
  inServer((sql) => {
    const id = `p${++people}`;
    sql.exec(
      "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
      id,
      `Player ${people}`,
      String(people),
    );
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
      `1000000000000009${String(people).padStart(2, "0")}`,
      id,
      JSON.stringify(roles),
    );
    savePositions(
      sql,
      id,
      {
        kind: ranks.G === 1 ? "goalie" : "skater",
        C: null,
        W: null,
        D: null,
        ...ranks,
      },
      "self",
      id,
    );
    if (gameId)
      sql.exec(
        `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
         VALUES (?, ?, 'in', 'card', ?, ?, ?)`,
        gameId,
        id,
        id,
        people,
        people,
      );
    return id;
  });
const players = async (gameId: string, ...ranks: Ranks[]) => {
  const ids: string[] = [];
  for (const rank of ranks) ids.push(await person(rank, gameId));
  return ids;
};

/** An entered suspension of `games` games from today, for a player of the team. */
const suspend = (personId: string, games = 2, teamId = "t1") =>
  inServer((sql) =>
    applyDisciplineAction(
      {
        sql,
        who: asManager,
        personId: undefined,
        now: nowSeconds(),
        zone: ZONE,
      },
      { action: "susp-add", teamId, personId, games },
    ),
  ) as Promise<{ suspensionId: string }>;
const lift = (suspensionId: string) =>
  inServer((sql) =>
    applyDisciplineAction(
      {
        sql,
        who: asManager,
        personId: undefined,
        now: nowSeconds(),
        zone: ZONE,
      },
      {
        action: "susp-lift",
        id: suspensionId,
        expectedVersion: 0,
        reason: "league",
      },
    ),
  );

const issuesOf = (gameId: string, personId: string) =>
  inServer((sql) => eligibility(sql, gameId, personId));
const kinds = (issues: Issue[]) => issues.map((issue) => issue.kind);

/** Answers through the real answer path; a refusal comes back as the thrown error. */
const reply = (
  who: { personId: string; rank: "player" | "captain" },
  input: AnswerInput,
) =>
  inServer((sql) => {
    try {
      return answer(
        sql,
        { personId: who.personId, rank: () => who.rank, onTeam: () => true },
        nowSeconds(),
        input,
      );
    } catch (error) {
      return error as Error;
    }
  });

/** The league link of Blue Team, its roster rows and who is linked to which league player. */
const link = (roster: string[] = [], linked: Record<string, string> = {}) =>
  inServer((sql) => {
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', '9941', '2143', '11260', 'test', 0)",
    );
    for (const ref of roster)
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', '9941', '2143', '11260', ?, 0, 0)",
        ref,
      );
    for (const [personId, ref] of Object.entries(linked))
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '9941', ?, 'test', 0)",
        personId,
        ref,
      );
  });

const approve = (
  who: Who,
  action: "approval-set" | "approval-clear",
  payload: Record<string, unknown>,
) =>
  inServer((sql) => {
    try {
      return applyApprovalAction(
        { sql, who, now: nowSeconds() },
        action,
        payload,
      );
    } catch (error) {
      return error as Error;
    }
  });
const audits = (subject: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) n FROM team_audit WHERE subject LIKE ?",
          subject,
        )
        .one().n,
  );
const approvals = () =>
  inServer((sql) =>
    sql
      .exec<{ game_id: string; note: string; noted_by: string }>(
        "SELECT game_id, note, noted_by FROM league_approvals ORDER BY game_id",
      )
      .toArray(),
  );

describe("issues of a player", () => {
  it("names the game a suspension covers, of how many, and no later one", async () => {
    await seed();
    const [g1, g2, g3] = [await game(), await game(), await game()] as [
      string,
      string,
      string,
    ];
    const p = await person();
    await suspend(p, 2);
    expect(await issuesOf(g1, p)).toEqual([
      { kind: "suspended", hard: true, personId: p, game: 1, of: 2 },
    ]);
    expect(await issuesOf(g2, p)).toEqual([
      { kind: "suspended", hard: true, personId: p, game: 2, of: 2 },
    ]);
    expect(await issuesOf(g3, p)).toEqual([]);
    // A suspension carries no reason in an issue (the card must not tell why).
    expect(JSON.stringify(await issuesOf(g1, p))).not.toMatch(
      /note|reason|basis/,
    );
  });

  it("informs about a suspension served on another team, unless the rulebook says it counts here", async () => {
    await seed();
    const elsewhere = await game("t2");
    const here = await game();
    const p = await person(W, null, [teamRole, otherRole]);
    await suspend(p, 1, "t2");
    expect(await issuesOf(elsewhere, p).then(kinds)).toEqual(["suspended"]);
    expect(await issuesOf(here, p)).toEqual([
      { kind: "suspended-elsewhere", hard: false, personId: p },
    ]);
    // Never a refusal or an exclusion: the player's In is stored.
    expect(
      await reply(
        { personId: p, rank: "player" },
        { gameId: here, status: "in" },
      ),
    ).not.toBeInstanceOf(Error);
    await inServer((sql, storage) => {
      seedRules(storage);
      chooseBook(sql, "t1");
      applyRuleAction(
        sql,
        { administrator: true, manager: true },
        "admin1",
        {
          action: "rule-value-set",
          setId: KHL_2026_09_15.id,
          key: "served_across_teams",
          value: true,
          entryKey: "carry-over",
          expectedVersion: 0,
        },
        5000,
      );
    });
    expect(await issuesOf(here, p)).toEqual([]);
    expect(await inServer((sql) => suspendedAmong(sql, here, [p]).size)).toBe(
      0,
    );
  });

  it("warns of a likely suspension from an open warning on another game", async () => {
    await seed();
    const [earlier, later] = [await game(), await game()] as [string, string];
    const p = await person();
    await inServer((sql) =>
      sql.exec(
        `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, basis, warning)
         VALUES ('e1', 'major', ?, 't1', ?, '2026-12-01', 1, 'sheet', 'open')`,
        p,
        earlier,
      ),
    );
    expect(await issuesOf(later, p)).toEqual([
      { kind: "likely", hard: false, personId: p },
    ]);
    expect(await issuesOf(earlier, p)).toEqual([]);
  });

  it("holds a player off the league roster, or says it does not know the roster", async () => {
    await seed();
    const g = await game();
    const p = await person();
    const q = await person();
    // No link: nothing to check against.
    expect(await issuesOf(g, p)).toEqual([]);
    await link([], { [p]: "900001", [q]: "900002" });
    expect(await issuesOf(g, p)).toEqual([
      { kind: "roster-unknown", hard: false, personId: p },
    ]);
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', '9941', '2143', '11260', '900002', 0, 0)",
      ),
    );
    expect(await issuesOf(g, p)).toEqual([
      { kind: "not-on-roster", hard: false, personId: p },
    ]);
    expect(await issuesOf(g, q)).toEqual([]);
  });

  it("turns not on the roster into approved with a note, for one game or the season", async () => {
    await seed();
    const [g1, g2] = [
      await game("t1", undefined, "2143"),
      await game("t1", undefined, "2143"),
    ] as [string, string];
    const p = await person();
    await link(["900009"], { [p]: "900001" });
    const set = (extra: Record<string, unknown>) =>
      approve(asCaptain(), "approval-set", {
        gameId: g1,
        personId: p,
        note: "League said yes",
        ...extra,
      });
    expect(await set({})).toEqual({ changed: true });
    expect(await issuesOf(g1, p)).toEqual([
      {
        kind: "approved",
        hard: false,
        personId: p,
        notedBy: asCaptain().actorId,
        note: "League said yes",
        scope: "game",
      },
    ]);
    expect(await issuesOf(g2, p).then(kinds)).toEqual(["not-on-roster"]);
    expect(await set({ scope: "season" })).toEqual({ changed: true });
    expect(await issuesOf(g2, p)).toMatchObject([
      { kind: "approved", scope: "season" },
    ]);
    // The game's own approval is read before the season's.
    expect(await issuesOf(g1, p)).toMatchObject([{ scope: "game" }]);
    await approve(asCaptain(), "approval-clear", { gameId: g1, personId: p });
    expect(await issuesOf(g1, p)).toMatchObject([{ scope: "season" }]);
  });
});

describe("issues of a player, review fixes", () => {
  it("stops informing of a suspension elsewhere once it is fully served", async () => {
    await seed();
    const elsewhere = await game("t2");
    const here = await game();
    const p = await person(W, null, [teamRole, otherRole]);
    const { suspensionId } = await suspend(p, 1, "t2");
    expect(await issuesOf(here, p).then(kinds)).toEqual([
      "suspended-elsewhere",
    ]);
    await inServer((sql) =>
      sql.exec(
        `INSERT INTO suspension_games (person_id, game_id, suspension_id, state, source, marked_by, marked_at)
         VALUES (?, ?, ?, 'served', 'system', 'test', 1)`,
        p,
        elsewhere,
        suspensionId,
      ),
    );
    expect(await issuesOf(here, p)).toEqual([]);
  });

  it("numbers each suspension's games from its own first", async () => {
    await seed();
    const [g1, g2, g3] = [await game(), await game(), await game()] as [
      string,
      string,
      string,
    ];
    const p = await person();
    const first = await suspend(p, 1);
    const second = await suspend(p, 2);
    // Served in the order entered: pin it, as both carry today's date.
    await inServer((sql) => {
      sql.exec(
        "UPDATE suspensions SET created_at = 1 WHERE id = ?",
        first.suspensionId,
      );
      sql.exec(
        "UPDATE suspensions SET created_at = 2 WHERE id = ?",
        second.suspensionId,
      );
    });
    expect(await issuesOf(g1, p)).toMatchObject([{ game: 1, of: 1 }]);
    expect(await issuesOf(g2, p)).toMatchObject([{ game: 1, of: 2 }]);
    expect(await issuesOf(g3, p)).toMatchObject([{ game: 2, of: 2 }]);
  });

  it("raises no hard issue for a player with no confirmed league link, or a team with no roster or link", async () => {
    await seed();
    const g = await game();
    const linked = await person();
    const unlinked = await person();
    // A team with no league link has nothing to check against.
    expect(await issuesOf(g, unlinked)).toEqual([]);
    await link(["900009"], { [linked]: "900001" });
    // The league has a roster, but nothing ties this player to it.
    expect(await issuesOf(g, unlinked)).toEqual([]);
    const flagged = await issuesOf(g, linked);
    expect(flagged).toEqual([
      { kind: "not-on-roster", hard: false, personId: linked },
    ]);
    expect(issuesHash(flagged)).toBe(issuesHash([]));
    expect(
      await inServer((sql) => gameIssues(sql, g).filter((issue) => issue.hard)),
    ).not.toContainEqual(expect.objectContaining({ kind: "not-on-roster" }));
  });

  it("checks the roster of the game's own season, and none for a season the team has no link for", async () => {
    await seed();
    const inLinked = await game("t1", undefined, "2143");
    const inOther = await game("t1", undefined, "2150");
    const p = await person();
    await link(["900009"], { [p]: "900001" });
    expect(await issuesOf(inLinked, p).then(kinds)).toEqual(["not-on-roster"]);
    expect(await issuesOf(inOther, p)).toEqual([]);
  });

  it("warns of a likely suspension only from a game before this one", async () => {
    await seed();
    const [earlier, later] = [await game(), await game()] as [string, string];
    const p = await person();
    await inServer((sql) =>
      sql.exec(
        `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, basis, warning)
         VALUES ('e2', 'major', ?, 't1', ?, '2026-12-01', 1, 'sheet', 'open')`,
        p,
        later,
      ),
    );
    expect(await issuesOf(earlier, p)).toEqual([]);
    expect(await issuesOf(later, p)).toEqual([]);
  });
});

describe("issues of a game", () => {
  it("counts the eligible players In against the start minimum", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...Array(6).fill(W));
    await inServer((sql, storage) => {
      seedRules(storage);
      chooseBook(sql, "t1");
    });
    expect(await inServer((sql) => gameIssues(sql, g))).toEqual([]);
    // One of the six is suspended: five can start.
    await suspend(ids[0] as string, 1);
    expect(await inServer((sql) => gameIssues(sql, g))).toEqual([
      {
        kind: "below-start",
        hard: true,
        personId: null,
        count: 5,
        minimum: 6,
      },
    ]);
    await person(W, g);
    expect(await inServer((sql) => gameIssues(sql, g))).toEqual([]);
  });

  it("flags two skaters on one number, and lets a goalie share one", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...lineup);
    await inServer((sql) => ensureRoster(sql, g, "cap", nowSeconds()));
    const setNumber = (id: string, number: string) =>
      inServer((sql) =>
        sql.exec("UPDATE people SET number = ? WHERE id = ?", number, id),
      );
    await setNumber(ids[7] as string, "77");
    await setNumber(ids[0] as string, "77");
    expect(await inServer((sql) => gameIssues(sql, g))).toEqual([]);
    await setNumber(ids[1] as string, "77");
    const issues = await inServer((sql) => gameIssues(sql, g));
    expect(issues).toMatchObject([
      { kind: "duplicate-number", hard: false, personId: null, number: "77" },
    ]);
    expect([...(issues[0]?.personIds ?? [])].sort()).toEqual(
      [ids[0], ids[1]].sort(),
    );
  });
});

describe("answers", () => {
  it("refuses a suspended player's own In with the design's words, and takes Out and Maybe", async () => {
    await seed();
    const g = await game();
    const p = await person();
    await suspend(p, 1);
    const refused = await reply(
      { personId: p, rank: "player" },
      { gameId: g, status: "in" },
    );
    expect(refused).toBeInstanceOf(SuspendedError);
    expect((refused as Error).message).toBe("Suspended · vs Wolves");
    expect(await inServer((sql) => answerOf(sql, g, p))).toBeNull();
    for (const status of ["out", "maybe"] as const) {
      expect(
        await reply({ personId: p, rank: "player" }, { gameId: g, status }),
      ).not.toBeInstanceOf(Error);
      expect(await inServer((sql) => answerOf(sql, g, p))).toMatchObject({
        status,
      });
    }
  });

  it("asks a Captain before answering In for a suspended player", async () => {
    await seed();
    const g = await game();
    const p = await person();
    const cap = await person(W, null, [teamRole]);
    await suspend(p, 1);
    const asked = await reply(
      { personId: cap, rank: "captain" },
      { gameId: g, personId: p, status: "in" },
    );
    expect(asked).toBeInstanceOf(AnswerAnywayError);
    expect((asked as Error).message).toBe("Answer In anyway?");
    const { hash } = asked as AnswerAnywayError;
    expect(hash).toBe(issuesHash((asked as AnswerAnywayError).issues));
    expect(await inServer((sql) => answerOf(sql, g, p))).toBeNull();
    // Out for them needs no question, and anyway stores the In.
    expect(
      await reply(
        { personId: cap, rank: "captain" },
        { gameId: g, personId: p, status: "out" },
      ),
    ).not.toBeInstanceOf(Error);
    const stored = await reply(
      { personId: cap, rank: "captain" },
      { gameId: g, personId: p, status: "in", anyway: true, hash },
    );
    expect(stored).not.toBeInstanceOf(Error);
    expect(await inServer((sql) => answerOf(sql, g, p))).toMatchObject({
      status: "in",
      set_by: cap,
    });
  });

  it("lets an eligible player answer In as before", async () => {
    await seed();
    const g = await game();
    const p = await person();
    expect(
      await reply({ personId: p, rank: "player" }, { gameId: g, status: "in" }),
    ).not.toBeInstanceOf(Error);
  });
});

describe("what the card and the lineup see", () => {
  it("counts a suspended In under Out, and shows no In for them", async () => {
    await seed();
    const g = await game();
    const [a, b] = await players(g, W, W);
    const { suspensionId } = await suspend(b as string, 1);
    expect(await inServer((sql) => answerCounts(sql, g))).toEqual({
      in: 1,
      maybe: 0,
      out: 1,
    });
    await lift(suspensionId);
    expect(await inServer((sql) => answerCounts(sql, g))).toEqual({
      in: 2,
      maybe: 0,
      out: 0,
    });
    await suspend(b as string, 1);
    const shown = await inServer((sql) => shownAnswers(sql, g));
    expect(shown.find((row) => row.person_id === a)?.status).toBe("in");
    expect(shown.find((row) => row.person_id === b)?.status).toBe("out");
    // The stored answer is untouched: lifting the suspension gives the In back.
    expect(
      await inServer((sql) => answerOf(sql, g, b as string)),
    ).toMatchObject({
      status: "in",
    });
  });

  it("leaves a suspended player out of the lineup input, and composes with other filters", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...lineup, W);
    const out = ids[8] as string;
    await suspend(out, 1);
    expect(await inServer((sql) => [...suspendedAmong(sql, g, ids)])).toEqual([
      out,
    ]);
    const roster = await inServer((sql) =>
      ensureRoster(sql, g, "cap", nowSeconds()),
    );
    const placed = roster.slots.map((slot) => slot.personId);
    expect(placed).not.toContain(out);
    expect(placed).toContain(ids[0]);
  });
});

describe("the waitlist and the eligibility gate", () => {
  const cap = (max: number) =>
    inServer((sql) => saveGameSettings(sql, "t1", { max_skaters: max }));
  const own = (personId: string, gameId: string) =>
    reply({ personId, rank: "player" }, { gameId, status: "in" });
  const row = (g: string, p: string) =>
    inServer(
      (sql) =>
        sql
          .exec<{ wait_seq: number | null; reconfirm: number }>(
            "SELECT wait_seq, reconfirm FROM availability WHERE game_id = ? AND person_id = ?",
            g,
            p,
          )
          .toArray()[0],
    );

  it("takes no seat and no waitlist place for a refused In", async () => {
    await seed();
    const g = await game();
    await cap(1);
    const [a, b, c] = [await person(), await person(), await person()] as [
      string,
      string,
      string,
    ];
    expect(await own(a, g)).not.toBeInstanceOf(Error);
    await suspend(b, 1);
    expect(await own(b, g)).toBeInstanceOf(SuspendedError);
    const asked = await reply(
      { personId: c, rank: "captain" },
      { gameId: g, personId: b, status: "in" },
    );
    expect(asked).toBeInstanceOf(AnswerAnywayError);
    expect(await row(g, b)).toBeUndefined();
    expect(await inServer((sql) => waitlistPlace(sql, g, b))).toBeNull();
    expect(await inServer((sql) => benchCount(sql, g))).toMatchObject({
      skaters: { in: 1, max: 1 },
      waitlist: { skaters: 0 },
    });
    // The next player still waits first in line, not behind the refused one.
    expect(await own(c, g)).not.toBeInstanceOf(Error);
    expect(await inServer((sql) => waitlistPlace(sql, g, c))).toBe(1);
  });

  it("builds the lineup and counts the seats from the seated, less those the gate excludes", async () => {
    await seed();
    const g = await game("t1", 1);
    await cap(2);
    const [a, b, c] = [await person(), await person(), await person()] as [
      string,
      string,
      string,
    ];
    for (const id of [a, b, c]) await own(id, g);
    await inServer((sql) => ensureRoster(sql, g, "cap", nowSeconds()));
    expect(await inServer((sql) => waitlistPlace(sql, g, c))).toBe(1);
    // A seated player suspended gives the seat to the first waiting, and the draft follows.
    await suspend(b, 1);
    expect(await inServer((sql) => waitlistPlace(sql, g, c))).toBeNull();
    expect(await inServer((sql) => benchCount(sql, g))).toMatchObject({
      skaters: { in: 2, max: 2 },
      waitlist: { skaters: 0 },
    });
    const placed = await inServer((sql) =>
      readRoster(sql, g)?.slots.map((slot) => slot.personId),
    );
    expect(placed).toContain(a);
    expect(placed).toContain(c);
    expect(placed).not.toContain(b);
  });

  it("keeps a reconfirming player's seat when someone else's suspension is entered", async () => {
    await seed();
    const g = await game();
    await cap(1);
    const [a, b, x] = [await person(), await person(), await person()] as [
      string,
      string,
      string,
    ];
    await own(a, g);
    await own(b, g);
    await inServer((sql) => {
      sql.exec(
        "UPDATE availability SET reconfirm = 1 WHERE game_id = ? AND person_id = ?",
        g,
        a,
      );
      // Someone else In with an answer on the game, so the listener settles it.
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, ?, 'maybe', 'card', ?, 1, 1)",
        g,
        x,
        x,
      );
    });
    await suspend(x, 1);
    expect((await row(g, a))?.wait_seq).toBeNull();
    expect((await row(g, b))?.wait_seq).not.toBeNull();
    expect(await inServer((sql) => benchCount(sql, g))).toMatchObject({
      skaters: { in: 1, max: 1 },
      waitlist: { skaters: 1 },
    });
  });
});

describe("the waitlist and a suspension, round 3", () => {
  const cap = (max: number) =>
    inServer((sql) => saveGameSettings(sql, "t1", { max_skaters: max }));
  const own = (personId: string, gameId: string) =>
    reply({ personId, rank: "player" }, { gameId, status: "in" });
  const row = (g: string, p: string) =>
    inServer(
      (sql) =>
        sql
          .exec<{ wait_seq: number | null }>(
            "SELECT wait_seq FROM availability WHERE game_id = ? AND person_id = ?",
            g,
            p,
          )
          .toArray()[0],
    );
  const movedUp = () =>
    inServer(
      (sql) =>
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) n FROM notices WHERE id LIKE '%:movedup:%'",
          )
          .one().n,
    );
  const revision = (g: string) =>
    inServer(
      (sql) =>
        sql
          .exec<{ revision: number }>(
            "SELECT revision FROM posts WHERE id = ?",
            cardPostId(g),
          )
          .one().revision,
    );
  const bench = (g: string) => inServer((sql) => benchCount(sql, g));
  /** The manager lifts a suspension through the server, so the request can be delivered twice. */
  const liftThrough = async (id: string, requestId: string) => {
    await workshop().profileMutation(manager, {
      requestId: crypto.randomUUID(),
      action: "profile-save",
      name: manager.name,
      number: "9",
      team: "Independent",
      preferredHollow: "radius-1_2",
      currentHollow: "radius-1_2",
      currentHollowConfirmed: true,
    });
    return workshop().submitTeam(manager, {
      requestId,
      action: "susp-lift",
      id,
      expectedVersion: 0,
      reason: "league",
    });
  };
  /** Cap 1, A holds the seat and B waits behind; A is then suspended so B moves up. */
  async function fullGame() {
    await seed();
    const g = await game();
    await cap(1);
    const [a, b] = [await person(), await person()] as [string, string];
    await own(a, g);
    await own(b, g);
    const { suspensionId } = await suspend(a, 1);
    return { g, a, b, suspensionId };
  }

  it("suspension lifted on a full game leaves it over the maximum and removes nobody", async () => {
    const { g, a, b, suspensionId } = await fullGame();
    expect((await row(g, b))?.wait_seq).toBeNull();
    expect(await bench(g)).toMatchObject({
      skaters: { in: 1, max: 1 },
      waitlist: { skaters: 0 },
    });
    await inServer((sql) => ensureRoster(sql, g, "cap", nowSeconds()));
    const id = crypto.randomUUID();
    const first = await liftThrough(suspensionId, id);
    expect(first).toHaveProperty("result");
    // The same request delivered again, and after a restart, writes nothing more.
    expect(await liftThrough(suspensionId, id)).toEqual(first);
    await evictDurableObject(workshop());
    expect(await liftThrough(suspensionId, id)).toEqual(first);
    for (const p of [a, b]) expect((await row(g, p))?.wait_seq).toBeNull();
    expect(await bench(g)).toMatchObject({
      skaters: { in: 2, max: 1 },
      waitlist: { skaters: 0 },
    });
    await inServer((sql) => {
      settleSeats(sql, g, nowSeconds());
      const roster = readRoster(sql, g);
      expect(roster?.slots.map((slot) => slot.personId)).toEqual(
        expect.arrayContaining([a, b]),
      );
      expect(
        overMaximum(sql, roster as NonNullable<typeof roster>),
      ).toMatchObject({ limit: 1, over: 1 });
    });
    expect(await bench(g)).toMatchObject({ skaters: { in: 2, max: 1 } });
  });

  it("a waiter moved up only because a suspended player dropped out keeps the seat and the one moved-up notice when the suspension is lifted soon after", async () => {
    const { g, a, b, suspensionId } = await fullGame();
    expect(await movedUp()).toBe(1);
    const before = await revision(g);
    await lift(suspensionId);
    expect(await movedUp()).toBe(1);
    expect((await row(g, b))?.wait_seq).toBeNull();
    expect((await row(g, a))?.wait_seq).toBeNull();
    expect(await revision(g)).toBeGreaterThan(before);
    // A later settle neither moves anyone nor tells anyone again.
    await inServer((sql) => settleSeats(sql, g, nowSeconds() + 60));
    expect(await movedUp()).toBe(1);
    await evictDurableObject(workshop());
    expect(await movedUp()).toBe(1);
    expect((await row(g, b))?.wait_seq).toBeNull();
  });

  it("answers In anyway while suspended by the seat rule: a free seat, else a place", async () => {
    await seed();
    const g = await game();
    await cap(1);
    const [a, b, c] = [await person(), await person(), await person()] as [
      string,
      string,
      string,
    ];
    const keeper = await person();
    await suspend(b, 1);
    await suspend(c, 1);
    const anyway = async (target: string) => {
      const asked = await reply(
        { personId: keeper, rank: "captain" },
        { gameId: g, personId: target, status: "in" },
      );
      expect(asked).toBeInstanceOf(AnswerAnywayError);
      expect(
        await reply(
          { personId: keeper, rank: "captain" },
          {
            gameId: g,
            personId: target,
            status: "in",
            anyway: true,
            hash: (asked as AnswerAnywayError).hash,
          },
        ),
      ).not.toBeInstanceOf(Error);
    };
    // The seat is free, so the first In anyway takes it; it stays hidden while suspended.
    await anyway(b);
    expect((await row(g, b))?.wait_seq).toBeNull();
    expect(await bench(g)).toMatchObject({
      skaters: { in: 0, max: 1 },
      waitlist: { skaters: 0 },
    });
    // A regular player takes the free seat; the next In anyway then waits.
    expect(await own(a, g)).not.toBeInstanceOf(Error);
    expect((await row(g, a))?.wait_seq).toBeNull();
    await anyway(c);
    expect((await row(g, c))?.wait_seq).not.toBeNull();
    expect(await bench(g)).toMatchObject({
      skaters: { in: 1, max: 1 },
      waitlist: { skaters: 0 },
    });
  });

  it("keeps a waiting player's place through a suspension and gives it back when it is lifted", async () => {
    await seed();
    const g = await game();
    await cap(1);
    const [a, b, c] = [await person(), await person(), await person()] as [
      string,
      string,
      string,
    ];
    for (const id of [a, b, c]) await own(id, g);
    expect(await inServer((sql) => waitlistPlace(sql, g, b))).toBe(1);
    expect(await inServer((sql) => waitlistPlace(sql, g, c))).toBe(2);
    const { suspensionId } = await suspend(b, 1);
    expect(await inServer((sql) => waitlistPlace(sql, g, b))).toBeNull();
    expect(await inServer((sql) => waitlistPlace(sql, g, c))).toBe(1);
    await lift(suspensionId);
    expect(await inServer((sql) => waitlistPlace(sql, g, b))).toBe(1);
    expect(await inServer((sql) => waitlistPlace(sql, g, c))).toBe(2);
  });

  it("settles seats and refreshes the card in the same transaction when a cancelled game moves the coverage", async () => {
    await seed();
    const [first, second] = [await game(), await game()] as [string, string];
    await cap(1);
    const [a, b] = [await person(), await person()] as [string, string];
    await own(a, second);
    await own(b, second);
    await suspend(a, 1);
    // The suspension covers the first game, so the second is untouched.
    expect((await row(second, b))?.wait_seq).toBe(1);
    const before = await revision(second);
    const cancel = () =>
      inServer((sql) => cancelGame(sql, asManager, nowSeconds(), first));
    await cancel();
    // The next game is now the covered one: the waiter moved up and the card was bumped, with no tick.
    expect((await row(second, b))?.wait_seq).toBeNull();
    expect(await bench(second)).toMatchObject({
      skaters: { in: 1, max: 1 },
      waitlist: { skaters: 0 },
    });
    expect(await revision(second)).toBeGreaterThan(before);
    expect(await movedUp()).toBe(1);
    // Delivered again, and after a restart: nothing more happens.
    const settled = await revision(second);
    await cancel();
    await evictDurableObject(workshop());
    await cancel();
    expect(await revision(second)).toBe(settled);
    expect(await movedUp()).toBe(1);
    expect((await row(second, b))?.wait_seq).toBeNull();
  });

  it("settles seats and refreshes the card when a served recount shifts the coverage", async () => {
    await seed();
    const [first, second] = [await game(), await game()] as [string, string];
    await cap(1);
    const [a, b] = [await person(), await person()] as [string, string];
    await own(a, second);
    await own(b, second);
    await suspend(a, 1);
    const before = await revision(second);
    await inServer((sql) => {
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = ?", first);
      recountTeamPeople(sql, "t1", nowSeconds());
    });
    expect((await row(second, b))?.wait_seq).toBeNull();
    expect(await revision(second)).toBeGreaterThan(before);
    expect(await movedUp()).toBe(1);
    await evictDurableObject(workshop());
    await inServer((sql) => recountTeamPeople(sql, "t1", nowSeconds()));
    expect(await movedUp()).toBe(1);
  });

  it("a merged game does not seat a suspended player from the absorbed game, and settles the others", async () => {
    await seed();
    const [kept, absorbed] = [await game(), await game()] as [string, string];
    await cap(1);
    const [a, b, s] = [await person(), await person(), await person()] as [
      string,
      string,
      string,
    ];
    await own(a, kept);
    await own(b, kept);
    // s answered In on the absorbed game while eligible, then was suspended for the kept one.
    await own(s, absorbed);
    await suspend(s, 1);
    expect((await row(kept, b))?.wait_seq).not.toBeNull();
    const merge = () =>
      inServer((sql) => moveDependents(sql, absorbed, kept, nowSeconds()));
    await merge();
    expect(await row(kept, s)).toBeDefined();
    expect(await bench(kept)).toMatchObject({
      skaters: { in: 1, max: 1 },
      waitlist: { skaters: 1 },
    });
    expect(await inServer((sql) => [...seated(sql, kept)])).toEqual([a]);
    expect(await inServer((sql) => waitlistPlace(sql, kept, b))).toBe(1);
    // Delivered again, and after a restart: nobody moves and nobody is told twice.
    await merge();
    await evictDurableObject(workshop());
    await merge();
    expect(await bench(kept)).toMatchObject({
      skaters: { in: 1, max: 1 },
      waitlist: { skaters: 1 },
    });
    expect(await movedUp()).toBe(0);
  });

  it("holds one set everywhere: Game Day home, the lineup pool and the seat count leave out a suspended and a waiting player", async () => {
    await seed();
    const g = await game();
    await cap(2);
    const [a, b, c, d] = [
      await person(),
      await person(),
      await person(),
      await person(),
    ] as [string, string, string, string];
    for (const id of [a, b, c, d]) await own(id, g);
    // Two play and two wait (c, then d); suspending b gives the seat to c.
    expect(await inServer((sql) => waitlistPlace(sql, g, c))).toBe(1);
    const home = () =>
      inServer(
        (sql) =>
          gamedayHome(
            sql,
            { rank: () => "captain", manager: false },
            "t1",
            nowSeconds(),
            ZONE,
          ).upcoming.find((line) => line.id === g)?.standing.in,
      );
    expect(await home()).toBe(2);
    await suspend(b, 1);
    expect(await home()).toBe(2);
    await inServer((sql) => {
      expect([...seated(sql, g)].sort()).toEqual([a, c].sort());
      expect(waitlistSuspendedAmong(sql, g, [a, b, c, d])).toEqual(
        new Set([b]),
      );
      // Nobody asked about is suspended: nobody comes back.
      expect(waitlistSuspendedAmong(sql, g, [a, c])).toEqual(new Set());
    });
  });
});

describe("the issues hash", () => {
  const hard = (
    kind: Issue["kind"],
    personId: string | null,
    extra = {},
  ): Issue => ({
    kind,
    hard: true,
    personId,
    ...extra,
  });

  it("changes when a hard issue appears or goes, never for a change of detail or a soft issue", () => {
    const base = [hard("suspended", "p1", { game: 1, of: 2 })];
    expect(issuesHash([])).not.toBe(issuesHash(base));
    expect(issuesHash(base)).toBe(
      issuesHash([hard("suspended", "p1", { game: 2, of: 2 })]),
    );
    expect(issuesHash(base)).toBe(
      issuesHash([
        ...base,
        { kind: "likely", hard: false, personId: "p2" },
        { kind: "duplicate-number", hard: false, personId: null },
      ]),
    );
    expect(issuesHash(base)).not.toBe(
      issuesHash([...base, hard("not-on-roster", "p2")]),
    );
    expect(issuesHash(base)).not.toBe(issuesHash([hard("suspended", "p2")]));
    expect(
      issuesHash([hard("a" as never, "p1"), hard("b" as never, "p2")]),
    ).toBe(issuesHash([hard("b" as never, "p2"), hard("a" as never, "p1")]));
    expect(issuesHash(base)).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("publishing over hard issues", () => {
  /** A drafted lineup of eight with the first player then suspended. */
  async function drafted() {
    await seed();
    const g = await game("t1", 1);
    const ids = await players(g, ...lineup);
    const revision = await inServer(
      (sql) => ensureRoster(sql, g, "cap", nowSeconds()).revision,
    );
    return { g, ids, revision };
  }
  /** The first player locked into the lineup, then suspended: the draft keeps them, and the gate asks. */
  async function held() {
    const world = await drafted();
    const first = world.ids[0] as string;
    await inServer((sql) =>
      sql.exec(
        "UPDATE roster_slots SET locked = 1 WHERE game_id = ? AND person_id = ?",
        world.g,
        first,
      ),
    );
    await suspend(first, 1);
    const revision = await inServer(
      (sql) => readRoster(sql, world.g)?.revision as number,
    );
    return { ...world, revision };
  }
  const publish = (g: string, revision: number, acknowledged?: string) =>
    inServer((sql) => {
      try {
        return publishRoster(
          sql,
          g,
          "cap",
          revision,
          nowSeconds(),
          acknowledged === undefined ? {} : { acknowledged },
        );
      } catch (error) {
        return error as Error;
      }
    });
  const state = (g: string) =>
    inServer((sql) =>
      sql
        .exec<{ state: string; published_issues: string | null }>(
          "SELECT state, published_issues FROM rosters WHERE game_id = ?",
          g,
        )
        .one(),
    );

  it("publishes a lineup without hard issues and records none", async () => {
    const { g, revision } = await drafted();
    expect(await publish(g, revision)).not.toBeInstanceOf(Error);
    expect(await state(g)).toEqual({
      state: "published",
      published_issues: null,
    });
    expect(await audits(`publish-issues:${g}`)).toBe(0);
  });

  it("refuses until the caller acknowledges the issues it was shown, then records them", async () => {
    const { g, ids, revision } = await held();
    const refused = await publish(g, revision);
    expect(refused).toBeInstanceOf(PublishIssuesError);
    expect((refused as Error).message).toBe("Publish anyway?");
    const { hash, issues } = refused as PublishIssuesError;
    expect(issues).toMatchObject([
      { kind: "suspended", personId: ids[0], game: 1, of: 1 },
    ]);
    expect(hash).toBe(issuesHash(issues));
    expect((await state(g)).state).toBe("draft");

    // A stale hash is refused with the issues as they stand now.
    const stale = await publish(g, revision, "00000000");
    expect((stale as Error).message).toBe("Issues changed.");
    expect((stale as PublishIssuesError).hash).toBe(hash);
    expect((await state(g)).state).toBe("draft");

    expectLogs("eligibility_publish");
    expect(await publish(g, revision, hash)).not.toBeInstanceOf(Error);
    const after = await state(g);
    expect(after.state).toBe("published");
    expect(JSON.parse(after.published_issues as string)).toMatchObject([
      { kind: "suspended", personId: ids[0] },
    ]);
    expect(await audits(`publish-issues:${g}`)).toBe(1);
  });

  const auto = () =>
    runInDurableObject(workshop(), async (_, state) =>
      autoPublish({ storage: state.storage } as never, nowSeconds()),
    );

  it("never lets the team's own timer publish over a hard issue, and publishes once it clears, across a restart", async () => {
    const { g } = await held();
    await inServer((sql) =>
      saveGameSettings(sql, "t1", { roster_publish_minutes: 1500 }),
    );
    expect(await auto()).toBe(0);
    expect((await state(g)).state).toBe("draft");
    await evictDurableObject(workshop());
    expect(await auto()).toBe(0);
    expect((await state(g)).state).toBe("draft");
    await inServer((sql) =>
      sql.exec(
        "UPDATE suspensions SET state = 'lifted' WHERE state = 'active'",
      ),
    );
    expect(await auto()).toBe(1);
    expect(await state(g)).toEqual({
      state: "published",
      published_issues: null,
    });
  });

  it("publishes the timer's draft without a suspended player", async () => {
    const { g, ids } = await drafted();
    await inServer((sql) =>
      saveGameSettings(sql, "t1", { roster_publish_minutes: 1500 }),
    );
    await suspend(ids[0] as string, 1);
    expect(await auto()).toBe(1);
    const roster = await inServer((sql) => readRoster(sql, g));
    expect(roster?.slots.map((slot) => slot.personId)).not.toContain(ids[0]);
  });
});

describe("approvals", () => {
  async function approvalWorld() {
    await seed();
    const g = await game("t1", undefined, "2143");
    const p = await person();
    return { g, p };
  }

  it("lets a Captain or Alternate of the team and a manager change them, and nobody else", async () => {
    const { g, p } = await approvalWorld();
    const payload = { gameId: g, personId: p, note: "OK" };
    for (const who of [asPlayer, asCaptain("t2")]) {
      const refused = await approve(who, "approval-set", payload);
      expect((refused as Error).message).toBe(
        "Only a Captain, an Alternate or a manager can change this.",
      );
    }
    expect(await approvals()).toEqual([]);
    expect(await approve(asCaptain(), "approval-set", payload)).toEqual({
      changed: true,
    });
    const alternate: Who = { ...asCaptain(), rank: () => "alternate" };
    expect(
      await approve(alternate, "approval-set", { ...payload, scope: "season" }),
    ).toEqual({ changed: true });
    expect(await approve(asManager, "approval-clear", payload)).toEqual({
      changed: true,
    });
    expect(await approvals()).toMatchObject([{ game_id: "*", note: "OK" }]);
  });

  it("does nothing the second time, and updates a changed note", async () => {
    const { g, p } = await approvalWorld();
    const payload = { gameId: g, personId: p, note: "OK" };
    expect(await approve(asCaptain(), "approval-set", payload)).toEqual({
      changed: true,
    });
    expect(await approve(asCaptain(), "approval-set", payload)).toEqual({
      changed: false,
    });
    expect(await audits("approval-set:%")).toBe(1);
    expect(
      await approve(asManager, "approval-set", { ...payload, note: "Better" }),
    ).toEqual({ changed: true });
    expect(await approvals()).toEqual([
      { game_id: g, note: "Better", noted_by: asManager.actorId },
    ]);
    expect(await audits("approval-set:%")).toBe(2);
    expect(await approve(asCaptain(), "approval-clear", payload)).toEqual({
      changed: true,
    });
    expect(await approve(asCaptain(), "approval-clear", payload)).toEqual({
      changed: false,
    });
    expect(await audits("approval-clear:%")).toBe(1);
    expect(await approvals()).toEqual([]);
  });

  it("refuses a long or threatening note and an unknown player", async () => {
    const { g, p } = await approvalWorld();
    expect(
      await approve(asCaptain(), "approval-set", {
        gameId: g,
        personId: p,
        note: "I will kill you",
      }),
    ).toMatchObject({
      field: "note",
      message: expect.stringMatching(/threats/),
    });
    expect(
      (
        (await approve(asCaptain(), "approval-set", {
          gameId: g,
          personId: p,
          note: "x".repeat(61),
        })) as Error
      ).message,
    ).toBe("Keep the note to 60 characters.");
    expect(
      (
        (await approve(asCaptain(), "approval-set", {
          gameId: g,
          personId: "nobody",
          note: "OK",
        })) as Error
      ).message,
    ).toBe("Player not found.");
    expect(await approvals()).toEqual([]);
  });

  const send = async (
    who: Actor,
    body: Record<string, unknown>,
    requestId: string,
  ) => {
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
    return workshop().submitTeam(who, { requestId, ...body });
  };

  it("writes once for a request delivered twice, also after a restart", async () => {
    const { g, p } = await approvalWorld();
    const body = { action: "approval-set", gameId: g, personId: p, note: "OK" };
    const id = crypto.randomUUID();
    const first = await send(captain, body, id);
    expect(first).toHaveProperty("result");
    expect(await send(captain, body, id)).toEqual(first);
    await evictDurableObject(workshop());
    expect(await send(captain, body, id)).toEqual(first);
    expect(await approvals()).toHaveLength(1);
    expect(await audits("approval-set:%")).toBe(1);
    // A later clear of the same, delivered twice, writes once.
    const clearId = crypto.randomUUID();
    const clear = { action: "approval-clear", gameId: g, personId: p };
    await send(manager, clear, clearId);
    await send(manager, clear, clearId);
    expect(await approvals()).toEqual([]);
    expect(await audits("approval-clear:%")).toBe(1);
  });

  it("refuses a player and another team's Captain through the server", async () => {
    const { g, p } = await approvalWorld();
    const body = { action: "approval-set", gameId: g, personId: p, note: "OK" };
    for (const who of [skater, rival]) {
      const outcome = await send(who, body, crypto.randomUUID());
      expect(outcome).toEqual({
        error: "Only a Captain, an Alternate or a manager can change this.",
      });
    }
    expect(await approvals()).toEqual([]);
  });

  it("refuses while the server is paused and writes nothing", async () => {
    const { g, p } = await approvalWorld();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 0 }),
    );
    // Called inside the object: a refusal thrown across the stub is reported as unhandled.
    const outcome = await runInDurableObject(workshop(), (instance) =>
      instance.submitTeam(captain, {
        requestId: crypto.randomUUID(),
        action: "approval-set",
        gameId: g,
        personId: p,
        note: "OK",
      }),
    );
    expect(JSON.stringify(outcome)).toContain("paused");
    expect(await approvals()).toEqual([]);
  });
});

describe("a refusal names the opponent as plain text", () => {
  it("escapes markup in a calendar's opponent name", () => {
    const refused = new SuspendedError(
      {} as never,
      { opponent: "[Free](https://evil.example.test) *Wolves*" } as never,
    );
    expect(refused.message).toBe(
      "Suspended · vs \\[Free\\]\\(https:\u200b//evil.example.test\\) \\*Wolves\\*",
    );
  });
});
