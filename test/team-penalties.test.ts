import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import {
  applyDisciplineAction,
  disciplineView,
  leagueLinkConfirmed,
  recountAll,
  recountChangedRules,
  recountRulebookTeam,
} from "../src/team/discipline";
import {
  applyWarningAction,
  type WarningAction,
} from "../src/team/discipline-warning";
import { addGame, deleteGame, type Who } from "../src/team/games";
import type { LeagueSheetRecord, Side } from "../src/team/league/provider";
import { applySheet, uploadSheet } from "../src/team/league/sheet";
import { decideReview, planJobs } from "../src/team/league/sync";
import { uploadProvider } from "../src/team/league/upload";
import { DEFAULT_CHOICES, linkAccount, unlinkAccount } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import {
  applyPenalties,
  expireWarnings,
  type PenaltyGame,
} from "../src/team/penalties";
import { KHL_2026_09_15 } from "../src/team/rules/seed/khl-2026-09-15";
import { seedRules } from "../src/team/rules/store";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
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
  manager: Who;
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
  manual: (date: string) => string;
  adopt: (league: string, manual: string) => void;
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
    // This fixture league measures repeats on a rolling year.
    sql.exec(
      "UPDATE rule_values SET value=?, set_by='league' WHERE rule_set_id=? AND key='window_months'",
      JSON.stringify({ months: 12, rolling: true }),
      KHL_2026_09_15.id,
    );
    const team = new Profiles(sql).saveTeam({ name: "Ice Owls" });
    chooseBook(sql, team);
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
      sections: {
        goals: summary,
        dressed: false,
        stats: false,
        penalties: summary,
      },
      complete: true,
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
    const manualGame: Ctx["manual"] = (date) =>
      addGame(
        sql,
        manager,
        "America/Los_Angeles",
        Date.parse(date) / 1000 - DAY,
        {
          teamId: team,
          date,
          time: "10:00",
        },
      ).id;
    const adopt: Ctx["adopt"] = (league, manualId) => {
      const review = crypto.randomUUID();
      sql.exec(
        "INSERT INTO league_review (id, game_id, team_id, kind, subject, detail, created_at, updated_at) VALUES (?, ?, ?, 'adopt', ?, ?, 0, 0)",
        review,
        league,
        team,
        `game:${league}`,
        JSON.stringify({ yours: [manualId] }),
      );
      state.storage.transactionSync(() =>
        decideReview(sql, manager, NOW + 60, review, "apply", manualId),
      );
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
      manager,
      game,
      manual: manualGame,
      adopt,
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
      const revision = () =>
        c.sql
          .exec<{ r: number }>(
            "SELECT gameday_revision AS r FROM games WHERE id = 'g1'",
          )
          .one().r;
      const moved = revision();
      c.apply(g, "league", THREE, NOW + 60);
      c.apply(g, "league", THREE, NOW + 120);
      expect(revision()).toBe(moved);
      expect(c.rows()).toEqual(rows);
      expect(c.events()).toEqual(events);
    });
  });

  it("a class someone picked survives the same sheet again, and a class the league states replaces it", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      const odd = [{ player: "900029", infraction: "Zzz", seconds: null }];
      c.apply(g, "league", odd);
      expect(c.rows("g1")).toMatchObject([{ class: "unknown" }]);
      c.sql.exec("UPDATE penalties SET class = 'major' WHERE game_id = 'g1'");
      c.apply(g, "league", odd, NOW + 60);
      expect(c.rows("g1")).toMatchObject([{ class: "major" }]);
      c.apply(
        g,
        "league",
        [{ player: "900029", infraction: "Hooking", seconds: 120 }],
        NOW + 120,
      );
      expect(c.rows("g1")).toMatchObject([{ class: "minor" }]);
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

  it("a sheet without a penalties section changes nothing, from either source", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      for (const source of ["league", "upload"] as const)
        applyPenalties(
          c.core,
          g,
          c.sheet(g, MINOR, [], false),
          SIDE,
          source,
          NOW,
        );
      expect(c.rows()).toEqual([]);
    });
  });
});

describe("early warnings", () => {
  it("keeps a match under review until the league decides whether to suspend the player", async () => {
    await inServer((c) => {
      c.sql.exec(
        "UPDATE rule_values SET value=?, set_by='league' WHERE key='match_minimum'",
        JSON.stringify({ games: 1, ifSuspended: true, openEnded: true }),
      );
      const game = c.game("g1", "2030-01-05");
      c.apply(game, "league", [
        { player: "900029", infraction: "Match penalty", seconds: 300 },
      ]);
      const expected = {
        kind: "match",
        minimum: null,
        open_ended: 1,
        warning: "open",
      };
      expect(c.events()).toContainEqual(expect.objectContaining(expected));
      recountAll(c.sql, NOW);
      expect(c.events()).toContainEqual(expect.objectContaining(expected));
      expect(c.sql.exec("SELECT COUNT(*) AS n FROM suspensions").one().n).toBe(
        0,
      );
    });
  });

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

  it("one suspension closes the warnings of one game: the most recent one before its date", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      c.apply(c.game("g2", "2030-01-06"), "league", FIGHT);
      c.enter("a", "2030-01-10", LATER);
      expect(c.events().map((e) => e.warning)).toEqual(["open", "published"]);
    });
  });

  it("a suspension on day 9 belongs to the game of day 8, not the earlier one it also falls within", async () => {
    await inServer((c) => {
      const at = Date.UTC(2030, 0, 14, 20) / 1000;
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      c.apply(
        c.game("g2", "2030-01-12"),
        "league",
        FIGHT,
        Date.UTC(2030, 0, 12, 20) / 1000,
      );
      c.enter("a", "2030-01-13", at);
      expect(c.events()).toMatchObject([
        { id: "major:g1:a:1", warning: "open" },
        { id: "major:g2:a:1", warning: "published" },
      ]);
    });
  });

  it("every warning of the game a suspension closes is closed with it", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "league", [
        ...FIGHT,
        { player: "900029", infraction: "Match penalty", seconds: 300 },
      ]);
      expect(c.events().map((e) => e.kind)).toEqual(["major", "match"]);
      const id = c.enter("a", "2030-01-10", LATER);
      expect(c.events()).toMatchObject([
        { warning: "published", suspension_id: id },
        { warning: "published", suspension_id: id },
      ]);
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
        "UPDATE rule_values SET value = '{\"games\":3}' ,set_by='admin' WHERE key = 'major_minimum'",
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

  const onDiscord = (c: Ctx, person: string, name: string) =>
    c.sql.exec(
      "INSERT INTO members (id, name) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name",
      `1000000000000004${person.charCodeAt(0)}`,
      name,
    );

  it("a teammate who takes a player's name on Discord does not take the penalty off them", () =>
    inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "upload", upload.slice(0, 1));
      expect(c.rows("g1")).toMatchObject([{ person_id: "a" }]);
      onDiscord(c, "b", " PLAYER  29 ");
      c.apply(g, "upload", upload.slice(0, 1));
      c.apply(c.game("g2", "2030-01-06"), "upload", upload.slice(0, 1));
      expect(c.rows()).toMatchObject([{ person_id: "a" }, { person_id: "a" }]);
    }));

  it("an upload finds a player known only by a Discord name", () =>
    inServer((c) => {
      c.sql.exec("UPDATE people SET name = '' WHERE id = 'a'");
      c.sql.exec("DELETE FROM player_league_links WHERE person_id = 'a'");
      onDiscord(c, "a", "Player 29");
      c.apply(c.game("g1", "2030-01-05"), "upload", upload.slice(0, 1));
      expect(c.rows("g1")).toMatchObject([{ person_id: "a" }]);
    }));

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

describe("uploaded game sheets", () => {
  const file = (...lines: string[]) =>
    uploadProvider.parse(
      { kind: "upload", seasonRef: SEASON },
      [
        {
          key: "upload",
          status: 200,
          body: lines.join("\n"),
          fetchedAt: 0,
          fromCache: false,
        },
      ],
      { seasonRef: SEASON, leagueTeamRef: OURS, gameRef: "ref-g1", side: SIDE },
    ).sheet as LeagueSheetRecord;

  it("a corrected file without the penalty removes it and withdraws what it raised", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      const send = (now: number, ...lines: string[]) =>
        c.core.storage.transactionSync(() =>
          uploadSheet(c.core, g.id, c.team, file(...lines), now),
        );
      send(
        NOW,
        "player,Player 29,29,0,0,5",
        "penalty,Player 29,1,6:00,Fighting,5",
      );
      expect(live(c.rows("g1"))).toMatchObject([{ person_id: "a" }]);
      expect(c.events()).toMatchObject([{ person_id: "a", warning: "open" }]);
      send(NOW + 60, "player,Player 29,29,0,0,0");
      expect(live(c.rows("g1"))).toEqual([]);
      expect(c.events()).not.toMatchObject([{ warning: "open" }]);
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
        sections: { goals: true, dressed: true, stats: true, penalties: true },
      };
      const row = c.sql
        .exec(
          "SELECT id, team_id, provider, league_ref, season_ref, game_ref, home, opponent_ref, roll_call_confirmed_at FROM games WHERE id = 'g1'",
        )
        .one() as never;
      for (let i = 0; i < 3; i++)
        applySheet(c.core, row, sheet, "league", NOW + i);
      expect(c.rows("g1")).toHaveLength(3);
      expect(c.events()).toHaveLength(1);
    });
  });
});

const gate = { scope: "full", disallowed: [] } as const;
const OLD = Date.UTC(2030, 0, 25, 20) / 1000;
/** The warn jobs the planner has queued after reading the suspensions list once. */
const warnJobs = (c: Ctx, now: number) => {
  c.sql.exec(
    "INSERT OR IGNORE INTO league_suspension_rows (provider, league_ref, league_key, player_ref, league_team_ref, season_ref, on_date, games, first_seen, last_seen) VALUES ('khl', ?, 'z', '1', '1', ?, '2030-01-01', 1, 0, 0)",
    LEAGUE,
    SEASON,
  );
  planJobs(c.core, now, gate);
  return c.sql
    .exec<{ id: string }>(
      "SELECT id FROM league_jobs WHERE id LIKE 'suspensions:%:w:%'",
    )
    .toArray();
};

describe("a dismissed warning", () => {
  const act = (
    c: Ctx,
    action: WarningAction,
    now = NOW,
    extra: Record<string, unknown> = {},
  ) => {
    const [event] = c.sql
      .exec<{ id: string; version: number }>(
        "SELECT id, version FROM discipline_events WHERE kind = 'major'",
      )
      .toArray();
    return c.core.storage.transactionSync(() =>
      applyWarningAction(
        c.core,
        {
          sql: c.sql,
          who: c.manager,
          personId: undefined,
          now,
          zone: "America/Los_Angeles",
        },
        action,
        { id: event?.id, expectedVersion: event?.version, ...extra },
      ),
    );
  };
  const view = (c: Ctx, now = NOW) =>
    disciplineView(c.sql, c.manager, c.team, {
      now,
      zone: "America/Los_Angeles",
    });
  const state = (c: Ctx) =>
    c.sql
      .exec(
        "SELECT warning, dismiss_reason, decided_by, decided_at FROM discipline_events WHERE kind = 'major'",
      )
      .one();
  const log = (c: Ctx) =>
    c.sql
      .exec(
        "SELECT before, after, actor_id, at FROM team_audit WHERE subject LIKE 'discipline-warning:%' ORDER BY id",
      )
      .toArray();
  const open = (c: Ctx) => {
    const g = c.game("g1", "2030-01-05");
    c.apply(g, "league", FIGHT);
    return g;
  };

  it("counts nowhere, says who and when, and can be brought back", async () => {
    await inServer((c) => {
      open(c);
      act(c, "warning-dismiss");
      expect(state(c)).toEqual({
        warning: "dismissed",
        dismiss_reason: null,
        decided_by: c.manager.actorId,
        decided_at: NOW,
      });
      expect(view(c)?.warnings).toEqual([]);
      expect(view(c)?.record).toMatchObject([{ majors: 1, likely: false }]);
      expect(view(c)?.dismissed).toMatchObject([
        { personId: "a", at: NOW, version: 1 },
      ]);
      act(c, "warning-restore", NOW + 60);
      expect(state(c)).toMatchObject({ warning: "open", decided_by: null });
      expect(view(c)?.warnings).toMatchObject([{ personId: "a", version: 2 }]);
      expect(view(c)?.dismissed).toEqual([]);
      expect(log(c)).toEqual([
        {
          before: "open",
          after: "dismissed",
          actor_id: c.manager.actorId,
          at: NOW * 1000,
        },
        {
          before: "dismissed",
          after: "open",
          actor_id: c.manager.actorId,
          at: (NOW + 60) * 1000,
        },
      ]);
    });
  });

  it("stays dismissed while the sheet says the same", async () => {
    await inServer((c) => {
      const g = open(c);
      act(c, "warning-dismiss");
      c.apply(g, "league", FIGHT, NOW + 60);
      recountAll(c.sql, NOW + 120);
      expect(state(c)).toMatchObject({ warning: "dismissed" });
    });
  });

  it("opens again when the sheet is corrected", async () => {
    await inServer((c) => {
      const g = open(c);
      act(c, "warning-dismiss");
      c.apply(
        g,
        "league",
        [{ player: "900029", infraction: "Spearing", seconds: 300 }],
        NOW + 60,
      );
      expect(state(c)).toEqual({
        warning: "open",
        dismiss_reason: null,
        decided_by: null,
        decided_at: null,
      });
    });
  });

  const SPEAR: Pen[] = [
    { player: "900029", infraction: "Spearing", seconds: 300 },
  ];
  const version = (c: Ctx) =>
    c.sql
      .exec<{ version: number }>(
        "SELECT version FROM discipline_events WHERE kind = 'major'",
      )
      .one().version;

  it("moves the version of an open warning when the sheet is corrected", async () => {
    await inServer((c) => {
      const g = open(c);
      const seen = version(c);
      c.apply(g, "league", SPEAR, NOW + 60);
      expect(version(c)).toBeGreaterThan(seen);
      expect(() =>
        act(c, "warning-dismiss", NOW + 60, { expectedVersion: seen }),
      ).toThrow("This warning changed. Reload and try again.");
    });
  });

  it("opens again, as the log says, when a rule change raises the suspension", async () => {
    await inServer((c) => {
      open(c);
      act(c, "warning-dismiss");
      recountChangedRules(c.sql, NOW + 30);
      expect(state(c)).toMatchObject({ warning: "dismissed" });
      c.sql.exec(
        "UPDATE rule_values SET value = '{\"games\":3}', set_by='admin' WHERE key = 'major_minimum'",
      );
      recountChangedRules(c.sql, NOW + 60);
      expect(state(c)).toEqual({
        warning: "open",
        dismiss_reason: null,
        decided_by: null,
        decided_at: null,
      });
      expect(log(c).at(-1)).toEqual({
        before: "dismissed",
        after: "open",
        actor_id: "system",
        at: (NOW + 60) * 1000,
      });
    });
  });

  it("lists a dismissal only while it can be brought back", async () => {
    await inServer((c) => {
      const g = open(c);
      act(c, "warning-dismiss");
      expect(view(c)?.dismissed).toHaveLength(1);
      expect(view(c, NOW + 30 * DAY)?.dismissed).toEqual([]);
      c.apply(g, "league", MINOR, NOW + 60);
      expect(view(c)?.dismissed).toEqual([]);
      c.apply(g, "league", FIGHT, NOW + 120);
      expect(view(c)?.dismissed).toHaveLength(1);
    });
  });

  it("reopens one dismissed before its facts were kept", async () => {
    await inServer((c) => {
      const g = open(c);
      act(c, "warning-dismiss");
      c.sql.exec("UPDATE discipline_events SET facts = NULL");
      c.sql.exec(
        `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, basis, warning, opened_at)
         VALUES ('bad', 'major', 'b', ?, 'g1', '2030-01-05', 1, 'x', 'dismissed', 0)`,
        c.team,
      );
      c.sql.exec(
        "DELETE FROM _migrations WHERE name = 'team-0074-warning-facts'",
      );
      runMigrations(c.core.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      expect(
        c.sql
          .exec("SELECT facts FROM discipline_events WHERE id = 'bad'")
          .one(),
      ).toEqual({ facts: null });
      c.sql.exec("DELETE FROM discipline_events WHERE id = 'bad'");
      c.apply(g, "league", SPEAR, NOW + 60);
      expect(state(c)).toMatchObject({ warning: "open" });
    });
  });

  it("does not hide another penalty", async () => {
    await inServer((c) => {
      const g = open(c);
      act(c, "warning-dismiss");
      c.apply(g, "league", [...FIGHT, ...FIGHT], NOW + 60);
      expect(view(c)?.warnings).toHaveLength(1);
      expect(view(c)?.dismissed).toHaveLength(1);
    });
  });

  it("does not hide the league's ruling", async () => {
    await inServer((c) => {
      open(c);
      act(c, "warning-dismiss");
      const id = c.enter("a", "2030-01-08", NOW + 3 * DAY);
      expect(c.events()).toMatchObject([
        { warning: "published", suspension_id: id },
      ]);
      expect(() => act(c, "warning-restore")).toThrow("Already a suspension");
      expect(() => act(c, "warning-dismiss")).toThrow("Already a suspension");
    });
  });

  it("answers plainly and changes nothing when it cannot be done", async () => {
    await inServer((c) => {
      const g = open(c);
      expect(() => act(c, "warning-restore")).toThrow("Not dismissed");
      expect(() =>
        act(c, "warning-dismiss", NOW, { expectedVersion: 99 }),
      ).toThrow("This warning changed. Reload and try again.");
      expect(() => act(c, "warning-dismiss", NOW, { reason: "no" })).toThrow(
        "Pick a reason.",
      );
      expect(() => act(c, "warning-dismiss", NOW, { id: "x" })).toThrow(
        "Warning not found",
      );
      act(c, "warning-dismiss", NOW, { reason: "sheet-wrong" });
      expect(() => act(c, "warning-dismiss")).toThrow("Already dismissed");
      expect(() => act(c, "warning-restore", NOW + 30 * DAY)).toThrow(
        "This warning has expired",
      );
      expect(state(c)).toMatchObject({
        warning: "dismissed",
        dismiss_reason: "sheet-wrong",
      });
      expect(log(c)).toHaveLength(1);
      c.apply(g, "league", MINOR, NOW + 60);
      expect(() => act(c, "warning-restore")).toThrow("This warning is gone");
    });
  });
});

describe("a game more than 14 days past", () => {
  it("a sheet backfilled late stores the warning expired and plans no fetch", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT, OLD);
      expect(c.events()).toMatchObject([{ warning: "expired" }]);
      expect(warnJobs(c, OLD)).toEqual([]);
    });
  });

  it("a link confirmed late stores it expired and plans no fetch", async () => {
    await inServer((c) => {
      c.sql.exec("DELETE FROM player_league_links WHERE person_id = 'a'");
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      c.sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('a', 'khl', ?, '900029', 'm', 0)",
        LEAGUE,
      );
      leagueLinkConfirmed(c.sql, "khl", LEAGUE, "900029", OLD);
      expect(c.events()).toMatchObject([{ warning: "expired" }]);
      expect(warnJobs(c, OLD)).toEqual([]);
    });
  });

  it("a rule value set late stores it expired and plans no fetch", async () => {
    await inServer((c) => {
      c.sql.exec(
        "UPDATE rule_values SET value = NULL ,set_by='admin' WHERE key = 'major_minimum'",
      );
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      expect(c.events()).toMatchObject([{ minimum: null, warning: null }]);
      c.sql.exec(
        "UPDATE rule_values SET value = '{\"games\":2}' ,set_by='admin' WHERE key = 'major_minimum'",
      );
      recountAll(c.sql, OLD);
      expect(c.events()).toMatchObject([{ minimum: 2, warning: "expired" }]);
      expect(warnJobs(c, OLD)).toEqual([]);
    });
  });

  it("a merge that gives a person a third three-penalty game stores it expired and plans no fetch", async () => {
    await inServer((c) => {
      c.sql.exec("INSERT INTO people (id, name) VALUES ('c', 'Carl Cee')");
      for (const [id, date] of [
        ["g1", "2029-11-05"],
        ["g2", "2029-12-05"],
      ] as const)
        c.apply(c.game(id, date), "upload", [
          { player: "name:carl cee" },
          { player: "name:carl cee" },
          { player: "name:carl cee" },
        ]);
      c.sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, 'c', 'm', 0)",
        c.team,
      );
      c.sql.exec(
        "UPDATE penalties SET person_id = 'c' WHERE source = 'upload'",
      );
      c.apply(c.game("g3", "2030-01-05"), "league", THREE);
      c.sql.exec("DELETE FROM discipline_events");
      linkAccount(c.sql, "100000000000000497", "c", DEFAULT_CHOICES, "m", OLD);
      expect(
        c.events().map((e) => [e.person_id, e.ordinal, e.warning]),
      ).toEqual([
        ["c", 1, null],
        ["c", 2, null],
        ["c", 3, "expired"],
      ]);
      expect(warnJobs(c, OLD)).toEqual([]);
    });
  });

  it("is counted from the game's date as it stands, not the date the event was made with", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      c.sql.exec("UPDATE games SET local_date = '2030-03-01' WHERE id = 'g1'");
      c.core.storage.transactionSync(() =>
        expireWarnings(c.sql, Date.UTC(2030, 1, 1, 20) / 1000),
      );
      expect(c.events()).toMatchObject([{ warning: "open" }]);
    });
  });

  it("a warning withdrawn and supported again late is expired, not open", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "league", FIGHT);
      c.apply(g, "league", MINOR, NOW + 10);
      c.apply(g, "league", FIGHT, OLD);
      expect(c.events()).toMatchObject([{ warning: "expired" }]);
    });
  });

  it("is counted by the day in the game's zone, across a clock change", async () => {
    await inServer((c) => {
      for (const [id, date, open, expired] of [
        ["g1", "2030-03-01", "2030-03-16T06:30:00Z", "2030-03-16T07:30:00Z"],
        ["g2", "2030-10-25", "2030-11-09T07:30:00Z", "2030-11-09T08:30:00Z"],
      ] as const) {
        c.apply(c.game(id, date), "league", FIGHT, Date.parse(date) / 1000);
        expireWarnings(c.sql, Date.parse(open) / 1000);
        expect(
          c.events().find((e) => String(e.id).includes(`:${id}:`))?.warning,
        ).toBe("open");
        expireWarnings(c.sql, Date.parse(expired) / 1000);
        expect(
          c.events().find((e) => String(e.id).includes(`:${id}:`))?.warning,
        ).toBe("expired");
      }
    });
  });
});

describe("a game that has penalties", () => {
  it("goes with its team", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      expect(c.events()).toHaveLength(1);
      new Profiles(c.sql).deleteTeam(c.team);
      expect(c.rows()).toEqual([]);
      expect(c.events()).toEqual([]);
    });
  });

  it("is adopted by a manual game: its penalties and warnings follow, and the league game goes", async () => {
    await inServer((c) => {
      const league = c.game("g1", "2030-01-05");
      c.apply(league, "league", FIGHT);
      c.sql.exec("UPDATE discipline_events SET warning = 'dismissed'");
      const manual = c.manual("2030-01-05");
      c.adopt("g1", manual);
      expect(
        c.sql.exec("SELECT 1 FROM games WHERE id = 'g1'").toArray(),
      ).toEqual([]);
      expect(c.rows().map((r) => r.game_id)).toEqual([manual]);
      expect(c.events()).toMatchObject([
        { id: `major:${manual}:a:1`, warning: "dismissed" },
      ]);
    });
  });

  describe("by a manual game that has rows of its own", () => {
    const setup = (c: Ctx, cls: string) => {
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      const manual = c.manual("2030-01-05");
      c.sql.exec(
        `INSERT INTO penalties (id, game_id, team_id, seq, person_id, sheet_name, period, class, source, entered_by, created_at) VALUES ('ca:${manual}:1', ?, ?, 1, 'a', '', '1', '${cls}', 'ca', 'cap', 1)`,
        manual,
        c.team,
      );
      c.sql.exec("DELETE FROM discipline_events");
      return manual;
    };
    const held = (c: Ctx) =>
      c.sql
        .exec<{ id: string }>(
          "SELECT id FROM league_review WHERE kind = 'penalties' AND decision IS NULL",
        )
        .toArray();

    it("agreeing rows: the league's stand and nothing counts twice", async () => {
      await inServer((c) => {
        const manual = setup(c, "major");
        c.adopt("g1", manual);
        expect(held(c)).toEqual([]);
        expect(live(c.rows(manual)).map((r) => r.source)).toEqual(["league"]);
        expect(c.events().map((e) => e.id)).toEqual([`major:${manual}:a:1`]);
      });
    });

    it("differing rows are held and the Captain's stand", async () => {
      await inServer((c) => {
        const manual = setup(c, "minor");
        c.adopt("g1", manual);
        expect(held(c)).toHaveLength(1);
        expect(live(c.rows(manual)).map((r) => r.source)).toEqual(["ca"]);
        expect(c.events()).toEqual([]);
      });
    });

    it("Use league on the held difference counts the league's rows once", async () => {
      await inServer((c) => {
        const manual = setup(c, "minor");
        c.adopt("g1", manual);
        c.core.storage.transactionSync(() =>
          decideReview(
            c.sql,
            c.manager,
            NOW + 120,
            (held(c)[0] as { id: string }).id,
            "apply",
          ),
        );
        expect(live(c.rows(manual)).map((r) => r.source)).toEqual(["league"]);
        expect(c.events().map((e) => e.id)).toEqual([`major:${manual}:a:1`]);
      });
    });

    it("Keep leaves the Captain's rows counting once, and a later sheet does not bring the league's back", async () => {
      await inServer((c) => {
        const manual = setup(c, "major");
        c.sql.exec("UPDATE penalties SET class = 'minor' WHERE source = 'ca'");
        c.adopt("g1", manual);
        c.core.storage.transactionSync(() =>
          decideReview(
            c.sql,
            c.manager,
            NOW + 120,
            (held(c)[0] as { id: string }).id,
            "keep",
          ),
        );
        expect(live(c.rows(manual)).map((r) => r.source)).toEqual(["ca"]);
        expect(c.events()).toEqual([]);
        const game = c.sql
          .exec<PenaltyGame>(
            "SELECT id, team_id, provider, league_ref, game_ref FROM games WHERE id = ?",
            manual,
          )
          .one();
        c.apply(game, "league", FIGHT, NOW + 240);
        expect(held(c)).toEqual([]);
        expect(live(c.rows(manual)).map((r) => r.source)).toEqual(["ca"]);
      });
    });
  });

  it("deleting a game gives its people's later warnings a lower count", async () => {
    await inServer((c) => {
      for (const [id, date] of [
        ["g1", "2030-01-05"],
        ["g2", "2030-02-05"],
        ["g3", "2030-03-05"],
      ] as const)
        c.apply(c.game(id, date), "league", THREE);
      expect(c.events().map((e) => [e.ordinal, e.warning])).toEqual([
        [1, null],
        [2, null],
        [3, "open"],
      ]);
      c.sql.exec("UPDATE games SET source = 'manual' WHERE id = 'g1'");
      c.core.storage.transactionSync(() => deleteGame(c.sql, c.manager, "g1"));
      expect(c.events().map((e) => [e.ordinal, e.warning])).toEqual([
        [1, null],
        [2, "withdrawn"],
      ]);
    });
  });

  it("does not count a major under another team's book toward a repeat, and keeps a dismissed decision when the team changes books", async () => {
    await inServer((c) => {
      const other = new Profiles(c.sql).saveTeam({ name: "Orcas" });
      chooseBook(c.sql, other, "usah");
      const national = c.game("g1", "2030-01-03");
      c.sql.exec("UPDATE games SET team_id=? WHERE id=?", other, national.id);
      c.apply({ ...national, team_id: other }, "league", FIGHT);
      c.apply(c.game("g2", "2030-01-04"), "league", FIGHT);
      const e = () =>
        c.sql
          .exec(
            "SELECT ordinal,minimum,warning,version FROM discipline_events WHERE game_id='g2' AND kind='major'",
          )
          .one();
      expect(e()).toMatchObject({ ordinal: 1, minimum: 2 });
      c.sql.exec(
        "UPDATE discipline_events SET warning='dismissed' WHERE game_id='g2'",
      );
      const decided = e();
      c.sql.exec(
        "UPDATE team_rulebooks SET rulebook='none' WHERE team_id=?",
        c.team,
      );
      recountRulebookTeam(c.sql, c.team, NOW);
      expect(e()).toEqual(decided);
    });
  });

  it("deleting a team gives the same people's warnings in another team a lower count", async () => {
    await inServer((c) => {
      const other = new Profiles(c.sql).saveTeam({ name: "Orcas" });
      chooseBook(c.sql, other);
      c.apply(c.game("g1", "2030-01-05"), "league", THREE);
      for (const [id, date] of [
        ["g2", "2030-02-05"],
        ["g3", "2030-03-05"],
      ] as const) {
        const g = c.game(id, date);
        c.sql.exec("UPDATE games SET team_id = ? WHERE id = ?", other, id);
        c.apply({ ...g, team_id: other }, "league", THREE);
      }
      expect(c.events().map((e) => e.ordinal)).toEqual([1, 2, 3]);
      new Profiles(c.sql).deleteTeam(c.team);
      expect(c.events().map((e) => [e.ordinal, e.warning])).toEqual([
        [1, null],
        [2, "withdrawn"],
      ]);
    });
  });
});

describe("a corrected sheet", () => {
  it("a minor added above a dismissed major leaves it dismissed under the same id, and plans no fetch", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "league", FIGHT);
      c.sql.exec("UPDATE discipline_events SET warning = 'dismissed'");
      c.apply(g, "league", [...MINOR, ...FIGHT], NOW + 10);
      expect(c.events()).toMatchObject([
        { id: "major:g1:a:1", warning: "dismissed" },
      ]);
      expect(warnJobs(c, NOW + 20)).toEqual([]);
    });
  });
});

describe("an account merge", () => {
  it("keeps a dismissed warning for the player and gives it back on Unlink", async () => {
    await inServer((c) => {
      c.sql.exec("INSERT INTO people (id, name) VALUES ('c', 'Carl Cee')");
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      c.sql.exec("UPDATE discipline_events SET warning = 'dismissed'");
      linkAccount(
        c.sql,
        "100000000000000497",
        "c",
        DEFAULT_CHOICES,
        "m",
        LATER,
      );
      expect(c.events()).toMatchObject([
        { id: "major:g1:c:1", person_id: "c", warning: "dismissed" },
      ]);
      unlinkAccount(c.sql, "100000000000000497", "m", LATER + 60);
      expect(c.events()).toMatchObject([
        { id: "major:g1:a:1", person_id: "a", warning: "dismissed" },
      ]);
    });
  });

  it("gives back both warnings of one game on Unlink, each in its own state", async () => {
    await inServer((c) => {
      c.sql.exec("INSERT INTO people (id, name) VALUES ('c', 'Carl Cee')");
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      c.sql.exec(
        "INSERT INTO penalties (id, game_id, team_id, seq, person_id, sheet_name, period, class, source, entered_by, created_at) VALUES ('ca:g1:1', 'g1', ?, 1, 'c', '', '1', 'major', 'ca', 'cap', 1)",
        c.team,
      );
      recountAll(c.sql, NOW);
      c.sql.exec(
        "UPDATE discipline_events SET warning = 'dismissed' WHERE person_id = 'a'",
      );
      c.sql.exec(
        "UPDATE discipline_events SET warning = 'expired' WHERE person_id = 'c'",
      );
      linkAccount(
        c.sql,
        "100000000000000497",
        "c",
        DEFAULT_CHOICES,
        "m",
        LATER,
      );
      unlinkAccount(c.sql, "100000000000000497", "m", LATER + 60);
      expect(
        c
          .events()
          .filter((e) => e.warning !== "withdrawn")
          .map((e) => [e.id, e.warning]),
      ).toEqual([
        ["major:g1:a:1", "dismissed"],
        ["major:g1:c:1", "expired"],
      ]);
    });
  });

  describe("with a warning each in one game", () => {
    const setup = (c: Ctx) => {
      c.sql.exec("INSERT INTO people (id, name) VALUES ('c', 'Carl Cee')");
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      c.sql.exec(
        "INSERT INTO penalties (id, game_id, team_id, seq, person_id, sheet_name, period, class, source, entered_by, created_at) VALUES ('ca:g1:1', 'g1', ?, 1, 'c', '', '1', 'major', 'ca', 'cap', 1)",
        c.team,
      );
      recountAll(c.sql, NOW);
      c.sql.exec(
        "UPDATE discipline_events SET warning = 'dismissed' WHERE person_id = 'a'",
      );
    };
    const link = (c: Ctx, at: number) =>
      linkAccount(c.sql, "100000000000000497", "c", DEFAULT_CHOICES, "m", at);
    const states = (c: Ctx, person: string) =>
      c
        .events()
        .filter((e) => e.person_id === person && e.warning !== "withdrawn")
        .map((e) => [e.id, e.warning]);

    it("a second merge and Unlink on top restore the same state", async () => {
      await inServer((c) => {
        setup(c);
        link(c, LATER);
        unlinkAccount(c.sql, "100000000000000497", "m", LATER + 60);
        link(c, LATER + 120);
        unlinkAccount(c.sql, "100000000000000497", "m", LATER + 180);
        expect(states(c, "a")).toEqual([["major:g1:a:1", "dismissed"]]);
      });
    });

    it("Unlink after the game was deleted throws nothing and leaves nothing of it", async () => {
      await inServer((c) => {
        setup(c);
        link(c, LATER);
        c.sql.exec("UPDATE games SET source = 'manual' WHERE id = 'g1'");
        c.core.storage.transactionSync(() =>
          deleteGame(c.sql, c.manager, "g1"),
        );
        expect(() =>
          unlinkAccount(c.sql, "100000000000000497", "m", LATER + 60),
        ).not.toThrow();
        expect(c.events()).toEqual([]);
      });
    });
  });
});

describe("the cross-check of two versions", () => {
  it("compares the person, so a Captain's row with no name agrees with the league's", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.sql.exec(
        "INSERT INTO penalties (id, game_id, team_id, seq, person_id, sheet_name, period, class, source, entered_by, created_at) VALUES ('ca:g1:1', 'g1', ?, 1, 'a', '', '1', 'minor', 'ca', 'cap', 1)",
        c.team,
      );
      c.apply(g, "league", MINOR);
      expect(
        c.sql
          .exec("SELECT 1 FROM league_review WHERE kind = 'penalties'")
          .toArray(),
      ).toEqual([]);
      expect(live(c.rows("g1")).map((r) => r.source)).toEqual(["league"]);
    });
  });

  it("a Use league decision on the sheet does not decide the penalties", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      c.apply(g, "upload", [
        { player: "name:player 29" },
        { player: "name:player 30", infraction: "Fighting", seconds: 300 },
      ]);
      const sheet = {
        ...c.sheet(g, MINOR),
        sections: { goals: true, dressed: true, stats: true, penalties: true },
      };
      const row = c.sql
        .exec(
          "SELECT id, team_id, provider, league_ref, season_ref, game_ref, home, opponent_ref, roll_call_confirmed_at FROM games WHERE id = 'g1'",
        )
        .one() as never;
      applySheet(c.core, row, sheet, "league", NOW, true);
      expect(
        c.sql
          .exec(
            "SELECT 1 FROM league_review WHERE kind = 'penalties' AND decision IS NULL",
          )
          .toArray(),
      ).toHaveLength(1);
      expect(live(c.rows("g1")).every((r) => r.source === "upload")).toBe(true);
    });
  });
});

describe("evaluating everyone", () => {
  it("covers a person with their own rows and one reached through a league link", async () => {
    await inServer((c) => {
      c.apply(c.game("g1", "2030-01-05"), "league", FIGHT);
      c.apply(c.game("g2", "2030-01-05"), "upload", [
        { player: "name:player 30", infraction: "Fighting", seconds: 300 },
      ]);
      c.sql.exec("DELETE FROM discipline_events");
      recountAll(c.sql, NOW);
      expect(c.events().map((e) => e.person_id)).toEqual(["a", "b"]);
    });
  });
});

describe("a failure in the middle of a sheet", () => {
  it("leaves no rows and no events", async () => {
    await inServer((c) => {
      c.sql.exec(
        "CREATE TRIGGER boom BEFORE INSERT ON discipline_events BEGIN SELECT RAISE(ABORT, 'boom'); END",
      );
      const g = c.game("g1", "2030-01-05");
      expect(() => c.apply(g, "league", FIGHT)).toThrow(/boom/);
      expect(c.rows()).toEqual([]);
      expect(c.events()).toEqual([]);
    });
  });
});

describe("two server teams in one league game", () => {
  it("keep their own rows, because the row's place is the page's", async () => {
    await inServer((c) => {
      const g = c.game("g1", "2030-01-05");
      const other = new Profiles(c.sql).saveTeam({ name: "Orcas" });
      chooseBook(c.sql, other);
      c.sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, opponent_ref, home, source, status, created_at, updated_at)
         VALUES ('g1b', ?, 'khl', ?, ?, ?, 1, 2, 'America/Los_Angeles', '2030-01-05', '10:00', 'Owls', '9939', 1, 'league', 'final', 0, 0)`,
        other,
        LEAGUE,
        SEASON,
        g.game_ref,
      );
      const both = {
        ...c.sheet(g, MINOR),
        penalties: [
          {
            seq: 1,
            side: "away" as Side,
            playerRef: "900029",
            period: "1",
            clock: "1",
            infraction: "Tripping",
            seconds: 120,
          },
          {
            seq: 2,
            side: "home" as Side,
            playerRef: "900030",
            period: "1",
            clock: "2",
            infraction: "Tripping",
            seconds: 120,
          },
        ],
      };
      c.core.storage.transactionSync(() => {
        applyPenalties(c.core, g, both, "away", "league", NOW);
        applyPenalties(
          c.core,
          { ...g, id: "g1b", team_id: other },
          both,
          "home",
          "league",
          NOW,
        );
      });
      expect(c.rows().map((r) => [r.game_id, r.seq])).toEqual([
        ["g1", 1],
        ["g1b", 2],
      ]);
    });
  });
});
