import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import {
  applyDisciplineAction,
  leagueLinkConfirmed,
  recountAll,
} from "../src/team/discipline";
import type { Who } from "../src/team/games";
import type { LeagueSheetRecord, Side } from "../src/team/league/provider";
import { applySheet } from "../src/team/league/sheet";
import { decideReview, planJobs } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import {
  applyPenalties,
  expireWarnings,
  type PenaltyGame,
} from "../src/team/penalties";
import { seedRules } from "../src/team/rules/store";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
const LATER = Date.UTC(2030, 0, 12, 20) / 1000;
const NOW = Date.UTC(2030, 0, 6, 20) / 1000;
const LEAGUE = "9941";
const SEASON = "77";
const OURS = "9939";
const ROLE = "200000000000000001";
const SIDE: Side = "away";

type Pen = {
  player: string | null;
  infraction?: string;
  seconds?: number | null;
  period?: string;
};
type Ctx = {
  core: Core;
  sql: SqlStorage;
  team: string;
  game: (id: string, date: string) => PenaltyGame;
  apply: (
    game: PenaltyGame,
    source: "league" | "upload",
    rows: Pen[],
    now?: number,
    players?: LeagueSheetRecord["players"],
  ) => void;
  sheet: (
    game: PenaltyGame,
    rows: Pen[],
    players?: LeagueSheetRecord["players"],
    summary?: boolean,
  ) => LeagueSheetRecord;
  enter: (person: string, date: string, now: number) => string;
  rows: (game?: string) => Record<string, unknown>[];
  events: () => Record<string, unknown>[];
};

let sequence = 0;
async function inServer<T>(body: (ctx: Ctx) => Promise<T> | T): Promise<T> {
  const stub = namespace().getByName(`team-penalties-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    seedRules(state.storage);
    const sql = state.storage.sql;
    const team = new Profiles(sql).saveTeam({ name: "Ice Owls" });
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, 'khl', ?, ?, ?, 'm', 0, 'auto')",
      team,
      LEAGUE,
      SEASON,
      OURS,
    );
    sql.exec(
      "INSERT INTO league_seasons (provider, league_ref, season_ref, started_at, started_by, discovered_at) VALUES ('khl', ?, ?, 1, 'm', 0)",
      LEAGUE,
      SEASON,
    );
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
      team,
      ROLE,
    );
    for (const [id, name, ref] of [
      ["a", "Player 29", "900029"],
      ["b", "Player 30", "900030"],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        `1000000000000004${id.charCodeAt(0)}`,
        id,
        JSON.stringify([ROLE]),
      );
      sql.exec(
        "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', ?, ?, ?, 0)",
        LEAGUE,
        ref,
        name,
      );
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'm', 0)",
        team,
        id,
      );
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, ?, 'm', 0)",
        id,
        LEAGUE,
        ref,
      );
    }
    const core = { storage: state.storage } as unknown as Core;
    const game = (id: string, date: string): PenaltyGame => {
      const at = Date.parse(`${date}T18:00:00Z`) / 1000;
      sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, opponent_ref, home, source, status, created_at, updated_at)
         VALUES (?, ?, 'khl', ?, ?, ?, ?, ?, 'America/Los_Angeles', ?, '10:00', 'Orcas', '15309', 0, 'league', 'final', 0, 0)`,
        id,
        team,
        LEAGUE,
        SEASON,
        `ref-${id}`,
        at,
        at + 3600,
        date,
      );
      return {
        id,
        team_id: team,
        provider: "khl",
        league_ref: LEAGUE,
        game_ref: `ref-${id}`,
      };
    };
    const sheet: Ctx["sheet"] = (g, rows, players = [], summary = true) => ({
      gameRef: g.game_ref,
      pages: { summary, scoresheet: false, teamStats: false },
      teams: [],
      dressed: [],
      players,
      goalies: [],
      goals: [],
      penalties: rows.map((row, index) => ({
        seq: index + 1,
        side: SIDE,
        playerRef: row.player,
        period: row.period ?? "1",
        clock: "10:00",
        infraction: row.infraction ?? "Tripping",
        seconds: row.seconds === undefined ? 120 : row.seconds,
      })),
    });
    const apply: Ctx["apply"] = (g, source, rows, now = NOW, players = []) =>
      state.storage.transactionSync(() =>
        applyPenalties(core, g, sheet(g, rows, players), SIDE, source, now),
      );
    const manager: Who = {
      access: { manager: true },
      actorId: "100000000000000300",
      rank: () => null,
    };
    const enter: Ctx["enter"] = (person, date, now) =>
      state.storage.transactionSync(
        () =>
          applyDisciplineAction(
            {
              sql,
              who: manager,
              personId: undefined,
              now,
              zone: "America/Los_Angeles",
            },
            {
              action: "susp-add",
              teamId: team,
              personId: person,
              date,
              games: 2,
            },
          ).suspensionId as string,
      );
    return body({
      core,
      sql,
      team,
      game,
      apply,
      sheet,
      enter,
      rows: (id) =>
        sql
          .exec(
            `SELECT id, game_id, seq, player_ref, person_id, sheet_name, class, source, pim_mismatch, superseded_at FROM penalties ${id ? "WHERE game_id = ?" : "WHERE ? IS NULL"} ORDER BY game_id, source, seq`,
            id ?? null,
          )
          .toArray(),
      events: () =>
        sql
          .exec(
            "SELECT id, kind, person_id, ordinal, minimum, open_ended, league_decides, warning, suspension_id, version FROM discipline_events ORDER BY id",
          )
          .toArray(),
    });
  });
}

const THREE: Pen[] = [
  { player: "900029" },
  { player: "900029" },
  { player: "900029" },
];
const FIGHT: Pen[] = [
  { player: "900029", infraction: "Fighting", seconds: 300 },
];
const MINOR: Pen[] = [{ player: "900029", seconds: 120 }];
const live = (rows: Record<string, unknown>[]) =>
  rows.filter((r) => r.superseded_at === null);

describe("penalties from a league sheet", () => {
  it("stores one row per penalty, with the class inferred and the person left to the player link", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "league", [
        { player: "900029", infraction: "Hooking", seconds: 120 },
        { player: "900030", infraction: "Fighting", seconds: 300 },
        { player: null, infraction: "Too many men", seconds: 120 },
      ]);
      expect(c.rows("g1")).toMatchObject([
        { seq: 1, class: "minor", person_id: null, source: "league" },
        { seq: 2, class: "major", source: "league" },
        { seq: 3, class: "bench", player_ref: null },
      ]);
    });
  });

  it("the same sheet twice writes nothing and creates no second penalty or event", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "league", THREE);
      const rows = c.rows();
      const events = c.events();
      expect(events).toHaveLength(1);
      c.apply(g, "league", THREE, NOW + 60);
      c.apply(g, "league", THREE, NOW + 120);
      expect(c.rows()).toEqual(rows);
      expect(c.events()).toEqual(events);
    });
  });

  it("a corrected sheet replaces the rows and drops an event it no longer supports", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "league", THREE);
      c.apply(g, "league", THREE.slice(0, 2), NOW + 3600);
      expect(c.rows("g1")).toHaveLength(2);
      expect(c.events()).toEqual([]);
    });
  });

  it("a corrected sheet withdraws an open warning, and the same event returning is open again, not a second one", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "league", FIGHT);
      expect(c.events()).toMatchObject([{ kind: "major", warning: "open" }]);
      c.apply(g, "league", MINOR, NOW + 10);
      expect(c.events()).toMatchObject([{ warning: "withdrawn" }]);
      c.apply(g, "league", FIGHT, NOW + 20);
      expect(c.events()).toHaveLength(1);
      expect(c.events()).toMatchObject([{ warning: "open" }]);
    });
  });

  it("a sheet without the summary page changes nothing", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      applyPenalties(
        c.core,
        g,
        c.sheet(g, MINOR, [], false),
        SIDE,
        "league",
        NOW,
      );
      expect(c.rows()).toEqual([]);
    });
  });
});

describe("early warnings", () => {
  it("opens for a major and never creates a suspension", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      expect(c.events()).toMatchObject([
        { id: "major:g1:a:1", warning: "open", minimum: 2, league_decides: 1 },
      ]);
      expect(c.sql.exec("SELECT COUNT(*) AS n FROM suspensions").one().n).toBe(
        0,
      );
    });
  });

  it("the first and second three-penalty games expect no suspension and so no warning", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "league", THREE);
      c.apply(c.game("g2", "2030-02-05"), "league", THREE);
      c.apply(c.game("g3", "2030-03-05"), "league", THREE);
      expect(c.events()).toMatchObject([
        { ordinal: 1, minimum: null, warning: null },
        { ordinal: 2, minimum: null, warning: null },
        { ordinal: 3, minimum: 1, warning: "open" },
      ]);
    });
  });

  it("a suspension of the player within 14 days publishes the warning", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      const id = c.enter("a", "2030-01-10", LATER);
      expect(c.events()).toMatchObject([
        { warning: "published", suspension_id: id },
      ]);
    });
  });

  it("one suspension closes one warning", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      c.apply(c.game("g2", "2030-01-06"), "league", FIGHT);
      c.enter("a", "2030-01-10", LATER);
      expect(c.events().map((e) => e.warning)).toEqual(["published", "open"]);
    });
  });

  it("a suspension past 14 days does not close it", async () => {
    await inServer((c) => {
      const later = Date.UTC(2030, 0, 20, 20) / 1000;
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      c.enter("a", "2030-01-20", later);
      expect(c.events()).toMatchObject([{ warning: "open" }]);
    });
  });

  it("expires after 14 days and is kept; the same sheet does not open it again", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "league", FIGHT);
      expireWarnings(c.sql, Date.UTC(2030, 0, 19, 20) / 1000);
      expect(c.events()).toMatchObject([{ warning: "open" }]);
      expireWarnings(c.sql, Date.UTC(2030, 0, 20, 20) / 1000);
      expect(c.events()).toMatchObject([{ warning: "expired" }]);
      c.apply(g, "league", FIGHT, NOW + 5 * DAY);
      expect(c.events()).toMatchObject([{ warning: "expired" }]);
    });
  });

  it("a link confirmed later evaluates the player", async () => {
    await inServer((c) => {
      c.sql.exec("DELETE FROM player_league_links WHERE person_id = 'a'");
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      expect(c.events()).toEqual([]);
      c.sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('a', 'khl', ?, '900029', 'm', 0)",
        LEAGUE,
      );
      leagueLinkConfirmed(c.sql, "khl", LEAGUE, "900029", NOW);
      expect(c.events()).toMatchObject([{ person_id: "a", warning: "open" }]);
    });
  });

  it("a rule value change re-evaluates every player", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      c.sql.exec(
        "UPDATE rule_values SET value = '{\"games\":3}' WHERE key = 'major_minimum'",
      );
      recountAll(c.sql, NOW);
      expect(c.events()).toMatchObject([{ minimum: 3, version: 1 }]);
    });
  });

  it("plans one extra suspensions fetch 2 h after a warning opened, and none once it is closed", async () => {
    await inServer((c) => {
      c.sql.exec(
        "INSERT INTO league_suspension_rows (provider, league_ref, league_key, player_ref, league_team_ref, season_ref, on_date, games, first_seen, last_seen) VALUES ('khl', ?, 'z', '1', '1', ?, '2030-01-01', 1, 0, 0)",
        LEAGUE,
        SEASON,
      );
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      const gate = { scope: "full", disallowed: [] } as const;
      planJobs(c.core, NOW, gate);
      const warn = () =>
        c.sql
          .exec<{ id: string; due_at: number; cls: number }>(
            "SELECT id, due_at, cls FROM league_jobs WHERE id LIKE 'suspensions:%:w:%' ORDER BY id",
          )
          .toArray();
      expect(warn()).toEqual([
        {
          id: `suspensions:khl:${LEAGUE}:w:g1:${NOW + 7200}:p1`,
          due_at: NOW + 7200,
          cls: 2,
        },
      ]);
      planJobs(c.core, NOW + 60, gate);
      expect(warn()).toHaveLength(1);
      c.sql.exec("UPDATE discipline_events SET warning = 'published'");
      planJobs(c.core, NOW + 120, gate);
      expect(warn()).toEqual([]);
    });
  });

  it("plans no extra fetch while no warning is open", async () => {
    await inServer((c) => {
      c.sql.exec(
        "INSERT INTO league_suspension_rows (provider, league_ref, league_key, player_ref, league_team_ref, season_ref, on_date, games, first_seen, last_seen) VALUES ('khl', ?, 'z', '1', '1', ?, '2030-01-01', 1, 0, 0)",
        LEAGUE,
        SEASON,
      );
      c.apply(c.game("g1", "2030-01-05"), "league", THREE);
      planJobs(c.core, NOW, { scope: "full", disallowed: [] });
      expect(
        c.sql
          .exec("SELECT 1 FROM league_jobs WHERE id LIKE 'suspensions:%:w:%'")
          .toArray(),
      ).toEqual([]);
    });
  });
});

describe("sources", () => {
  const upload: Pen[] = [
    { player: "name:player 29", infraction: "Tripping", seconds: 120 },
    { player: "name:player 30", infraction: "Fighting", seconds: 300 },
  ];
  const league: Pen[] = [
    { player: "900029", infraction: "Tripping", seconds: 120 },
    { player: "900030", infraction: "Fighting", seconds: 300 },
  ];
  const held = (c: Ctx) =>
    c.sql
      .exec<{ id: string; decision: string | null }>(
        "SELECT id, decision FROM league_review WHERE kind = 'penalties'",
      )
      .toArray();
  const captain: Who = {
    access: { manager: false },
    actorId: "cap",
    rank: () => "captain",
  };

  it("an upload stores rows of its own with the person matched by name", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "upload", upload);
      expect(c.rows("g1")).toMatchObject([
        {
          id: "upload:g1:1",
          source: "upload",
          person_id: "a",
          class: "minor",
        },
        { id: "upload:g1:2", source: "upload", person_id: "b" },
      ]);
    });
  });

  it("the league replaces identical upload rows", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "upload", upload);
      c.apply(g, "league", league);
      expect(held(c)).toEqual([]);
      expect(live(c.rows("g1")).map((r) => r.source)).toEqual([
        "league",
        "league",
      ]);
    });
  });

  it("differences are held, the upload stands, and a corrected league sheet updates the row in place", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "upload", upload);
      c.apply(g, "league", league.slice(0, 1));
      const [row] = held(c);
      expect(held(c)).toHaveLength(1);
      expect(live(c.rows("g1")).every((r) => r.source === "upload")).toBe(true);
      c.apply(g, "league", league.slice(0, 1), NOW + 10);
      expect(held(c)).toHaveLength(1);
      c.apply(g, "league", league, NOW + 20);
      expect(held(c)).toEqual([{ id: row?.id, decision: "closed" }]);
      expect(live(c.rows("g1")).every((r) => r.source === "league")).toBe(true);
    });
  });

  it("Use league applies the held rows and Keep is not raised again", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "upload", upload);
      c.apply(g, "league", league.slice(0, 1));
      const [row] = held(c);
      decideReview(
        c.sql,
        captain,
        NOW,
        row?.id as string,
        "apply",
        undefined,
        c.core,
      );
      expect(live(c.rows("g1")).map((r) => [r.source, r.seq])).toEqual([
        ["league", 1],
      ]);
    });
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "upload", upload);
      c.apply(g, "league", league.slice(0, 1));
      const [row] = held(c);
      decideReview(c.sql, captain, NOW, row?.id as string, "keep");
      c.apply(g, "league", league.slice(0, 1), NOW + 30);
      expect(
        c.sql
          .exec(
            "SELECT 1 FROM league_review WHERE kind = 'penalties' AND decision IS NULL",
          )
          .toArray(),
      ).toEqual([]);
      expect(live(c.rows("g1")).every((r) => r.source === "upload")).toBe(true);
    });
  });

  it("an upload never touches a game the league already has rows for", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "league", league);
      const before = c.rows("g1");
      c.apply(g, "upload", upload);
      expect(c.rows("g1")).toEqual(before);
    });
  });

  it("an upload applied twice and then corrected keeps one row per place", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "upload", upload);
      c.apply(g, "upload", upload);
      expect(c.rows("g1")).toHaveLength(2);
      c.apply(g, "upload", upload.slice(0, 1));
      expect(c.rows("g1")).toHaveLength(1);
    });
  });
});

describe("PIM cross-check", () => {
  const players = (pim: number): LeagueSheetRecord["players"] => [
    {
      side: SIDE,
      playerRef: "900029",
      name: "Player 29",
      number: "29",
      goals: 0,
      assists: 0,
      pim,
    },
  ];
  const two: Pen[] = [
    { player: "900029", seconds: 120 },
    { player: "900029", seconds: 120 },
  ];
  it("flags a player whose minutes do not add up to the printed PIM", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "league", two, NOW, players(3));
      expect(c.rows("g1").map((r) => r.pim_mismatch)).toEqual([1, 1]);
      c.apply(g, "league", two, NOW + 5, players(4));
      expect(c.rows("g1").map((r) => r.pim_mismatch)).toEqual([0, 0]);
    });
  });
  it("skips bench minors, rows with no minutes and players off the stats", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(
        g,
        "league",
        [
          { player: null, seconds: 120 },
          { player: "900030", seconds: 120 },
          { player: "900029", seconds: null },
        ],
        NOW,
        players(2),
      );
      expect(c.rows("g1").map((r) => r.pim_mismatch)).toEqual([0, 0, 0]);
    });
  });
  it("does nothing without the team stats", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "league", MINOR);
      expect(c.rows("g1").map((r) => r.pim_mismatch)).toEqual([0]);
    });
  });
});

describe("applySheet", () => {
  it("applies the same league sheet twice without a second penalty or event", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      const sheet = {
        ...c.sheet(g, THREE),
        pages: { summary: true, scoresheet: true, teamStats: true },
      };
      const row = c.sql
        .exec(
          "SELECT id, team_id, provider, league_ref, season_ref, game_ref, home, opponent_ref, roll_call_confirmed_at FROM games WHERE id = 'g1'",
        )
        .one() as never;
      for (let i = 0; i < 3; i++)
        applySheet(c.core, row, sheet, "league", true, NOW + i);
      expect(c.rows("g1")).toHaveLength(3);
      expect(c.events()).toHaveLength(1);
    });
  });
});
