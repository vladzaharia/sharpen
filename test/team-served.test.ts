import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import type { Actor } from "../src/settings";
import {
  appealOf,
  applyDisciplineAction,
  applySuspensions,
  freezeClosedTeamRules,
  leagueLinkConfirmed,
  onSuspensionChanged,
  type RecountInput,
  recountGame,
  recountOnce,
  recountPerson,
  recountRulebookTeam,
  recountServed,
  type SuspensionChange,
  type SuspensionRow,
  standing,
} from "../src/team/discipline";
import { ownDiscipline } from "../src/team/discipline-own";
import { startMinimum } from "../src/team/eligibility";
import { applyGamedayOp } from "../src/team/gameday";
import {
  deleteGame,
  onChanged,
  removeTeamGames,
  type Who,
} from "../src/team/games";
import type { FeedStatus, LeagueFeed } from "../src/team/league/feed";
import {
  type LeaguePort,
  leagueJobResponse,
  runLeagueJobs,
  syncNow,
  uploadFile,
} from "../src/team/league/jobs";
import type { FeedResponse } from "../src/team/league/provider";
import { takeDressed } from "../src/team/league/sheet";
import { leagueSource } from "../src/team/league/source";
import { decideReview } from "../src/team/league/sync";
import { linkAccount, unlinkAccount } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { ruleValuesOf } from "../src/team/penalties";
import { applyRuleAction } from "../src/team/rules/actions";
import { rulesAt } from "../src/team/rules/resolve";
import { KHL_2026_09_15 } from "../src/team/rules/seed/khl-2026-09-15";
import { seedRules } from "../src/team/rules/store";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { seasonTick } from "../src/team/season";
import { servedCount } from "../src/team/standing";
import { admin, guildId, namespace, workshop } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

// The pure rules (design 18.6).

type Susp = RecountInput["suspensions"][number];
type Game = RecountInput["games"][number];
const susp = (id: string, extra: Partial<Susp> = {}): Susp => ({
  id,
  teamId: "t1",
  onDate: "2026-12-01",
  createdAt: 100,
  games: 2,
  state: "active",
  liftedAt: null,
  ...extra,
});
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}`;
/** A final game on December `n` with no evidence yet. */
const game = (id: string, n: number, extra: Partial<Game> = {}): Game => ({
  id,
  kind: "game",
  localDate: day(n),
  startsAt: n * 1000,
  status: "final",
  sheet: "none",
  onSheet: false,
  attendance: "unmarked",
  confirmed: false,
  ...extra,
});
const absent = { confirmed: true, attendance: "absent" } as const;
const recount = (
  suspensions: Susp[],
  games: Game[],
  marks: RecountInput["marks"] = [],
  servedOnForfeit: RecountInput["values"]["servedOnForfeit"] = null,
) =>
  recountServed({
    suspensions,
    games,
    marks,
    values: { servedOnForfeit },
  }).rows.map((row) => [row.gameId, row.suspensionId, row.state, row.reason]);

describe("recountServed", () => {
  it("serves suspensions first in, first out by Date, then creation, then id", () => {
    const rows = recount(
      [
        susp("b", { onDate: "2026-12-01", createdAt: 200, games: 1 }),
        susp("c", { onDate: "2026-12-01", createdAt: 200, games: 1 }),
        susp("a", { onDate: "2026-12-01", createdAt: 300, games: 1 }),
        susp("z", { onDate: "2026-11-30", createdAt: 900, games: 1 }),
      ],
      [1, 2, 3, 4, 5].map((n) => game(`g${n}`, n + 1, absent)),
    );
    expect(rows.map((row) => row[1])).toEqual(["z", "b", "c", "a"]);
  });

  it("gives a replaced suspension nothing and its successor its place", () => {
    expect(
      recount(
        [
          susp("old", { state: "replaced", createdAt: 1 }),
          susp("new", { onDate: "2026-12-01", createdAt: 5, games: 1 }),
        ],
        [game("g2", 2, absent)],
      ),
    ).toEqual([["g2", "new", "served", "absent"]]);
  });

  it("counts games and playoffs only, after the Date, in start order", () => {
    expect(
      recount(
        [susp("s", { games: 3 })],
        [
          game("g5", 5, { ...absent, kind: "playoff" }),
          game("g0", 0, absent),
          game("g2", 2, { ...absent, kind: "scrimmage" }),
          game("g3", 3, { ...absent, kind: "practice" }),
          game("g4", 4, absent),
        ],
      ),
    ).toEqual([
      ["g4", "s", "served", "absent"],
      ["g5", "s", "served", "absent"],
    ]);
  });

  it("same-day: a game on the Date is league decides and counts nothing", () => {
    expect(
      recount(
        [susp("s", { games: 1 })],
        [game("g1", 1, absent), game("g2", 2, absent)],
      ),
    ).toEqual([
      ["g1", "s", "league-decides", "same-day"],
      ["g2", "s", "served", "absent"],
    ]);
  });

  it("a forfeit is judged by its own game's rule, not the team's current one", () => {
    expect(
      recount(
        [susp("s", { games: 2 })],
        [
          game("g1", 2, { status: "forfeit", servedOnForfeit: "served" }),
          game("g2", 3, { status: "forfeit", servedOnForfeit: "not-served" }),
          game("g3", 4, { status: "forfeit" }),
        ],
        [],
        "not-served",
      ),
    ).toEqual([
      ["g1", "s", "served", "forfeit"],
      ["g2", "s", "not-served", "forfeit"],
      ["g3", "s", "not-served", "forfeit"],
    ]);
  });

  it("a stale Captain's mark is kept and flagged, and counts nothing", () => {
    const marks = (gameId: string): RecountInput["marks"] => [
      { suspensionId: "s", gameId, state: "served" },
    ];
    // A cancelled game, a game before the Date, and a mark on an already paid suspension.
    expect(
      recount(
        [susp("s", { games: 1 })],
        [game("g1", 2, { status: "cancelled" }), game("g2", 3, absent)],
        marks("g1"),
      ),
    ).toEqual([
      ["g1", "s", "served", "ca-stale"],
      ["g2", "s", "served", "absent"],
    ]);
    expect(
      recount(
        [susp("s", { games: 1, onDate: "2026-12-05" })],
        [game("g1", 2, absent), game("g2", 6, absent)],
        marks("g1"),
      ),
    ).toEqual([
      ["g1", "s", "served", "ca-stale"],
      ["g2", "s", "served", "absent"],
    ]);
    expect(
      recount(
        [susp("s", { games: 1 })],
        [game("g1", 2, absent), game("g2", 3, absent)],
        marks("g2"),
      ),
    ).toEqual([
      ["g1", "s", "served", "absent"],
      ["g2", "s", "served", "ca-stale"],
    ]);
  });

  it("carries to the next season's games of the team", () => {
    // Every game of the origin team counts, whatever its season.
    expect(
      recount(
        [susp("s", { games: 2 })],
        [game("g2", 2, absent), game("next", 20, absent)],
      ),
    ).toEqual([
      ["g2", "s", "served", "absent"],
      ["next", "s", "served", "absent"],
    ]);
  });

  it("played: on the sheet, or marked Here or Late, is not served", () => {
    expect(
      recount(
        [susp("s", { games: 3 })],
        [
          game("g2", 2, { onSheet: true, sheet: "complete" }),
          game("g3", 3, { attendance: "here", confirmed: true }),
          game("g4", 4, { attendance: "late" }),
        ],
      ),
    ).toEqual([
      ["g2", "s", "not-served", "played"],
      ["g3", "s", "not-served", "played"],
      ["g4", "s", "not-served", "played"],
    ]);
  });

  it("absent: a complete sheet without the person, or confirmed attendance without Here or Late, is served", () => {
    expect(
      recount(
        [susp("s", { games: 3 })],
        [
          game("g2", 2, { sheet: "complete" }),
          game("g3", 3, { confirmed: true, attendance: "unmarked" }),
          game("g4", 4, { confirmed: true, attendance: "absent" }),
        ],
      ),
    ).toEqual([
      ["g2", "s", "served", "absent"],
      ["g3", "s", "served", "absent"],
      ["g4", "s", "served", "absent"],
    ]);
  });

  it("no-evidence: no sheet and unconfirmed attendance, or a partial sheet only, is league decides", () => {
    expect(
      recount(
        [susp("s", { games: 1 })],
        [
          game("g2", 2),
          game("g3", 3, { sheet: "partial" }),
          game("g4", 4, { attendance: "absent" }),
        ],
      ),
    ).toEqual([
      ["g2", "s", "league-decides", "no-evidence"],
      ["g3", "s", "league-decides", "no-evidence"],
      ["g4", "s", "league-decides", "no-evidence"],
    ]);
  });

  it("a partial sheet with confirmed attendance is judged by attendance", () => {
    expect(
      recount(
        [susp("s", { games: 2 })],
        [
          game("g2", 2, { sheet: "partial", confirmed: true }),
          game("g3", 3, {
            sheet: "partial",
            confirmed: true,
            attendance: "here",
          }),
          game("g4", 4, { sheet: "partial", confirmed: true }),
        ],
      ),
    ).toEqual([
      ["g2", "s", "served", "absent"],
      ["g3", "s", "not-served", "played"],
      ["g4", "s", "served", "absent"],
    ]);
  });

  it("forfeit: follows served_on_forfeit, and league decides while it is unset", () => {
    const forfeit = [game("g2", 2, { ...absent, status: "forfeit" })];
    expect(recount([susp("s")], forfeit, [], "served")).toEqual([
      ["g2", "s", "served", "forfeit"],
    ]);
    expect(recount([susp("s")], forfeit, [], "not-served")).toEqual([
      ["g2", "s", "not-served", "forfeit"],
    ]);
    expect(recount([susp("s")], forfeit, [], null)).toEqual([
      ["g2", "s", "league-decides", "forfeit"],
    ]);
  });

  it("scheduled, cancelled and postponed games get no row", () => {
    expect(
      recount(
        [susp("s")],
        (["scheduled", "cancelled", "postponed"] as const).map((status, at) =>
          game(`g${at + 2}`, at + 2, { ...absent, status }),
        ),
      ),
    ).toEqual([]);
  });

  it("only served reduces what is owed", () => {
    expect(
      recount(
        [susp("s", { games: 1 }), susp("t", { createdAt: 200, games: 1 })],
        [
          game("g2", 2, { attendance: "here" }),
          game("g3", 3),
          game("g4", 4, absent),
          game("g5", 5, absent),
          game("g6", 6, absent),
        ],
      ),
    ).toEqual([
      ["g2", "s", "not-served", "played"],
      ["g3", "s", "league-decides", "no-evidence"],
      ["g4", "s", "served", "absent"],
      ["g5", "t", "served", "absent"],
    ]);
  });

  it("a C/A mark is never overwritten and counts as its state does", () => {
    expect(
      recount(
        [susp("s", { games: 1 }), susp("t", { createdAt: 200, games: 1 })],
        [game("g2", 2, { attendance: "here" }), game("g3", 3, absent)],
        [
          { suspensionId: "s", gameId: "g2", state: "served" },
          { suspensionId: "gone", gameId: "g9", state: "served" },
        ],
      ),
    ).toEqual([
      ["g2", "s", "served", "ca"],
      ["g3", "t", "served", "absent"],
    ]);
  });

  it("a lifted suspension keeps the games before the lift and is assigned no later one", () => {
    expect(
      recount(
        [
          susp("s", { games: 3, state: "lifted", liftedAt: 3500 }),
          susp("t", { createdAt: 200, games: 1 }),
        ],
        [game("g2", 2, absent), game("g3", 3, absent), game("g4", 4, absent)],
      ),
    ).toEqual([
      ["g2", "s", "served", "absent"],
      ["g3", "s", "served", "absent"],
      ["g4", "t", "served", "absent"],
    ]);
  });

  it("once nothing remains, later games go to the next suspension, or to none", () => {
    expect(
      recount(
        [susp("s", { games: 1 }), susp("t", { onDate: day(3), games: 1 })],
        [game("g2", 2, absent), game("g4", 4, absent), game("g5", 5, absent)],
      ),
    ).toEqual([
      ["g2", "s", "served", "absent"],
      ["g4", "t", "served", "absent"],
    ]);
  });

  it("a suspension until the league decides owes until it is lifted", () => {
    const games = [2, 3, 4, 5].map((n) => game(`g${n}`, n, absent));
    expect(recount([susp("s", { games: null })], games)).toHaveLength(4);
    expect(
      recount(
        [susp("s", { games: null, state: "lifted", liftedAt: 3500 })],
        games,
      ),
    ).toHaveLength(2);
  });
});

// In the Workshop: the diff-write and every trigger.

const NOW = Date.UTC(2026, 11, 9, 20) / 1000;
const ZONE = "America/Los_Angeles";
const BLUE_ROLE = "200000000000000001";
const RED_ROLE = "200000000000000002";
const manager: Who = {
  access: { manager: true },
  actorId: "100000000000000300",
  rank: () => null,
};
const captainOf = (teamId: string) => ({
  discordId: "100000000000000301",
  rank: (id: string) => (id === teamId ? ("captain" as const) : null),
});

type Ctx = {
  sql: SqlStorage;
  storage: DurableObjectStorage;
  blue: string;
  red: string;
};
let sequence = 0;
function inServer<T>(run: (ctx: Ctx) => T | Promise<T>): Promise<T> {
  return runInDurableObject(
    namespace().getByName(`team-served-${sequence++}`),
    async (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      const teams = new Profiles(sql);
      const blue = teams.saveTeam({ name: "Blue Team" });
      const red = teams.saveTeam({ name: "Red Team" });
      for (const [team, role] of [
        [blue, BLUE_ROLE],
        [red, RED_ROLE],
      ])
        sql.exec(
          "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
          team,
          role,
        );
      for (const [n, role] of [
        [1, BLUE_ROLE],
        [2, BLUE_ROLE],
        [3, RED_ROLE],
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
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '9941', '2143', '11260', 'test', 0)",
        blue,
      );
      return run({ sql, storage: state.storage, blue, red });
    },
  );
}

/** 19:00 league time on a December day. */
const startOf = (n: number) => Date.UTC(2026, 11, n, 27) / 1000;
function addGame(
  sql: SqlStorage,
  teamId: string,
  id: string,
  n: number,
  extra: {
    status?: string;
    kind?: string;
    confirmed?: boolean;
    season?: string;
    source?: "league" | "manual";
  } = {},
) {
  const source = extra.source ?? "league";
  sql.exec(
    `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, kind, status, source, roll_call_confirmed_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '19:00', ?, ?, ?, ?, 0, 0)`,
    id,
    teamId,
    source === "league" ? "khl" : null,
    source === "league" ? "9941" : null,
    source === "league" ? (extra.season ?? "2143") : null,
    source === "league" ? id.replace(/\D/g, "") || "1" : null,
    startOf(n),
    startOf(n) + 3600,
    ZONE,
    day(n),
    extra.kind ?? "game",
    extra.status ?? "final",
    source,
    extra.confirmed ? startOf(n) + 3600 : null,
  );
}
const act = (sql: SqlStorage, payload: Record<string, unknown>) =>
  applyDisciplineAction(
    { sql, who: manager, personId: undefined, now: NOW, zone: ZONE },
    payload,
  ) as { suspensionId?: string; version?: number };
const enter = (
  sql: SqlStorage,
  teamId: string,
  personId: string,
  n: number,
  games: number,
) =>
  act(sql, { action: "susp-add", teamId, personId, date: day(n), games })
    .suspensionId as string;
const served = (sql: SqlStorage) =>
  sql
    .exec<{
      person_id: string;
      game_id: string;
      suspension_id: string;
      state: string;
      source: string;
      reason: string;
    }>(
      "SELECT person_id, game_id, suspension_id, state, source, reason FROM suspension_games ORDER BY person_id, game_id",
    )
    .toArray();
const brief = (sql: SqlStorage) =>
  served(sql).map((row) => `${row.person_id} ${row.game_id} ${row.state}`);
const version = (sql: SqlStorage, id: string) =>
  sql
    .exec<{ version: number }>(
      "SELECT version FROM suspensions WHERE id = ?",
      id,
    )
    .one().version;
const gameRow = (sql: SqlStorage, id: string) =>
  sql.exec("SELECT * FROM games WHERE id = ?", id).one() as never;
function listen() {
  const changes: SuspensionChange[] = [];
  const stop = onSuspensionChanged((_, change) => {
    if (change.kind === "served") changes.push(change);
  });
  return { changes, stop };
}
/** A row no recount of Blue may touch: Red's game, Red's player. */
const bystander = (sql: SqlStorage, red: string) => {
  addGame(sql, red, "r1", 2);
  sql.exec(
    "INSERT INTO suspension_games (person_id, game_id, suspension_id, state, source, reason, marked_by, marked_at) VALUES ('p3', 'r1', NULL, 'served', 'system', 'stale', 'system', 0)",
  );
};

describe("served counting in the Workshop", () => {
  it("writes the rows of a new suspension, and a second recount changes nothing and tells nobody", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, blue, "g1", 1, { confirmed: true });
      addGame(sql, blue, "g2", 2, { confirmed: true });
      addGame(sql, blue, "g3", 3, { kind: "scrimmage", confirmed: true });
      addGame(sql, blue, "g4", 4);
      addGame(sql, blue, "g5", 5, { confirmed: true });
      addGame(sql, blue, "g6", 6, { confirmed: true });
      const { changes, stop } = listen();
      const id = enter(sql, blue, "p1", 1, 2);
      expect(served(sql)).toEqual([
        {
          person_id: "p1",
          game_id: "g1",
          suspension_id: id,
          state: "league-decides",
          source: "system",
          reason: "same-day",
        },
        expect.objectContaining({ game_id: "g2", state: "served" }),
        expect.objectContaining({ game_id: "g4", state: "league-decides" }),
        expect.objectContaining({ game_id: "g5", state: "served" }),
      ]);
      expect(changes.map((change) => change.served)).toEqual([
        { before: null, after: "league-decides" },
        { before: null, after: "served" },
        { before: null, after: "league-decides" },
        { before: null, after: "served" },
      ]);
      const before = sql.exec("SELECT * FROM suspension_games").toArray();
      recountPerson(sql, "p1", NOW + 60);
      recountPerson(sql, "p1", NOW + 120);
      expect(sql.exec("SELECT * FROM suspension_games").toArray()).toEqual(
        before,
      );
      expect(changes).toHaveLength(4);
      stop();
    }));

  it("applies the local date boundary to a game at midnight", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, blue, "g1", 1, { confirmed: true });
      addGame(sql, blue, "g2", 2, { confirmed: true });
      sql.exec(
        "UPDATE games SET starts_at = ?, local_time = '00:00' WHERE id = 'g2'",
        Date.UTC(2026, 11, 2, 8) / 1000,
      );
      enter(sql, blue, "p1", 1, 1);
      expect(brief(sql)).toEqual(["p1 g1 league-decides", "p1 g2 served"]);
    }));

  it("recounts on a game change, only for the people of that game's team", () =>
    inServer(({ sql, blue, red }) => {
      bystander(sql, red);
      addGame(sql, blue, "g2", 2, { status: "scheduled" });
      enter(sql, blue, "p1", 1, 2);
      expect(brief(sql)).toEqual(["p3 r1 served"]);
      const before = gameRow(sql, "g2");
      sql.exec(
        "UPDATE games SET status = 'final', roll_call_confirmed_at = ? WHERE id = 'g2'",
        NOW,
      );
      onChanged(sql, "g2", before, NOW);
      expect(brief(sql)).toEqual(["p1 g2 served", "p3 r1 served"]);
      // A cancellation takes the row away again.
      const final = gameRow(sql, "g2");
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 'g2'");
      onChanged(sql, "g2", final, NOW);
      expect(brief(sql)).toEqual(["p3 r1 served"]);
    }));

  it("a complete sheet on a hand-made game marks an absent player served", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, blue, "g1", 1);
      addGame(sql, blue, "g2", 2, { source: "manual" });
      sql.exec(
        "INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, source, sheet_hash, fetched_at) VALUES ('team', ?, 'g2', 'x1', ?, 'Someone', 'upload', 'h', 0)",
        blue,
        blue,
      );
      enter(sql, blue, "p1", 1, 1);
      expect(served(sql)).toEqual([
        expect.objectContaining({ game_id: "g1", state: "league-decides" }),
        expect.objectContaining({
          game_id: "g2",
          state: "served",
          reason: "absent",
        }),
      ]);
    }));

  it("recounts immediately when an uploaded manual sheet identifies a suspended player", () =>
    inServer(({ sql, storage, blue }) => {
      addGame(sql, blue, "g2", 2, { source: "manual" });
      enter(sql, blue, "p1", 1, 1);
      enter(sql, blue, "p2", 1, 1);
      expect(brief(sql)).toEqual([
        "p1 g2 league-decides",
        "p2 g2 league-decides",
      ]);
      uploadFile(
        { storage },
        manager,
        {
          teamId: blue,
          kind: "sheet",
          gameId: "g2",
          text: "player,Skater 1,,0,0,0",
        },
        NOW * 1000,
      );
      expect(brief(sql)).toEqual(["p1 g2 not-served", "p2 g2 served"]);
    }));

  it("recounts on a Game Day mark and confirmation", () =>
    inServer(({ sql, blue, red }) => {
      bystander(sql, red);
      sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, status, source, created_at, updated_at) VALUES ('g9', ?, ?, ?, ?, '2026-12-09', '11:00', 'scheduled', 'manual', 0, 0)",
        blue,
        NOW - 3600,
        NOW,
        ZONE,
      );
      enter(sql, blue, "p1", 1, 2);
      sql.exec("UPDATE games SET status = 'final' WHERE id = 'g9'");
      expect(brief(sql)).toEqual(["p3 r1 served"]);
      applyGamedayOp(sql, captainOf(blue), NOW, {
        action: "attendance-mark",
        gameId: "g9",
        personId: "p1",
        status: "here",
        expectedVersion: null,
      });
      expect(brief(sql)).toEqual(["p1 g9 not-served", "p3 r1 served"]);
      applyGamedayOp(sql, captainOf(blue), NOW, {
        action: "attendance-mark",
        gameId: "g9",
        personId: "p1",
        status: "no_show",
        expectedVersion: 0,
      });
      expect(brief(sql)).toEqual(["p1 g9 league-decides", "p3 r1 served"]);
      applyGamedayOp(sql, captainOf(blue), NOW, {
        action: "attendance-confirm",
        gameId: "g9",
      });
      expect(brief(sql)).toEqual(["p1 g9 served", "p3 r1 served"]);
    }));

  it("recounts when a sheet puts the player in the game", () =>
    inServer(({ sql, blue, red }) => {
      bystander(sql, red);
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, 'p1', 'm', 0)",
        blue,
      );
      addGame(sql, blue, "g2", 2, { confirmed: true });
      enter(sql, blue, "p1", 1, 2);
      expect(brief(sql)).toEqual(["p1 g2 served", "p3 r1 served"]);
      takeDressed(sql, "g2", blue, "p1", NOW);
      expect(brief(sql)).toEqual(["p1 g2 not-served", "p3 r1 served"]);
    }));

  it("recounts after a C/A mark and never overwrites it", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, blue, "g2", 2);
      addGame(sql, blue, "g3", 3, { confirmed: true });
      addGame(sql, blue, "g4", 4, { confirmed: true });
      const id = enter(sql, blue, "p1", 1, 2);
      expect(brief(sql)).toEqual([
        "p1 g2 league-decides",
        "p1 g3 served",
        "p1 g4 served",
      ]);
      act(sql, {
        action: "susp-game-mark",
        gameId: "g2",
        personId: "p1",
        state: "served",
        expectedVersion: 0,
      });
      expect(served(sql)).toEqual([
        expect.objectContaining({
          game_id: "g2",
          source: "ca",
          state: "served",
        }),
        expect.objectContaining({ game_id: "g3", state: "served" }),
      ]);
      recountPerson(sql, "p1", NOW);
      act(sql, {
        action: "susp-edit",
        id,
        expectedVersion: version(sql, id),
        games: 3,
      });
      expect(served(sql).map((row) => [row.game_id, row.source])).toEqual([
        ["g2", "ca"],
        ["g3", "system"],
        ["g4", "system"],
      ]);
    }));

  it("a Captain's mark on a game since cancelled is saved as stale and counts on no surface", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, blue, "g2", 2);
      const id = enter(sql, blue, "p1", 1, 2);
      act(sql, {
        action: "susp-game-mark",
        gameId: "g2",
        personId: "p1",
        state: "served",
        expectedVersion: 0,
      });
      expect(servedCount(sql, id)).toBe(1);
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 'g2'");
      recountPerson(sql, "p1", NOW);
      expect(served(sql)).toEqual([
        expect.objectContaining({
          game_id: "g2",
          source: "ca",
          state: "served",
          reason: "ca-stale",
        }),
      ]);
      expect(servedCount(sql, id)).toBe(0);
      expect(standing(sql, "p1").served).toBe(0);
      expect(ownDiscipline(sql, "p1", NOW, ZONE)?.suspensions[0]?.left).toBe(2);
      // The game final again: the mark counts again.
      sql.exec("UPDATE games SET status = 'final' WHERE id = 'g2'");
      recountPerson(sql, "p1", NOW);
      expect(servedCount(sql, id)).toBe(1);
      expect(standing(sql, "p1").served).toBe(1);
    }));

  it("recounts every suspended player when served_on_forfeit changes", () =>
    inServer(({ sql, storage, blue }) => {
      seedRules(storage, 1000);
      addGame(sql, blue, "g2", 2, { status: "forfeit" });
      enter(sql, blue, "p1", 1, 2);
      expect(brief(sql)).toEqual(["p1 g2 league-decides"]);
      applyRuleAction(
        sql,
        { administrator: true, manager: true },
        "admin1",
        {
          action: "rule-value-set",
          setId: KHL_2026_09_15.id,
          key: "served_on_forfeit",
          value: true,
          entryKey: "match",
          expectedVersion: 0,
        },
        NOW * 1000,
      );
      expect(served(sql)).toEqual([
        expect.objectContaining({
          game_id: "g2",
          state: "served",
          reason: "forfeit",
        }),
      ]);
    }));

  it("keeps completed forfeits and appeal terms fixed when a backdated first choice changes open teammates' decisions", () =>
    inServer(({ sql, blue }) => {
      const grant = (value: boolean) =>
        sql.exec(
          "INSERT INTO rule_overrides (rulebook,key,from_date,state,value,schema_version,set_by,set_at,version) VALUES ('khl','served_on_forfeit','2026-01-01','value',?,2,'admin',1,1)",
          JSON.stringify(value),
        );
      chooseBook(sql, blue);
      grant(true);
      addGame(sql, blue, "g2", 2, { status: "forfeit" });
      const closed = enter(sql, blue, "p1", 1, 1);
      const open = enter(sql, blue, "p2", 1, 3);
      const before = sql
        .exec("SELECT * FROM suspension_games WHERE suspension_id=?", closed)
        .one();
      const deadline = () =>
        appealOf(
          sql,
          sql
            .exec<SuspensionRow>("SELECT * FROM suspensions WHERE id=?", open)
            .one(),
        ).deadline;
      expect(deadline()).toBe(day(8));
      // Simulate a closed suspension from before snapshots existed.
      sql.exec("DELETE FROM suspension_rules WHERE suspension_id=?", closed);
      freezeClosedTeamRules(sql, blue, NOW);
      sql.exec(
        "UPDATE team_rulebooks SET rulebook='none' WHERE team_id=?",
        blue,
      );
      recountRulebookTeam(sql, blue, NOW + 1);
      recountRulebookTeam(sql, blue, NOW + 2);
      expect(deadline()).toBeNull();
      expect(
        sql
          .exec("SELECT * FROM suspension_games WHERE suspension_id=?", closed)
          .one(),
      ).toEqual(before);
      expect(brief(sql)).toEqual(["p1 g2 served", "p2 g2 league-decides"]);
      expect(
        sql
          .exec(
            "SELECT rulebook FROM suspension_rules WHERE suspension_id=?",
            closed,
          )
          .one().rulebook,
      ).toBe("khl");
    }));

  it("resolves the game's own team and date across an imported season, a manual game and a later change", () =>
    inServer(({ sql, storage, blue, red }) => {
      seedRules(storage);
      chooseBook(sql, blue, "khl", day(3));
      chooseBook(sql, blue, "none", day(5));
      chooseBook(sql, red, "usah", day(1));
      for (const [team, id, n] of [
        [blue, "old2", 2],
        [blue, "new5", 5],
        [red, "national", 2],
      ] as const)
        addGame(sql, team, id, n);
      addGame(sql, red, "manual", 4, { source: "manual" });
      const read = (id: string) =>
        ruleValuesOf(sql, sql.exec("SELECT * FROM games WHERE id=?", id).one());
      expect(read("old2").limit?.limit).toBe(3);
      expect(read("old2").windowMonths).toBeNull();
      expect(read("national").limit).toBeNull();
      expect(read("new5").gameMisconductGames).toBeNull();
      expect(
        ["old2", "new5", "national", "manual"].map((id) =>
          startMinimum(sql, id),
        ),
      ).toEqual([6, null, 6, 6]);
      expect(
        rulesAt(sql, {
          teamId: null,
          date: day(2),
          provider: "khl",
          leagueRef: "9941",
        }).active,
      ).toBe(true);
      sql.exec("DELETE FROM rulebooks_enabled WHERE rulebook='khl'");
      expect(
        rulesAt(sql, {
          teamId: null,
          date: day(2),
          provider: "khl",
          leagueRef: "9941",
        }).active,
      ).toBe(false);
      expect(read("old2").limit?.limit).toBe(3);
    }));

  it("a team with no league link gets League decides while a linked team follows the league", () =>
    inServer(({ sql, storage, blue, red }) => {
      seedRules(storage, 1000);
      applyRuleAction(
        sql,
        { administrator: true, manager: true },
        "admin1",
        {
          action: "rule-value-set",
          setId: KHL_2026_09_15.id,
          key: "served_on_forfeit",
          value: true,
          entryKey: "match",
          expectedVersion: 0,
        },
        NOW * 1000,
      );
      addGame(sql, blue, "g2", 2, { status: "forfeit" });
      addGame(sql, red, "r2", 2, { status: "forfeit" });
      enter(sql, blue, "p1", 1, 2);
      enter(sql, red, "p3", 1, 2);
      expect(brief(sql)).toEqual(["p1 g2 served", "p3 r2 league-decides"]);
    }));

  it("recounts when a league link is confirmed for the person", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, blue, "g4", 4, { confirmed: true });
      applySuspensions(
        sql,
        { provider: "khl", leagueRef: "9941" },
        {
          coverage: { complete: false },
          suspensions: [
            {
              leagueKey: "9901",
              playerRef: "900037",
              leagueTeamRef: "11260",
              seasonRef: "2143",
              onDate: day(3),
              division: "Division 1",
              games: 1,
            },
          ],
        },
        NOW,
      );
      expect(served(sql)).toEqual([]);
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('p2', 'khl', '9941', '900037', 'test', 0)",
      );
      leagueLinkConfirmed(sql, "khl", "9941", "900037", NOW);
      expect(brief(sql)).toEqual(["p2 g4 served"]);
    }));

  it("a lift after the fact keeps the games before it, and a restore counts again", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, blue, "g2", 2, { confirmed: true });
      addGame(sql, blue, "g3", 3, { confirmed: true });
      addGame(sql, blue, "g10", 10, { confirmed: true });
      addGame(sql, blue, "g11", 11, { confirmed: true });
      const first = enter(sql, blue, "p1", 1, 3);
      const second = enter(sql, blue, "p1", 2, 1);
      expect(
        served(sql).map((row) => [row.game_id, row.suspension_id]),
      ).toEqual([
        ["g10", first],
        ["g11", second],
        ["g2", first],
        ["g3", first],
      ]);
      // Lifted now: the two games already played stay, the later ones move on.
      act(sql, {
        action: "susp-lift",
        id: first,
        expectedVersion: version(sql, first),
        reason: "appeal",
      });
      expect(
        served(sql).map((row) => [row.game_id, row.suspension_id]),
      ).toEqual([
        ["g10", second],
        ["g2", first],
        ["g3", first],
      ]);
      act(sql, {
        action: "susp-restore",
        id: first,
        expectedVersion: version(sql, first),
      });
      expect(
        served(sql).map((row) => [row.game_id, row.suspension_id]),
      ).toEqual([
        ["g10", first],
        ["g11", second],
        ["g2", first],
        ["g3", first],
      ]);
    }));

  it("a league row that replaces an entry takes its games from its own Date", () =>
    inServer(({ sql, blue }) => {
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('p1', 'khl', '9941', '900036', 'test', 0)",
      );
      addGame(sql, blue, "g2", 2, { confirmed: true });
      addGame(sql, blue, "g4", 4, { confirmed: true });
      addGame(sql, blue, "g5", 5, { confirmed: true });
      const entry = enter(sql, blue, "p1", 1, 2);
      expect(brief(sql)).toEqual(["p1 g2 served", "p1 g4 served"]);
      applySuspensions(
        sql,
        { provider: "khl", leagueRef: "9941" },
        {
          coverage: { complete: false },
          suspensions: [
            {
              leagueKey: "9901",
              playerRef: "900036",
              leagueTeamRef: "11260",
              seasonRef: "2143",
              onDate: day(3),
              division: "Division 1",
              games: 2,
            },
          ],
        },
        NOW,
      );
      const made = sql
        .exec<{ id: string }>(
          "SELECT id FROM suspensions WHERE league_key = '9901'",
        )
        .one().id;
      expect(
        sql
          .exec<{ state: string }>(
            "SELECT state FROM suspensions WHERE id = ?",
            entry,
          )
          .one().state,
      ).toBe("replaced");
      expect(
        served(sql).map((row) => [row.game_id, row.suspension_id]),
      ).toEqual([
        ["g4", made],
        ["g5", made],
      ]);
    }));

  it("a merge of a league game into a manual one keeps the C/A mark and recounts", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, blue, "g4", 4, { status: "scheduled", source: "manual" });
      addGame(sql, blue, "g44", 4, { confirmed: true });
      addGame(sql, blue, "g5", 5, { confirmed: true });
      enter(sql, blue, "p1", 1, 1);
      act(sql, {
        action: "susp-game-mark",
        gameId: "g44",
        personId: "p1",
        state: "not-served",
        expectedVersion: 0,
      });
      expect(brief(sql)).toEqual(["p1 g44 not-served", "p1 g5 served"]);
      sql.exec(
        "INSERT INTO league_review (id, kind, game_id, team_id, subject, field, detail, created_at, updated_at) VALUES ('adopt1', 'adopt', 'g44', ?, 'game:g44', '', ?, 0, 0)",
        blue,
        JSON.stringify({ yours: ["g4"] }),
      );
      decideReview(sql, manager, NOW, "adopt1", "apply", "g4");
      expect(served(sql)).toEqual([
        expect.objectContaining({
          game_id: "g4",
          state: "not-served",
          source: "ca",
        }),
        expect.objectContaining({ game_id: "g5", state: "served" }),
      ]);
    }));

  it("a game moved before the suspension's Date stops counting and the next one takes its place", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, blue, "g4", 4, { confirmed: true });
      addGame(sql, blue, "g6", 6, { confirmed: true });
      enter(sql, blue, "p1", 3, 1);
      expect(brief(sql)).toEqual(["p1 g4 served"]);
      const before = gameRow(sql, "g4");
      sql.exec(
        "UPDATE games SET local_date = ?, starts_at = ? WHERE id = 'g4'",
        day(2),
        startOf(2),
      );
      onChanged(sql, "g4", before, NOW);
      expect(brief(sql)).toEqual(["p1 g6 served"]);
      const moved = gameRow(sql, "g4");
      sql.exec(
        "UPDATE games SET local_date = ?, starts_at = ? WHERE id = 'g4'",
        day(4),
        startOf(4),
      );
      onChanged(sql, "g4", moved, NOW);
      expect(brief(sql)).toEqual(["p1 g4 served"]);
    }));

  it("an account merge and Unlink recount both people", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, blue, "g1", 2, { confirmed: true });
      addGame(sql, blue, "g2", 3, { confirmed: true });
      sql.exec("INSERT INTO people (id, name) VALUES ('px', 'Placeholder')");
      // A placeholder holds the suspension, as when a league row waits for its player.
      enter(sql, blue, "p2", 1, 1);
      sql.exec("UPDATE suspensions SET person_id = 'px'");
      sql.exec("DELETE FROM suspension_games");
      recountPerson(sql, "px", NOW);
      expect(brief(sql)).toEqual(["px g1 served"]);
      sql.exec(
        "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES ('g1', 'p1', 'here', 'roll-call', 'p1', 1)",
      );
      const choices = {
        name: "account",
        number: "account",
        team: "account",
      } as const;
      const account = "100000000000000401";
      linkAccount(sql, account, "px", choices, "m", NOW);
      expect(brief(sql)).toEqual(["px g1 not-served", "px g2 served"]);
      unlinkAccount(sql, account, "m", NOW);
      expect(brief(sql)).toEqual(["px g1 served"]);
    }));

  it("Unlink recounts the person the rows go back to: a game the placeholder was marked at is served for them again", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, blue, "g1", 2, { confirmed: true });
      addGame(sql, blue, "g2", 3, { confirmed: true });
      sql.exec("INSERT INTO people (id, name) VALUES ('px', 'Placeholder')");
      sql.exec(
        "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES ('g1', 'px', 'here', 'roll-call', 'px', 1)",
      );
      enter(sql, blue, "p1", 1, 1);
      expect(brief(sql)).toEqual(["p1 g1 served"]);
      const account = "100000000000000401";
      linkAccount(
        sql,
        account,
        "px",
        { name: "account", number: "account", team: "account" },
        "m",
        NOW,
      );
      // The placeholder was Here at g1: the suspension, now theirs, is served at g2.
      expect(brief(sql)).toEqual(["px g1 not-served", "px g2 served"]);
      unlinkAccount(sql, account, "m", NOW);
      // The suspension is p1's again, and p1 was not at g1.
      expect(brief(sql)).toEqual(["p1 g1 served"]);
    }));

  it("deleting a game recounts: the next game takes its place", () =>
    inServer(({ sql, blue }) => {
      for (const [id, n] of [
        ["g1", 2],
        ["g2", 3],
        ["g3", 4],
      ] as const)
        addGame(sql, blue, id, n, { confirmed: true, source: "manual" });
      enter(sql, blue, "p1", 1, 1);
      expect(brief(sql)).toEqual(["p1 g1 served"]);
      deleteGame(sql, manager, "g1");
      expect(brief(sql)).toEqual(["p1 g2 served"]);
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 'g3'");
      removeTeamGames(sql, blue);
      expect(brief(sql)).toEqual([]);
    }));

  it("removing a team's games drops the served rows its suspension still holds", () =>
    inServer(({ sql, blue, red }) => {
      addGame(sql, blue, "g1", 2, { confirmed: true });
      enter(sql, blue, "p1", 1, 2);
      expect(brief(sql)).toEqual(["p1 g1 served"]);
      // A row of the suspension for a game that is not the team's: nothing the team's games keep alive.
      addGame(sql, red, "r1", 3, { confirmed: true });
      sql.exec(
        "INSERT INTO suspension_games (person_id, game_id, suspension_id, state, source, reason, marked_by, marked_at) SELECT 'p1', 'r1', id, 'served', 'system', 'stale', 'system', 0 FROM suspensions",
      );
      expect(brief(sql)).toEqual(["p1 g1 served", "p1 r1 served"]);
      removeTeamGames(sql, blue);
      expect(brief(sql)).toEqual([]);
    }));

  it("a batch of game writes recounts once, at its end", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, blue, "g1", 2, { confirmed: true });
      addGame(sql, blue, "g2", 3, { confirmed: true });
      enter(sql, blue, "p1", 1, 1);
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 'g1'");
      recountOnce(sql, NOW, () => {
        recountGame(sql, "g1", NOW);
        recountGame(sql, "g2", NOW);
        expect(brief(sql)).toEqual(["p1 g1 served"]);
      });
      expect(brief(sql)).toEqual(["p1 g2 served"]);
    }));

  it("a season archive recounts: what is still owed carries to the next season", () =>
    inServer(({ sql, storage, blue }) => {
      for (const [season, started] of [
        ["2143", 1],
        ["2144", 2],
      ])
        sql.exec(
          "INSERT INTO league_seasons (provider, league_ref, season_ref, started_at, started_by, discovered_at) VALUES ('khl', '9941', ?, ?, 'm', 0)",
          season,
          started,
        );
      addGame(sql, blue, "g2", 2, { confirmed: true });
      enter(sql, blue, "p1", 1, 2);
      // The next season's game arrived without a recount.
      addGame(sql, blue, "g30", 8, { confirmed: true, season: "2144" });
      sql.exec("UPDATE games SET ends_at = ? WHERE id = 'g30'", NOW + 86400);
      expect(brief(sql)).toEqual(["p1 g2 served"]);
      seasonTick({ storage } as Core, NOW);
      expect(
        sql
          .exec<{ state: string }>(
            "SELECT state FROM league_seasons WHERE season_ref = '2143'",
          )
          .one().state,
      ).toBe("archived");
      expect(brief(sql)).toEqual(["p1 g2 served", "p1 g30 served"]);
    }));
});

// The suspensions job (design 5.5).

const HOUR = 3600 * 1000;
/** Tuesday 1 January 2030, 12:00 league time. */
const JAN1 = Date.UTC(2030, 0, 1, 20);
/** Wednesday 2 January 2030, 06:00 league time: the daily run. */
const JAN2 = Date.UTC(2030, 0, 2, 14);
const s = (ms: number) => Math.floor(ms / 1000);
const LEAGUE = "9941";
const SEASON = "77";
const OURS = "9939";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"];
const MONTHS2 = ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shown = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return `${[...MONTHS, ...MONTHS2][m - 1]} ${d}, ${y}`;
};
/** `n` rows from key `from`, all on `date`, for players of ours not linked yet. */
const listRows = (from: number, n: number, date: string) =>
  Array.from(
    { length: n },
    (_, at) =>
      `<tr><td>${shown(date)}</td><td><a href="/player/7${from + at}/home/?team=${OURS}&season=${SEASON}">Player ${from + at}</a></td><td><a href="/team/${OURS}/home/?season=${SEASON}">Ice Owls</a></td><td>Division 1</td><td>2</td><td><a href="/suspension-details/${from + at}">Details</a></td></tr>`,
  ).join("");
const table = (rows: string) =>
  `<table><thead><tr><th>Date</th><th>Player</th><th>Team</th><th>Division</th><th>Games</th><th>Details</th></tr></thead><tbody>${rows}</tbody></table>`;
/** A page of the list with `n` rows on one date. */
const listPage = (from: number, n: number, date: string) =>
  table(listRows(from, n, date));

type Sent = { jobId: string; key: string; page: string; cls: number };
type Feed = {
  core: Core;
  sql: SqlStorage;
  sent: Sent[];
  run: (ms: number) => Promise<Sent[]>;
  answer: (sent: Sent, body: string, ms: number, extra?: object) => void;
  jobs: () => { id: string; state: string }[];
  rows: () => number;
};
let feedSequence = 0;
function withFeed<T>(body: (ctx: Feed) => Promise<T>): Promise<T> {
  return runInDurableObject(
    namespace().getByName(`team-served-job-${feedSequence++}`),
    async (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      const team = new Profiles(sql).saveTeam({ name: "Ice Owls" });
      const sent: Sent[] = [];
      const status: FeedStatus = {
        day: "2030-01-01",
        fetch: "full",
        server: { sent: 0, reserve: 0, budget: 1000 },
        all: { sent: 0, reserve: 0, budget: 10000 },
        hold: null,
        paused: false,
        disallowed: [],
        robotsReadAt: 0,
      };
      const feed = {
        request: async (_guild: string, jobId: string, request: Sent) => {
          sent.push({
            jobId,
            key: request.key,
            page: request.page,
            cls: request.cls,
          });
        },
        reserve: async () => {},
        scope: async () => {},
        forget: async () => {},
        status: async () => structuredClone(status),
      } as unknown as Pick<
        LeagueFeed,
        "request" | "reserve" | "scope" | "status" | "image" | "forget"
      >;
      const port: LeaguePort = {
        guildId: "g",
        fetch: "full",
        feed: () => feed,
      };
      const core: Core = { storage: state.storage, league: port };
      state.storage.kv.put("settings", { team: { state: "on" } });
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, 'khl', ?, ?, ?, 'm', ?, 'auto')",
        team,
        LEAGUE,
        SEASON,
        OURS,
        s(JAN1 - 30 * 24 * HOUR),
      );
      sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, home, source, status, created_at, updated_at)
         VALUES ('g1', ?, 'khl', ?, ?, '53470', ?, ?, 'America/Los_Angeles', '2030-01-01', '10:00', 'Orcas', 0, 'league', 'scheduled', 0, 0)`,
        team,
        LEAGUE,
        SEASON,
        s(JAN1 + 4 * HOUR),
        s(JAN1 + 5 * HOUR),
      );
      const run = async (ms: number) => {
        const before = sent.length;
        await runLeagueJobs(core, ms);
        return sent
          .slice(before)
          .filter((one) => one.jobId.startsWith("suspensions:"));
      };
      return body({
        core,
        sql,
        sent,
        run,
        answer: (one, text, ms, extra = {}) =>
          state.storage.transactionSync(() =>
            leagueJobResponse(
              core,
              one.jobId,
              {
                key: one.key,
                status: 200,
                body: text,
                fetchedAt: ms,
                fromCache: false,
                ...extra,
              } satisfies FeedResponse,
              s(ms),
            ),
          ),
        jobs: () =>
          sql
            .exec<{ id: string; state: string }>(
              "SELECT id, state FROM league_jobs WHERE kind = 'suspensions' ORDER BY id",
            )
            .toArray(),
        rows: () =>
          sql
            .exec<{ n: number }>(
              "SELECT COUNT(*) n FROM league_suspension_rows",
            )
            .one().n,
      });
    },
  );
}
const only = (sent: Sent[]) => {
  expect(sent).toHaveLength(1);
  return sent[0] as Sent;
};

describe("the suspensions job", () => {
  it("first run: reads page after page back to the season's first game, and counts every page", () =>
    withFeed(async ({ run, answer, jobs, rows, core }) => {
      const p1 = only(await run(JAN1));
      expect(p1).toMatchObject({
        jobId: "suspensions:khl:9941:first:p1",
        key: "khl:suspensions:1",
        page: "suspensions",
        cls: 0,
      });
      answer(p1, listPage(1000, 25, "2030-01-01"), JAN1);
      const p2 = only(await run(JAN1 + 1000));
      expect(p2).toMatchObject({
        jobId: "suspensions:khl:9941:first:p2",
        key: "khl:suspensions:2",
      });
      // Before the first game of the season: the run stops here.
      answer(p2, listPage(2000, 25, "2029-12-20"), JAN1 + 1000);
      expect(await run(JAN1 + 2000)).toEqual([]);
      expect(rows()).toBe(50);
      expect(jobs()).toEqual([
        { id: "suspensions:khl:9941:d2030-01-02:p1", state: "due" },
        { id: "suspensions:khl:9941:first:p1", state: "done" },
        { id: "suspensions:khl:9941:first:p2", state: "done" },
      ]);
      expect([
        ...core.storage.kv.list({ prefix: "league-susp-listed:" }),
      ]).toEqual([]);
    }));

  it("daily run: stops at a page with an older row already seen, marking nothing missing across pages", () =>
    withFeed(async ({ run, answer, sql, jobs }) => {
      const first = only(await run(JAN1));
      // Short: the first run ends on its first page; the newest Date stored is 31 December.
      answer(
        first,
        table(
          listRows(1000, 10, "2029-12-31") + listRows(1100, 10, "2029-12-20"),
        ),
        JAN1,
      );
      expect(await run(JAN1 + 1000)).toEqual([]);
      const p1 = only(await run(JAN2));
      expect(p1).toMatchObject({
        jobId: "suspensions:khl:9941:d2030-01-02:p1",
        cls: 5,
      });
      answer(p1, listPage(3000, 25, "2030-01-02"), JAN2);
      const p2 = only(await run(JAN2 + 1000));
      answer(p2, listPage(4000, 25, "2030-01-01"), JAN2 + 1000);
      const p3 = only(await run(JAN2 + 2000));
      // Holds a stored row a week or more before the newest: the rest is known.
      answer(
        p3,
        table(
          listRows(1000, 10, "2029-12-31") +
            listRows(1100, 10, "2029-12-20") +
            listRows(6000, 5, "2029-12-20"),
        ),
        JAN2 + 2000,
      );
      expect(await run(JAN2 + 3000)).toEqual([]);
      expect(jobs().filter((job) => job.id.includes(":d2030-01-02:"))).toEqual([
        { id: "suspensions:khl:9941:d2030-01-02:p1", state: "done" },
        { id: "suspensions:khl:9941:d2030-01-02:p2", state: "done" },
        { id: "suspensions:khl:9941:d2030-01-02:p3", state: "done" },
      ]);
      expect(
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) n FROM league_suspension_rows WHERE missing_at IS NOT NULL",
          )
          .one().n,
      ).toBe(0);
    }));

  it("daily run: reads at most five pages when every page is new", () =>
    withFeed(async ({ run, answer, sent }) => {
      const first = only(await run(JAN1));
      answer(first, table(listRows(1000, 10, "2029-12-31")), JAN1);
      expect(await run(JAN1 + 1000)).toEqual([]);
      let at = JAN2;
      for (let page = 1; page <= 5; page++) {
        const one = only(await run(at));
        expect(one.jobId).toBe(`suspensions:khl:9941:d2030-01-02:p${page}`);
        answer(one, listPage(page * 100, 25, "2030-01-02"), at);
        at += 1000;
      }
      expect(await run(at)).toEqual([]);
      expect(
        sent.filter((one) => one.jobId.includes(":d2030-01-02:")),
      ).toHaveLength(5);
    }));

  it("queues the follow-up jobs a suspensions response asks for", () =>
    withFeed(async ({ run, answer, jobs }) => {
      const source = leagueSource("khl");
      if (!source) throw new Error("no source");
      const parse = source.parse.bind(source);
      const spy = vi.spyOn(source, "parse").mockImplementation((...args) => ({
        ...parse(...args),
        next: [
          {
            kind: "suspensions",
            key: "9941:extra",
            part: "p9",
            cls: 5,
          },
        ],
      }));
      try {
        answer(only(await run(JAN1)), listPage(1000, 25, "2030-01-01"), JAN1);
      } finally {
        spy.mockRestore();
      }
      expect(jobs().map((job) => job.id)).toContain(
        "suspensions:9941:extra:p9",
      );
    }));

  it.each([
    { name: "the payload for an opaque job id", part: "p1x", page: 3 },
    { name: "the page part when the payload is stale", part: "p3", page: 1 },
  ])("resumes from $name", ({ part, page }) =>
    withFeed(async ({ run, answer, sql }) => {
      const first = only(await run(JAN1));
      answer(first, listPage(1000, 25, "2030-01-01"), JAN1);
      const second = only(await run(JAN1 + 1000));
      answer(second, "", JAN1 + 1000, { status: 0, refused: "budget" });
      sql.exec(
        "UPDATE league_jobs SET id = ?, payload = json_set(payload, '$.pageNumber', ?) WHERE id = ? AND state = 'done'",
        `suspensions:khl:9941:first:${part}`,
        page,
        first.jobId,
      );
      sql.exec(
        "UPDATE league_jobs SET state = 'skipped' WHERE state = 'due' AND id GLOB '*:first:*'",
      );
      expect(await run(JAN1 + 1000)).toEqual([]);
      const again = only(await run(JAN1 + 1000 + HOUR));
      expect(again.jobId).toBe("suspensions:khl:9941:first:p4");
      expect(again.key).toBe("khl:suspensions:4");
    }),
  );

  it("an empty page after a full one ends the run", () =>
    withFeed(async ({ run, answer, jobs }) => {
      answer(only(await run(JAN1)), listPage(1000, 25, "2030-01-01"), JAN1);
      const p2 = only(await run(JAN1 + 1000));
      answer(p2, listPage(0, 0, "2030-01-01"), JAN1 + 1000);
      expect(jobs().find((job) => job.id.endsWith(":first:p2"))?.state).toBe(
        "done",
      );
      expect(await run(JAN1 + 2000)).toEqual([]);
    }));

  it("budget exhaustion at page 1: no next page, asked again in an hour", () =>
    withFeed(async ({ run, answer, jobs, rows }) => {
      const p1 = only(await run(JAN1));
      answer(p1, "", JAN1, { status: 0, refused: "budget" });
      expect(rows()).toBe(0);
      expect(jobs().map((job) => job.id)).toEqual([
        "suspensions:khl:9941:first:p1",
      ]);
      // Not before the hour, and the daily run waits for the first page.
      expect(await run(JAN1 + HOUR - 1000)).toEqual([]);
      expect((await run(JAN1 + HOUR)).map((one) => one.jobId)).toEqual([
        "suspensions:khl:9941:first:p1",
      ]);
    }));

  it("a first run refused partway resumes at the page it stopped at and never reads a page twice", () =>
    withFeed(async ({ run, answer, jobs, sent, sql }) => {
      answer(only(await run(JAN1)), listPage(1000, 25, "2030-01-01"), JAN1);
      const p2 = only(await run(JAN1 + 1000));
      answer(p2, "", JAN1 + 1000, { status: 0, refused: "budget" });
      const standingOf = () => standing(sql, "p-none").warnings;
      expect(standingOf()).toContain("list-incomplete");
      expect(await run(JAN1 + HOUR)).toEqual([]);
      const again = only(await run(JAN1 + 1000 + HOUR));
      expect(again.jobId).toBe("suspensions:khl:9941:first:p2");
      answer(again, listPage(2000, 25, "2030-01-01"), JAN1 + 1000 + HOUR);
      const p3 = only(await run(JAN1 + 2000 + HOUR));
      expect(p3.jobId).toBe("suspensions:khl:9941:first:p3");
      answer(p3, listPage(3000, 5, "2029-12-20"), JAN1 + 2000 + HOUR);
      expect(standingOf()).not.toContain("list-incomplete");
      expect(
        sent
          .filter((one) => one.jobId.startsWith("suspensions:"))
          .map((one) => one.key),
      ).toEqual([
        "khl:suspensions:1",
        "khl:suspensions:2",
        "khl:suspensions:2",
        "khl:suspensions:3",
      ]);
      expect(jobs().filter((job) => job.id.includes(":first:"))).toEqual([
        { id: "suspensions:khl:9941:first:p1", state: "done" },
        { id: "suspensions:khl:9941:first:p2", state: "done" },
        { id: "suspensions:khl:9941:first:p3", state: "done" },
      ]);
    }));

  it("a first run of full pages stops after page 20 in all, across a resume", () =>
    withFeed(async ({ run, answer, sent, jobs }) => {
      let at = JAN1;
      const keys = () =>
        sent
          .filter((one) => one.jobId.startsWith("suspensions:"))
          .map((one) => one.key);
      for (let page = 1; page <= 20; page++) {
        const one = only(await run(at));
        expect(one.key).toBe(`khl:suspensions:${page}`);
        if (page === 7) {
          // Refused in the middle: the run resumes at this page an hour later.
          answer(one, "", at, { status: 0, refused: "budget" });
          at += HOUR;
          const again = only(await run(at));
          expect(again.jobId).toBe(one.jobId);
          answer(again, listPage(page * 100, 25, "2030-01-01"), at);
        } else answer(one, listPage(page * 100, 25, "2030-01-01"), at);
        at += 1000;
      }
      expect(await run(at)).toEqual([]);
      expect(keys()).toHaveLength(21);
      expect(new Set(keys()).size).toBe(20);
      expect(
        jobs().filter(
          (job) => job.id.includes(":first:") && job.state !== "done",
        ),
      ).toEqual([]);
      expect(jobs().map((job) => job.id)).not.toContain(
        "suspensions:khl:9941:first:p21",
      );
    }));

  it("a first run whose page failed five times resumes at that page the next daily time", () =>
    withFeed(async ({ run, answer, sent }) => {
      answer(only(await run(JAN1)), listPage(1000, 25, "2030-01-01"), JAN1);
      let at = JAN1 + 1000;
      const firstOnly = async (ms: number) =>
        (await run(ms)).filter((one) => one.jobId.includes(":first:"));
      // A layout change is a failed attempt: five of them, each with its backoff, then the job is failed.
      for (let attempt = 0; attempt < 5; attempt++) {
        const page = only(await firstOnly(at));
        expect(page.jobId).toBe("suspensions:khl:9941:first:p2");
        answer(page, "<html>changed</html>", at);
        at += 7 * HOUR;
      }
      // Planned again for the next daily time, not sent before it.
      expect(await firstOnly(at - 6 * HOUR)).toEqual([]);
      // The next daily time: page 2 again with a fresh count, page 1 not read again.
      const next = await firstOnly(JAN2 + 24 * HOUR);
      expect(next.map((one) => one.jobId)).toEqual([
        "suspensions:khl:9941:first:p2",
      ]);
      expect(
        sent.filter(
          (one) => one.jobId.includes(":first:") && one.key.endsWith(":1"),
        ),
      ).toHaveLength(1);
    }));

  it("a duplicate delivery and a restart mid-run fetch each page once", () =>
    withFeed(async ({ run, answer, jobs, sent, sql }) => {
      const p1 = only(await run(JAN1));
      const page = listPage(1000, 25, "2030-01-01");
      answer(p1, page, JAN1);
      const after = sql.exec("SELECT * FROM league_suspension_rows").toArray();
      answer(p1, page, JAN1 + 10);
      expect(
        sql.exec("SELECT * FROM league_suspension_rows").toArray(),
      ).toEqual(after);
      const p2 = only(await run(JAN1 + 1000));
      // A restart: the alarm runs again while page 2 is in flight.
      expect(await run(JAN1 + 2000)).toEqual([]);
      expect(await run(JAN1 + 3000)).toEqual([]);
      answer(p2, listPage(2000, 10, "2029-12-31"), JAN1 + 4000);
      answer(p2, listPage(2000, 10, "2029-12-31"), JAN1 + 5000);
      expect(await run(JAN1 + 6000)).toEqual([]);
      expect(
        sent
          .filter((one) => one.jobId.startsWith("suspensions:"))
          .map((one) => one.key),
      ).toEqual(["khl:suspensions:1", "khl:suspensions:2"]);
      expect(jobs().filter((job) => job.id.includes(":first:"))).toEqual([
        { id: "suspensions:khl:9941:first:p1", state: "done" },
        { id: "suspensions:khl:9941:first:p2", state: "done" },
      ]);
    }));

  it("Sync Now reads one extra page of the list, at most once an hour", () =>
    withFeed(async ({ run, answer, jobs, sql, core }) => {
      answer(only(await run(JAN1)), listPage(1000, 5, "2030-01-01"), JAN1);
      const team = sql.exec<{ id: string }>("SELECT id FROM teams").one().id;
      const status: FeedStatus = {
        day: "2030-01-01",
        fetch: "full",
        server: { sent: 0, reserve: 0, budget: 1000 },
        all: { sent: 0, reserve: 0, budget: 10000 },
        hold: null,
        paused: false,
        disallowed: [],
        robotsReadAt: 0,
      };
      const now = (ms: number) =>
        syncNow(core, manager, team, status, ZONE, ms);
      const extra = () => jobs().filter((job) => job.id.includes(":now"));
      now(JAN1 + 1000);
      expect(extra()).toHaveLength(1);
      now(JAN1 + 20 * 60 * 1000);
      expect(extra()).toHaveLength(1);
      const sent = (await run(JAN1 + 21 * 60 * 1000)).filter((one) =>
        one.jobId.includes(":now"),
      );
      expect(sent).toMatchObject([{ key: "khl:suspensions:1", cls: 2 }]);
      // A full page: the extra read still stops after its one page.
      answer(
        only(sent),
        listPage(2000, 25, "2030-01-01"),
        JAN1 + 21 * 60 * 1000,
      );
      expect(
        jobs().filter(
          (job) => job.id.includes(":now") && job.id.endsWith(":p2"),
        ),
      ).toEqual([]);
      now(JAN1 + HOUR + 2000);
      expect(extra()).toHaveLength(2);
    }));

  it("Sync Now reads the extra page for a league whose reference is longer than 60 characters", () =>
    withFeed(async ({ run, answer, jobs, sql, core }) => {
      answer(only(await run(JAN1)), listPage(1000, 5, "2030-01-01"), JAN1);
      const team = sql.exec<{ id: string }>("SELECT id FROM teams").one().id;
      const long = `calendar-${"league-feed-0123456789-".repeat(3)}x`;
      sql.exec("PRAGMA defer_foreign_keys = ON");
      sql.exec("UPDATE team_league_links SET league_ref = ?", long);
      sql.exec(
        "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, ?, 'suspensions', '{}', 0, 2, 'done', 0)",
        `suspensions:khl:${long}:now1:p1`,
        team,
      );
      const status: FeedStatus = {
        day: "2030-01-01",
        fetch: "full",
        server: { sent: 0, reserve: 0, budget: 1000 },
        all: { sent: 0, reserve: 0, budget: 10000 },
        hold: null,
        paused: false,
        disallowed: [],
        robotsReadAt: 0,
      };
      syncNow(core, manager, team, status, ZONE, JAN1 + 1000);
      expect(jobs().filter((job) => job.id.includes(":now"))).toHaveLength(2);
    }));

  it("the extra read for an open warning stops after its one page", () =>
    withFeed(async ({ run, answer, jobs, sql }) => {
      answer(only(await run(JAN1)), listPage(1000, 5, "2030-01-01"), JAN1);
      const team = sql.exec<{ id: string }>("SELECT id FROM teams").one().id;
      sql.exec("INSERT INTO people (id, name) VALUES ('w1', 'Warned')");
      sql.exec(
        "INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, basis, warning, opened_at) VALUES ('major:g1:w1:1', 'major', 'w1', ?, 'g1', '2030-01-01', 1, 2, '{}', 'open', ?)",
        team,
        s(JAN1),
      );
      const warn = (ms: number) =>
        run(ms).then((sent) => sent.filter((one) => one.jobId.includes(":w:")));
      expect(await warn(JAN1 + HOUR)).toEqual([]);
      const sent = await warn(JAN1 + 3 * HOUR);
      expect(sent).toMatchObject([{ key: "khl:suspensions:1", cls: 2 }]);
      // A full page: the extra read still stops after its one page.
      answer(only(sent), listPage(2000, 25, "2030-01-01"), JAN1 + 3 * HOUR);
      expect(
        jobs().filter(
          (job) => job.id.includes(":w:") && job.id.endsWith(":p2"),
        ),
      ).toEqual([]);
    }));

  it("plans no extra fetch for a page already queued", () =>
    withFeed(async ({ run, answer, jobs, sql }) => {
      const p1 = only(await run(JAN1));
      sql.exec(
        "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES ('suspensions:khl:9941:first:p2x', NULL, 'suspensions', ?, ?, 5, 'due', 0)",
        JSON.stringify({
          provider: "khl",
          leagueRef: LEAGUE,
          seasonRef: SEASON,
          leagueTeamRef: "",
          pageNumber: 2,
          round: "first",
        }),
        s(JAN1),
      );
      answer(p1, listPage(1000, 25, "2030-01-01"), JAN1);
      expect(jobs().map((job) => job.id)).not.toContain(
        "suspensions:khl:9941:first:p2",
      );
    }));
});

describe("Teams off", () => {
  const TEAM_ROLE = "100000000000000031";
  const CAPTAIN_ROLE = "100000000000000041";
  const captain: Actor = {
    id: "100000000000000201",
    name: "Cap",
    roles: [TEAM_ROLE, CAPTAIN_ROLE],
    permissions: "0",
  };
  const asked = {
    add: {
      action: "game-add",
      teamId: "t1",
      date: "2030-01-05",
      time: "20:30",
      opponent: "Wolves",
    },
    edit: { action: "game-edit", id: "gF", teamId: "t1", opponent: "Orcas" },
    suspend: {
      action: "susp-add",
      teamId: "t1",
      personId: "p1",
      date: "2030-01-01",
      games: 1,
    },
  };
  const request = (payload: Record<string, unknown>) =>
    workshop().submitTeam(admin, {
      requestId: crypto.randomUUID(),
      ...payload,
    });
  const here = () =>
    workshop().submitGameday(captain, {
      opId: crypto.randomUUID(),
      action: "attendance-mark",
      gameId: "gA",
      personId: "p1",
      status: "here",
      expectedVersion: null,
    });
  const inShop = <T>(
    run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
  ) =>
    runInDurableObject(workshop(), (_, state) =>
      run(state.storage.sql, state.storage),
    );
  const state = () =>
    inShop((sql) => ({
      served: sql
        .exec("SELECT * FROM suspension_games ORDER BY game_id")
        .toArray(),
      suspensions: sql
        .exec("SELECT id, person_id, games FROM suspensions ORDER BY id")
        .toArray(),
      games: sql.exec("SELECT id, opponent FROM games ORDER BY id").toArray(),
      jobs: sql
        .exec("SELECT id FROM league_jobs WHERE kind = 'suspensions'")
        .toArray(),
    }));
  async function server(on: boolean) {
    await workshop().bootstrap(guildId);
    await inShop((sql, storage) => {
      sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Ice Owls')",
      );
      sql.exec(
        "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
        TEAM_ROLE,
      );
      for (const [id, discord, roles] of [
        ["cap", captain.id, captain.roles],
        ["p1", "100000000000000301", [TEAM_ROLE]],
      ] as const) {
        sql.exec(
          "INSERT OR IGNORE INTO people (id, name) VALUES (?, ?)",
          id,
          id,
        );
        sql.exec(
          "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
          discord,
          id,
          JSON.stringify(roles),
        );
      }
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES ('t1', 'khl', '9941', '2143', '11260', 'm', ?, 'auto')",
        Math.floor(Date.now() / 1000),
      );
      storage.kv.put("guild-id", guildId);
      storage.kv.put("settings", {
        ...(storage.kv.get<object>("settings") ?? {}),
        timeZone: ZONE,
        captainRoleId: CAPTAIN_ROLE,
        team: {},
      });
      const now = Math.floor(Date.now() / 1000);
      // Two played games, one coming up; one suspended game owed from before the first.
      for (const [id, at, status, confirmed] of [
        ["gA", now - 7200, "final", now - 3600],
        ["gB", now - 3600, "final", now - 1800],
        ["gF", now + 86_400, "scheduled", null],
      ] as const)
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, roll_call_confirmed_at, created_at, updated_at)
           VALUES (?, 't1', ?, ?, ?, '2030-01-01', '12:00', 'Wolves', 'manual', ?, ?, 0, 0)`,
          id,
          at,
          at + 3600,
          ZONE,
          status,
          confirmed,
        );
      // The league game that makes the link active, so the suspensions list is planned.
      sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES ('gL', 't1', 'khl', '9941', '2143', '53470', ?, ?, ?, '2030-02-01', '12:00', 'Orcas', 'league', 'scheduled', 0, 0)`,
        now + 30 * 86_400,
        now + 30 * 86_400 + 3600,
        ZONE,
      );
      storage.kv.put("modules", { team: { on, at: 0, by: "test" } });
    });
    // The suspension and its served rows are entered while Teams is on, as a manager would.
    await inShop((sql) => {
      sql.exec(
        "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at) VALUES ('s0', 'p1', 't1', 'entered', 'active', '2029-12-31', 1, 'm', 0)",
      );
      recountPerson(sql, "p1", Math.floor(Date.now() / 1000));
    });
  }

  it("with Teams on, each of those entry points changes something", async () => {
    await server(true);
    expect(await state()).toMatchObject({
      served: [{ person_id: "p1", game_id: "gA", state: "served" }],
    });
    const before = await state();
    expect(await request(asked.add)).toHaveProperty("result");
    expect(await request(asked.edit)).toHaveProperty("result");
    expect(await here()).toHaveProperty("result");
    expect(await request(asked.suspend)).toHaveProperty("result");
    await runDurableObjectAlarm(workshop());
    const after = await state();
    expect(after.games).toHaveLength(before.games.length + 1);
    expect(after.games).toContainEqual({ id: "gF", opponent: "Orcas" });
    expect(after.served).not.toEqual(before.served);
    expect(after.suspensions).toHaveLength(2);
    expect(after.jobs).not.toEqual([]);
  });

  it("refuses a game added or changed, a Game Day mark and a suspension, and the alarm plans and sends nothing", async () => {
    await server(false);
    const before = await state();
    expect(before.served).toHaveLength(1);
    const off = { error: "Teams are off." };
    expect(await request(asked.add)).toEqual(off);
    expect(await request(asked.edit)).toEqual(off);
    expect(await here()).toEqual({ ...off, code: "teams-off" });
    expect(await request(asked.suspend)).toEqual(off);
    outbound.mockClear();
    await runDurableObjectAlarm(workshop());
    expect(await state()).toEqual(before);
    // The server's member sync still reads Discord; no league page is asked for and no message is written.
    const sent = outbound.mock.calls.filter(([input, init]) => {
      const url = String(input instanceof Request ? input.url : input);
      return !url.includes("/members?") || (init?.method ?? "GET") !== "GET";
    });
    expect(sent).toEqual([]);
  });
});
