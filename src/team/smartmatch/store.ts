// The hidden lineup model: levels and pair scores kept per team. This file alone reads or writes its tables, and
// nothing it holds (mu, n_eff, scores) leaves it except as a band or a pair score. No line it logs names a value.
import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../../core/module";
import { DEFAULT_TIMEZONE } from "../../zones";
import { resolvedOpponent } from "../coaching/identity";
import { disabledFactors } from "../coaching/preferences";
import { signalRevision } from "../coaching/signals";
import { onGameMerged } from "../league/game-merged";
import { resolvedDivision } from "../opponent-division";
import { MIN_GAMES } from "../strength/model";
import { divisionFigures, examineSeason, teamStrength } from "../strength/read";
import type { DraftInput, DraftLookup } from "./build";
import { readDivisionPrior, readEvidence, seatOf } from "./evidence";
import { filmPreferences, type ReplayExample, withFilm } from "./film";
import { lineupSettings } from "./method";
import { readProjection } from "./projection";
import {
  type GameEvidence,
  type Level,
  levelOf,
  MIN_USABLE_N_EFF,
  type Prior,
  pairKey,
  pairScore,
  pairScores,
  type Role,
  rateTeam,
  SHRINKAGE_K,
  SIGMA_SCALE,
  WORKING_LINES,
} from "./rating";
import { overlap, sourceVersion } from "./sources";

type Sql = Pick<SqlStorage, "exec">;

/** Teams recomputed in one tick. */
const BATCH = 5;
/** The nightly walk starts at this local hour and covers teams with a finished game in this many days. */
const NIGHT_HOUR = 4;
const WINDOW_DAYS = 400;
const NIGHT_KEY = "lineup-model:night";

type Night = { date: string; after: string | null };

const present = (sql: Sql) =>
  sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'lineup_dirty'").toArray()
    .length > 0;

/** A change detector, not a secret: two 32-bit FNV passes with different seeds. */
function fingerprint(text: string) {
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

const six = (n: number) => n.toFixed(6);

/**
 * The format of what a model stores, written at the front of its content hash. Bump it when the rating constants or
 * the meaning of a stored value change: a model stored under another format is not read, and the team recomputes.
 * f2: k_F 4, k_D 6, baselines F 0.30 and D 0.21, band widths F 0.24 and D 0.135.
 */
export const MODEL_FORMAT = "f2";
const inFormat = (hash: string) => hash.startsWith(`${MODEL_FORMAT}:`);

/** The band and its uncertainty per person and role; a person with no row is not in the result. */
export function levelsFor(
  sql: Sql,
  teamId: string,
  personIds?: readonly string[],
): Record<string, Partial<Record<Role, Level>>> {
  const wanted = personIds ? new Set(personIds) : null;
  const out: Record<string, Partial<Record<Role, Level>>> = {};
  if (!storedVersion(sql, teamId)) return out;
  for (const row of sql
    .exec<{
      person_id: string;
      role: Role;
      mu: number;
      n_eff: number;
    }>(
      "SELECT person_id, role, mu, n_eff FROM lineup_ratings WHERE team_id = ?",
      teamId,
    )
    .toArray()) {
    if (wanted && !wanted.has(row.person_id)) continue;
    // mu is stored relative to the team's baseline, so the baseline is 0 here.
    const levels = out[row.person_id] ?? {};
    out[row.person_id] = levels;
    levels[row.role] = levelOf(
      {
        mu: row.mu,
        nEff: row.n_eff,
        sigma:
          SIGMA_SCALE[row.role] / Math.sqrt(SHRINKAGE_K[row.role] + row.n_eff),
      },
      0,
      row.role,
    );
  }
  return out;
}

// Keep numbered-line history out of both the second pass and its change
// detector when Time together is off. The same sheet still supplies totals.
function draftProjection(...args: Parameters<typeof readProjection>) {
  const projection = readProjection(...args);
  if (projection?.disabled?.includes("chemistry") && !projection.positional)
    projection.production = projection.production.map(
      ({ numberedLine: _, ...row }) => row,
    );
  return projection;
}

/** Internal evidence for staff explanations, keyed by the same F key in
 * either format. The automatic model never receives the example metadata. */
export type PairHistory = ReturnType<DraftLookup> & {
  replayPairs?: ReadonlySet<string>;
  replayExamples?: ReadonlyMap<string, ReplayExample>;
  chartExamples?: ReadonlyMap<string, ReplayExample>;
};

/** Pair scores keyed by `pairKey`; with `personIds`, only pairs whose two people are both named. */
export function pairsFor(sql: Sql, teamId: string): Record<string, number>;
export function pairsFor(
  sql: Sql,
  teamId: string,
  personIds: readonly string[],
): (...args: Parameters<DraftLookup>) => PairHistory;
export function pairsFor(
  sql: Sql,
  teamId: string,
  personIds?: readonly string[],
): DraftInput["pairs"] {
  const wanted = personIds ? new Set(personIds) : null;
  const out: Record<string, number> = {};
  const version = storedVersion(sql, teamId);
  if (version) {
    for (const row of sql
      .exec<{
        unit: Role;
        person_id: string;
        partner_id: string;
        together: number;
      }>(
        "SELECT unit, person_id, partner_id, together FROM lineup_pairs WHERE team_id = ?",
        teamId,
      )
      .toArray()) {
      if (wanted && !(wanted.has(row.person_id) && wanted.has(row.partner_id)))
        continue;
      // Older rows also credited goals involving both players. Only the
      // decayed history of sharing a unit establishes familiarity.
      out[pairKey(row.unit, row.person_id, row.partner_id)] = pairScore(
        row.together,
        row.together,
        0,
      );
    }
  }
  if (!wanted) return out;
  return (gameId, positional, method) => {
    const { options, honePlusEnabled } = lineupSettings(sql, teamId);
    const active =
      method === "smartmatch" &&
      options.lineupEnabled &&
      options.method === "smartmatch";
    const projection = active
      ? draftProjection(
          sql,
          teamId,
          gameId,
          positional,
          honePlusEnabled,
          Object.keys(out).length > 0,
        )
      : null;
    const familiarity = !projection?.disabled?.includes("chemistry");
    const historicalPairs = familiarity ? { ...out } : {};
    const replayExamples = new Map<string, ReplayExample>();
    const chartExamples = new Map<string, ReplayExample>();
    const scores =
      active && familiarity && honePlusEnabled
        ? withFilm(
            sql,
            teamId,
            gameId,
            historicalPairs,
            wanted,
            positional,
            replayExamples,
            chartExamples,
          )
        : historicalPairs;
    // Both the original builder and the optional second pass must respect
    // the upcoming availability window, including when rotation is off.
    const limited =
      projection?.availability.filter((p) => wanted.has(p.id)) ?? [];
    for (const [i, a] of limited.entries())
      for (const b of limited.slice(i + 1))
        if (!overlap(a.timing, b.timing))
          for (const role of ["F", "D"] as const) {
            const key = pairKey(role, a.id, b.id);
            delete historicalPairs[key];
            delete scores[key];
          }
    // A recompute retains a revision even after the last sheet was
    // withdrawn. An empty model must use the same tie-break as a fresh team.
    const rated =
      Object.keys(scores).length ||
      (version &&
        sql
          .exec(
            `SELECT 1 FROM lineup_ratings WHERE team_id=? AND n_eff>=?
       AND person_id IN (SELECT value FROM json_each(?)) LIMIT 1`,
            teamId,
            MIN_USABLE_N_EFF,
            JSON.stringify([...wanted]),
          )
          .toArray().length);
    return {
      pairs: rated ? scores : null,
      historicalPairs,
      ...(chartExamples.size ? { chartExamples } : {}),
      ...(replayExamples.size
        ? { replayPairs: new Set(replayExamples.keys()), replayExamples }
        : {}),
      projection,
    };
  };
}

/** The staff review includes the opponent and advisory revisions. Automatic
 * generation keys only on eligible inputs, so a sample can't change a draft. */
export function modelVersion(
  sql: Sql,
  teamId: string,
  gameId?: string,
  purpose: "review" | "ranking" = "review",
): number {
  const version = storedVersion(sql, teamId);
  const { options, honePlusEnabled } = lineupSettings(sql, teamId);
  if (!options.lineupEnabled || options.method !== "smartmatch") return version;
  const projection = gameId
    ? draftProjection(
        sql,
        teamId,
        gameId,
        options.matchPositions,
        honePlusEnabled,
      )
    : null;
  const settings = gameId ? [] : disabledFactors(sql, teamId);
  const familiarity = !(projection?.disabled ?? settings).includes("chemistry");
  const overlaps =
    honePlusEnabled && familiarity ? filmPreferences(sql, teamId, gameId) : [];
  const revision =
    gameId && honePlusEnabled && purpose === "review"
      ? signalRevision(sql, teamId, gameId)
      : "";
  if (
    !overlaps.length &&
    !projection &&
    !settings.length &&
    !revision &&
    !(gameId && version)
  )
    return version;
  return (
    -1 -
    Number.parseInt(
      fingerprint(
        JSON.stringify([
          sourceVersion,
          version,
          overlaps,
          projection,
          settings,
          revision,
          // Cached drafts from before the switch covered the first pass
          // may still include pair costs even with the factor disabled.
          ...(!familiarity && version ? ["no-pair-costs"] : []),
        ]),
      ).slice(0, 12),
      16,
    )
  );
}

/** A counter that moves only when what a lineup would read changes; 0 for a team with no model. */
function storedVersion(sql: Sql, teamId: string): number {
  const row = sql
    .exec<{ version: number; content_hash: string }>(
      "SELECT version, content_hash FROM lineup_model WHERE team_id = ?",
      teamId,
    )
    .toArray()[0];
  return row && inFormat(row.content_hash) ? row.version : 0;
}

/**
 * Rebuilds a team's rows from its stored games. The version goes up only when the content differs from the last
 * run. Runs in the caller's transaction.
 */
export function recompute(
  sql: Sql,
  teamId: string,
  now: number,
): { version: number; changed: boolean } {
  const excluded = new Set(
    sql
      .exec<{ person_id: string }>("SELECT person_id FROM lineup_excluded")
      .toArray()
      .map((row) => row.person_id),
  );
  const evidence = readEvidence(sql, teamId, excluded);
  const prior = readDivisionPrior(
    sql,
    teamId,
    excluded,
    evidence.members,
    evidence.firstChoice,
    evidence.links,
  );
  const { mu0, people } = rateTeam(evidence.rows, evidence.latestDay, prior);
  const ratings = people
    .filter((p) => evidence.members.has(p.personId))
    .map((p) => ({
      personId: p.personId,
      role: p.role,
      mu: p.mu - mu0[p.role],
      nEff: p.nEff,
    }));
  const pairs = pairScores(
    evidence.games,
    WORKING_LINES,
    evidence.latestDay,
  ).filter(
    (p) =>
      evidence.members.has(p.personId) && evidence.members.has(p.partnerId),
  );
  const hash = `${MODEL_FORMAT}:${fingerprint(
    [
      ...ratings.map(
        (r) => `R|${r.personId}|${r.role}|${six(r.mu)}|${six(r.nEff)}`,
      ),
      ...pairs.map(
        (p) =>
          `P|${p.unit}|${p.personId}|${p.partnerId}|${six(p.score)}|${six(p.together)}`,
      ),
    ].join("\n"),
  )}`;
  const last = sql
    .exec<{ version: number; content_hash: string }>(
      "SELECT version, content_hash FROM lineup_model WHERE team_id = ?",
      teamId,
    )
    .toArray()[0];
  if (!last && !ratings.length && !pairs.length)
    return { version: 0, changed: false };
  if (last?.content_hash === hash)
    return { version: last.version, changed: false };
  sql.exec("DELETE FROM lineup_ratings WHERE team_id = ?", teamId);
  sql.exec("DELETE FROM lineup_pairs WHERE team_id = ?", teamId);
  for (const r of ratings)
    sql.exec(
      "INSERT INTO lineup_ratings (team_id, person_id, role, mu, n_eff) VALUES (?, ?, ?, ?, ?)",
      teamId,
      r.personId,
      r.role,
      r.mu,
      r.nEff,
    );
  for (const p of pairs)
    sql.exec(
      "INSERT INTO lineup_pairs (team_id, unit, person_id, partner_id, score, together) VALUES (?, ?, ?, ?, ?, ?)",
      teamId,
      p.unit,
      p.personId,
      p.partnerId,
      p.score,
      p.together,
    );
  const version = (last?.version ?? 0) + 1;
  sql.exec(
    "INSERT INTO lineup_model (team_id, version, content_hash, computed_at) VALUES (?, ?, ?, ?) ON CONFLICT(team_id) DO UPDATE SET version = excluded.version, content_hash = excluded.content_hash, computed_at = excluded.computed_at",
    teamId,
    version,
    hash,
    now,
  );
  return { version, changed: true };
}

// The self-check: what the ratings forecast for a league game, and how far off that was once the sheet is in.

/** A forecast is written from this long before the game. */
const LEAD = 2 * 3600;
/** The sum runs over this many of a team's latest counted games. */
const CHECKED_GAMES = 40;
/** A forecast nothing counted, its game called off or without a sheet, goes this long after the start. */
const FORECAST_DAYS = 14;

export function initChecks(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS lineup_checks (
    game_id TEXT PRIMARY KEY, team_id TEXT NOT NULL, starts_at INTEGER NOT NULL, at INTEGER NOT NULL,
    counted_at INTEGER, skaters INTEGER NOT NULL DEFAULT 0, miss_mean REAL, miss_rated REAL,
    source TEXT, format TEXT)`);
  sql.exec(
    "CREATE INDEX IF NOT EXISTS lineup_checks_team ON lineup_checks (team_id, starts_at)",
  );
  sql.exec(`CREATE TABLE IF NOT EXISTS lineup_forecasts (
    game_id TEXT NOT NULL, team_id TEXT NOT NULL, person_id TEXT NOT NULL, mean REAL NOT NULL, rated REAL NOT NULL,
    PRIMARY KEY (game_id, person_id))`);
}

const hasTable = (sql: Sql, name: string) =>
  sql.exec("SELECT 1 FROM sqlite_master WHERE name = ?", name).toArray()
    .length > 0;
const hasChecks = (sql: Sql) => hasTable(sql, "lineup_checks");

const excludedPeople = (sql: Sql) =>
  new Set(
    sql
      .exec<{ person_id: string }>("SELECT person_id FROM lineup_excluded")
      .toArray()
      .map((row) => row.person_id),
  );

/**
 * From these earlier rows: the goals plus assists to expect of a skater, for the team's average and weighted by
 * today's ratings. Undefined with nothing to learn from.
 */
function forecaster(
  rows: readonly GameEvidence[],
  latestDay?: number,
  prior?: Prior,
) {
  if (!rows.length) return;
  const { mu0, people } = rateTeam([...rows], latestDay, prior);
  const mus = new Map(people.map((p) => [`${p.role}:${p.personId}`, p.mu]));
  const weight = (personId: string, role: Role) =>
    Math.max(mus.get(`${role}:${personId}`) ?? mu0[role], 0.02);
  const mean = Math.max(
    rows.reduce((n, r) => n + r.goals + r.assists, 0) / rows.length,
    0.05,
  );
  const base =
    rows.reduce((n, r) => n + weight(r.personId, r.role), 0) / rows.length;
  return (personId: string, role: Role) => ({
    mean,
    rated: (mean * weight(personId, role)) / base,
  });
}

/** League games about to start that have no forecast for their present start. */
const awaiting = `FROM games g WHERE g.status = 'scheduled' AND g.kind IN ('game','playoff') AND g.archived_at IS NULL
  AND g.starts_at > ?1
  AND EXISTS (SELECT 1 FROM games f WHERE f.team_id = g.team_id AND f.status = 'final' AND f.kind IN ('game','playoff'))
  AND NOT EXISTS (SELECT 1 FROM lineup_checks c WHERE c.game_id = g.id
    AND (c.starts_at = g.starts_at OR c.counted_at IS NOT NULL))`;

/** What the opponent gives up against its division's usual; 1 while strength is silent. */
function opponentFactor(
  sql: Core["storage"]["sql"],
  game: { id: string; team_id: string },
) {
  const found = resolvedDivision(sql, resolvedOpponent(sql, game));
  if (!found) return 1;
  const { season, division, opponentRef } = found;
  const exam = examineSeason(sql, season);
  const { speaking, teams } = teamStrength(sql, season, division, exam);
  if (
    !speaking ||
    exam.goalsAgainst.silenced ||
    (teams.get(opponentRef)?.games ?? 0) < MIN_GAMES
  )
    return 1;
  const given = divisionFigures(sql, season, division, exam).get(
    opponentRef,
  )?.goalsAgainst;
  if (!given?.usual) return 1;
  return Math.max(0.6, Math.min(1.6, given.pulled / given.usual));
}

/** Writes down, before the game, what is forecast for each dressed skater. */
function forecast(
  sql: Core["storage"]["sql"],
  game: { id: string; team_id: string; starts_at: number },
  now: number,
) {
  const excluded = excludedPeople(sql);
  const evidence = readEvidence(sql, game.team_id, excluded);
  const predict = forecaster(
    evidence.rows,
    evidence.latestDay,
    readDivisionPrior(
      sql,
      game.team_id,
      excluded,
      evidence.members,
      evidence.firstChoice,
      evidence.links,
    ),
  );
  // The published lineup says who dresses; without one, everyone who is In.
  const published = sql
    .exec<{ person_id: string; slot: string | null }>(
      `SELECT p.value ->> 'personId' AS person_id, p.value ->> 'slot' AS slot FROM rosters r, json_each(r.published_slots) p
       WHERE r.game_id = ? AND r.state = 'published' AND p.value ->> 'personId' IS NOT NULL`,
      game.id,
    )
    .toArray();
  const dressed = published.length
    ? published
    : sql
        .exec<{ person_id: string; slot: string | null }>(
          "SELECT person_id, NULL AS slot FROM availability WHERE game_id = ? AND status = 'in' AND wait_seq IS NULL AND reconfirm = 0",
          game.id,
        )
        .toArray();
  sql.exec("DELETE FROM lineup_forecasts WHERE game_id = ?", game.id);
  const factor = predict ? opponentFactor(sql, game) : 1;
  if (predict)
    for (const { person_id: personId, slot } of dressed) {
      const type = slot ? seatOf(slot).type : null;
      if (excluded.has(personId) || type === "G") continue;
      // A numbered or no seat says nothing of the position.
      const role: Role =
        type === "D" || type === "F"
          ? type
          : evidence.firstChoice.get(personId) === "D"
            ? "D"
            : "F";
      const { mean, rated } = predict(personId, role);
      sql.exec(
        "INSERT OR IGNORE INTO lineup_forecasts (game_id, team_id, person_id, mean, rated) VALUES (?, ?, ?, ?, ?)",
        game.id,
        game.team_id,
        personId,
        mean * factor,
        rated * factor,
      );
    }
  markForecast(sql, game, now);
}

/** The row is written even when nothing could be forecast, so the game is not asked about again. */
const markForecast = (
  sql: Sql,
  game: { id: string; team_id: string; starts_at: number },
  now: number,
) =>
  sql.exec(
    "INSERT OR REPLACE INTO lineup_checks (game_id, team_id, starts_at, at, format) VALUES (?, ?, ?, ?, ?)",
    game.id,
    game.team_id,
    game.starts_at,
    now,
    MODEL_FORMAT,
  );

/** Poisson deviance of one skater's points against what was forecast. */
const deviance = (points: number, expected: number) =>
  2 *
  (points
    ? points * Math.log(points / expected) - (points - expected)
    : expected);

/**
 * Counts the miss of every finished game of the team that has its sheet and no count yet, oldest first. A game with no
 * forecast written beforehand gets one from the games before it only; the division's totals would look ahead.
 */
function countMisses(sql: Sql, teamId: string, now: number) {
  if (!hasChecks(sql)) return;
  const { rows } = readEvidence(sql, teamId, excludedPeople(sql));
  const games = sql
    .exec<{ id: string; starts_at: number; counted: number }>(
      `SELECT g.id, g.starts_at, c.counted_at IS NOT NULL AS counted FROM games g LEFT JOIN lineup_checks c ON c.game_id = g.id
       WHERE g.id IN (SELECT value FROM json_each(?)) ORDER BY g.starts_at, g.id`,
      JSON.stringify([...new Set(rows.map((r) => r.gameId))]),
    )
    .toArray();
  const starts = new Map(games.map((g) => [g.id, g.starts_at]));
  let counted = 0;
  for (const game of games.slice(-CHECKED_GAMES)) {
    if (game.counted) continue;
    const stored = new Map(
      sql
        .exec<{ person_id: string; mean: number; rated: number }>(
          "SELECT person_id, mean, rated FROM lineup_forecasts WHERE game_id = ?",
          game.id,
        )
        .toArray()
        .map((row) => [row.person_id, row]),
    );
    const predict = stored.size
      ? undefined
      : forecaster(
          rows.filter((r) => (starts.get(r.gameId) ?? 0) < game.starts_at),
        );
    let skaters = 0;
    let mean = 0;
    let rated = 0;
    for (const row of rows) {
      if (row.gameId !== game.id) continue;
      const expected =
        stored.get(row.personId) ?? predict?.(row.personId, row.role);
      if (!expected) continue;
      skaters++;
      mean += deviance(row.goals + row.assists, expected.mean);
      rated += deviance(row.goals + row.assists, expected.rated);
    }
    sql.exec(
      `INSERT INTO lineup_checks (game_id, team_id, starts_at, at, counted_at, skaters, miss_mean, miss_rated,
         source, format)
       VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT (game_id) DO UPDATE SET counted_at = excluded.counted_at, skaters = excluded.skaters,
         miss_mean = excluded.miss_mean, miss_rated = excluded.miss_rated, source = excluded.source,
         format = CASE WHEN excluded.source = 'live' THEN lineup_checks.format ELSE excluded.format END`,
      game.id,
      teamId,
      game.starts_at,
      now,
      skaters,
      mean,
      rated,
      // A forecast written beforehand knew the division's totals; one made here did not.
      stored.size ? "live" : "walk",
      MODEL_FORMAT,
    );
    sql.exec("DELETE FROM lineup_forecasts WHERE game_id = ?", game.id);
    counted++;
  }
  if (counted)
    console.log(
      JSON.stringify({
        event: "lineup_checked",
        team: teamId,
        live: lineupCheck(sql, teamId, "live"),
        walk: lineupCheck(sql, teamId, "walk"),
      }),
    );
}

/**
 * How much smaller the ratings' miss is than the team average's over the latest counted games of one source: 0.1 is a
 * tenth better, below 0 is worse. Null with nothing counted.
 */
function lineupCheck(
  sql: Sql,
  teamId: string,
  source: "live" | "walk",
): { games: number; better: number | null } {
  const sum = sql
    .exec<{ games: number; mean: number | null; rated: number | null }>(
      `SELECT count(*) AS games, sum(miss_mean) AS mean, sum(miss_rated) AS rated FROM
         (SELECT miss_mean, miss_rated FROM lineup_checks WHERE team_id = ? AND counted_at IS NOT NULL AND skaters > 0
          AND source = ? AND format = ? ORDER BY starts_at DESC LIMIT ?)`,
      teamId,
      source,
      MODEL_FORMAT,
      CHECKED_GAMES,
    )
    .one();
  return {
    games: sum.games,
    better: sum.mean ? 1 - (sum.rated ?? 0) / sum.mean : null,
  };
}

/** The miss is counted apart from the rebuild: its failure leaves the new ratings in place. */
function checkTeam(core: Core, teamId: string, now: number) {
  try {
    core.storage.transactionSync(() =>
      countMisses(core.storage.sql, teamId, now),
    );
  } catch (error) {
    checkFailed(teamId, error);
  }
}

// The team and the kind of error, never its message.
const checkFailed = (teamId: string, error: unknown) =>
  console.error(
    JSON.stringify({
      event: "lineup_check_failed",
      team: teamId,
      error: error instanceof Error ? error.constructor.name : "unknown",
    }),
  );

/** The forecasts that are due, a few a tick. */
function writeForecasts(core: Core, now: number) {
  const sql = core.storage.sql;
  if (!hasChecks(sql)) return;
  sql.exec(
    `DELETE FROM lineup_forecasts WHERE game_id IN
       (SELECT f.game_id FROM lineup_forecasts f JOIN games g ON g.id = f.game_id WHERE g.starts_at < ?)`,
    now - FORECAST_DAYS * 86400,
  );
  for (const game of sql
    .exec<{ id: string; team_id: string; starts_at: number }>(
      `SELECT g.id, g.team_id, g.starts_at ${awaiting} AND g.starts_at <= ?2 ORDER BY g.starts_at, g.id LIMIT ?3`,
      now,
      now + LEAD,
      BATCH,
    )
    .toArray()) {
    try {
      core.storage.transactionSync(() => forecast(sql, game, now));
    } catch (error) {
      // Asked once: the count falls back to the games before this one.
      markForecast(sql, game, now);
      checkFailed(game.team_id, error);
    }
  }
}

onGameMerged(
  "lineup-checks",
  (sql, from, to) => {
    if (!hasChecks(sql)) return;
    // The survivor's own forecast and count stand; otherwise the absorbed game's follow it.
    if (
      !sql.exec("SELECT 1 FROM lineup_checks WHERE game_id = ?", to).toArray()
        .length
    )
      for (const table of ["lineup_checks", "lineup_forecasts"])
        sql.exec(`UPDATE ${table} SET game_id = ? WHERE game_id = ?`, to, from);
    for (const table of ["lineup_checks", "lineup_forecasts"])
      sql.exec(`DELETE FROM ${table} WHERE game_id = ?`, from);
  },
  { tables: ["lineup_checks", "lineup_forecasts"] },
);

/** Marks a team for the next tick. Harmless when the team module's tables are not there. */
export function markDirty(sql: Sql, teamId: string, now: number) {
  if (!present(sql)) return;
  sql.exec(
    "INSERT OR IGNORE INTO lineup_dirty (team_id, since) VALUES (?, ?)",
    teamId,
    now,
  );
}

/** A division page was stored: every team linked to that season is recomputed on the next tick, games played or not. */
export function markSeasonDirty(
  sql: Sql,
  season: { provider: string; leagueRef: string; seasonRef: string },
  now: number,
) {
  if (!present(sql)) return;
  sql.exec(
    "INSERT OR IGNORE INTO lineup_dirty (team_id, since) SELECT team_id, ? FROM team_league_links WHERE provider = ? AND league_ref = ? AND season_ref = ? AND conflict IS NULL",
    now,
    season.provider,
    season.leagueRef,
    season.seasonRef,
  );
}

const teamsOf = (sql: Sql, personId: string) =>
  sql
    .exec<{ team_id: string }>(
      "SELECT team_id FROM team_players WHERE person_id = ? UNION SELECT team_id FROM lineup_ratings WHERE person_id = ? UNION SELECT team_id FROM lineup_pairs WHERE person_id = ? OR partner_id = ?",
      personId,
      personId,
      personId,
      personId,
    )
    .toArray()
    .map((row) => row.team_id);

/** Marks every team a person plays for, or has a rating in, for the next tick. */
export function markPersonDirty(sql: Sql, personId: string, now: number) {
  if (!present(sql)) return;
  for (const teamId of teamsOf(sql, personId)) markDirty(sql, teamId, now);
}

/** A finished game's attendance changed: its team is recomputed on the next tick. */
export function markGameDirty(sql: Sql, gameId: string, now: number) {
  if (!present(sql)) return;
  sql.exec(
    "INSERT OR IGNORE INTO lineup_dirty (team_id, since) SELECT team_id, ? FROM games WHERE id = ? AND status IN ('final','forfeit') AND kind IN ('game','playoff')",
    now,
    gameId,
  );
}

/**
 * A merge: both people's teams are recomputed from the re-keyed rows, and a survivor takes on the exclusion of the
 * person merged into them, remembering every person it came from.
 */
export function onMerged(sql: Sql, from: string, to: string, now: number) {
  if (!present(sql)) return;
  if (
    sql
      .exec("SELECT 1 FROM lineup_excluded WHERE person_id = ?", from)
      .toArray().length
  ) {
    sql.exec(
      "INSERT OR IGNORE INTO lineup_excluded (person_id, at, inherited) VALUES (?, ?, 1)",
      to,
      now,
    );
    sql.exec(
      "INSERT OR IGNORE INTO lineup_excluded_via (person_id, via) VALUES (?, ?)",
      to,
      from,
    );
  }
  markPersonDirty(sql, from, now);
  markPersonDirty(sql, to, now);
  if (!hasChecks(sql)) return;
  sql.exec(
    "UPDATE OR IGNORE lineup_forecasts SET person_id = ? WHERE person_id = ?",
    to,
    from,
  );
  sql.exec("DELETE FROM lineup_forecasts WHERE person_id = ?", from);
}

/**
 * An unlink: the survivor stops carrying the exclusion they took from the person split off, unless it was their own
 * or another merged person they took one from is still merged in. Both are recomputed.
 */
export function onUnmerged(
  sql: Sql,
  survivor: string,
  split: string,
  now: number,
) {
  if (!present(sql)) return;
  sql.exec(
    "DELETE FROM lineup_excluded_via WHERE person_id = ? AND via = ?",
    survivor,
    split,
  );
  sql.exec(
    "DELETE FROM lineup_excluded WHERE person_id = ? AND inherited = 1 AND NOT EXISTS (SELECT 1 FROM lineup_excluded_via WHERE person_id = ?)",
    survivor,
    survivor,
  );
  markPersonDirty(sql, survivor, now);
  markPersonDirty(sql, split, now);
}

/**
 * Deletion on request: the person's rows go, and from now on they count as having no usable stats. False when the
 * server holds no lineup tables, so nothing was deleted.
 */
export function forget(sql: Sql, personId: string, now: number): boolean {
  if (!present(sql)) return false;
  const teams = teamsOf(sql, personId);
  sql.exec("DELETE FROM lineup_ratings WHERE person_id = ?", personId);
  sql.exec(
    "DELETE FROM lineup_pairs WHERE person_id = ? OR partner_id = ?",
    personId,
    personId,
  );
  if (hasChecks(sql))
    sql.exec("DELETE FROM lineup_forecasts WHERE person_id = ?", personId);
  if (hasTable(sql, "lineup_receipt_people"))
    sql.exec("DELETE FROM lineup_receipt_people WHERE person_id = ?", personId);
  // Two statements: an upsert would make the trigger that remembers their league players fail the second time.
  sql.exec(
    "INSERT OR IGNORE INTO lineup_excluded (person_id, at, inherited) VALUES (?, ?, 0)",
    personId,
    now,
  );
  sql.exec(
    "UPDATE lineup_excluded SET inherited = 0 WHERE person_id = ? AND inherited <> 0",
    personId,
  );
  for (const teamId of teams) {
    // The rows changed now, so the version moves now; the next tick bumps it again for the rebuilt rows.
    sql.exec(
      `UPDATE lineup_model SET version = version + 1, content_hash = CASE WHEN content_hash LIKE '${MODEL_FORMAT}:%' THEN '${MODEL_FORMAT}:' ELSE content_hash END WHERE team_id = ?`,
      teamId,
    );
    markDirty(sql, teamId, now);
  }
  return true;
}

/** The rows `forget` deletes for these people, a JSON list of ids. */
export function lineupRows(sql: Sql, people: string): number {
  if (!present(sql)) return 0;
  return sql
    .exec<{ n: number }>(
      `SELECT (SELECT count(*) FROM lineup_ratings WHERE person_id IN (SELECT value FROM json_each(?1)))
        + (SELECT count(*) FROM lineup_pairs WHERE person_id IN (SELECT value FROM json_each(?1))
          OR partner_id IN (SELECT value FROM json_each(?1)))${
            hasChecks(sql)
              ? "\n        + (SELECT count(*) FROM lineup_forecasts WHERE person_id IN (SELECT value FROM json_each(?1)))"
              : ""
          }${
            hasTable(sql, "lineup_receipt_people")
              ? "\n        + (SELECT count(*) FROM lineup_receipt_people WHERE person_id IN (SELECT value FROM json_each(?1)))"
              : ""
          } n`,
      people,
    )
    .one().n;
}

/** A deleted team leaves nothing behind. */
export function forgetTeam(sql: Sql, teamId: string) {
  if (!present(sql)) return;
  for (const table of [
    "lineup_ratings",
    "lineup_pairs",
    "lineup_model",
    "lineup_dirty",
    ...(hasChecks(sql) ? ["lineup_checks", "lineup_forecasts"] : []),
  ])
    sql.exec(`DELETE FROM ${table} WHERE team_id = ?`, teamId);
  sql.exec("DELETE FROM team_lineup_method WHERE team_id = ?", teamId);
}

const zoneOf = (core: Core) => {
  const settings = core.storage.kv.get<{ timeZone?: string }>("settings");
  return settings?.timeZone ?? DEFAULT_TIMEZONE;
};

/** Where the nightly walk stands today: it restarts on a new local date. */
const nightOf = (core: Core, date: string): Night => {
  const stored = core.storage.kv.get<Night>(NIGHT_KEY);
  return stored?.date === date ? stored : { date, after: "" };
};

/** A team that failed waits one minute, doubling up to an hour, and the others carry on. */
function recordFailure(
  sql: Sql,
  teamId: string,
  nowSec: number,
  error: unknown,
) {
  const fails =
    (sql
      .exec<{ fails: number }>(
        "SELECT fails FROM lineup_dirty WHERE team_id = ?",
        teamId,
      )
      .toArray()[0]?.fails ?? 0) + 1;
  sql.exec(
    "INSERT INTO lineup_dirty (team_id, since, fails, retry_at) VALUES (?, ?, ?, ?) ON CONFLICT (team_id) DO UPDATE SET fails = excluded.fails, retry_at = excluded.retry_at",
    teamId,
    nowSec,
    fails,
    nowSec + Math.min(3600, 60 * 2 ** Math.min(fails - 1, 6)),
  );
  // The team and the kind of error, never its message: that may carry what the model holds.
  console.error(
    JSON.stringify({
      event: "lineup_model_failed",
      team: teamId,
      error: error instanceof Error ? error.constructor.name : "unknown",
    }),
  );
}

/**
 * One tick of the model: the dirty teams first, then the nightly walk, five teams at most. Each team is one
 * transaction holding its rows, its dirty mark and the walk's place, so a failure leaves the old rows as they were.
 * A team that fails is put back with a wait of its own and the walk goes on without it.
 */
export function refreshModels(core: Core, nowMs: number) {
  const sql = core.storage.sql;
  const nowSec = Math.floor(nowMs / 1000);
  let room = BATCH;
  const handled = new Set<string>();
  for (const { team_id: teamId } of sql
    .exec<{ team_id: string }>(
      "SELECT team_id FROM lineup_dirty WHERE retry_at <= ? ORDER BY since, team_id LIMIT ?",
      nowSec,
      room,
    )
    .toArray()) {
    room--;
    handled.add(teamId);
    try {
      core.storage.transactionSync(() => {
        recompute(sql, teamId, nowSec);
        sql.exec("DELETE FROM lineup_dirty WHERE team_id = ?", teamId);
      });
      checkTeam(core, teamId, nowSec);
    } catch (error) {
      recordFailure(sql, teamId, nowSec, error);
    }
  }
  writeForecasts(core, nowSec);
  const local = Temporal.Instant.fromEpochMilliseconds(
    nowMs,
  ).toZonedDateTimeISO(zoneOf(core));
  const date = local.toPlainDate().toString();
  const night = nightOf(core, date);
  if (room > 0 && local.hour >= NIGHT_HOUR && night.after !== null) {
    const teams = sql
      .exec<{ team_id: string }>(
        "SELECT DISTINCT team_id FROM games WHERE status IN ('final','forfeit') AND kind IN ('game','playoff') AND starts_at >= ? AND team_id > ? ORDER BY team_id LIMIT ?",
        nowSec - WINDOW_DAYS * 86400,
        night.after,
        room + 1,
      )
      .toArray()
      .map((row) => row.team_id);
    for (const teamId of teams.slice(0, room)) {
      // A team the dirty pass just did is not done twice.
      if (handled.has(teamId)) {
        core.storage.kv.put<Night>(NIGHT_KEY, { date, after: teamId });
        continue;
      }
      try {
        core.storage.transactionSync(() => {
          core.storage.kv.put<Night>(NIGHT_KEY, { date, after: teamId });
          recompute(sql, teamId, nowSec);
          sql.exec("DELETE FROM lineup_dirty WHERE team_id = ?", teamId);
        });
        checkTeam(core, teamId, nowSec);
      } catch (error) {
        core.storage.kv.put<Night>(NIGHT_KEY, { date, after: teamId });
        recordFailure(sql, teamId, nowSec, error);
      }
    }
    if (teams.length <= room)
      core.storage.kv.put<Night>(NIGHT_KEY, { date, after: null });
  }
}

/**
 * The instants the model needs the alarm: now while teams wait or tonight's walk is open, else the next 04:00 local.
 * With no finished game in the window there is nothing to walk and no wake.
 */
export function modelWake(core: Core, nowMs: number): number[] {
  const sql = core.storage.sql;
  const times: number[] = [];
  // A team waiting out a failure is due when its wait ends, not before.
  const dirty = sql
    .exec<{ at: number | null }>("SELECT MIN(retry_at) AS at FROM lineup_dirty")
    .toArray()[0]?.at;
  if (dirty !== null && dirty !== undefined) {
    if (dirty * 1000 <= nowMs) return [nowMs];
    times.push(dirty * 1000);
  }
  if (hasChecks(sql)) {
    const start = sql
      .exec<{ at: number | null }>(
        `SELECT MIN(g.starts_at) AS at ${awaiting}`,
        Math.floor(nowMs / 1000),
      )
      .one().at;
    if (start !== null) {
      if ((start - LEAD) * 1000 <= nowMs) return [nowMs];
      times.push((start - LEAD) * 1000);
    }
  }
  if (
    !sql
      .exec(
        "SELECT 1 FROM games WHERE status IN ('final','forfeit') AND kind IN ('game','playoff') AND starts_at >= ? LIMIT 1",
        Math.floor(nowMs / 1000) - WINDOW_DAYS * 86400,
      )
      .toArray().length
  )
    return times;
  const zone = zoneOf(core);
  const local =
    Temporal.Instant.fromEpochMilliseconds(nowMs).toZonedDateTimeISO(zone);
  const today = local.toPlainDate();
  const open = nightOf(core, today.toString()).after !== null;
  if (open && local.hour >= NIGHT_HOUR) return [nowMs];
  const day = open ? today : today.add({ days: 1 });
  times.push(
    day.toZonedDateTime({
      timeZone: zone,
      plainTime: Temporal.PlainTime.from({ hour: NIGHT_HOUR }),
    }).epochMilliseconds,
  );
  return times;
}
