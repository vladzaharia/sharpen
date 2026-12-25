import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import { onSuspensionChanged, recountAll } from "../src/team/discipline";
import { saveDutiesOn, saveDutyOptIns } from "../src/team/duties";
import { eligibility, suspendedAmong } from "../src/team/eligibility";
import {
  addGame,
  cancelGame,
  editGame,
  type GameRow,
  type Who,
} from "../src/team/games";
import { onGameMerged } from "../src/team/league/game-merged";
import type { SyncBatch } from "../src/team/league/provider";
import {
  parseRoster,
  parseScheduleCsv,
  parseTicker,
} from "../src/team/league/sources/khl/khl";
import {
  type ApplyJob,
  applyBatch,
  decideReview as decideRaw,
  type ReviewRow,
} from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { gameDayEditTarget } from "../src/team/nudges";
import type { Rank } from "../src/team/ranks";
import { applyRinkGames } from "../src/team/rink/apply";
import { ensureRoster, readRoster } from "../src/team/roster";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { saveGameSettings } from "../src/team/settings";
import { seated, seatHolders } from "../src/team/waitlist";
import schedule from "./fixtures/khl/schedule_export.sample.csv?raw";
import roster from "./fixtures/khl/team_roster.sample.html?raw";
import ticker from "./fixtures/khl/ticker_api.sample.json?raw";
import { namespace } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ZONE = "America/Los_Angeles";
const NOW = Date.UTC(2026, 11, 9, 12) / 1000;
const DAY = 86_400;
const LEAGUE = "9941";
const SEASON = "S1";
const OURS = "990001";
const job = (extra: Partial<ApplyJob> = {}): ApplyJob => ({
  kind: "schedule-check",
  seasonRef: SEASON,
  provider: "khl",
  leagueRef: LEAGUE,
  ...extra,
});
const manager: Who = {
  access: { manager: true },
  actorId: "m",
  rank: () => null,
};
const ranked = (teamId: string, rank: Rank): Who => ({
  access: { manager: false },
  actorId: "c",
  rank: (id) => (id === teamId ? rank : null),
});

/** A team-filtered export in the fixture's columns, with invented teams. */
type Row = {
  ref: string;
  date?: string;
  time?: string;
  rink?: string;
  opponent?: string;
  home?: boolean;
  score?: [number, number];
  type?: string;
};
const HEADER = schedule.split("\n")[0] as string;
/** A second opponent lets the parser tell our side; the tests leave this game out of their reads. */
const ANCHOR: Row = {
  ref: "889999",
  date: "Mar 7, 2027",
  opponent: "Pine Hawks",
};
function exportOf(rows: Row[]) {
  const lines = [...rows, ANCHOR].map((row) => {
    const ours = "Ice Owls";
    const them = row.opponent ?? "Night Ferns";
    const [home, away] = row.home === false ? [them, ours] : [ours, them];
    const [homeScore, awayScore] = row.score
      ? row.home === false
        ? [row.score[1], row.score[0]]
        : row.score
      : ["", ""];
    const final = row.score !== undefined;
    const base = "https://krakenhockeyleague.com";
    return [
      "",
      `"${row.date ?? "Jan 3, 2027"}"`,
      row.time ?? "3:00 PM",
      "",
      "",
      row.rink ?? "North Rink",
      away,
      awayScore,
      home,
      homeScore,
      "Division 7C",
      "Division 7C",
      `${base}/${final ? "scoresheet-complete" : "scoresheet"}/${row.ref}`,
      final ? "" : `${base}/game/${row.ref}/preview`,
      final ? (row.type ?? "REG") : "",
      final ? `${base}/game/${row.ref}/summary` : "",
      "",
    ].join(",");
  });
  return [HEADER, ...lines].join("\n");
}
const teamBatch = (rows: Row[], ref = OURS) =>
  parseScheduleCsv(exportOf(rows), { seasonRef: SEASON, leagueTeamRef: ref });

type Ctx = {
  core: Core;
  sql: SqlStorage;
  blue: string;
  red: string;
  apply: (
    batch: SyncBatch,
    now?: number,
    extra?: Partial<ApplyJob>,
  ) => ReturnType<typeof applyBatch>;
  link: (teamId: string, ref: string, season?: string) => void;
  start: (season?: string) => void;
  games: (teamId?: string) => GameRow[];
  reviews: (kind?: string) => ReviewRow[];
};
let sequence = 0;
async function inServer<T>(run: (ctx: Ctx) => T): Promise<T> {
  const stub = namespace().getByName(`league-sync-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const profiles = new Profiles(state.storage.sql);
    const blue = profiles.saveTeam({ name: "Blue Team" });
    const red = profiles.saveTeam({ name: "Red Team" });
    const sql = state.storage.sql;
    const core: Core = { storage: state.storage };
    return run({
      core,
      sql,
      blue,
      red,
      apply: (batch, now = NOW, extra) =>
        applyBatch(core, job(extra), batch, now),
      link: (teamId, ref, season = SEASON) =>
        sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, ?, ?, 'm', ?)",
          teamId,
          LEAGUE,
          season,
          ref,
          NOW,
        ),
      start: (season = SEASON) => {
        sql.exec(
          "INSERT OR IGNORE INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', ?, ?, ?)",
          LEAGUE,
          season,
          NOW,
        );
        sql.exec(
          "UPDATE league_seasons SET started_at = ?, started_by = 'm' WHERE season_ref = ?",
          NOW,
          season,
        );
      },
      games: (teamId) =>
        sql
          .exec<GameRow>(
            `SELECT * FROM games WHERE game_ref IS NOT '889999'${teamId ? " AND team_id = ?" : ""} ORDER BY starts_at, team_id`,
            ...(teamId ? [teamId] : []),
          )
          .toArray(),
      reviews: (kind) =>
        sql
          .exec<ReviewRow>(
            `SELECT * FROM league_review${kind ? " WHERE kind = ?" : ""} ORDER BY created_at, rowid`,
            ...(kind ? [kind] : []),
          )
          .toArray(),
    });
  });
}
const tables = (sql: SqlStorage) =>
  ["games", "game_changes", "league_review", "posts", "league_roster"].map(
    (table) =>
      sql
        .exec(`SELECT * FROM ${table} ORDER BY rowid`)
        .toArray()
        .map((row) => ({ ...row, last_seen: undefined })),
  );
/** An answer carries what its person saw: the question's own marker. */
const decideReview = (
  sql: SqlStorage,
  who: Who,
  now: number,
  id: string,
  decision: "apply" | "keep",
  target?: string,
  core?: Core,
) => {
  const row = sql
    .exec<{ detail: string }>(
      "SELECT detail FROM league_review WHERE id = ?",
      id,
    )
    .toArray()[0];
  const seenAt = row ? JSON.parse(row.detail).seenAt : undefined;
  return decideRaw(sql, who, now, id, decision, target, core, seenAt);
};
const fails = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
};
const plan = (sql: SqlStorage, id: string) =>
  sql.exec(
    "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module) VALUES (?, 'game-card', 'c', 1, 1, 1, 'team')",
    id,
  );
const post = (sql: SqlStorage, id: string) =>
  sql
    .exec<{ active: number; revision: number }>(
      "SELECT active, revision FROM posts WHERE id = ?",
      id,
    )
    .toArray()[0];
const only = <T>(rows: T[]): T => {
  expect(rows).toHaveLength(1);
  return rows[0] as T;
};

describe("apply steps", () => {
  it("reads the team's side from the record when a game's home was unknown, and a vs edited to an @ settles it", async () => {
    await inServer(({ sql, blue, apply, link, games }) => {
      sql.exec(
        "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', ?, ?, '20890', 'Gritty Pylons', ?), ('khl', ?, ?, '20999', 'Mid-Ice', ?)",
        LEAGUE,
        SEASON,
        NOW,
        LEAGUE,
        SEASON,
        NOW,
      );
      link(blue, "20890");
      const record = (visitor: boolean, known: boolean): SyncBatch => {
        const us = { ref: "20890", name: "Gritty Pylons" };
        const them = { ref: "20999", name: "Mid-Ice" };
        return {
          ...parseScheduleCsv(schedule, { seasonRef: SEASON }),
          games: [
            {
              gameRef: "cal-1",
              seasonRef: SEASON,
              localDate: "2027-01-10",
              localTime: "19:00",
              rink: "North Rink",
              home: visitor ? them : us,
              away: visitor ? us : them,
              ...(known ? {} : { homeKnown: false as const }),
              status: "scheduled",
            },
          ],
        } as SyncBatch;
      };
      apply(record(false, false), NOW, { id: "j1" });
      expect(games(blue)[0]).toMatchObject({ home: null, opponent: "Mid-Ice" });
      // The calendar now says "@": the team is the visitor, and the opponent is still the other name.
      apply(record(true, true), NOW + DAY, { id: "j2" });
      expect(games(blue)[0]).toMatchObject({ home: 0, opponent: "Mid-Ice" });
    });
  });

  it("imports a league-wide export for the linked teams", async () => {
    await inServer(({ sql, blue, red, apply, link, games }) => {
      sql.exec(
        "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', ?, ?, '20890', '40+ Gritty Pylons', ?), ('khl', ?, ?, '20891', 'Seattle Dogs', ?)",
        LEAGUE,
        SEASON,
        NOW,
        LEAGUE,
        SEASON,
        NOW,
      );
      link(blue, "20890");
      link(red, "20891");
      const batch = parseScheduleCsv(schedule, { seasonRef: SEASON });
      const result = apply(batch, NOW, { id: "j1" });
      expect(result.inserted).toHaveLength(3);
      const [first, second] = games(blue);
      expect(first).toMatchObject({
        game_ref: "56740",
        season_ref: SEASON,
        source: "league",
        local_date: "2026-09-02",
        local_time: "20:15",
        rink: "KCI VMFH Rink",
        opponent: "40+ Mid-Ice Crisis",
        home: 1,
        status: "final",
        goals_for: 3,
        goals_against: 3,
        result: "T",
        decided_in: "REG",
        result_source: "league",
        time_zone: ZONE,
        edited: "[]",
      });
      expect(first?.ends_at).toBe((first?.starts_at ?? 0) + 75 * 60);
      expect(second).toMatchObject({
        game_ref: "56759",
        home: 0,
        opponent: "40+ Geri Hat Tricks",
      });
      expect(only(games(red))).toMatchObject({
        game_ref: "57900",
        home: 1,
        status: "scheduled",
        result: null,
        opponent: "Glow Sticks",
      });
      const season = sql.exec("SELECT * FROM league_seasons").toArray()[0];
      expect(season).toMatchObject({
        state: "imported",
        first_game_at: first?.starts_at,
      });
      const log = only(sql.exec("SELECT * FROM league_sync_log").toArray());
      expect(log).toMatchObject({
        job_id: "j1",
        outcome: "applied",
        kind: "schedule-check",
      });
      expect(JSON.parse(String(log.detail))).toMatchObject({
        inserted: 3,
        complete: true,
      });
    });
  });

  it("finds a team by its league id and keeps a doubtful time with its issue", async () => {
    await inServer(({ sql, blue, red, apply, link, games }) => {
      link(blue, OURS);
      link(red, "990002");
      sql.exec(
        "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', ?, ?, '990002', 'Night Ferns', ?)",
        LEAGUE,
        SEASON,
        NOW,
      );
      apply(
        teamBatch([{ ref: "880001", date: "Nov 7, 2027", time: "1:30 AM" }]),
      );
      const ours = only(games(blue));
      expect(ours).toMatchObject({
        time_issue: "ambiguous",
        opponent_ref: "990002",
        opponent_team_id: red,
      });
      expect(only(games(red))).toMatchObject({
        home: 0,
        opponent: "Ice Owls",
        opponent_team_id: blue,
      });
      expect(
        sql
          .exec("SELECT name FROM league_teams WHERE league_team_ref = ?", OURS)
          .toArray(),
      ).toEqual([{ name: "Ice Owls" }]);
    });
  });

  it("counts a game that arrives already played for a suspended player", async () => {
    await inServer(({ sql, blue, apply, link, start, games }) => {
      link(blue, OURS);
      start();
      sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Skater')");
      sql.exec(
        "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at) VALUES ('s1', 'p1', ?, 'entered', 'active', '2026-12-01', 1, 'm', 0)",
        blue,
      );
      apply(teamBatch([{ ref: "880001", date: "Jan 3, 2027", score: [3, 2] }]));
      const [first] = games(blue);
      expect(
        sql
          .exec("SELECT person_id, game_id, state FROM suspension_games")
          .toArray(),
      ).toEqual([
        { person_id: "p1", game_id: first?.id, state: "league-decides" },
      ]);
    });
  });

  it("a batch that moves several games recounts their team once, and ends where recounting per game ends", async () => {
    const played = (ref: string, date: string): Row => ({
      ref,
      date,
      score: [3, 2],
    });
    const before = [
      played("880001", "Jan 3, 2027"),
      played("880002", "Jan 10, 2027"),
      played("880003", "Jan 17, 2027"),
    ];
    const afterOne = [
      played("880001", "Jan 24, 2027"),
      before[1] as Row,
      before[2] as Row,
    ];
    const afterBoth = [
      afterOne[0] as Row,
      played("880002", "Jan 31, 2027"),
      before[2] as Row,
    ];
    /** What the one suspended player's served rows say after `batches`, and how many served changes were told. */
    const run = (batches: Row[][]) =>
      inServer(({ sql, blue, apply, link, start }) => {
        link(blue, OURS);
        start();
        sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Skater')");
        sql.exec(
          "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at) VALUES ('s1', 'p1', ?, 'entered', 'active', '2026-12-01', 1, 'm', 0)",
          blue,
        );
        apply(teamBatch(before));
        sql.exec("UPDATE games SET roll_call_confirmed_at = starts_at + 3600");
        recountAll(sql, NOW);
        let told = 0;
        const stop = onSuspensionChanged((_, change) => {
          if (change.kind === "served") told++;
        });
        try {
          for (const batch of batches) apply(teamBatch(batch));
        } finally {
          stop();
        }
        return {
          told,
          rows: sql
            .exec(
              "SELECT games.game_ref, suspension_games.state FROM suspension_games JOIN games ON games.id = suspension_games.game_id ORDER BY games.game_ref",
            )
            .toArray(),
        };
      });
    const together = await run([afterBoth]);
    const apart = await run([afterOne, afterBoth]);
    expect(together.rows).toEqual([{ game_ref: "880003", state: "served" }]);
    expect(together.rows).toEqual(apart.rows);
    // The first game's row goes, the third takes its place: no row for the second in between.
    expect(together.told).toBe(2);
    expect(apart.told).toBe(4);
  });

  it("changes nothing when the same batch arrives twice", async () => {
    await inServer(({ sql, blue, apply, link, start, games }) => {
      link(blue, OURS);
      start();
      const rows: Row[] = [
        { ref: "880001" },
        { ref: "880002", date: "Jan 10, 2027", score: [4, 2] },
      ];
      apply(teamBatch(rows));
      plan(sql, `game:${games(blue)[0]?.id}:card`);
      apply(parseRoster(roster, { seasonRef: SEASON }));
      const before = tables(sql);
      const again = apply(teamBatch(rows), NOW + 60);
      expect(again).toMatchObject({
        inserted: [],
        changed: [],
        held: [],
        adopted: [],
      });
      apply(parseRoster(roster, { seasonRef: SEASON }), NOW + 60);
      expect(tables(sql)).toEqual(before);
    });
  });

  it("does nothing for a job already done", async () => {
    await inServer(({ sql, blue, apply, link, games }) => {
      link(blue, OURS);
      sql.exec(
        "INSERT INTO league_jobs (id, kind, due_at, updated_at) VALUES ('j1', 'schedule-check', ?, ?)",
        NOW,
        NOW,
      );
      expect(
        apply(teamBatch([{ ref: "880001" }]), NOW, { id: "j1" }).applied,
      ).toBe(true);
      expect(sql.exec("SELECT state FROM league_jobs").toArray()).toEqual([
        { state: "done" },
      ]);
      const late = apply(teamBatch([{ ref: "880001", time: "5:00 PM" }]), NOW, {
        id: "j1",
      });
      expect(late.applied).toBe(false);
      expect(only(games(blue)).local_time).toBe("15:00");
      expect(
        sql.exec("SELECT COUNT(*) AS n FROM league_sync_log").one().n,
      ).toBe(1);
    });
  });

  it("applies a repeated move batch once", async () => {
    await inServer(({ sql, blue, apply, link, games }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      const moved = teamBatch([
        { ref: "880001", date: "Jan 4, 2027", time: "6:45 PM" },
      ]);
      apply(moved, NOW + 60);
      const once = only(games(blue));
      apply(moved, NOW + 120);
      expect(only(games(blue))).toEqual(once);
      expect(sql.exec("SELECT COUNT(*) AS n FROM game_changes").one().n).toBe(
        1,
      );
    });
  });

  it("moves a game in place and keeps its length", async () => {
    await inServer(({ sql, blue, apply, link, games }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      const game = only(games(blue));
      sql.exec(
        "UPDATE games SET ends_at = starts_at + 3600 WHERE id = ?",
        game.id,
      );
      plan(sql, `game:${game.id}:card`);
      const result = apply(
        teamBatch([{ ref: "880001", date: "Jan 4, 2027", time: "6:45 PM" }]),
        NOW + 60,
      );
      expect(result.changed).toEqual([game.id]);
      const moved = only(games(blue));
      expect(moved).toMatchObject({
        id: game.id,
        local_date: "2027-01-04",
        local_time: "18:45",
        previous_starts_at: game.starts_at,
        moved_at: NOW + 60,
        revision: game.revision + 1,
      });
      expect(moved.ends_at - moved.starts_at).toBe(3600);
      expect(
        sql
          .exec("SELECT field, before, after, source FROM game_changes")
          .toArray(),
      ).toEqual([
        {
          field: "time",
          before: String(game.starts_at),
          after: String(moved.starts_at),
          source: "league",
        },
      ]);
      // The unposted card row is dropped; the planner re-creates it at the new time.
      expect(post(sql, `game:${game.id}:card`)).toBeUndefined();
    });
  });

  it("cancels a game the league cancels and stops its unposted posts", async () => {
    await inServer(({ sql, blue, apply, link, games }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      const game = only(games(blue));
      plan(sql, `game:${game.id}:card`);
      const batch = teamBatch([{ ref: "880001" }]);
      for (const record of batch.games ?? []) record.status = "cancelled";
      apply(batch, NOW + 60);
      expect(only(games(blue)).status).toBe("cancelled");
      expect(post(sql, `game:${game.id}:card`)?.active).toBe(0);
    });
  });
});

describe("a game with a long id", () => {
  const long = `league:${"season-2143-division-5033-".repeat(3)}game_100%`;

  it("stops its unposted posts when the league cancels it", async () => {
    await inServer(({ sql, blue, apply, link, games }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      sql.exec(
        "UPDATE games SET id = ? WHERE id = ?",
        long,
        only(games(blue)).id,
      );
      plan(sql, `game:${long}:card`);
      const batch = teamBatch([{ ref: "880001" }]);
      for (const record of batch.games ?? []) record.status = "cancelled";
      apply(batch, NOW + 60);
      expect(only(games(blue)).status).toBe("cancelled");
      expect(post(sql, `game:${long}:card`)?.active).toBe(0);
    });
  });

  it("stops the posts of the league copy when a manual game is chosen", async () => {
    await inServer(({ sql, blue, apply, link, reviews }) => {
      link(blue, OURS);
      addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        date: "2027-01-03",
        time: "10:00",
      });
      const late = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        date: "2027-01-03",
        time: "20:00",
        opponent: "Moss Giants",
      });
      apply(teamBatch([{ ref: "880001" }]));
      const held = only(reviews("adopt"));
      sql.exec("PRAGMA defer_foreign_keys = ON");
      sql.exec("UPDATE games SET id = ? WHERE id = ?", long, held.game_id);
      sql.exec(
        "UPDATE league_review SET game_id = ? WHERE game_id = ?",
        long,
        held.game_id,
      );
      plan(sql, `game:${long}:card`);
      decideReview(sql, manager, NOW + 60, held.id, "apply", late.id);
      expect(post(sql, `game:${long}:card`)?.active).toBe(0);
    });
  });
});

describe("missing games", () => {
  const both: Row[] = [
    { ref: "880001" },
    { ref: "880002", date: "Jan 10, 2027" },
  ];
  const one: Row[] = [{ ref: "880001" }];

  it("cancels a game missing twice before the season starts, never once", async () => {
    await inServer(({ blue, apply, link, games }) => {
      link(blue, OURS);
      apply(teamBatch(both));
      apply(teamBatch(one), NOW + DAY);
      const [, later] = games(blue);
      expect(later).toMatchObject({ status: "scheduled", missing_syncs: 1 });
      const partial = teamBatch(one);
      partial.coverage.complete = false;
      apply(partial, NOW + DAY);
      expect(games(blue)[1]?.missing_syncs).toBe(1);
      apply(teamBatch(one), NOW + 2 * DAY);
      expect(games(blue)[1]).toMatchObject({
        status: "cancelled",
        missing_syncs: 2,
      });
    });
  });

  it("holds a game missing twice in a started season and clears it when it returns", async () => {
    await inServer(({ sql, blue, apply, link, start, games, reviews }) => {
      link(blue, OURS);
      start();
      apply(teamBatch(both));
      apply(teamBatch(one), NOW + DAY);
      apply(teamBatch(one), NOW + 2 * DAY);
      apply(teamBatch(one), NOW + 3 * DAY);
      const later = games(blue)[1] as GameRow;
      expect(later).toMatchObject({ status: "scheduled", missing_syncs: 3 });
      const held = only(reviews("missing"));
      expect(held).toMatchObject({
        game_id: later.id,
        subject: `game:${later.id}`,
        decision: null,
      });
      apply(teamBatch(both), NOW + 4 * DAY);
      expect(games(blue)[1]?.missing_syncs).toBe(0);
      expect(only(reviews("missing"))).toMatchObject({
        decision: "closed",
        decided_by: "league",
      });
      apply(teamBatch(one), NOW + 5 * DAY);
      apply(teamBatch(one), NOW + 6 * DAY);
      const again = reviews("missing").find(
        (row) => row.decision === null,
      ) as ReviewRow;
      decideReview(sql, manager, NOW + 6 * DAY, again.id, "apply");
      expect(games(blue)[1]?.status).toBe("cancelled");
    });
  });
});

describe("precedence", () => {
  it("holds a field a person edited, one open row updated in place", async () => {
    await inServer(({ sql, blue, apply, link, games, reviews }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      const game = only(games(blue));
      editGame(sql, manager, NOW, game.id, { rink: "My Rink" });
      expect(only(games(blue)).edited).toBe('["rink"]');
      apply(
        teamBatch([{ ref: "880001", rink: "South Rink", time: "4:00 PM" }]),
        NOW + 60,
      );
      const held = only(reviews("edited"));
      expect(held).toMatchObject({
        field: "rink",
        subject: `game:${game.id}`,
        decision: null,
      });
      expect(JSON.parse(held.detail)).toMatchObject({
        source: "league",
        league: "South Rink",
        yours: "My Rink",
      });
      expect(only(games(blue))).toMatchObject({
        rink: "My Rink",
        local_time: "16:00",
      });
      apply(
        teamBatch([{ ref: "880001", rink: "West Rink", time: "4:00 PM" }]),
        NOW + 120,
      );
      const updated = only(reviews("edited"));
      expect(updated.id).toBe(held.id);
      expect(JSON.parse(updated.detail).league).toBe("West Rink");
      apply(
        teamBatch([{ ref: "880001", rink: "My Rink", time: "4:00 PM" }]),
        NOW + 180,
      );
      expect(only(reviews("edited"))).toMatchObject({
        decision: "closed",
        decided_by: "league",
      });
      expect(only(games(blue))).toMatchObject({
        rink: "My Rink",
        edited: "[]",
      });
      apply(
        teamBatch([{ ref: "880001", rink: "East Rink", time: "4:00 PM" }]),
        NOW + 240,
      );
      expect(only(games(blue)).rink).toBe("East Rink");
    });
  });

  it("Use league clears the edited mark so later league values apply", async () => {
    await inServer(({ sql, blue, apply, link, games, reviews }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      const game = only(games(blue));
      editGame(sql, manager, NOW, game.id, { time: "17:00" });
      apply(teamBatch([{ ref: "880001", time: "3:30 PM" }]), NOW + 60);
      const held = only(reviews("edited"));
      expect(held.field).toBe("time");
      expect(JSON.parse(held.detail)).toMatchObject({
        source: "league",
        league: "2027-01-03 15:30",
        yours: "2027-01-03 17:00",
      });
      decideReview(sql, manager, NOW + 90, held.id, "apply");
      expect(only(games(blue))).toMatchObject({
        local_time: "15:30",
        edited: "[]",
        league_hash: null,
      });
      apply(teamBatch([{ ref: "880001", time: "3:45 PM" }]), NOW + 120);
      expect(only(games(blue)).local_time).toBe("15:45");
      expect(reviews("edited").filter((row) => row.decision === null)).toEqual(
        [],
      );
    });
  });

  it("Keep ours is not raised again for the same league value", async () => {
    await inServer(({ sql, blue, apply, link, games, reviews }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      const game = only(games(blue));
      editGame(sql, manager, NOW, game.id, { opponent: "Our Rivals" });
      apply(teamBatch([{ ref: "880001", opponent: "Moss Giants" }]), NOW + 60);
      const held = only(reviews("edited"));
      decideReview(sql, manager, NOW + 90, held.id, "keep");
      expect(JSON.parse(only(reviews("edited")).detail).kept).toBe(
        "Moss Giants",
      );
      apply(teamBatch([{ ref: "880001", opponent: "Moss Giants" }]), NOW + 120);
      apply(teamBatch([{ ref: "880001", opponent: "Moss Giants" }]), NOW + 180);
      expect(reviews("edited")).toHaveLength(1);
      expect(only(games(blue)).opponent).toBe("Our Rivals");
      apply(teamBatch([{ ref: "880001", opponent: "Cedar Hawks" }]), NOW + 240);
      expect(
        reviews("edited").filter((row) => row.decision === null),
      ).toHaveLength(1);
    });
  });

  it("corrects a league result and takes an equal Unofficial result silently", async () => {
    await inServer(({ sql, blue, apply, link, games, reviews }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001", score: [3, 2] }]));
      expect(only(games(blue))).toMatchObject({
        result: "W",
        goals_for: 3,
        goals_against: 2,
      });
      apply(
        teamBatch([{ ref: "880001", score: [2, 3], type: "OT" }]),
        NOW + 60,
      );
      expect(only(games(blue))).toMatchObject({
        result: "OTL",
        decided_in: "OT",
        result_source: "league",
      });
      expect(
        sql.exec("SELECT field, before, after FROM game_changes").toArray(),
      ).toEqual([{ field: "result", before: "3-2", after: "2-3" }]);
      sql.exec(
        "UPDATE games SET result_source = 'ca', result_by = 'c', goals_for = 2, goals_against = 3, decided_in = 'OT', result = 'OTL'",
      );
      const revision = only(games(blue)).revision;
      apply(
        teamBatch([{ ref: "880001", score: [2, 3], type: "OT" }]),
        NOW + 120,
      );
      expect(only(games(blue))).toMatchObject({
        result_source: "league",
        result_by: null,
        revision: revision + 1,
      });
      expect(reviews("result")).toEqual([]);
    });
  });

  it("asks again when the league changes a score the Captain previously kept", async () => {
    await inServer(({ sql, blue, apply, link, reviews }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      sql.exec(
        "UPDATE games SET status = 'final', result_source = 'ca', goals_for = 4, goals_against = 1, decided_in = 'REG', result = 'W'",
      );
      const report = (score: [number, number], offset: number) =>
        apply(teamBatch([{ ref: "880001", score }]), NOW + offset);
      report([1, 4], 60);
      decideReview(
        sql,
        ranked(blue, "captain"),
        NOW + 90,
        only(reviews("result")).id,
        "keep",
      );
      report([1, 4], 120);
      expect(reviews("result")).toHaveLength(1);
      report([2, 4], 180);
      expect(
        reviews("result").filter((row) => row.decision === null),
      ).toHaveLength(1);
    });
  });

  it("holds a different Unofficial result as result for a Captain to decide", async () => {
    await inServer(({ sql, blue, red, apply, link, games, reviews }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      sql.exec(
        "UPDATE games SET status = 'final', result_source = 'ca', result_by = 'c', goals_for = 4, goals_against = 1, decided_in = 'REG', result = 'W'",
      );
      apply(teamBatch([{ ref: "880001", score: [1, 4] }]), NOW + 60);
      const held = only(reviews("result"));
      expect(held).toMatchObject({ field: "", decision: null });
      expect(only(games(blue))).toMatchObject({
        goals_for: 4,
        result: "W",
        result_source: "ca",
      });
      apply(teamBatch([{ ref: "880001", score: [1, 4] }]), NOW + 120);
      expect(reviews("result")).toHaveLength(1);
      expect(
        fails(() =>
          decideReview(sql, ranked(blue, "player"), NOW, held.id, "apply"),
        ),
      ).toMatch(/Captain/);
      expect(
        fails(() =>
          decideReview(sql, ranked(red, "captain"), NOW, held.id, "apply"),
        ),
      ).toMatch(/Captain/);
      decideReview(sql, ranked(blue, "alternate"), NOW + 180, held.id, "apply");
      expect(only(games(blue))).toMatchObject({
        goals_for: 1,
        goals_against: 4,
        result: "L",
        result_source: "league",
      });
      expect(
        fails(() => decideReview(sql, manager, NOW, held.id, "keep")),
      ).toBe("Already decided.");
    });
  });

  it("lets a manager or a Captain or Alternate of the team decide an edited field", async () => {
    await inServer(({ sql, blue, red, apply, link, games, reviews }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      editGame(sql, manager, NOW, only(games(blue)).id, { rink: "My Rink" });
      apply(teamBatch([{ ref: "880001", rink: "South Rink" }]), NOW + 60);
      const held = only(reviews("edited"));
      expect(
        fails(() =>
          decideReview(sql, ranked(blue, "player"), NOW, held.id, "apply"),
        ),
      ).toBe("Only a manager can decide this.");
      expect(
        fails(() =>
          decideReview(sql, ranked(red, "captain"), NOW, held.id, "apply"),
        ),
      ).toBe("Only a manager can decide this.");
      decideReview(sql, ranked(blue, "captain"), NOW, held.id, "apply");
      expect(only(games(blue)).rink).toBe("South Rink");
    });
  });
});

describe("adoption", () => {
  it("adopts the one manual game near the league game", async () => {
    await inServer(({ sql, blue, apply, link, games }) => {
      link(blue, OURS);
      const manual = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        date: "2027-01-03",
        time: "15:30",
        rink: "Home Rink",
      });
      plan(sql, `game:${manual.id}:card`);
      const result = apply(teamBatch([{ ref: "880001", rink: "" }]));
      expect(result.adopted).toEqual([manual.id]);
      expect(only(games(blue))).toMatchObject({
        id: manual.id,
        source: "league",
        game_ref: "880001",
        local_time: "15:00",
        rink: "Home Rink",
        opponent: "Night Ferns",
        previous_starts_at: manual.starts_at,
      });
      expect(post(sql, `game:${manual.id}:card`)).toBeUndefined();
    });
  });

  it("asks when the match is doubtful and merges into the chosen game", async () => {
    await inServer(({ sql, blue, apply, link, games, reviews }) => {
      link(blue, OURS);
      const early = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        date: "2027-01-03",
        time: "10:00",
      });
      const late = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        date: "2027-01-03",
        time: "20:00",
        opponent: "Moss Giants",
      });
      const result = apply(teamBatch([{ ref: "880001" }]));
      expect(result.inserted).toHaveLength(2);
      const held = only(reviews("adopt"));
      expect(JSON.parse(held.detail)).toEqual({
        league: "880001",
        yours: [early.id, late.id],
      });
      expect(
        fails(() => decideReview(sql, manager, NOW, held.id, "apply")),
      ).toBe("Choose a game.");
      decideReview(sql, manager, NOW + 60, held.id, "apply", late.id);
      const rows = games(blue);
      expect(rows.map((row) => row.id)).toEqual([early.id, late.id]);
      expect(rows[1]).toMatchObject({
        source: "league",
        game_ref: "880001",
        local_time: "15:00",
        opponent: "Night Ferns",
      });
      expect(only(reviews("adopt")).decision).toBe("apply");
      expect(apply(teamBatch([{ ref: "880001" }]), NOW + 120)).toMatchObject({
        inserted: [],
        adopted: [],
      });
    });
  });

  it("keeps both after Keep both", async () => {
    await inServer(({ sql, blue, apply, link, games, reviews }) => {
      link(blue, OURS);
      addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        date: "2027-01-03",
        time: "21:00",
      });
      apply(teamBatch([{ ref: "880001" }]));
      decideReview(sql, manager, NOW + 60, only(reviews("adopt")).id, "keep");
      apply(teamBatch([{ ref: "880001", rink: "South Rink" }]), NOW + 120);
      expect(games(blue)).toHaveLength(2);
      expect(reviews("adopt").filter((row) => row.decision === null)).toEqual(
        [],
      );
    });
  });
});

describe("roster", () => {
  it("stores the roster and removes a player before the season starts", async () => {
    await inServer(({ sql, blue, apply, link, reviews }) => {
      link(blue, "20890");
      const batch = parseRoster(roster, { seasonRef: SEASON });
      const count = batch.roster?.length ?? 0;
      expect(count).toBeGreaterThan(1);
      apply(batch);
      expect(
        sql
          .exec(
            "SELECT COUNT(*) AS n FROM league_roster WHERE removed_at IS NULL",
          )
          .one().n,
      ).toBe(count);
      expect(sql.exec("SELECT COUNT(*) AS n FROM league_players").one().n).toBe(
        count,
      );
      const shorter = parseRoster(roster, { seasonRef: SEASON });
      const gone = shorter.roster?.shift();
      apply(shorter, NOW + 60);
      expect(
        sql
          .exec(
            "SELECT player_ref FROM league_roster WHERE removed_at IS NOT NULL",
          )
          .toArray(),
      ).toEqual([{ player_ref: gone?.playerRef }]);
      expect(reviews()).toEqual([]);
    });
  });

  it("holds a removal in a started season and closes it when the player returns", async () => {
    await inServer(({ sql, blue, apply, link, start, reviews }) => {
      link(blue, "20890");
      start();
      apply(parseRoster(roster, { seasonRef: SEASON }));
      const shorter = parseRoster(roster, { seasonRef: SEASON });
      const gone = shorter.roster?.shift();
      apply(shorter, NOW + 60);
      apply(shorter, NOW + 120);
      const held = only(reviews("roster_removed"));
      expect(held).toMatchObject({
        team_id: blue,
        player_ref: gone?.playerRef,
        subject: `roster:${blue}:${gone?.playerRef}`,
      });
      expect(
        sql
          .exec(
            "SELECT COUNT(*) AS n FROM league_roster WHERE removed_at IS NOT NULL",
          )
          .one().n,
      ).toBe(0);
      apply(parseRoster(roster, { seasonRef: SEASON }), NOW + 180);
      expect(only(reviews("roster_removed")).decision).toBe("closed");
      apply(shorter, NOW + 240);
      const again = reviews("roster_removed").find(
        (row) => row.decision === null,
      ) as ReviewRow;
      expect(
        fails(() =>
          decideReview(sql, ranked(blue, "captain"), NOW, again.id, "apply"),
        ),
      ).toBe("Only a manager can decide this.");
      decideReview(sql, manager, NOW + 300, again.id, "apply");
      expect(
        sql
          .exec(
            "SELECT player_ref FROM league_roster WHERE removed_at IS NOT NULL",
          )
          .toArray(),
      ).toEqual([{ player_ref: gone?.playerRef }]);
    });
  });

  it("does not remove anyone on an incomplete roster", async () => {
    await inServer(({ sql, blue, apply, link }) => {
      link(blue, "20890");
      apply(parseRoster(roster, { seasonRef: SEASON }));
      const shorter = parseRoster(roster, { seasonRef: SEASON });
      shorter.roster?.shift();
      shorter.coverage.complete = false;
      apply(shorter, NOW + 60);
      expect(
        sql
          .exec(
            "SELECT COUNT(*) AS n FROM league_roster WHERE removed_at IS NOT NULL",
          )
          .one().n,
      ).toBe(0);
    });
  });
});

describe("rolling window", () => {
  it("updates only games it already knows and never makes a game scheduled", async () => {
    await inServer(({ blue, apply, link, games }) => {
      link(blue, "24000");
      const known = parseScheduleCsv(
        exportOf([{ ref: "57651", date: "Dec 8, 2026", time: "9:25 PM" }]),
        {
          seasonRef: SEASON,
          leagueTeamRef: "24000",
        },
      );
      apply(known, NOW - 2 * DAY);
      const batch = parseTicker(ticker, {});
      expect(batch.coverage.season).toBe("");
      const result = apply(batch, NOW, { kind: "results", seasonRef: "" });
      expect(result.inserted).toEqual([]);
      expect(only(games(blue))).toMatchObject({
        game_ref: "57651",
        status: "final",
        goals_for: 1,
        goals_against: 0,
        result: "W",
      });
    });
  });
});

describe("a kept decision belongs to one disappearance", () => {
  const both: Row[] = [
    { ref: "880001" },
    { ref: "880002", date: "Jan 10, 2027" },
  ];
  const one: Row[] = [{ ref: "880001" }];

  it("opens a new row when a game disappears again after Keep and a return", async () => {
    await inServer(({ sql, blue, apply, link, start, games, reviews }) => {
      link(blue, OURS);
      start();
      apply(teamBatch(both));
      apply(teamBatch(one), NOW + DAY);
      apply(teamBatch(one), NOW + 2 * DAY);
      decideReview(
        sql,
        manager,
        NOW + 2 * DAY,
        only(reviews("missing")).id,
        "keep",
      );
      apply(teamBatch(one), NOW + 3 * DAY);
      expect(reviews("missing").filter((r) => r.decision === null)).toEqual([]);
      apply(teamBatch(both), NOW + 4 * DAY);
      expect(games(blue)[1]?.missing_syncs).toBe(0);
      apply(teamBatch(one), NOW + 5 * DAY);
      apply(teamBatch(one), NOW + 6 * DAY);
      expect(
        reviews("missing").filter((r) => r.decision === null),
      ).toHaveLength(1);
    });
  });

  it("opens a new row when a player leaves again after Keep and a return", async () => {
    await inServer(({ sql, blue, apply, link, start, reviews }) => {
      link(blue, "20890");
      start();
      apply(parseRoster(roster, { seasonRef: SEASON }));
      const shorter = parseRoster(roster, { seasonRef: SEASON });
      shorter.roster?.shift();
      apply(shorter, NOW + 60);
      decideReview(
        sql,
        manager,
        NOW + 70,
        only(reviews("roster_removed")).id,
        "keep",
      );
      apply(shorter, NOW + 120);
      expect(
        reviews("roster_removed").filter((r) => r.decision === null),
      ).toEqual([]);
      apply(parseRoster(roster, { seasonRef: SEASON }), NOW + 180);
      apply(shorter, NOW + 240);
      expect(
        reviews("roster_removed").filter((r) => r.decision === null),
      ).toHaveLength(1);
    });
  });
});

describe("merge keeps the answers", () => {
  const answer = (
    sql: SqlStorage,
    game: string,
    person: string,
    status: string,
    at: number,
  ) =>
    sql.exec(
      "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, ?, ?, 'web', ?, ?, ?)",
      game,
      person,
      status,
      person,
      at,
      at,
    );

  it("enforces foreign keys in the Durable Object's SQLite", async () => {
    await inServer(({ sql }) => {
      sql.exec("INSERT INTO people(id) VALUES ('900001')");
      expect(() => answer(sql, "no-such-game", "900001", "in", 1)).toThrow(
        /FOREIGN KEY/i,
      );
    });
  });

  it("moves answers, log, nudges and notices to the surviving game; the newer answer wins", async () => {
    await inServer(({ sql, blue, apply, link, games, reviews }) => {
      link(blue, OURS);
      const early = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        date: "2027-01-03",
        time: "10:00",
      });
      const late = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        date: "2027-01-03",
        time: "20:00",
        opponent: "Moss Giants",
      });
      const [leagueId] = apply(teamBatch([{ ref: "880001" }])).inserted;
      const lid = leagueId as string;
      for (const id of ["900001", "900002", "900003"])
        sql.exec("INSERT INTO people(id) VALUES (?)", id);
      answer(sql, lid, "900001", "in", 100);
      answer(sql, lid, "900002", "out", 500);
      answer(sql, late.id, "900002", "in", 300);
      answer(sql, late.id, "900003", "maybe", 200);
      sql.exec(
        "INSERT INTO availability_log (game_id, person_id, status, timing, source, set_by, at) VALUES (?, '900001', 'in', 'on_time', 'web', '900001', 100)",
        lid,
      );
      sql.exec(
        "INSERT INTO nudges (game_id, person_id, at, by) VALUES (?, '900001', 50, 'm')",
        lid,
      );
      sql.exec(
        "INSERT INTO notices (id, user_id, message, next_attempt) VALUES (?, 'u1', 'm', 1)",
        `game:${lid}:gameday:u1`,
      );
      decideReview(
        sql,
        manager,
        NOW + 60,
        only(reviews("adopt")).id,
        "apply",
        late.id,
      );
      expect(games(blue).map((row) => row.id)).toEqual([early.id, late.id]);
      expect(
        sql
          .exec(
            "SELECT game_id, person_id, status FROM availability ORDER BY person_id",
          )
          .toArray(),
      ).toEqual([
        { game_id: late.id, person_id: "900001", status: "in" },
        { game_id: late.id, person_id: "900002", status: "out" },
        { game_id: late.id, person_id: "900003", status: "maybe" },
      ]);
      expect(
        sql.exec("SELECT game_id FROM availability_log").toArray(),
      ).toEqual([{ game_id: late.id }]);
      expect(sql.exec("SELECT game_id FROM nudges").toArray()).toEqual([
        { game_id: late.id },
      ]);
      expect(sql.exec("SELECT id FROM notices").toArray()).toEqual([
        { id: `game:${late.id}:gameday:u1` },
      ]);
    });
  });
});

describe("a merge runs every table's handler", () => {
  const DATE = "2026-12-12";
  const put = (
    sql: SqlStorage,
    game: string,
    person: string,
    at: number,
    wait: number | null = null,
  ) =>
    sql.exec(
      "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at, wait_seq) VALUES (?, ?, 'in', 'web', ?, ?, ?, ?)",
      game,
      person,
      person,
      at,
      at,
      wait,
    );
  const duty = (sql: SqlStorage, game: string, name: string, person: string) =>
    sql.exec(
      "INSERT INTO game_duties (game_id, duty, person_id, counted, set_by, set_at, version) VALUES (?, ?, ?, 1, 'rotation', 1, 1)",
      game,
      name,
      person,
    );
  /** A league game and the manual game it is merged into, both with rows in every kind of table that follows a game. */
  const seeded = (ctx: Ctx) => {
    const { sql, blue, apply, link, reviews } = ctx;
    link(blue, OURS);
    const early = addGame(sql, manager, ZONE, NOW, {
      teamId: blue,
      date: DATE,
      time: "10:00",
    });
    const late = addGame(sql, manager, ZONE, NOW, {
      teamId: blue,
      date: DATE,
      time: "20:00",
      opponent: "Moss Giants",
    });
    const [leagueId] = apply(
      teamBatch([{ ref: "880001", date: "Dec 12, 2026" }]),
    ).inserted;
    const lid = leagueId as string;
    for (const id of ["p1", "p2", "p3", "p4"]) {
      sql.exec("INSERT INTO people(id, name) VALUES (?, ?)", id, id);
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'm', 1)",
        blue,
        id,
      );
    }
    saveGameSettings(sql, blue, { max_skaters: 3 });
    saveDutiesOn(sql, blue, ["beer", "pucks", "water"], NOW);
    saveDutyOptIns(sql, "p1", blue, ["water"], NOW);
    // Both games hold a beer duty; the survivor's holder stays. The league game's pucks duty moves.
    put(sql, late.id, "p1", 100);
    put(sql, lid, "p3", 100);
    put(sql, lid, "p4", 100, 1);
    duty(sql, late.id, "beer", "p1");
    duty(sql, lid, "beer", "p2");
    duty(sql, lid, "pucks", "p3");
    sql.exec(
      "INSERT INTO sub_asks (id, game_id, kind, position, mode, state, started_by, started_at) VALUES ('a1', ?, 'skater', NULL, 'order', 'asking', 'p1', ?)",
      lid,
      NOW,
    );
    const merge = (at = NOW + 60) =>
      decideReview(
        sql,
        manager,
        at,
        only(reviews("adopt")).id,
        "apply",
        late.id,
      );
    return { ctx, early, late, lid, merge };
  };
  const duties = (sql: SqlStorage, game: string) =>
    sql
      .exec<{ duty: string; person_id: string }>(
        "SELECT duty, person_id FROM game_duties WHERE game_id = ? ORDER BY duty",
        game,
      )
      .toArray();

  it("moves duties, keeping the survivor's holder, then gives the open ones; re-keys asks; settles seats", async () => {
    await inServer((ctx) => {
      const { sql } = ctx;
      const { late, lid, merge } = seeded(ctx);
      merge();
      expect(duties(sql, lid)).toEqual([]);
      expect(duties(sql, late.id)).toEqual([
        { duty: "beer", person_id: "p1" },
        { duty: "pucks", person_id: "p3" },
        { duty: "water", person_id: "p1" },
      ]);
      expect(
        sql.exec("SELECT game_id FROM sub_asks WHERE id = 'a1'").toArray(),
      ).toEqual([{ game_id: late.id }]);
      expect(
        sql
          .exec(
            "SELECT person_id, wait_seq, moved_up_at FROM availability WHERE game_id = ? ORDER BY person_id",
            late.id,
          )
          .toArray(),
      ).toEqual([
        { person_id: "p1", wait_seq: null, moved_up_at: null },
        { person_id: "p3", wait_seq: null, moved_up_at: null },
        { person_id: "p4", wait_seq: null, moved_up_at: NOW + 60 },
      ]);
      // After the merge, who holds a seat is one answer on every reading of it.
      const everyone = ["p1", "p2", "p3", "p4"];
      expect([...seatHolders(sql, late.id)].sort()).toEqual(["p1", "p3", "p4"]);
      expect([...seated(sql, late.id)].sort()).toEqual(["p1", "p3", "p4"]);
      expect([...suspendedAmong(sql, late.id, everyone)]).toEqual([]);
    });
  });

  it("runs each handler once: a second delivery of the same decision or batch merges nothing again", async () => {
    await inServer((ctx) => {
      const { sql, apply } = ctx;
      const { late, merge } = seeded(ctx);
      const ran: string[][] = [];
      const off = onGameMerged("test-count", (_sql, from, to) =>
        ran.push([from, to]),
      );
      try {
        merge();
        expect(ran).toHaveLength(1);
        expect(fails(() => merge(NOW + 120))).toBe("Already decided.");
        apply(teamBatch([{ ref: "880001", date: "Dec 12, 2026" }]), NOW + 180);
        expect(ran).toHaveLength(1);
        expect(ran[0]?.[1]).toBe(late.id);
        expect(duties(sql, late.id)).toHaveLength(3);
      } finally {
        off();
      }
    });
  });

  it("rolls every handler back when one throws", async () => {
    await inServer((ctx) => {
      const { sql, core } = ctx;
      const { late, lid, merge } = seeded(ctx);
      const before = tables(sql);
      const off = onGameMerged(
        "test-boom",
        () => {
          throw new Error("boom");
        },
        { after: ["game_duties", "sub_asks", "seats", "roster"] },
      );
      try {
        expect(fails(() => core.storage.transactionSync(() => merge()))).toBe(
          "boom",
        );
      } finally {
        off();
      }
      expect(tables(sql)).toEqual(before);
      expect(duties(sql, lid)).toHaveLength(2);
      expect(duties(sql, late.id)).toEqual([{ duty: "beer", person_id: "p1" }]);
      expect(
        sql.exec("SELECT game_id FROM sub_asks WHERE id = 'a1'").toArray(),
      ).toEqual([{ game_id: lid }]);
      expect(
        sql
          .exec(
            "SELECT wait_seq FROM availability WHERE game_id = ? AND person_id = 'p4'",
            lid,
          )
          .toArray(),
      ).toEqual([{ wait_seq: 1 }]);
    });
  });

  /** p1 is not on the league roster, so the game raises an issue until someone approves them. */
  const offRoster = (sql: SqlStorage) => {
    sql.exec(
      "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', ?, ?, ?, '900999', 0, 0)",
      LEAGUE,
      SEASON,
      OURS,
    );
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('p1', 'khl', ?, '900001', 'm', 0)",
      LEAGUE,
    );
  };
  const approve = (sql: SqlStorage, blue: string, game: string, note: string) =>
    sql.exec(
      "INSERT INTO league_approvals (team_id, person_id, season_ref, game_id, note, noted_by, noted_at) VALUES (?, 'p1', ?, ?, ?, 'm', 1)",
      blue,
      SEASON,
      game,
      note,
    );
  const approvals = (sql: SqlStorage) =>
    sql
      .exec<{ game_id: string; note: string }>(
        "SELECT game_id, note FROM league_approvals ORDER BY game_id",
      )
      .toArray();

  it("a game's approval still applies to the surviving game", async () => {
    await inServer((ctx) => {
      const { sql, blue } = ctx;
      const { late, lid, merge } = seeded(ctx);
      offRoster(sql);
      approve(sql, blue, lid, "Subbing in");
      merge();
      expect(approvals(sql)).toEqual([
        { game_id: late.id, note: "Subbing in" },
      ]);
      expect(eligibility(sql, late.id, "p1")).toMatchObject([
        { kind: "approved", note: "Subbing in", scope: "game" },
      ]);
    });
  });

  it("keeps the surviving game's approval where both games have one", async () => {
    await inServer((ctx) => {
      const { sql, blue } = ctx;
      const { late, lid, merge } = seeded(ctx);
      offRoster(sql);
      approve(sql, blue, lid, "League's");
      approve(sql, blue, late.id, "Survivor's");
      merge();
      expect(approvals(sql)).toEqual([
        { game_id: late.id, note: "Survivor's" },
      ]);
    });
  });

  const reviewRows = (sql: SqlStorage, kind: string) =>
    sql
      .exec<{
        game_id: string | null;
        subject: string;
        decision: string | null;
      }>(
        "SELECT game_id, subject, decision FROM league_review WHERE kind = ? ORDER BY created_at, rowid",
        kind,
      )
      .toArray();
  const hold = (
    sql: SqlStorage,
    game: string,
    blue: string,
    subject: string,
    kind = "edited",
  ) =>
    sql.exec(
      "INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'time', '{}', 1, 1)",
      crypto.randomUUID(),
      game,
      blue,
      kind,
      subject,
    );

  it("an open review of the absorbed game follows to the surviving game", async () => {
    await inServer((ctx) => {
      const { sql, blue } = ctx;
      const { late, lid, merge } = seeded(ctx);
      hold(sql, lid, blue, `game:${lid}`);
      merge();
      expect(reviewRows(sql, "edited")).toEqual([
        { game_id: late.id, subject: `game:${late.id}`, decision: null },
      ]);
    });
  });

  it("an open review the surviving game already holds stays open once", async () => {
    await inServer((ctx) => {
      const { sql, blue } = ctx;
      const { late, lid, merge } = seeded(ctx);
      hold(sql, lid, blue, `game:${lid}`);
      hold(sql, late.id, blue, `game:${late.id}`);
      merge();
      expect(reviewRows(sql, "edited")).toEqual([
        { game_id: late.id, subject: `game:${late.id}`, decision: null },
      ]);
    });
  });

  it("a decided review of the absorbed game keeps its decision under the surviving game", async () => {
    await inServer((ctx) => {
      const { sql, blue } = ctx;
      const { late, lid, merge } = seeded(ctx);
      hold(sql, lid, blue, `game:${lid}`);
      sql.exec(
        "UPDATE league_review SET decision = 'keep', decided_by = 'm', decided_at = 2 WHERE kind = 'edited'",
      );
      hold(sql, late.id, blue, `game:${late.id}`);
      merge();
      expect(reviewRows(sql, "edited")).toEqual([
        { game_id: late.id, subject: `game:${late.id}`, decision: "keep" },
        { game_id: late.id, subject: `game:${late.id}`, decision: null },
      ]);
    });
  });

  it("a game-day DM already sent stays with the surviving game and is not sent again", async () => {
    await inServer((ctx) => {
      const { sql, core } = ctx;
      const { late, lid, merge } = seeded(ctx);
      const sent = (game: string, user: string, message: string) =>
        sql.exec(
          "INSERT INTO person_messages (kind, game_id, user_id, channel_id, message_id, place, starts_at) VALUES ('night', ?, ?, 'c', ?, 'Rink A', 1)",
          game,
          user,
          message,
        );
      sent(lid, "d1", "league-d1");
      sent(lid, "d2", "league-d2");
      sent(late.id, "d2", "survivor-d2");
      sql.exec(
        "INSERT INTO nudges (game_id, person_id, at, by) VALUES (?, 'p1', ?, 'gameday')",
        lid,
        NOW,
      );
      merge();
      expect(
        sql
          .exec(
            "SELECT game_id, user_id, message_id FROM person_messages ORDER BY user_id",
          )
          .toArray(),
      ).toEqual([
        { game_id: late.id, user_id: "d1", message_id: "league-d1" },
        { game_id: late.id, user_id: "d2", message_id: "survivor-d2" },
      ]);
      expect(gameDayEditTarget(core, `game:${late.id}:gdedit:d1`)).toEqual({
        channelId: "c",
        messageId: "league-d1",
      });
      // The record that p1 was messaged moved too, so the game-day send skips them.
      expect(
        sql
          .exec(
            "SELECT game_id FROM nudges WHERE person_id = 'p1' AND by = 'gameday'",
          )
          .toArray(),
      ).toEqual([{ game_id: late.id }]);
    });
  });
});

describe("merge keeps the lineup", () => {
  const insert = (sql: SqlStorage, game: string, person: string, at: number) =>
    sql.exec(
      "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, ?, 'in', 'web', ?, ?, ?)",
      game,
      person,
      person,
      at,
      at,
    );
  const setup = (ctx: Ctx) => {
    const { sql, blue, apply, link } = ctx;
    link(blue, OURS);
    const manual = addGame(sql, manager, ZONE, NOW, {
      teamId: blue,
      date: "2027-01-03",
      time: "10:00",
    });
    const [leagueId] = apply(teamBatch([{ ref: "880001" }])).inserted;
    for (const id of ["900001", "900002"])
      sql.exec("INSERT INTO people(id) VALUES (?)", id);
    return { manual: manual.id, league: leagueId as string };
  };
  const adopt = (ctx: Ctx, target: string) =>
    decideReview(
      ctx.sql,
      manager,
      NOW + 60,
      only(ctx.reviews("adopt")).id,
      "apply",
      target,
    );

  it("moves the league copy's lineup to the surviving game, with every other dependent", async () => {
    await inServer((ctx) => {
      const { sql, blue } = ctx;
      const { manual, league } = setup(ctx);
      insert(sql, league, "900001", 100);
      ensureRoster(sql, league, "900001", NOW);
      sql.exec(
        "INSERT INTO ca_alerts (id, team_id, game_id, kind, detail, mention, created_at) VALUES ('moved:x:1', ?, ?, 'moved', '{}', 0, 1)",
        blue,
        league,
      );
      sql.exec(
        "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at) VALUES ('s1', 'u1', ?, ?, 1, 'dm', 1, 2)",
        blue,
        league,
      );
      adopt(ctx, manual);
      expect(readRoster(sql, league)).toBeNull();
      expect(
        readRoster(sql, manual)?.slots.find((s) => s.personId === "900001"),
      ).toBeTruthy();
      expect(sql.exec("SELECT game_id FROM ca_alerts").toArray()).toEqual([
        { game_id: manual },
      ]);
      expect(sql.exec("SELECT game_id FROM sharpen_offers").toArray()).toEqual([
        { game_id: manual },
      ]);
    });
  });

  it("keeps the published lineup when both games have one, else the one updated last", async () => {
    await inServer((ctx) => {
      const { sql } = ctx;
      const { manual, league } = setup(ctx);
      insert(sql, league, "900001", 100);
      insert(sql, manual, "900002", 100);
      ensureRoster(sql, league, "x", 10);
      ensureRoster(sql, manual, "x", 20);
      sql.exec(
        "UPDATE rosters SET state = 'published', published_slots = '[]' WHERE game_id = ?",
        league,
      );
      adopt(ctx, manual);
      expect(readRoster(sql, manual)?.state).toBe("published");
      expect(readRoster(sql, league)).toBeNull();
      expect(
        sql.exec("SELECT COUNT(*) AS n FROM roster_slots").one().n,
      ).toBeGreaterThan(0);
    });
    await inServer((ctx) => {
      const { sql } = ctx;
      const { manual, league } = setup(ctx);
      insert(sql, league, "900001", 100);
      insert(sql, manual, "900002", 100);
      ensureRoster(sql, league, "x", 30);
      ensureRoster(sql, manual, "x", 20);
      adopt(ctx, manual);
      expect(
        readRoster(sql, manual)
          ?.slots.map((s) => s.personId)
          .filter(Boolean),
      ).toEqual(["900001"]);
    });
  });
});

describe("a local cancel of a league game", () => {
  it("is held against a later league change, not rescheduled", async () => {
    await inServer(({ sql, blue, apply, link, start, games, reviews }) => {
      link(blue, OURS);
      start();
      apply(teamBatch([{ ref: "880001" }]));
      const [game] = games(blue) as [GameRow];
      cancelGame(sql, manager, NOW + 60, game.id);
      apply(teamBatch([{ ref: "880001" }]), NOW + 120);
      expect(games(blue)[0]?.status).toBe("cancelled");
      expect(reviews("edited")).toEqual([]);
      apply(teamBatch([{ ref: "880001", rink: "South Rink" }]), NOW + 180);
      expect(games(blue)[0]).toMatchObject({
        status: "cancelled",
        rink: "South Rink",
      });
      const held = only(reviews("edited"));
      expect(held).toMatchObject({ field: "status", decision: null });
      expect(JSON.parse(held.detail)).toMatchObject({
        league: "scheduled",
        yours: "cancelled",
      });
      apply(teamBatch([{ ref: "880001", rink: "East Rink" }]), NOW + 240);
      expect(games(blue)[0]?.status).toBe("cancelled");
      expect(reviews("edited")).toHaveLength(1);
      decideReview(sql, manager, NOW + 300, held.id, "keep");
      apply(teamBatch([{ ref: "880001", rink: "West Rink" }]), NOW + 360);
      expect(games(blue)[0]?.status).toBe("cancelled");
      expect(reviews("edited").filter((r) => r.decision === null)).toEqual([]);
    });
  });

  it("Use league reschedules the game", async () => {
    await inServer(({ sql, blue, apply, link, start, games, reviews }) => {
      link(blue, OURS);
      start();
      apply(teamBatch([{ ref: "880001" }]));
      const [game] = games(blue) as [GameRow];
      cancelGame(sql, manager, NOW + 60, game.id);
      apply(teamBatch([{ ref: "880001", rink: "South Rink" }]), NOW + 180);
      decideReview(
        sql,
        manager,
        NOW + 200,
        only(reviews("edited")).id,
        "apply",
      );
      expect(games(blue)[0]?.status).toBe("scheduled");
      expect(JSON.parse(games(blue)[0]?.edited ?? "")).toEqual([]);
    });
  });
});

describe("a complete batch with no games", () => {
  it("counts a miss for every future game of the season", async () => {
    await inServer(({ blue, apply, link, games }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      const empty = teamBatch([]);
      empty.games = [];
      empty.coverage.complete = true;
      apply(empty, NOW + DAY);
      expect(games(blue)[0]?.missing_syncs).toBe(1);
    });
  });
});

describe("held values and picks", () => {
  it("compares a game's time in the league's zone, not the server's", async () => {
    await inServer(({ sql, blue, apply, link, games, reviews }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      const [game] = games(blue) as [GameRow];
      const utc = new Date(game.starts_at * 1000).toISOString();
      sql.exec(
        "UPDATE games SET time_zone = 'UTC', local_date = ?, local_time = ?, edited = '[\"time\"]', league_hash = NULL WHERE id = ?",
        utc.slice(0, 10),
        utc.slice(11, 16),
        game.id,
      );
      apply(teamBatch([{ ref: "880001" }]), NOW + 60);
      expect(reviews("edited")).toEqual([]);
      expect(games(blue)[0]).toMatchObject({
        edited: "[]",
        starts_at: game.starts_at,
      });
    });
  });

  it("refuses a merge into a game that was cancelled since", async () => {
    await inServer(({ sql, blue, apply, link, reviews }) => {
      link(blue, OURS);
      const early = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        date: "2027-01-03",
        time: "10:00",
      });
      addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        date: "2027-01-03",
        time: "20:00",
        opponent: "Moss Giants",
      });
      apply(teamBatch([{ ref: "880001" }]));
      const held = only(reviews("adopt"));
      cancelGame(sql, manager, NOW + 30, early.id);
      expect(
        fails(() =>
          decideReview(sql, manager, NOW + 60, held.id, "apply", early.id),
        ),
      ).toBe("That game can't be merged any more.");
      expect(only(reviews("adopt")).decision).toBeNull();
    });
  });
});

describe("league and rink schedule", () => {
  it("lets the later change win, in either order, in one alarm and across alarms", async () => {
    await inServer(({ core, sql, blue, apply, link, games, reviews }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      const game = only(games(blue));
      sql.exec(
        "INSERT INTO team_rink_teams (team_id, company, rink_team_id, name, season, confirmed_by, confirmed_at) VALUES (?, 'c', 1, 'Blue', 'S', 'm', ?)",
        blue,
        NOW,
      );
      sql.exec(
        "INSERT INTO game_rink_events (team_id, company, event_id, game_id, side, starts_at, ends_at, rink, sheet, locker_room, changed_at, fetched_at, matched) VALUES (?, 'c', 'e1', ?, 'home', ?, ?, 'South', '', 'Room 4', ?, ?, 'auto')",
        blue,
        game.id,
        game.starts_at,
        game.starts_at + 3600,
        NOW + 100,
        NOW + 100,
      );
      const rinkSays = (rink: string, at: number) =>
        sql.exec(
          "UPDATE game_rink_events SET rink = ?, changed_at = ?, fetched_at = ?",
          rink,
          at,
          at,
        );
      const now = () => only(games(blue));
      applyRinkGames(sql, NOW + 100);
      expect(now()).toMatchObject({ rink: "South", rink_by: "rink" });

      // The league changes later: the league wins, and the rink repeating itself does not undo it.
      apply(teamBatch([{ ref: "880001", rink: "East Rink" }]), NOW + 200);
      expect(now()).toMatchObject({ rink: "East Rink", rink_by: "league" });
      applyRinkGames(sql, NOW + 300);
      expect(now().rink).toBe("East Rink");

      // The rink changes later, and a league refresh repeating its old value does not undo that.
      rinkSays("West", NOW + 400);
      applyRinkGames(sql, NOW + 400);
      apply(teamBatch([{ ref: "880001", rink: "East Rink" }]), NOW + 500);
      expect(now()).toMatchObject({ rink: "West", rink_by: "rink" });

      // Both change in one alarm: the same inputs give the same result in either order, and a tie goes to the league.
      core.storage.transactionSync(() => {
        apply(teamBatch([{ ref: "880001", rink: "Lake Rink" }]), NOW + 600);
        rinkSays("Pond", NOW + 600);
        applyRinkGames(sql, NOW + 600);
      });
      expect(now()).toMatchObject({ rink: "Lake Rink", rink_by: "league" });
      // The rink changes later and wins.
      rinkSays("Dock", NOW + 700);
      applyRinkGames(sql, NOW + 700);
      expect(now()).toMatchObject({ rink: "Dock", rink_by: "rink" });
      expect(reviews("edited")).toEqual([]);
    });
  });

  it("gives the same result when the rink is read before the league in one alarm", async () => {
    await inServer(({ core, sql, blue, apply, link, games, reviews }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      const game = only(games(blue));
      sql.exec(
        "INSERT INTO team_rink_teams (team_id, company, rink_team_id, name, season, confirmed_by, confirmed_at) VALUES (?, 'c', 1, 'Blue', 'S', 'm', ?)",
        blue,
        NOW,
      );
      sql.exec(
        "INSERT INTO game_rink_events (team_id, company, event_id, game_id, side, starts_at, ends_at, rink, sheet, locker_room, changed_at, fetched_at, matched) VALUES (?, 'c', 'e1', ?, 'home', ?, ?, 'Pond', '', '', ?, ?, 'auto')",
        blue,
        game.id,
        game.starts_at,
        game.starts_at + 3600,
        NOW + 600,
        NOW + 600,
      );
      core.storage.transactionSync(() => {
        applyRinkGames(sql, NOW + 600);
        apply(teamBatch([{ ref: "880001", rink: "Lake Rink" }]), NOW + 600);
      });
      expect(only(games(blue))).toMatchObject({
        rink: "Lake Rink",
        rink_by: "league",
      });
      expect(reviews("edited")).toEqual([]);
    });
  });

  const withRink = (
    ctx: Parameters<Parameters<typeof inServer>[0]>[0],
    rink: string,
  ) => {
    const { sql, blue, apply, link, games } = ctx;
    link(blue, OURS);
    apply(teamBatch([{ ref: "880001" }]));
    const game = only(games(blue));
    sql.exec(
      "INSERT INTO team_rink_teams (team_id, company, rink_team_id, name, season, confirmed_by, confirmed_at) VALUES (?, 'c', 1, 'Blue', 'S', 'm', ?)",
      blue,
      NOW,
    );
    sql.exec(
      "INSERT INTO game_rink_events (team_id, company, event_id, game_id, side, starts_at, ends_at, rink, sheet, locker_room, opponent, changed_at, fetched_at, matched) VALUES (?, 'c', 'e1', ?, 'home', ?, ?, ?, '', '', ?, ?, ?, 'auto')",
      blue,
      game.id,
      game.starts_at,
      game.starts_at + 3600,
      rink,
      game.opponent,
      NOW + 100,
      NOW + 100,
    );
    return game;
  };
  const open = (rows: ReviewRow[]) => rows.filter((row) => !row.decision);

  it("refuses an answer that does not say what it saw, and one whose question was rewritten since", async () => {
    await inServer((ctx) => {
      const { sql, blue, apply, games, reviews } = ctx;
      const game = withRink(ctx, "Pond");
      editGame(sql, manager, NOW, game.id, { rink: "My Rink" });
      apply(teamBatch([{ ref: "880001", rink: "Lake Rink" }]), NOW + 200);
      applyRinkGames(sql, NOW + 300);
      const [leagueRow, rinkRow] = open(reviews("edited"));
      expect(
        leagueRow && rinkRow && leagueRow.subject !== rinkRow.subject,
      ).toBe(true);
      for (const row of [leagueRow, rinkRow]) {
        const detail = JSON.parse((row as ReviewRow).detail);
        expect(
          fails(() =>
            decideRaw(sql, manager, NOW + 400, (row as ReviewRow).id, "apply"),
          ),
        ).toBe("That changed. Look again.");
        expect(
          fails(() =>
            decideRaw(
              sql,
              manager,
              NOW + 400,
              (row as ReviewRow).id,
              "apply",
              undefined,
              undefined,
              detail.seenAt - 1,
            ),
          ),
        ).toBe("That changed. Look again.");
      }
      expect(only(games(blue)).rink).toBe("My Rink");
      decideReview(
        sql,
        manager,
        NOW + 500,
        (leagueRow as ReviewRow).id,
        "apply",
      );
      expect(only(games(blue)).rink).toBe("Lake Rink");
      expect(open(reviews("edited"))).toEqual([]);
    });
  });

  it("does not let a rink agreeing with the person close the league's question or its Keep", async () => {
    await inServer((ctx) => {
      const { sql, apply, reviews } = ctx;
      const game = withRink(ctx, "My Rink");
      editGame(sql, manager, NOW, game.id, { rink: "My Rink" });
      apply(teamBatch([{ ref: "880001", rink: "Lake Rink" }]), NOW + 200);
      const held = only(open(reviews("edited")));
      applyRinkGames(sql, NOW + 300);
      expect(only(open(reviews("edited"))).id).toBe(held.id);
      decideReview(sql, manager, NOW + 400, held.id, "keep");
      applyRinkGames(sql, NOW + 500);
      apply(teamBatch([{ ref: "880001", rink: "Lake Rink" }]), NOW + 600);
      expect(open(reviews("edited"))).toEqual([]);
    });
  });

  it("leaves an opponent or status question to a manager, not a Captain", async () => {
    await inServer(({ sql, blue, apply, link, games, reviews }) => {
      link(blue, OURS);
      apply(teamBatch([{ ref: "880001" }]));
      const game = only(games(blue));
      editGame(sql, manager, NOW, game.id, { opponent: "Our Rivals" });
      apply(teamBatch([{ ref: "880001", opponent: "Moss Giants" }]), NOW + 60);
      const held = only(
        reviews("edited").filter((row) => row.field === "opponent"),
      );
      expect(
        fails(() =>
          decideReview(
            sql,
            ranked(blue, "captain"),
            NOW + 90,
            held.id,
            "apply",
          ),
        ),
      ).toBe("Only a manager can decide this.");
      decideReview(sql, manager, NOW + 120, held.id, "apply");
    });
  });
});
