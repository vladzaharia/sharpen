import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { DIVISION_THIN } from "../src/team/league/division";
import { teamModule } from "../src/team/module";
import { readDivisionPrior } from "../src/team/smartmatch/evidence";
import {
  borrowWeight,
  carriedGame,
  lineValue,
  priorOf,
} from "../src/team/smartmatch/prior";
import {
  BORROW_W_FULL,
  type GameEvidence,
  NO_PRIOR,
  rateTeam,
} from "../src/team/smartmatch/rating";
import {
  levelsFor,
  markSeasonDirty,
  modelVersion,
  recompute,
  refreshModels,
} from "../src/team/smartmatch/store";
import { divisionFake, registerDivisionFake } from "./division-fake";
import golden from "./fixtures/smartmatch-empty-golden.json";
import { workshop } from "./helpers";
import { expectLogs } from "./setup";
import {
  seedGame,
  seedTeam,
  snapshot,
  storedModels,
} from "./smartmatch-golden";
import { seedResults } from "./strength-season";
import { useTeamModule } from "./team-stub";

let restore = () => {};
let unregister = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
  unregister = registerDivisionFake();
});
afterAll(() => {
  unregister();
  restore();
});

const NOON = Date.UTC(2030, 0, 15, 20);
const SEC = NOON / 1000;
const P = divisionFake.id;
type Sql = SqlStorage;
/** The linked people the way the evidence read keys them. */
const peopleOf = (sql: Sql) =>
  new Map(
    sql
      .exec<{
        person_id: string;
        provider: string;
        league_ref: string;
        player_ref: string;
      }>(
        "SELECT person_id, provider, league_ref, player_ref FROM player_league_links WHERE conflict IS NULL",
      )
      .toArray()
      .map((l) => [
        `${l.provider}\u0000${l.league_ref}\u0000${l.player_ref}`,
        l.person_id,
      ]),
  );
const inServer = <T>(run: (core: Core, sql: Sql) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

describe("empty division tables", () => {
  it("give byte-identical model rows, versions and lineups", async () => {
    const now = JSON.parse(JSON.stringify(await snapshot()));
    expect(now).toEqual(golden);
  });

  it("give byte-identical model rows from a source with division stats, an own division and every read present", async () => {
    const stored = JSON.parse(JSON.stringify(await storedModels(P, true)));
    expect(stored).toEqual(golden.stored);
  });

  it("are the same as no source with division stats", async () => {
    await inServer((_, sql) => {
      seedTeam(sql, "t1", P);
      expect(
        readDivisionPrior(
          sql,
          "t1",
          new Set(),
          new Set(["t1-a"]),
          new Map(),
          peopleOf(sql),
        ),
      ).toEqual(NO_PRIOR);
    });
  });

  it("keep the thin line where the division read keeps it", () => {
    expect(BORROW_W_FULL).toBe(DIVISION_THIN);
  });
});

const line = (games: number, goals: number, assists = 0, pim = 0) => ({
  games,
  goals,
  assists,
  pim,
  lambda: 1,
});

describe("centre", () => {
  it("follow a hand fixture", () => {
    const prior = priorOf([line(5, 5), line(5, 0), line(2, 2)]);
    // c = 7/12.
    expect(prior.baseline?.F).toBeCloseTo(0.648, 3);
    expect(prior.baseline?.D).toBeCloseTo(0.454, 3);
  });

  it("values a line from goals, a share of assists and capped minutes", () => {
    expect(lineValue(line(4, 2, 5, 100))).toBeCloseTo(
      (2 + 3 - 0.075 * 16) / 4,
      6,
    );
  });

  it("gives no prior without games", () => {
    expect(priorOf([])).toEqual(NO_PRIOR);
  });

  it("moves the baseline", () => {
    const rows: GameEvidence[] = [0, 1, 2].map((g) => ({
      gameId: `g${g}`,
      personId: "p",
      role: "F",
      day: g,
      pim: 0,
      credits: null,
      goals: 1,
      assists: 0,
      mates: [],
    }));
    expect(rateTeam(rows, 2, NO_PRIOR)).toEqual(rateTeam(rows, 2));
    const prior = priorOf([line(5, 5), line(5, 0), line(2, 2)]);
    const rated = rateTeam(rows, 2, prior);
    expect(rated.mu0.F).toBeCloseTo(
      (3 + 30 * (prior.baseline?.F ?? 0)) / 33,
      3,
    );
  });
});

describe("a carried record and the linemate term", () => {
  it("rates its own person only: a teammate's rating does not move", () => {
    const rows: GameEvidence[] = ["p", "q"].flatMap((personId) =>
      [0, 1, 2].map((g) => ({
        gameId: `g${g}`,
        personId,
        role: "F" as const,
        day: g,
        pim: 0,
        credits: null,
        goals: personId === "p" ? 1 : 0,
        assists: 0,
        mates: [personId === "p" ? "q" : "p"],
      })),
    );
    const carried = [{ personId: "p", role: "F" as const, w: 6, y: 3 }];
    const plain = rateTeam(rows, 2, NO_PRIOR);
    const lifted = rateTeam(rows, 2, { ...NO_PRIOR, carried });
    const mu = (r: typeof plain, id: string) =>
      r.people.find((x) => x.personId === id)?.mu;
    expect(mu(lifted, "q")).toBe(mu(plain, "q"));
    expect(mu(lifted, "p")).toBeGreaterThan(mu(plain, "p") ?? 0);
  });
});

describe("borrowing weight", () => {
  it("falls from full to nothing as the pool fills, and halves each step", () => {
    expect(borrowWeight(1, 0)).toBe(1);
    expect(borrowWeight(1, 300)).toBe(1);
    expect(borrowWeight(1, 750)).toBeCloseTo(0.5, 9);
    expect(borrowWeight(1, 1200)).toBe(0);
    expect(borrowWeight(2, 300)).toBe(0.5);
  });
});

describe("a carried record", () => {
  const record = { games: 20, goals: 8, assists: 0, pim: 0 }; // 0.4 a game
  it("is capped at six games and halved per step", () => {
    expect(carriedGame(record, 0, 0).w).toBe(6);
    expect(carriedGame({ ...record, games: 4 }, 0, 0).w).toBe(2);
    expect(carriedGame(record, 2, 0).w).toBe(1.5);
  });
  it("is a quarter more from a stronger division and a quarter less from a weaker one, to two divisions", () => {
    expect(carriedGame(record, 1, 1).y).toBeCloseTo(0.5, 9);
    expect(carriedGame(record, 1, -1).y).toBeCloseTo(0.32, 9);
    expect(carriedGame(record, 1, 5).y).toBeCloseTo(0.4 * 1.5625, 9);
    expect(carriedGame({ ...record, goals: 80 }, 1, 2).y).toBe(3);
  });
});

/** Our team t1 plays in B; the fake ladder is A (strongest), B, C, D. Every neighbour has been read. */
function division(sql: Sql, id = "t1") {
  seedTeam(sql, id, P);
  sql.exec(
    "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, division, seen_at) VALUES (?, 'l', 's', ?, 'Mine', 'B', 0)",
    P,
    `mine-${id}`,
  );
  for (const d of ["A", "B", "C", "D"])
    sql.exec(
      "INSERT INTO division_reads (provider, league_ref, season_ref, division_ref, fetched_at) VALUES (?, 'l', 's', ?, 0)",
      P,
      d,
    );
}
const skater = (
  sql: Sql,
  div: string,
  team: string,
  ref: string,
  games: number,
  goals: number,
) =>
  sql.exec(
    "INSERT INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, games, goals, assists, points, pim, fetched_at) VALUES (?, 'l', 's', ?, ?, ?, ?, ?, 0, ?, 0, 0)",
    P,
    div,
    team,
    ref,
    games,
    goals,
    goals,
  );
const read = (sql: Sql, who = ["t1-a", "t1-b", "t1-c"]) =>
  readDivisionPrior(
    sql,
    "t1",
    new Set(),
    new Set(who),
    new Map(),
    peopleOf(sql),
  );

describe("reading a division", () => {
  it("borrows by weight and takes step two only when step one is thin", async () => {
    await inServer((_, sql) => {
      division(sql);
      skater(sql, "A", "x", "ra", 10, 10); // 1.0 a game
      skater(sql, "C", "y", "rc", 10, 1); // 0.1 a game
      // B is empty: A counts fully, C by half (10 pooled of 1200 is about full, halved).
      const w = borrowWeight(2, 10);
      expect(w).toBe(0.5);
      const c = (10 + 10 * 0.1 * w) / (10 + 10 * w);
      expect(read(sql).baseline?.F).toBeCloseTo((0.3 / 0.27) * c, 3);
      // A holds a full season: C is not read.
      skater(sql, "A", "x", "rb", 1300, 1300);
      expect(read(sql).baseline?.F).toBeCloseTo((0.3 / 0.27) * 1, 3);
    });
  });

  it("carries a person's record from another team, upward divided or multiplied by the gap, only with a rank", async () => {
    await inServer((_, sql) => {
      division(sql);
      sql.exec(
        "DELETE FROM player_league_links WHERE person_id IN ('t1-a','t1-b','t1-c')",
      );
      for (const [who, ref] of [
        ["t1-a", "ra"],
        ["t1-b", "rc"],
        ["t1-c", "rown"],
      ])
        sql.exec(
          "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, ?, 'l', ?, 't', 0)",
          who,
          P,
          ref,
        );
      skater(sql, "A", "x", "ra", 20, 8);
      skater(sql, "C", "y", "rc", 20, 8);
      skater(sql, "B", "mine-t1", "rown", 20, 8); // our own team's row: skipped
      skater(sql, "B", "x", "unlinked", 20, 8); // nobody of ours
      const carried = read(sql).carried;
      expect(carried.map((c) => c.personId)).toEqual(["t1-a", "t1-b"]);
      expect(carried[0]?.w).toBe(3);
      expect(carried[0]?.y).toBeCloseTo(0.4 * 1.25, 9);
      expect(carried[1]?.w).toBe(1.5);
      expect(carried[1]?.y).toBeCloseTo(0.4 / 1.25, 9);
      // A person who asked to be forgotten has no carried record.
      sql.exec(
        "INSERT INTO lineup_excluded (person_id, at, inherited) VALUES ('t1-a', 0, 0)",
      );
      expect(
        readDivisionPrior(
          sql,
          "t1",
          new Set(["t1-a"]),
          new Set(["t1-a", "t1-b"]),
          new Map(),
          peopleOf(sql),
        ).carried.map((c) => c.personId),
      ).toEqual(["t1-b"]);
      sql.exec("DELETE FROM lineup_excluded");
      // A source with no rank brings no record across divisions.
      const fake = divisionFake as { divisionRank?: unknown };
      const rank = fake.divisionRank;
      fake.divisionRank = undefined;
      try {
        expect(read(sql).carried).toEqual([]);
      } finally {
        fake.divisionRank = rank;
      }
    });
  });

  it("carries from a neighbour even when our own division is not thin", async () => {
    await inServer((_, sql) => {
      division(sql);
      sql.exec(
        "UPDATE player_league_links SET player_ref = 'ra' WHERE person_id = 't1-a'",
      );
      skater(sql, "B", "z", "rb", 1300, 520); // our division holds 1300 skater-games
      skater(sql, "A", "x", "ra", 20, 8);
      const prior = read(sql);
      expect(prior.carried.map((c) => c.personId)).toEqual(["t1-a"]);
      expect(prior.carried[0]?.w).toBe(3);
      expect(prior.carried[0]?.y).toBeCloseTo(0.4 * 1.25, 9);
      // The neighbour is not pooled: the average is our division's alone.
      expect(prior.baseline?.F).toBeCloseTo((0.3 / 0.27) * 0.4, 3);
    });
  });

  it("leaves our own team's rows out of the average", async () => {
    await inServer((_, sql) => {
      division(sql);
      skater(sql, "B", "mine-t1", "m1", 10, 10);
      skater(sql, "B", "x", "r1", 10, 1);
      skater(sql, "B", "x", "r2", 10, 1);
      const prior = read(sql);
      expect(prior.baseline?.F).toBeCloseTo((0.3 / 0.27) * 0.1, 6);
      // Ours alone is no division at all.
      sql.exec("DELETE FROM division_skaters WHERE league_team_ref = 'x'");
      expect(read(sql).baseline).toBeNull();
    });
  });

  it("rates a team with no games from carried records, once, and keeps old rows when the next run throws", async () => {
    expectLogs("lineup_model_failed");
    await inServer((core, sql) => {
      division(sql);
      sql.exec(
        "UPDATE player_league_links SET player_ref = 'ra' WHERE person_id = 't1-a'",
      );
      skater(sql, "A", "x", "ra", 20, 8);
      expect(modelVersion(sql, "t1")).toBe(0);
      expect(recompute(sql, "t1", SEC)).toEqual({ version: 1, changed: true });
      expect(recompute(sql, "t1", SEC)).toEqual({ version: 1, changed: false });
      const rows = () =>
        sql
          .exec("SELECT person_id, role, mu, n_eff FROM lineup_ratings")
          .toArray();
      const before = rows();
      expect(before.map((r) => r.person_id)).toEqual(["t1-a"]);
      // More of the division arrives, a throw keeps what was stored.
      skater(sql, "B", "x", "rz", 20, 20);
      markSeasonDirty(
        sql,
        { provider: P, leagueRef: "l", seasonRef: "s" },
        SEC,
      );
      expect(
        sql
          .exec("SELECT team_id FROM lineup_dirty")
          .toArray()
          .map((r) => r.team_id),
      ).toEqual(["t1"]);
      sql.exec(
        "CREATE TRIGGER boom BEFORE UPDATE ON lineup_model BEGIN SELECT RAISE(ABORT, 'x'); END",
      );
      refreshModels(core, NOON);
      expect(rows()).toEqual(before);
      expect(modelVersion(sql, "t1")).toBe(1);
    });
  });

  it("reads the same two queries for levels as before", async () => {
    await inServer((_, sql) => {
      division(sql);
      skater(sql, "A", "x", "ra", 20, 8);
      seedGame(
        sql,
        "t1",
        "g1",
        7,
        {
          a: [1, 0],
          b: [0, 0],
          c: [0, 1],
          d: [0, 0],
        },
        P,
      );
      recompute(sql, "t1", SEC);
      let count = 0;
      const counted = {
        exec: (query: string, ...values: SqlStorageValue[]) => {
          count++;
          return sql.exec(query, ...values);
        },
      } as unknown as Sql;
      expect(modelVersion(sql, "t1")).toBe(1);
      levelsFor(counted, "t1");
      expect(count).toBe(2);
    });
  });
});

describe("the opponent in the forecast", () => {
  // D gives up thirty a game and A one, far past both limits.
  const goals = (_: string, against: string) => (against === "D" ? 30 : 1);
  const forecasts = (sql: Sql) =>
    sql
      .exec<{ person_id: string; mean: number; rated: number }>(
        "SELECT person_id, mean, rated FROM lineup_forecasts ORDER BY person_id",
      )
      .toArray();
  const stored = (sql: Sql) =>
    [
      "SELECT * FROM rosters ORDER BY game_id",
      "SELECT person_id, role, mu, n_eff FROM lineup_ratings ORDER BY person_id, role",
      "SELECT * FROM lineup_pairs ORDER BY unit, person_id, partner_id",
    ].map((query) => sql.exec(query).toArray());

  it("is 1 while strength is silent, held between 0.6 and 1.6, and moves no place", async () => {
    await inServer((core, sql) => {
      seedTeam(sql, "t1", P);
      seedGame(sql, "t1", "done", 7, { a: [2, 1], b: [1, 1], c: [0, 1] }, P);
      seedGame(sql, "t1", "next", 0, {}, P);
      sql.exec(
        "UPDATE games SET status='scheduled', kind='game', starts_at=?, ends_at=?, season_ref='s' WHERE id='next'",
        SEC + 3600,
        SEC + 7200,
      );
      recompute(sql, "t1", SEC);
      const against = (opponent: string, days = 20) => {
        seedResults(sql, P, ["A", "B", "C", "D"], goals, days);
        sql.exec(
          "UPDATE games SET opponent=?1, opponent_ref=?1 WHERE id='next'",
          opponent,
        );
        sql.exec("DELETE FROM lineup_checks");
        refreshModels(core, NOON);
        return forecasts(sql);
      };
      // 29 counted games: nothing is said of strength yet.
      const plain = against("D", 19);
      expect(plain.length).toBeGreaterThan(0);
      const before = stored(sql);
      for (const [opponent, factor] of [
        ["D", 1.6],
        ["A", 0.6],
      ] as const) {
        const got = against(opponent);
        expect(got.map((r) => r.person_id)).toEqual(
          plain.map((r) => r.person_id),
        );
        for (const [i, row] of got.entries()) {
          expect(row.mean).toBeCloseTo((plain[i]?.mean ?? 0) * factor, 10);
          expect(row.rated).toBeCloseTo((plain[i]?.rated ?? 0) * factor, 10);
        }
        expect(stored(sql)).toEqual(before);
      }
    });
  });
});
