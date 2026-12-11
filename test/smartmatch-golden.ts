import { runInDurableObject } from "cloudflare:test";
import type { Core } from "../src/core/module";
import type { LineupPlayer, Position, Rank } from "../src/team/lineup";
import { buildSmartLineup, type Level } from "../src/team/smartmatch/build";
import {
  type GameEvidence,
  type Role,
  rateTeam,
} from "../src/team/smartmatch/rating";
import { recompute } from "../src/team/smartmatch/store";
import { workshop } from "./helpers";

// What the lineup model produced before it read division tables: the safety net for "empty tables change nothing".

type Rng = () => number;
function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (rng: Rng, low: number, high: number) =>
  low + Math.floor(rng() * (high - low + 1));

const DAY = 86400;
const SEC = Date.UTC(2030, 0, 15, 20) / 1000;

/** A finished team's evidence rows: `people` skaters over `games` games, goals and assists drawn from the seed. */
export function seededRows(
  rng: Rng,
  people: number,
  games: number,
): GameEvidence[] {
  const rows: GameEvidence[] = [];
  for (let g = 0; g < games; g++)
    for (let p = 0; p < people; p++) {
      if (rng() < 0.2) continue;
      const role: Role = p % 3 === 2 ? "D" : "F";
      rows.push({
        gameId: `g${String(g).padStart(2, "0")}`,
        personId: `s${String(p).padStart(2, "0")}`,
        role,
        day: g * 7,
        pim: rng() < 0.15 ? int(rng, 2, 6) : 0,
        credits: null,
        goals: rng() < (role === "F" ? 0.25 : 0.08) ? int(rng, 1, 2) : 0,
        assists: rng() < (role === "F" ? 0.25 : 0.2) ? int(rng, 1, 2) : 0,
        mates: [],
      });
    }
  return rows;
}

const FIRSTS: Position[] = ["C", "W", "D"];
const fingerprint = (text: string) => {
  let a = 0x811c9dc5;
  for (let i = 0; i < text.length; i++)
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return a.toString(16).padStart(8, "0");
};

/** 400 seeded benches: levels from rated evidence, then the builder's whole output, as one fingerprint each. */
export function lineupPrints(cases: number): string[] {
  const prints: string[] = [];
  for (let seed = 1; seed <= cases; seed++) {
    const rng = mulberry32(seed);
    const lines = int(rng, 1, 3) as 1 | 2 | 3;
    const pairs = int(rng, 2, 3) as 2 | 3;
    const skaters = lines * 3 + pairs * 2 + int(rng, 0, 3);
    const rated = rateTeam(
      seededRows(rng, skaters, int(rng, 0, 14)),
      undefined,
    );
    const levels: Record<string, { F?: Level; D?: Level }> = {};
    for (const person of rated.people)
      levels[person.personId] = {
        ...levels[person.personId],
        [person.role]: person.level,
      };
    const players: LineupPlayer[] = [];
    for (let i = 0; i < skaters; i++) {
      const first = FIRSTS[i % 3] as Position;
      const ranks: Partial<Record<Position, Rank>> = { G: null };
      for (const position of FIRSTS)
        ranks[position] =
          position === first
            ? 1
            : rng() < 0.1
              ? null
              : (int(rng, 2, 3) as Rank);
      players.push({
        personId: `s${String(i).padStart(2, "0")}`,
        ranks,
        answeredAt: i * 10 + int(rng, 0, 9),
        debt: int(rng, 0, 2),
      });
    }
    players.push({
      personId: "g1",
      ranks: { C: null, W: null, D: null, G: 1 },
      answeredAt: 5,
      debt: 0,
    });
    const result = buildSmartLineup({
      gameId: `game-${seed}`,
      players,
      template: { lines, pairs, goalies: 1 },
      locked: [],
      levels,
      pairs: {},
      method: "smartmatch",
    });
    prints.push(fingerprint(JSON.stringify(result)));
  }
  return prints;
}

type Sql = SqlStorage;
/** A team with four players linked to league players, as the job tests seed one. */
export function seedTeam(sql: Sql, id: string, provider = "p") {
  sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, `Team ${id}`);
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, ?, 'l', 's', ?, 't', 0)",
    id,
    provider,
    `mine-${id}`,
  );
  for (const n of ["a", "b", "c", "d"]) {
    const who = `${id}-${n}`;
    sql.exec(
      "INSERT INTO people (id, name, number) VALUES (?, ?, '7')",
      who,
      `Player ${who}`,
    );
    sql.exec(
      "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 't', 0)",
      id,
      who,
    );
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, ?, 'l', ?, 't', 0)",
      who,
      provider,
      `ref-${who}`,
    );
  }
}

/** A finished game with a published lineup (a and b on a line, c and d a pair) and a goals and assists line per player. */
export function seedGame(
  sql: Sql,
  teamId: string,
  gameId: string,
  daysAgo: number,
  line: Record<string, [number, number]>,
  provider = "p",
) {
  sql.exec(
    "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, provider, league_ref, game_ref, created_at, updated_at) VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'final', ?, 'l', ?, 0, 0)",
    gameId,
    teamId,
    SEC - daysAgo * DAY,
    SEC - daysAgo * DAY + 3600,
    provider,
    gameId,
  );
  const slots = [
    ["L1C", "a"],
    ["L1W1", "b"],
    ["P1L", "c"],
    ["P1R", "d"],
  ].map(([slot, n]) => ({
    slot,
    personId: `${teamId}-${n}`,
    rankUsed: 1,
  }));
  sql.exec(
    "INSERT INTO rosters (game_id, state, published_slots, updated_at) VALUES (?, 'published', ?, 1)",
    gameId,
    JSON.stringify(slots),
  );
  for (const [n, [goals, assists]] of Object.entries(line))
    sql.exec(
      "INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, sheet_number, goalie, goals, assists, pim, source, sheet_hash, fetched_at) VALUES (?, 'l', ?, ?, ?, ?, '7', 0, ?, ?, 0, 'league', 'h', 0)",
      provider,
      gameId,
      `ref-${teamId}-${n}`,
      `mine-${teamId}`,
      n,
      goals,
      assists,
    );
}

/**
 * Two teams of several seeded games each, recomputed: the stored rows, version and hash. With `division`, the source is
 * one with division stats, each team's own division is known and every neighbour has been read, but no skater is stored.
 */
export function storedModels(provider = "p", division = false) {
  return runInDurableObject(workshop(), async (_, state) => {
    const sql = state.storage.sql;
    const out: Record<string, unknown> = {};
    for (const [id, seed] of [
      ["t1", 7],
      ["t2", 11],
    ] as const) {
      seedTeam(sql, id, provider);
      if (division) {
        sql.exec(
          "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, division, seen_at) VALUES (?, 'l', 's', ?, 'Mine', 'B', 0)",
          provider,
          `mine-${id}`,
        );
        for (const d of ["A", "B", "C", "D"])
          sql.exec(
            "INSERT OR IGNORE INTO division_reads (provider, league_ref, season_ref, division_ref, fetched_at) VALUES (?, 'l', 's', ?, 0)",
            provider,
            d,
          );
      }
      const rng = mulberry32(seed);
      for (let g = 0; g < 6; g++) {
        const line: Record<string, [number, number]> = {};
        for (const n of ["a", "b", "c", "d"])
          line[n] = [rng() < 0.3 ? int(rng, 1, 2) : 0, int(rng, 0, 1)];
        seedGame(sql, id, `${id}-g${g}`, 7 * (6 - g), line, provider);
      }
      recompute(sql, id, SEC);
      out[id] = {
        model: sql
          .exec(
            "SELECT version, content_hash FROM lineup_model WHERE team_id = ?",
            id,
          )
          .toArray(),
        ratings: sql
          .exec(
            "SELECT person_id, role, mu, n_eff FROM lineup_ratings WHERE team_id = ? ORDER BY person_id, role",
            id,
          )
          .toArray(),
        pairs: sql
          .exec(
            "SELECT unit, person_id, partner_id, score, together FROM lineup_pairs WHERE team_id = ? ORDER BY unit, person_id, partner_id",
            id,
          )
          .toArray(),
      };
    }
    return out;
  });
}

export const asCore = (state: DurableObjectState) =>
  ({ storage: state.storage }) as Core;

/** The pure rating of several seeded teams, in full. */
export function ratedTeams() {
  return [0, 1, 2, 5, 14, 30].map((games, i) => {
    const { spread, ...rated } = rateTeam(
      seededRows(mulberry32(100 + i), 14, games),
    );
    if (spread !== 1) throw new Error("no prior must leave the scale alone");
    return rated;
  });
}

export async function snapshot() {
  return {
    rated: ratedTeams(),
    stored: await storedModels(),
    lineups: lineupPrints(400),
  };
}
