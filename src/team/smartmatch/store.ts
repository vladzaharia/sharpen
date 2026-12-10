// The hidden lineup model: levels and pair scores kept per team. This file alone reads or writes its tables, and
// nothing it holds (mu, n_eff, scores) leaves it except as a band or a pair score. No line it logs names a value.
import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../../core/module";
import { DEFAULT_TIMEZONE } from "../../zones";
import { readEvidence } from "./evidence";
import {
  type Level,
  levelOf,
  pairKey,
  pairScores,
  type Role,
  rateTeam,
  SHRINKAGE_K,
  SIGMA_SCALE,
  WORKING_LINES,
} from "./rating";

type Sql = Pick<SqlStorage, "exec">;

/** Teams recomputed in one tick. */
const BATCH = 5;
/** The nightly walk starts at this local hour and covers teams with a finished game in this many days. */
const NIGHT_HOUR = 4;
const WINDOW_DAYS = 400;
const NIGHT_KEY = "lineup-model:night";
const FAILED = "lineup model refresh failed";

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

/** The band and its uncertainty per person and role; a person with no row is not in the result. */
export function levelsFor(
  sql: Sql,
  teamId: string,
  personIds?: readonly string[],
): Record<string, Partial<Record<Role, Level>>> {
  const wanted = personIds ? new Set(personIds) : null;
  const out: Record<string, Partial<Record<Role, Level>>> = {};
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
    );
  }
  return out;
}

/** Pair scores keyed by `pairKey`; with `personIds`, only pairs whose two people are both named. */
export function pairsFor(
  sql: Sql,
  teamId: string,
  personIds?: readonly string[],
): Record<string, number> {
  const wanted = personIds ? new Set(personIds) : null;
  const out: Record<string, number> = {};
  for (const row of sql
    .exec<{
      unit: Role;
      person_id: string;
      partner_id: string;
      score: number;
    }>(
      "SELECT unit, person_id, partner_id, score FROM lineup_pairs WHERE team_id = ?",
      teamId,
    )
    .toArray()) {
    if (wanted && !(wanted.has(row.person_id) && wanted.has(row.partner_id)))
      continue;
    out[pairKey(row.unit, row.person_id, row.partner_id)] = row.score;
  }
  return out;
}

/** A counter that moves only when what a lineup would read changes; 0 for a team with no model. */
export function modelVersion(sql: Sql, teamId: string): number {
  return (
    sql
      .exec<{ version: number }>(
        "SELECT version FROM lineup_model WHERE team_id = ?",
        teamId,
      )
      .toArray()[0]?.version ?? 0
  );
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
  const { mu0, people } = rateTeam(evidence.rows, evidence.latestDay);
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
  const hash = fingerprint(
    [
      ...ratings.map(
        (r) => `R|${r.personId}|${r.role}|${six(r.mu)}|${six(r.nEff)}`,
      ),
      ...pairs.map(
        (p) =>
          `P|${p.unit}|${p.personId}|${p.partnerId}|${six(p.score)}|${six(p.together)}`,
      ),
    ].join("\n"),
  );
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

/** Marks a team for the next tick. Harmless when the team module's tables are not there. */
export function markDirty(sql: Sql, teamId: string, now: number) {
  if (!present(sql)) return;
  sql.exec(
    "INSERT OR IGNORE INTO lineup_dirty (team_id, since) VALUES (?, ?)",
    teamId,
    now,
  );
}

const teamsOf = (sql: Sql, personId: string) =>
  sql
    .exec<{ team_id: string }>(
      "SELECT team_id FROM team_players WHERE person_id = ? UNION SELECT team_id FROM lineup_ratings WHERE person_id = ?",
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

/** A merge: both people's teams are recomputed from the re-keyed rows, and an excluded person excludes the survivor. */
export function onMerged(sql: Sql, from: string, to: string, now: number) {
  if (!present(sql)) return;
  const hidden = sql
    .exec("SELECT 1 FROM lineup_excluded WHERE person_id IN (?, ?)", from, to)
    .toArray().length;
  if (hidden)
    sql.exec(
      "INSERT OR IGNORE INTO lineup_excluded (person_id, at) VALUES (?, ?)",
      to,
      now,
    );
  markPersonDirty(sql, from, now);
  markPersonDirty(sql, to, now);
}

/** Deletion on request: the person's rows go, and from now on they count as having no usable stats. */
export function forget(sql: Sql, personId: string, now: number) {
  if (!present(sql)) return;
  const teams = teamsOf(sql, personId);
  sql.exec("DELETE FROM lineup_ratings WHERE person_id = ?", personId);
  sql.exec(
    "DELETE FROM lineup_pairs WHERE person_id = ? OR partner_id = ?",
    personId,
    personId,
  );
  sql.exec(
    "INSERT OR IGNORE INTO lineup_excluded (person_id, at) VALUES (?, ?)",
    personId,
    now,
  );
  for (const teamId of teams) markDirty(sql, teamId, now);
}

/** A deleted team leaves nothing behind. */
export function forgetTeam(sql: Sql, teamId: string) {
  if (!present(sql)) return;
  for (const table of [
    "lineup_ratings",
    "lineup_pairs",
    "lineup_model",
    "lineup_dirty",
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

/**
 * One tick of the model: the dirty teams first, then the nightly walk, five teams at most. Each team is one
 * transaction holding its rows, its dirty mark and the walk's place, so a failure leaves all three as they were.
 * A failure throws fixed text; nothing the model holds reaches a log.
 */
export function refreshModels(core: Core, nowMs: number) {
  const sql = core.storage.sql;
  const nowSec = Math.floor(nowMs / 1000);
  let room = BATCH;
  let failed = false;
  for (const { team_id: teamId } of sql
    .exec<{ team_id: string }>(
      "SELECT team_id FROM lineup_dirty ORDER BY since, team_id LIMIT ?",
      room,
    )
    .toArray()) {
    room--;
    try {
      core.storage.transactionSync(() => {
        recompute(sql, teamId, nowSec);
        sql.exec("DELETE FROM lineup_dirty WHERE team_id = ?", teamId);
      });
    } catch {
      failed = true;
    }
  }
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
      try {
        core.storage.transactionSync(() => {
          core.storage.kv.put<Night>(NIGHT_KEY, { date, after: teamId });
          recompute(sql, teamId, nowSec);
          sql.exec("DELETE FROM lineup_dirty WHERE team_id = ?", teamId);
        });
      } catch {
        failed = true;
        break;
      }
    }
    if (!failed && teams.length <= room)
      core.storage.kv.put<Night>(NIGHT_KEY, { date, after: null });
  }
  if (failed) throw new Error(FAILED);
}

/**
 * The instants the model needs the alarm: now while teams wait or tonight's walk is open, else the next 04:00 local.
 * With no finished game in the window there is nothing to walk and no wake.
 */
export function modelWake(core: Core, nowMs: number): number[] {
  const sql = core.storage.sql;
  if (sql.exec("SELECT 1 FROM lineup_dirty LIMIT 1").toArray().length)
    return [nowMs];
  if (
    !sql
      .exec(
        "SELECT 1 FROM games WHERE status IN ('final','forfeit') AND kind IN ('game','playoff') AND starts_at >= ? LIMIT 1",
        Math.floor(nowMs / 1000) - WINDOW_DAYS * 86400,
      )
      .toArray().length
  )
    return [];
  const zone = zoneOf(core);
  const local =
    Temporal.Instant.fromEpochMilliseconds(nowMs).toZonedDateTimeISO(zone);
  const today = local.toPlainDate();
  const open = nightOf(core, today.toString()).after !== null;
  if (open && local.hour >= NIGHT_HOUR) return [nowMs];
  const day = open ? today : today.add({ days: 1 });
  return [
    day.toZonedDateTime({
      timeZone: zone,
      plainTime: Temporal.PlainTime.from({ hour: NIGHT_HOUR }),
    }).epochMilliseconds,
  ];
}
