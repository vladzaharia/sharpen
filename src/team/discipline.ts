import { Temporal } from "@js-temporal/polyfill";
import {
  APPEAL_NOT_ALLOWED,
  CHANGED_SHOWING_LATEST,
  suspensionFrom,
} from "../copy";
import { InputError } from "../errors";
import { DEFAULT_TIMEZONE } from "../zones";
import type { Who } from "./games";
import {
  ACTIVE_FROM,
  activeWhere,
  sourceWhere,
  teamZone,
} from "./league/active";
import { leaguePrint } from "./league/hidden";
import type { LeagueSuspensionRecord } from "./league/provider";
import {
  type ApplyResult,
  closeRow,
  type Held,
  openRow,
  type ReviewRow,
  type Run,
  review,
} from "./league/sync";

export * from "./evaluate";

import { accountNames, namesOf } from "../people/facts";
import { openWarningRows, penaltiesOf, teamRecord } from "./discipline-record";
import { onGameMerged } from "./league/game-merged";
import { sheetKeyOf, sheetRowOf } from "./league/sheet-key";
import { SUSPENSION_NOTE_MAX } from "./limits";
import {
  evaluateAll,
  evaluateLinked,
  evaluateTeamPenalties,
  restorableWarning,
  settleWarnings,
} from "./penalties";
import { isOnTeam } from "./ranks";
import { type Effective, resolvedValue, rulesAt } from "./rules/resolve";
import {
  FIFO,
  SUSPENSION_KIND,
  servedCount,
  standing,
  upcomingGames,
} from "./standing";

export { type Standing, standing } from "./standing";

type Sql = Pick<SqlStorage, "exec">;

/** One suspension (design 3.3, 18.6). */
export type SuspensionRow = {
  id: string;
  person_id: string;
  provider: string | null;
  league_ref: string | null;
  team_id: string | null;
  source: "league" | "entered";
  league_key: string | null;
  state: "active" | "lifted" | "replaced";
  on_date: string;
  games: number | null;
  open_ended: 0 | 1;
  edited: string;
  note: string;
  appeal_sent_on: string | null;
  lift_reason: "league" | "appeal" | "other" | null;
  lifted_at: number | null;
  replaced_by: string | null;
  entered_by: string;
  created_at: number;
  updated_by: string | null;
  updated_at: number | null;
  version: number;
};
/** One row of the league's suspensions page that concerns this server. */
export type LeagueSuspensionRow = {
  provider: string;
  league_ref: string;
  league_key: string;
  player_ref: string;
  league_team_ref: string;
  season_ref: string;
  on_date: string;
  division: string;
  games: number;
  first_seen: number;
  last_seen: number;
  missing_at: number | null;
};
export type SuspensionChange = {
  kind:
    | "created"
    | "edited"
    | "league"
    | "lifted"
    | "restored"
    | "replaced"
    | "appeal"
    | "marked"
    | "served"
    /** The games a suspension covers may have moved (a game cancelled, merged or recounted): the card and the seats follow. */
    | "recounted";
  suspension: SuspensionRow;
  before: SuspensionRow | null;
  actorId: string;
  /** Set for a served-game mark, and for a game whose counted state the recount changed. */
  gameId?: string;
  /** "served": the game's state before and after the recount, null for no row. */
  served?: { before: ServedState | null; after: ServedState | null };
};
type Listener = (sql: Sql, change: SuspensionChange) => void;

const listeners: Listener[] = [];
/**
 * Called inside the transaction of every suspension write, once per write, so
 * a listener's own writes commit or roll back with it. Returns the undo.
 */
export function onSuspensionChanged(listener: Listener): () => void {
  listeners.push(listener);
  return () => {
    const at = listeners.indexOf(listener);
    if (at !== -1) listeners.splice(at, 1);
  };
}
function emit(sql: Sql, change: SuspensionChange) {
  for (const listener of [...listeners]) listener(sql, change);
}

const KIND = SUSPENSION_KIND;
const PAIR_DAYS = 7;
const ENTRY_DAYS = 14;
const APPEAL_ENTRY_DAYS = 7;
const NOTE_LENGTH = SUSPENSION_NOTE_MAX;
const LIFT_REASONS = ["league", "appeal", "other"] as const;
const MARK_STATES = ["served", "not-served", "league-decides"] as const;
export type ServedState = (typeof MARK_STATES)[number];
const NO_RANKS = { captainRoleId: "", alternateRoleId: "" };

const subjectOf = (key: string) => `row:${key}`;
const edits = (row: SuspensionRow) => JSON.parse(row.edited) as string[];
const plain = (date: string) => Temporal.PlainDate.from(date);
const apart = (a: string, b: string) =>
  Math.abs(plain(a).until(plain(b), { largestUnit: "days" }).days);
export const todayIn = (now: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(now * 1000)
    .toZonedDateTimeISO(zone)
    .toPlainDate();

const suspension = (sql: Sql, id: string) =>
  sql
    .exec<SuspensionRow>("SELECT * FROM suspensions WHERE id = ?", id)
    .toArray()[0];
const leagueSuspension = (
  sql: Sql,
  provider: string,
  league: string,
  key: string,
) =>
  sql
    .exec<SuspensionRow>(
      "SELECT * FROM suspensions WHERE provider = ? AND league_ref = ? AND league_key = ?",
      provider,
      league,
      key,
    )
    .toArray()[0];
const leagueRow = (sql: Sql, provider: string, league: string, key: string) =>
  sql
    .exec<LeagueSuspensionRow>(
      "SELECT * FROM league_suspension_rows WHERE provider = ? AND league_ref = ? AND league_key = ?",
      provider,
      league,
      key,
    )
    .toArray()[0];

/** Whether the person is on the team (design 4.4), by the cached roles. */
export const onTeam = (sql: Sql, personId: string, teamId: string) =>
  isOnTeam(sql, NO_RANKS, personId, teamId);

function audit(
  sql: Sql,
  row: SuspensionRow,
  before: SuspensionRow | null,
  actorId: string,
  now: number,
) {
  sql.exec(
    "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    row.team_id,
    row.person_id,
    `discipline:${row.id}`,
    before ? JSON.stringify(before) : null,
    JSON.stringify(row),
    actorId,
    now * 1000,
  );
}

/** Writes the changed columns, bumps the version, audits and tells the listeners; all in the caller's transaction. */
function update(
  sql: Sql,
  before: SuspensionRow,
  set: Partial<SuspensionRow>,
  kind: SuspensionChange["kind"],
  actorId: string,
  now: number,
): SuspensionRow {
  const values: Record<string, unknown> = {
    ...set,
    updated_by: actorId,
    updated_at: now,
    version: before.version + 1,
  };
  const keys = Object.keys(values);
  sql.exec(
    `UPDATE suspensions SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE id = ?`,
    ...keys.map((key) => (values[key] ?? null) as string | number | null),
    before.id,
  );
  const after = suspension(sql, before.id) as SuspensionRow;
  // An explicit edit to the suspension's terms or restoration opens a fresh decision.
  if (
    kind === "restored" ||
    (kind === "edited" &&
      ["on_date", "games", "open_ended", "team_id"].some((key) => key in set))
  )
    sql.exec("DELETE FROM suspension_rules WHERE suspension_id=?", before.id);
  if (after.state !== "active" && !after.team_id)
    freezeIfClosed(sql, after, now);
  audit(sql, after, before, actorId, now);
  emit(sql, { kind, suspension: after, before, actorId });
  return after;
}

function insert(
  sql: Sql,
  row: Omit<
    SuspensionRow,
    | "id"
    | "version"
    | "updated_by"
    | "updated_at"
    | "lift_reason"
    | "lifted_at"
    | "replaced_by"
    | "state"
  >,
  actorId: string,
): SuspensionRow {
  const id = crypto.randomUUID();
  sql.exec(
    `INSERT INTO suspensions (id, person_id, provider, league_ref, team_id, source, league_key, state, on_date, games, open_ended, edited, note, appeal_sent_on, entered_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    row.person_id,
    row.provider,
    row.league_ref,
    row.team_id,
    row.source,
    row.league_key,
    row.on_date,
    row.games,
    row.open_ended,
    row.edited,
    row.note,
    row.appeal_sent_on,
    row.entered_by,
    row.created_at,
  );
  const after = suspension(sql, id) as SuspensionRow;
  audit(sql, after, null, actorId, row.created_at);
  emit(sql, { kind: "created", suspension: after, before: null, actorId });
  // A suspension of the person closes the early warning it answers (18.6).
  settleWarnings(sql, row.person_id);
  return after;
}

// League suspensions (design 18.6, 1).

export type SuspensionsInput = {
  coverage: { complete: boolean };
  suspensions: LeagueSuspensionRecord[];
  /** Keys listed on the earlier pages of the same run: never missing. */
  listed?: string[];
};
export type SuspensionsApplied = {
  /** Suspensions created. */
  created: string[];
  /** Suspensions the league changed. */
  changed: string[];
  /** League rows whose player has no link yet. */
  waiting: string[];
  /** Review rows opened or updated. */
  held: string[];
  /** League rows no longer listed. */
  missing: string[];
  /** Page rows that concern nobody on this server. */
  skipped: number;
};

const runOf = (
  sql: Sql,
  provider: string,
  league: string,
  now: number,
): Run => ({
  sql,
  provider,
  league,
  now,
  zone: teamZone(sql, undefined, provider),
  result: {
    applied: true,
    inserted: [],
    changed: [],
    adopted: [],
    held: [],
    warnings: [],
  } satisfies ApplyResult,
});

/** The player has a league link here, is on a linked team's league roster, or the row's team is linked (18.6). */
function concerns(run: Run, record: LeagueSuspensionRecord) {
  return (
    run.sql
      .exec(
        `SELECT 1 WHERE EXISTS (SELECT 1 FROM player_league_links WHERE provider = ?1 AND league_ref = ?2 AND player_ref = ?3)
           OR EXISTS (SELECT 1 FROM league_roster r JOIN ${ACTIVE_FROM} AND l.provider = r.provider AND l.league_ref = r.league_ref AND l.season_ref = r.season_ref AND l.league_team_ref = r.league_team_ref
                      WHERE r.provider = ?1 AND r.league_ref = ?2 AND r.player_ref = ?3 AND r.removed_at IS NULL AND ${activeWhere()})
           OR EXISTS (SELECT 1 FROM ${ACTIVE_FROM} WHERE l.provider = ?1 AND l.league_ref = ?2 AND l.season_ref = ?4 AND l.league_team_ref = ?5 AND ${activeWhere()})`,
        run.provider,
        run.league,
        record.playerRef,
        record.seasonRef,
        record.leagueTeamRef,
      )
      .toArray().length > 0
  );
}

/** The target of the last standing decision on a held field (person, origin, pair). */
function chosen(sql: Sql, key: string, field: string): string | null {
  const row = sql
    .exec<{ detail: string }>(
      "SELECT detail FROM league_review WHERE kind = ? AND subject = ? AND field = ? AND decision = 'apply' AND json_extract(detail, '$.superseded') IS NULL ORDER BY decided_at DESC, rowid DESC LIMIT 1",
      KIND,
      subjectOf(key),
      field,
    )
    .toArray()[0];
  if (!row) return null;
  const target = (JSON.parse(row.detail) as { target?: unknown }).target;
  return typeof target === "string" ? target : null;
}

const held = (
  row: LeagueSuspensionRow,
  field: string,
  teamId: string | null,
  extra: Record<string, unknown>,
): Held => ({
  kind: KIND,
  subject: subjectOf(row.league_key),
  field,
  teamId: teamId ?? undefined,
  playerRef: row.player_ref,
  extra: {
    key: row.league_key,
    provider: row.provider,
    leagueRef: row.league_ref,
    ...extra,
  },
});

/** Closes the rows that stood in for a suspension not yet made. */
function closePending(run: Run, key: string) {
  for (const field of ["person", "origin", "pair", "games"]) {
    const open = openRow(run.sql, KIND, subjectOf(key), field);
    if (open) closeRow(run, open);
  }
}

function personOf(
  run: Run,
  row: LeagueSuspensionRow,
): { personId?: string; waiting?: boolean; people?: string[] } {
  const picked = chosen(run.sql, row.league_key, "person");
  if (picked) return { personId: picked };
  const link = run.sql
    .exec<{ person_id: string; conflict: string | null }>(
      "SELECT person_id, conflict FROM player_league_links WHERE provider = ? AND league_ref = ? AND player_ref = ?",
      row.provider,
      row.league_ref,
      row.player_ref,
    )
    .toArray()[0];
  if (!link) return { waiting: true };
  if (link.conflict !== null) return { people: [link.person_id] };
  return { personId: link.person_id };
}

/** The origin team: the server team linked to the row's league team for its season; null when none is; ambiguous when the link is in conflict. */
function originOf(
  run: Run,
  row: LeagueSuspensionRow,
): { teamId: string | null } | { teams: string[] } {
  const picked = chosen(run.sql, row.league_key, "origin");
  if (picked) return { teamId: picked };
  const links = run.sql
    .exec<{ team_id: string; conflict: string | null }>(
      `SELECT l.team_id, l.conflict FROM ${ACTIVE_FROM} WHERE l.provider = ? AND l.league_ref = ? AND l.season_ref = ? AND l.league_team_ref = ? AND ${sourceWhere()} ORDER BY l.team_id`,
      row.provider,
      row.league_ref,
      row.season_ref,
      row.league_team_ref,
    )
    .toArray();
  if (links.length === 0) return { teamId: null };
  const [only] = links;
  if (links.length === 1 && only && only.conflict === null)
    return { teamId: only.team_id };
  return { teams: links.map((link) => link.team_id) };
}

const owedOf = (row: SuspensionRow) => (row.open_ended ? null : row.games);

/** Active entered suspensions of the person on the team within 7 days of the date, nearest first and then equal games first. */
function candidates(
  run: Run,
  personId: string,
  teamId: string,
  row: LeagueSuspensionRow,
) {
  return run.sql
    .exec<SuspensionRow>(
      "SELECT * FROM suspensions WHERE person_id = ? AND team_id = ? AND source = 'entered' AND state = 'active' ORDER BY on_date, created_at, id",
      personId,
      teamId,
    )
    .toArray()
    .filter((entry) => apart(entry.on_date, row.on_date) <= PAIR_DAYS)
    .filter(
      // An entry another league row is already paired with or held against is not free.
      (entry) =>
        run.sql
          .exec(
            "SELECT 1 FROM league_review WHERE kind = ?2 AND subject <> ?3 AND decision IS NULL AND (json_extract(detail, '$.entryId') = ?1 OR EXISTS (SELECT 1 FROM json_each(league_review.detail, '$.yours') WHERE value = ?1))",
            entry.id,
            KIND,
            subjectOf(row.league_key),
          )
          .toArray().length === 0,
    )
    .map((entry) => ({
      entry,
      distance: apart(entry.on_date, row.on_date),
      equal: owedOf(entry) === row.games ? 0 : 1,
    }))
    .sort((a, b) => a.distance - b.distance || a.equal - b.equal);
}

/** Makes the league suspension of a row; a paired entry becomes `replaced` and its served games and appeal follow. */
function create(
  run: Run,
  row: LeagueSuspensionRow,
  personId: string,
  teamId: string | null,
  entry: SuspensionRow | null,
  kept: boolean,
): SuspensionRow {
  const made = insert(
    run.sql,
    {
      person_id: personId,
      provider: row.provider,
      league_ref: row.league_ref,
      team_id: teamId,
      source: "league",
      league_key: row.league_key,
      on_date: row.on_date,
      games: kept && entry ? entry.games : row.games,
      open_ended: kept && entry ? entry.open_ended : 0,
      edited: JSON.stringify(kept ? ["games"] : []),
      note: entry?.note ?? "",
      appeal_sent_on: entry?.appeal_sent_on ?? null,
      entered_by: "league",
      created_at: run.now,
    },
    "league",
  );
  if (entry) {
    update(
      run.sql,
      entry,
      { state: "replaced", replaced_by: made.id },
      "replaced",
      "league",
      run.now,
    );
    run.sql.exec(
      "UPDATE suspension_games SET suspension_id = ? WHERE suspension_id = ?",
      made.id,
      entry.id,
    );
  }
  closePending(run, row.league_key);
  return made;
}

type Outcome = "created" | "changed" | "waiting" | "held" | "same";

/** A row with no suspension yet: resolve the person and the origin, pair with an entry, then create. */
function settleNew(run: Run, row: LeagueSuspensionRow): Outcome {
  const origin = originOf(run, row);
  const knownTeam = "teamId" in origin ? (origin.teamId ?? null) : null;
  const person = personOf(run, row);
  if (person.waiting) return "waiting";
  if (!person.personId) {
    review(
      run,
      held(row, "person", knownTeam, {
        people: person.people,
        leagueDecides: true,
      }),
      row.player_ref,
      null,
    );
    return "held";
  }
  const personId = person.personId;
  if (!("teamId" in origin)) {
    review(
      run,
      held(row, "origin", origin.teams[0] ?? null, {
        personId,
        teams: origin.teams,
        leagueDecides: true,
      }),
      row.league_team_ref,
      null,
    );
    return "held";
  }
  const teamId = origin.teamId;
  if (teamId === null) {
    create(run, row, personId, null, null, false);
    return "created";
  }
  const pairing = chosen(run.sql, row.league_key, "pair");
  let entry: SuspensionRow | null = null;
  if (pairing === "none") entry = null;
  else if (pairing) {
    const picked = suspension(run.sql, pairing);
    entry = picked?.state === "active" ? picked : null;
  } else {
    const found = candidates(run, personId, teamId, row);
    const [first, second] = found;
    if (
      first &&
      second &&
      first.distance === second.distance &&
      first.equal === second.equal
    ) {
      review(
        run,
        held(row, "pair", teamId, { personId }),
        { games: row.games, onDate: row.on_date },
        found
          .filter(
            (c) => c.distance === first.distance && c.equal === first.equal,
          )
          .map((c) => c.entry.id),
      );
      return "held";
    }
    entry = first?.entry ?? null;
  }
  if (entry && owedOf(entry) !== row.games) {
    const outcome = review(
      run,
      held(row, "games", teamId, { personId, entryId: entry.id }),
      row.games,
      owedOf(entry),
    );
    if (outcome === "held") return "held";
    create(run, row, personId, teamId, entry, outcome === "kept");
    return "created";
  }
  create(run, row, personId, teamId, entry, false);
  return "created";
}

const DETACHED = "unlinked";
const detachedRow = (row: SuspensionRow) =>
  row.state === "lifted" &&
  row.lift_reason === "other" &&
  row.updated_by === DETACHED;

/** A known row: league values apply, except a field a person edited, which is held (design 5.8 rules). */
function settleKnown(
  run: Run,
  row: LeagueSuspensionRow,
  known: SuspensionRow,
): Outcome {
  let current = known;
  let changed = false;
  // A row set aside keeps that mark through league updates, so relinking brings it back.
  const by = detachedRow(known) ? DETACHED : "league";
  // A listed row agrees with "listed" again, closing a "No longer listed" row.
  review(
    run,
    held(row, "listed", current.team_id, { suspensionId: current.id }),
    true,
    true,
  );
  if (current.team_id === null) {
    const origin = originOf(run, row);
    if ("teamId" in origin && origin.teamId) {
      current = update(
        run.sql,
        current,
        { team_id: origin.teamId },
        "league",
        by,
        run.now,
      );
      changed = true;
    }
  }
  const fields = [
    { field: "games", league: row.games as unknown, yours: owedOf(current) },
    { field: "on_date", league: row.on_date, yours: current.on_date },
  ];
  for (const { field, league, yours } of fields) {
    const edited = edits(current);
    if (!edited.includes(field)) {
      if (league === yours) continue;
      current = update(
        run.sql,
        current,
        field === "games"
          ? { games: row.games, open_ended: 0 }
          : { on_date: row.on_date },
        "league",
        by,
        run.now,
      );
      changed = true;
      continue;
    }
    const outcome = review(
      run,
      held(row, field, current.team_id, {
        personId: current.person_id,
        suspensionId: current.id,
      }),
      league,
      yours,
    );
    if (outcome === "agree")
      current = update(
        run.sql,
        current,
        { edited: JSON.stringify(edited.filter((name) => name !== field)) },
        "league",
        by,
        run.now,
      );
  }
  return changed ? "changed" : "same";
}

function settle(run: Run, row: LeagueSuspensionRow): Outcome {
  const known = leagueSuspension(
    run.sql,
    row.provider,
    row.league_ref,
    row.league_key,
  );
  return known ? settleKnown(run, row, known) : settleNew(run, row);
}

/**
 * Applies a parsed suspensions page (design 18.6) inside the caller's
 * transaction. Rows that concern nobody here are skipped; each kept row is
 * stored in `league_suspension_rows` and settled into `suspensions` or held
 * in `league_review`. On a complete page, a known row newer than the page's
 * oldest date that is no longer listed is held as "No longer listed".
 * Applying the same page again only moves `last_seen`.
 */
export function applySuspensions(
  sql: Sql,
  league: { provider: string; leagueRef: string },
  page: SuspensionsInput,
  now: number,
): SuspensionsApplied {
  return recounting(sql, now, () => applyPage(sql, league, page, now));
}

function applyPage(
  sql: Sql,
  league: { provider: string; leagueRef: string },
  page: SuspensionsInput,
  now: number,
): SuspensionsApplied {
  const run = runOf(sql, league.provider, league.leagueRef, now);
  const out: SuspensionsApplied = {
    created: [],
    changed: [],
    waiting: [],
    held: [],
    missing: [],
    skipped: 0,
  };
  const listed = new Set([
    ...page.suspensions.map((record) => record.leagueKey),
    ...(page.listed ?? []),
  ]);
  const records = [...page.suspensions].sort(
    (a, b) =>
      a.onDate.localeCompare(b.onDate) ||
      a.leagueKey.localeCompare(b.leagueKey),
  );
  for (const record of records) {
    const stored = leagueRow(
      sql,
      league.provider,
      league.leagueRef,
      record.leagueKey,
    );
    if (!stored && !concerns(run, record)) {
      out.skipped++;
      continue;
    }
    if (record.games < 1) continue;
    sql.exec(
      `INSERT INTO league_suspension_rows (provider, league_ref, league_key, player_ref, league_team_ref, season_ref, on_date, division, games, first_seen, last_seen)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (provider, league_ref, league_key) DO UPDATE SET
         player_ref = excluded.player_ref, league_team_ref = excluded.league_team_ref, season_ref = excluded.season_ref,
         on_date = excluded.on_date, division = excluded.division, games = excluded.games,
         last_seen = excluded.last_seen, missing_at = NULL`,
      league.provider,
      league.leagueRef,
      record.leagueKey,
      record.playerRef,
      record.leagueTeamRef,
      record.seasonRef,
      record.onDate,
      record.division,
      record.games,
      now,
      now,
    );
    const row = leagueRow(
      sql,
      league.provider,
      league.leagueRef,
      record.leagueKey,
    ) as LeagueSuspensionRow;
    const outcome = settle(run, row);
    if (outcome === "created") {
      const made = leagueSuspension(
        sql,
        league.provider,
        league.leagueRef,
        record.leagueKey,
      );
      if (made) out.created.push(made.id);
    } else if (outcome === "changed") {
      const known = leagueSuspension(
        sql,
        league.provider,
        league.leagueRef,
        record.leagueKey,
      );
      if (known) out.changed.push(known.id);
    } else if (outcome === "waiting") out.waiting.push(record.leagueKey);
  }
  const oldest = records[0]?.onDate;
  if (page.coverage.complete && oldest) {
    // A row older than the page's window may simply have scrolled off, so only newer rows count as missing.
    const gone = sql
      .exec<LeagueSuspensionRow>(
        "SELECT * FROM league_suspension_rows WHERE provider = ? AND league_ref = ? AND on_date > ? ORDER BY on_date, league_key",
        league.provider,
        league.leagueRef,
        oldest,
      )
      .toArray()
      .filter((row) => !listed.has(row.league_key));
    for (const row of gone) {
      if (row.missing_at === null)
        sql.exec(
          "UPDATE league_suspension_rows SET missing_at = ? WHERE provider = ? AND league_ref = ? AND league_key = ?",
          now,
          row.provider,
          row.league_ref,
          row.league_key,
        );
      out.missing.push(row.league_key);
      const known = leagueSuspension(
        sql,
        row.provider,
        row.league_ref,
        row.league_key,
      );
      if (known?.state === "active")
        review(
          run,
          held(row, "listed", known.team_id, {
            personId: known.person_id,
            suspensionId: known.id,
          }),
          false,
          true,
        );
    }
  }
  out.held = [...new Set(run.result.held)];
  return out;
}

/** A player's league link was confirmed: the rows that waited for it are settled now, in the caller's transaction. */
export function leagueLinkConfirmed(
  sql: Sql,
  provider: string,
  leagueRef: string,
  playerRef: string,
  now: number,
): string[] {
  const created = recounting(sql, now, () =>
    settleLinked(sql, provider, leagueRef, playerRef, now),
  );
  // The person the link names may hold suspensions the link did not change.
  for (const row of sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM player_league_links WHERE provider = ? AND league_ref = ? AND player_ref = ?",
      provider,
      leagueRef,
      playerRef,
    )
    .toArray())
    recountPerson(sql, row.person_id, now);
  // Penalties the league listed under this player count for the person now.
  evaluateLinked(sql, provider, leagueRef, playerRef, now);
  return created;
}

function settleLinked(
  sql: Sql,
  provider: string,
  leagueRef: string,
  playerRef: string,
  now: number,
): string[] {
  const run = runOf(sql, provider, leagueRef, now);
  const rows = sql
    .exec<LeagueSuspensionRow>(
      "SELECT * FROM league_suspension_rows WHERE provider = ? AND league_ref = ? AND player_ref = ? ORDER BY on_date, league_key",
      provider,
      leagueRef,
      playerRef,
    )
    .toArray();
  const created: string[] = [];
  for (const row of rows) {
    const known = leagueSuspension(sql, provider, leagueRef, row.league_key);
    if (known) follow(run, row, known);
    else if (settle(run, row) === "created") {
      const made = leagueSuspension(sql, provider, leagueRef, row.league_key);
      if (made) created.push(made.id);
    }
  }
  return created;
}

/**
 * A league suspension follows the league player, not the person it was once linked to: it moves to the
 * player's holder, is set aside while nobody holds the player, and comes back when someone does.
 * A suspension a person lifted or replaced stays as it is.
 */
function follow(run: Run, row: LeagueSuspensionRow, known: SuspensionRow) {
  const holder = run.sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM player_league_links WHERE provider = ? AND league_ref = ? AND player_ref = ? AND conflict IS NULL",
      row.provider,
      row.league_ref,
      row.player_ref,
    )
    .toArray()[0]?.person_id;
  const detached = detachedRow(known);
  if (!holder) {
    if (known.state === "active")
      update(
        run.sql,
        known,
        { state: "lifted", lift_reason: "other", lifted_at: run.now },
        "lifted",
        DETACHED,
        run.now,
      );
    return;
  }
  if (known.state !== "active" && !detached) return;
  let current = known;
  if (holder !== current.person_id) {
    // A game the holder already has a row for is counted once, under the holder's own row.
    run.sql.exec(
      "DELETE FROM suspension_games WHERE suspension_id = ? AND game_id IN (SELECT game_id FROM suspension_games WHERE person_id = ?)",
      current.id,
      holder,
    );
    run.sql.exec(
      "UPDATE suspension_games SET person_id = ? WHERE suspension_id = ?",
      holder,
      current.id,
    );
    current = update(
      run.sql,
      current,
      { person_id: holder },
      "league",
      "league",
      run.now,
    );
  }
  if (detached)
    update(
      run.sql,
      current,
      { state: "active", lift_reason: null, lifted_at: null },
      "restored",
      "league",
      run.now,
    );
}

// Served games (design 18.6).

export type RecountInput = {
  /** One person, one origin team. `games` null: until the league decides. */
  suspensions: {
    id: string;
    teamId: string;
    onDate: string;
    createdAt: number;
    games: number | null;
    state: "active" | "lifted" | "replaced";
    liftedAt: number | null;
    servedOnForfeit?: "served" | "not-served" | null;
  }[];
  /** The origin team's games, every season. */
  games: {
    id: string;
    kind: "game" | "playoff" | "scrimmage" | "practice";
    localDate: string;
    startsAt: number;
    status: "scheduled" | "final" | "forfeit" | "cancelled" | "postponed";
    sheet: "complete" | "partial" | "none";
    onSheet: boolean;
    attendance: "here" | "late" | "absent" | "unmarked";
    confirmed: boolean;
    /** The rule of the game's own season; absent: `values`. */
    servedOnForfeit?: "served" | "not-served" | null;
  }[];
  /** The `source='ca'` rows. */
  marks: { suspensionId: string; gameId: string; state: ServedState }[];
  values: { servedOnForfeit: "served" | "not-served" | null };
};
export type ServedRow = {
  suspensionId: string;
  gameId: string;
  state: ServedState;
  reason: string;
};

/** The served-game rows of one person and origin team; pure (design 18.6 rules 1 to 8). */
export function recountServed(input: RecountInput): { rows: ServedRow[] } {
  const order = input.suspensions
    .filter((row) => row.state !== "replaced")
    .sort(
      (a, b) =>
        a.onDate.localeCompare(b.onDate) ||
        a.createdAt - b.createdAt ||
        a.id.localeCompare(b.id),
    );
  const known = new Set(order.map((row) => row.id));
  const served = new Map(order.map((row) => [row.id, 0]));
  const marks = new Map(input.marks.map((mark) => [mark.gameId, mark]));
  const owes = (row: RecountInput["suspensions"][number], startsAt: number) =>
    (row.state === "active" ||
      (row.liftedAt !== null && startsAt < row.liftedAt)) &&
    (row.games === null || (served.get(row.id) ?? 0) < row.games);
  const rows: ServedRow[] = [];
  const games = input.games
    .filter((game) => game.kind === "game" || game.kind === "playoff")
    .sort((a, b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id));
  for (const game of games) {
    const mark = marks.get(game.id);
    if (mark) {
      // Never overwritten; counts as its state does, for its own suspension.
      if (!known.has(mark.suspensionId)) continue;
      const own = order.find((row) => row.id === mark.suspensionId);
      // A stale mark (a game now cancelled or before the Date, or a suspension already paid) is kept and flagged, never counted.
      const stale =
        !own ||
        game.status === "cancelled" ||
        game.localDate < own.onDate ||
        (own.games !== null && (served.get(own.id) ?? 0) >= own.games);
      rows.push({ ...mark, reason: stale ? "ca-stale" : "ca" });
      if (mark.state === "served" && !stale)
        served.set(mark.suspensionId, (served.get(mark.suspensionId) ?? 0) + 1);
      continue;
    }
    if (game.status !== "final" && game.status !== "forfeit") continue;
    const owing = order.find((row) => owes(row, game.startsAt));
    if (!owing || game.localDate < owing.onDate) continue;
    const row = (state: ServedState, reason: string) =>
      rows.push({ suspensionId: owing.id, gameId: game.id, state, reason });
    if (game.localDate === owing.onDate) {
      row("league-decides", "same-day");
      continue;
    }
    const [state, reason] = evidenceOf(game, {
      servedOnForfeit:
        owing.servedOnForfeit !== undefined
          ? owing.servedOnForfeit
          : (game.servedOnForfeit ?? input.values.servedOnForfeit),
    });
    row(state, reason);
    if (state === "served")
      served.set(owing.id, (served.get(owing.id) ?? 0) + 1);
  }
  return { rows };
}

function evidenceOf(
  game: RecountInput["games"][number],
  values: RecountInput["values"],
): [ServedState, string] {
  if (game.status === "forfeit")
    return [values.servedOnForfeit ?? "league-decides", "forfeit"];
  if (game.onSheet || game.attendance === "here" || game.attendance === "late")
    return ["not-served", "played"];
  if (game.sheet === "complete" || game.confirmed) return ["served", "absent"];
  return ["league-decides", "no-evidence"];
}

type GameRow = {
  id: string;
  team_id: string;
  kind: RecountInput["games"][number]["kind"];
  local_date: string;
  starts_at: number;
  status: RecountInput["games"][number]["status"];
  provider: string | null;
  league_ref: string | null;
  season_ref: string | null;
  game_ref: string | null;
  roll_call_confirmed_at: number | null;
  attendance: string | null;
  sheet_played: number | null;
};
type StoredServed = {
  person_id: string;
  game_id: string;
  suspension_id: string | null;
  state: ServedState;
  source: "system" | "ca";
  reason: string;
};

function sheetOf(
  sql: Sql,
  game: GameRow,
): RecountInput["games"][number]["sheet"] {
  const stats = sql
    .exec(
      "SELECT 1 FROM game_player_stats WHERE provider = ? AND league_ref = ? AND game_ref = ? LIMIT 1",
      ...sheetKeyOf(game),
    )
    .toArray().length;
  if (!stats) return "none";
  const held = sql
    .exec(
      "SELECT 1 FROM league_review WHERE kind IN ('dressed','sheet') AND game_id = ? AND decision IS NULL LIMIT 1",
      game.id,
    )
    .toArray().length;
  return held ? "partial" : "complete";
}

/** Suspension consequences are decided under the origin team's rule on the suspension date. */
function currentSuspensionRules(sql: Sql, row: SuspensionRow) {
  return rulesAt(sql, {
    teamId: row.team_id,
    date: row.on_date,
    season: seasonOf(sql, row),
    provider: row.provider,
    leagueRef: row.league_ref,
  });
}
/** Only claims used to decide a suspension are frozen. An unset value stays unset. */
const suspensionKeys = [
  "served_on_forfeit",
  "appeal_days",
  "appeal_minimum_games",
  "served_across_teams",
] as const;
function suspensionRules(sql: Sql, row: SuspensionRow): Effective {
  const frozen = sql
    .exec<{ rulebook: Effective["book"]; resolved: string }>(
      "SELECT rulebook, resolved FROM suspension_rules WHERE suspension_id = ?",
      row.id,
    )
    .toArray()[0];
  if (!frozen) return currentSuspensionRules(sql, row);
  const saved: Partial<Record<string, ReturnType<Effective["claim"]>>> =
    JSON.parse(frozen.resolved);
  return {
    active: true,
    book: frozen.rulebook,
    claim: (key) => saved[key] ?? null,
  };
}

function freezeIfClosed(
  sql: Sql,
  row: SuspensionRow,
  now: number,
  actorId = "system",
) {
  if (
    row.state === "active" &&
    (row.open_ended ||
      row.games === null ||
      servedCount(sql, row.id) < row.games)
  )
    return;
  if (
    sql
      .exec("SELECT 1 FROM suspension_rules WHERE suspension_id=?", row.id)
      .toArray().length
  )
    return;
  const rules = currentSuspensionRules(sql, row);
  const values = Object.fromEntries(
    suspensionKeys.map((key) => [key, rules.claim(key)]),
  );
  sql.exec(
    "INSERT INTO suspension_rules (suspension_id,schema_version,rulebook,resolved,frozen_at) VALUES (?,1,?,?,?)",
    row.id,
    rules.book,
    JSON.stringify({ ...values, closedBy: actorId }),
    now,
  );
}

/** Capture closures from before the first rules-aware deployment before a choice or legacy binding changes. */
export function freezeClosedTeamRules(
  sql: Sql,
  teamId: string | null,
  now: number,
) {
  for (const row of sql.exec<SuspensionRow>(
    "SELECT s.* FROM suspensions s LEFT JOIN suspension_rules f ON f.suspension_id=s.id WHERE f.suspension_id IS NULL AND (?1 IS NULL OR s.team_id=?1)",
    teamId,
  ))
    freezeIfClosed(sql, row, now);
}

function forfeitValue(
  sql: Sql,
  row: SuspensionRow,
): "served" | "not-served" | null {
  const value = resolvedValue<boolean>(
    suspensionRules(sql, row),
    "served_on_forfeit",
  );
  return value === true ? "served" : value === false ? "not-served" : null;
}

/** Recounts one person on one origin team and diff-writes the system rows; returns how many rows changed. */
function recountTeam(
  sql: Sql,
  personId: string,
  teamId: string,
  now: number,
  actorId = "system",
) {
  const suspensions = sql
    .exec<SuspensionRow>(
      "SELECT * FROM suspensions WHERE person_id = ? AND team_id = ?",
      personId,
      teamId,
    )
    .toArray();
  const byId = new Map(suspensions.map((row) => [row.id, row]));
  const games = sql
    .exec<GameRow>(
      `SELECT games.id, games.team_id, kind, local_date, starts_at, games.status, provider, league_ref, season_ref, game_ref, roll_call_confirmed_at,
              attendance.status attendance, CASE WHEN games.provider IS NULL THEN EXISTS (
                SELECT 1 FROM game_player_stats s WHERE ${sheetRowOf("s", "games")} AND s.person_id = ?1
              ) ELSE attendance.sheet_played END AS sheet_played
         FROM games LEFT JOIN attendance ON attendance.game_id = games.id AND attendance.person_id = ?1
        WHERE games.team_id = ?2 AND kind IN ('game','playoff')`,
      personId,
      teamId,
    )
    .toArray();
  const stored = sql
    .exec<StoredServed>(
      `SELECT * FROM suspension_games WHERE person_id = ?
         AND (game_id IN (SELECT id FROM games WHERE team_id = ?)
              OR suspension_id IN (SELECT id FROM suspensions WHERE person_id = ? AND team_id = ?))`,
      personId,
      teamId,
      personId,
      teamId,
    )
    .toArray();
  const existing = new Map(stored.map((row) => [row.game_id, row]));
  const frozen =
    actorId === "rules"
      ? new Set(
          sql
            .exec<{ suspension_id: string }>(
              "SELECT f.suspension_id FROM suspension_rules f JOIN suspensions s ON s.id=f.suspension_id WHERE s.team_id=? AND s.person_id=?",
              teamId,
              personId,
            )
            .toArray()
            .map((row) => row.suspension_id),
        )
      : new Set<string>();
  const fixed = (row: StoredServed | undefined) =>
    !!row?.suspension_id && frozen.has(row.suspension_id);
  const { rows } = recountServed({
    suspensions: suspensions
      .filter((row) => !frozen.has(row.id))
      .map((row) => ({
        id: row.id,
        teamId,
        onDate: row.on_date,
        createdAt: row.created_at,
        games: row.open_ended ? null : row.games,
        state: row.state,
        liftedAt: row.lifted_at,
        servedOnForfeit: forfeitValue(sql, row),
      })),
    games: games
      .filter((game) => !fixed(existing.get(game.id)))
      .map((game) => ({
        id: game.id,
        kind: game.kind,
        localDate: game.local_date,
        startsAt: game.starts_at,
        status: game.status,
        sheet: sheetOf(sql, game),
        onSheet: game.sheet_played === 1,
        attendance:
          game.attendance === "here" || game.attendance === "late"
            ? game.attendance
            : game.attendance
              ? "absent"
              : "unmarked",
        confirmed: game.roll_call_confirmed_at !== null,
      })),
    marks: stored.flatMap((row) =>
      row.source === "ca" && row.suspension_id
        ? [
            {
              suspensionId: row.suspension_id,
              gameId: row.game_id,
              state: row.state,
            },
          ]
        : [],
    ),
    values: { servedOnForfeit: null },
  });
  const wanted = new Map(rows.map((row) => [row.gameId, row]));
  let changed = 0;
  const tell = (
    suspensionId: string | null,
    gameId: string,
    before: ServedState | null,
    after: ServedState | null,
  ) => {
    changed++;
    const row = suspensionId ? byId.get(suspensionId) : undefined;
    if (!row || before === after) return;
    emit(sql, {
      kind: "served",
      suspension: row,
      before: row,
      actorId,
      gameId,
      served: { before, after },
    });
  };
  for (const row of stored) {
    if (fixed(row) || row.source !== "system" || wanted.has(row.game_id))
      continue;
    sql.exec(
      "DELETE FROM suspension_games WHERE person_id = ? AND game_id = ?",
      personId,
      row.game_id,
    );
    tell(row.suspension_id, row.game_id, row.state, null);
  }
  for (const row of rows) {
    const before = existing.get(row.gameId);
    if (before?.source === "ca") {
      // A Captain's mark is never overwritten; only whether it still counts is kept current.
      const stale = row.reason === "ca-stale";
      if ((before.reason === "ca-stale") !== stale)
        sql.exec(
          "UPDATE suspension_games SET reason = ? WHERE person_id = ? AND game_id = ?",
          stale ? "ca-stale" : "",
          personId,
          row.gameId,
        );
      continue;
    }
    if (
      before &&
      before.suspension_id === row.suspensionId &&
      before.state === row.state &&
      before.reason === row.reason
    )
      continue;
    sql.exec(
      `INSERT INTO suspension_games (person_id, game_id, suspension_id, state, source, reason, marked_by, marked_at, version)
       VALUES (?, ?, ?, ?, 'system', ?, 'system', ?, 0)
       ON CONFLICT (person_id, game_id) DO UPDATE SET suspension_id = excluded.suspension_id, state = excluded.state,
         reason = excluded.reason, marked_by = 'system', marked_at = excluded.marked_at, version = version + 1`,
      personId,
      row.gameId,
      row.suspensionId,
      row.state,
      row.reason,
      now,
    );
    tell(row.suspensionId, row.gameId, before?.state ?? null, row.state);
  }
  for (const row of suspensions) freezeIfClosed(sql, row, now, actorId);
  // Coverage is read from the schedule, so a cancelled or merged game moves it with no row written: the seats and the card settle here.
  const active = suspensions.find((row) => row.state === "active");
  if (active)
    emit(sql, {
      kind: "recounted",
      suspension: active,
      before: null,
      actorId,
    });
  return changed;
}

function logRecount(changed: number) {
  if (changed)
    console.log(JSON.stringify({ event: "served_recount", changed }));
}

/** Recounts every origin team of the person's suspensions and served rows, in the caller's transaction. */
export function recountPerson(sql: Sql, personId: string, now: number) {
  const teams = sql
    .exec<{ team_id: string }>(
      `SELECT team_id FROM suspensions WHERE person_id = ? AND team_id IS NOT NULL
       UNION SELECT games.team_id FROM suspension_games JOIN games ON games.id = suspension_games.game_id WHERE suspension_games.person_id = ?`,
      personId,
      personId,
    )
    .toArray();
  let changed = 0;
  for (const { team_id } of teams)
    changed += recountTeam(sql, personId, team_id, now);
  logRecount(changed);
}

/** The origin teams whose recount waits for the end of a batch of game writes; null outside one. */
let deferred: Set<string> | null = null;

/** Runs a batch of game writes, then recounts each affected team once, in the caller's transaction (18.6). */
export function recountOnce<T>(sql: Sql, now: number, write: () => T): T {
  if (deferred) return write();
  const teams = new Set<string>();
  deferred = teams;
  let result: T;
  try {
    result = write();
  } finally {
    deferred = null;
  }
  for (const teamId of teams) recountTeamPeople(sql, teamId, now);
  return result;
}

/** Recounts everyone a team's games can count for: suspended on it, or holding a row for one of its games. */
export function recountTeamPeople(sql: Sql, teamId: string, now: number) {
  let changed = 0;
  for (const { person_id } of sql
    .exec<{ person_id: string }>(
      `SELECT person_id FROM suspensions WHERE team_id = ? AND state IN ('active','lifted')
       UNION SELECT suspension_games.person_id FROM suspension_games JOIN games ON games.id = suspension_games.game_id WHERE games.team_id = ?`,
      teamId,
      teamId,
    )
    .toArray())
    changed += recountTeam(sql, person_id, teamId, now);
  logRecount(changed);
}

function recountOpenSuspensions(sql: Sql, teamId: string | null, now: number) {
  for (const { person_id, team_id } of sql.exec<{
    person_id: string;
    team_id: string;
  }>(
    "SELECT DISTINCT s.person_id,s.team_id FROM suspensions s LEFT JOIN suspension_rules f ON f.suspension_id=s.id WHERE s.team_id IS NOT NULL AND (?1 IS NULL OR s.team_id=?1) AND s.state='active' AND f.suspension_id IS NULL",
    teamId,
  ))
    recountTeam(sql, person_id, team_id, now, "rules");
}

/** A catalogue action can affect more than one linked team. Stored decisions stay in their original scope. */
export function recountChangedRules(sql: Sql, now: number) {
  recountOpenSuspensions(sql, null, now);
  evaluateAll(sql, now, true);
}

/** Re-evaluate the origin team's outstanding decisions inside the administrator's choice transaction. */
export function recountRulebookTeam(sql: Sql, teamId: string, now: number) {
  recountOpenSuspensions(sql, teamId, now);
  evaluateTeamPenalties(sql, teamId, now);
}

// Served rows: a C/A mark follows the surviving game unless it has one; the recount in onChanged rebuilds the rest.
// The seats are settled before these rows move, which keeps who is seated as it was.
onGameMerged(
  "suspension_games",
  (sql, from, to) => {
    sql.exec(
      "DELETE FROM suspension_games WHERE game_id = ? AND source = 'system'",
      from,
    );
    sql.exec(
      "DELETE FROM suspension_games WHERE game_id = ? AND source = 'system' AND person_id IN (SELECT person_id FROM suspension_games WHERE game_id = ?)",
      to,
      from,
    );
    sql.exec(
      "UPDATE OR IGNORE suspension_games SET game_id = ? WHERE game_id = ?",
      to,
      from,
    );
    sql.exec("DELETE FROM suspension_games WHERE game_id = ?", from);
  },
  { tables: ["suspension_games"], after: ["seats"] },
);

/** Recounts the people a game can count for: suspended on its team, or already holding a row for it. */
export function recountGame(sql: Sql, gameId: string, now: number) {
  const game = sql
    .exec<{ team_id: string }>("SELECT team_id FROM games WHERE id = ?", gameId)
    .toArray()[0];
  if (!game) return;
  if (deferred) {
    deferred.add(game.team_id);
    return;
  }
  const people = sql
    .exec<{ person_id: string }>(
      `SELECT person_id FROM suspensions WHERE team_id = ? AND state IN ('active','lifted')
       UNION SELECT person_id FROM suspension_games WHERE game_id = ?`,
      game.team_id,
      gameId,
    )
    .toArray();
  let changed = 0;
  for (const { person_id } of people)
    changed += recountTeam(sql, person_id, game.team_id, now);
  logRecount(changed);
}

/** Recounts everyone with a suspension (a rule value change, a season archive). */
export function recountAll(sql: Sql, now: number) {
  for (const { person_id } of sql
    .exec<{ person_id: string }>(
      "SELECT DISTINCT person_id FROM suspensions WHERE team_id IS NOT NULL",
    )
    .toArray())
    recountPerson(sql, person_id, now);
  // A rule value changed: the early warnings follow it.
  evaluateAll(sql, now);
}

/** Runs a suspension write, then recounts every person it changed, in the same transaction. */
function recounting<T>(sql: Sql, now: number, write: () => T): T {
  const people = new Set<string>();
  const stop = onSuspensionChanged((_, change) => {
    if (change.kind === "served" || change.kind === "recounted") return;
    people.add(change.suspension.person_id);
    if (change.before) people.add(change.before.person_id);
  });
  let result: T;
  try {
    result = write();
  } finally {
    stop();
  }
  for (const person of people) recountPerson(sql, person, now);
  return result;
}

/** The appeal deadline: the Date plus `appeal_days`, when the suspension is long enough to appeal; null otherwise. */
export function appealOf(sql: Sql, row: SuspensionRow) {
  const rules = suspensionRules(sql, row);
  const minimum = resolvedValue<{ games: number }>(
    rules,
    "appeal_minimum_games",
  )?.games;
  const days = resolvedValue<{ days: number }>(rules, "appeal_days")?.days;
  const appealable =
    row.open_ended === 1 || minimum == null || (row.games ?? 0) >= minimum;
  return {
    appealable,
    deadline:
      appealable && days != null
        ? plain(row.on_date).add({ days }).toString()
        : null,
  };
}

function seasonOf(sql: Sql, row: SuspensionRow): string | null {
  if (!row.provider || !row.league_ref) return null;
  const season = row.league_key
    ? leagueRow(sql, row.provider, row.league_ref, row.league_key)?.season_ref
    : sql
        .exec<{ season_ref: string }>(
          "SELECT season_ref FROM available_league_links WHERE team_id = ? AND provider = ? AND league_ref = ? ORDER BY confirmed_at DESC LIMIT 1",
          row.team_id,
          row.provider,
          row.league_ref,
        )
        .toArray()[0]?.season_ref;
  return season ? `${row.provider}:${row.league_ref}:${season}` : null;
}

// Who may act (design 15.6).

const leads = (who: Who, teamId: string | null) => {
  if (!teamId) return false;
  const rank = who.rank(teamId);
  return rank === "captain" || rank === "alternate";
};
/** The teams a person is on, by role. */
function teamsOf(sql: Sql, personId: string): string[] {
  return sql
    .exec<{ id: string }>("SELECT id FROM teams ORDER BY id")
    .toArray()
    .map((team) => team.id)
    .filter((teamId) => onTeam(sql, personId, teamId));
}
/** A manager, or a C/A of the origin team; with no origin, a manager, or for setting the origin alone a C/A of a team the person is on (18.6). */
function mayChange(
  sql: Sql,
  who: Who,
  row: SuspensionRow,
  originOnly: boolean,
) {
  if (who.access.manager) return true;
  if (row.team_id) return leads(who, row.team_id);
  return (
    originOnly &&
    teamsOf(sql, row.person_id).some((teamId) => leads(who, teamId))
  );
}

const ONLY = "Only a Captain, an Alternate or a manager can change this.";

function load(sql: Sql, payload: Payload) {
  const row = suspension(sql, String(payload.id ?? ""));
  if (!row) throw new InputError("Suspension not found.");
  return row;
}
function expectVersion(row: SuspensionRow, payload: Payload) {
  if (payload.expectedVersion !== row.version)
    throw new InputError("This suspension changed. Reload and try again.");
}
function gamesOf(payload: Payload) {
  if (payload.openEnded === true)
    return { games: null, open_ended: 1 as const };
  const games = Number(payload.games);
  if (!Number.isInteger(games) || games < 1 || games > 99)
    throw new InputError("Choose 1 to 99 games.", "games");
  return { games, open_ended: 0 as const };
}
/** A date in the server zone within the last `days` days; today when omitted. */
function dateOf(
  value: unknown,
  now: number,
  zone: string,
  days: number | null,
): string {
  const today = todayIn(now, zone);
  if (value === undefined || value === null || value === "")
    return today.toString();
  let date: Temporal.PlainDate;
  try {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
      throw new Error("format");
    date = Temporal.PlainDate.from(value, { overflow: "reject" });
  } catch {
    throw new InputError("Choose a date.", "date");
  }
  if (Temporal.PlainDate.compare(date, today) > 0)
    throw new InputError("Choose a date that has passed.", "date");
  if (
    days !== null &&
    Temporal.PlainDate.compare(date, today.subtract({ days })) < 0
  )
    throw new InputError(`Choose a date in the last ${days} days.`, "date");
  return date.toString();
}
function noteOf(value: unknown) {
  const note = typeof value === "string" ? value.trim() : "";
  if (note.length > NOTE_LENGTH)
    throw new InputError(`Keep the note to ${NOTE_LENGTH} characters.`, "note");
  return note;
}

type Payload = Record<string, unknown>;
export type DisciplineContext = {
  sql: Sql;
  who: Who;
  /** The acting member's person id, when they have a profile. */
  personId: string | undefined;
  now: number;
  zone: string;
};

const ACTIONS = [
  "susp-add",
  "susp-edit",
  "susp-lift",
  "susp-restore",
  "susp-appeal",
  "susp-game-mark",
  "susp-review",
] as const;
export const isDisciplineAction = (action: string) =>
  (ACTIONS as readonly string[]).includes(action);

/** The `susp-*` actions of design 15.6, inside the Workshop's transaction; the people they change are recounted in it. */
export function applyDisciplineAction(
  ctx: DisciplineContext,
  payload: Payload,
): Record<string, unknown> {
  return recounting(ctx.sql, ctx.now, () => applyAction(ctx, payload));
}

function applyAction(
  ctx: DisciplineContext,
  payload: Payload,
): Record<string, unknown> {
  const { sql, who, now, zone } = ctx;
  const action = String(payload.action);
  if (action === "susp-add")
    return { suspensionId: addSuspension(ctx, payload) };
  if (action === "susp-game-mark") {
    markGame(ctx, payload);
    return {};
  }
  if (action === "susp-review") {
    decideSuspension(ctx, payload);
    return {};
  }
  const row = load(sql, payload);
  if (action === "susp-appeal") {
    const own = ctx.personId !== undefined && ctx.personId === row.person_id;
    if (!own && !who.access.manager && !leads(who, row.team_id))
      throw new InputError(APPEAL_NOT_ALLOWED);
  } else if (
    !mayChange(
      sql,
      who,
      row,
      action === "susp-edit" &&
        payload.teamId !== undefined &&
        ["games", "openEnded", "date", "note"].every(
          (field) => payload[field] === undefined,
        ),
    )
  )
    throw new InputError(ONLY);
  expectVersion(row, payload);
  if (action === "susp-edit") {
    if (row.state !== "active")
      throw new InputError("Only an active suspension can be edited.");
    const set: Partial<SuspensionRow> = {};
    const edited = new Set(edits(row));
    if (payload.games !== undefined || payload.openEnded !== undefined) {
      const next = gamesOf(payload);
      if (next.games !== row.games || next.open_ended !== row.open_ended) {
        Object.assign(set, next);
        edited.add("games");
      }
    }
    if (payload.date !== undefined) {
      const date = dateOf(payload.date, now, zone, null);
      if (date !== row.on_date) {
        set.on_date = date;
        edited.add("on_date");
      }
    }
    if (payload.note !== undefined) {
      const note = noteOf(payload.note);
      if (note !== row.note) set.note = note;
    }
    if (payload.teamId !== undefined) {
      const teamId = String(payload.teamId);
      if (row.team_id !== null)
        throw new InputError("This suspension already has its team.");
      if (!onTeam(sql, row.person_id, teamId))
        throw new InputError("Choose a team the player is on.", "teamId");
      if (!who.access.manager && !leads(who, teamId))
        throw new InputError(ONLY);
      set.team_id = teamId;
    }
    if (Object.keys(set).length === 0) return { version: row.version };
    if (row.source === "league") set.edited = JSON.stringify([...edited]);
    return {
      version: update(sql, row, set, "edited", who.actorId, now).version,
    };
  }
  if (action === "susp-lift") {
    if (row.state !== "active")
      throw new InputError("Only an active suspension can be lifted.");
    const reason = String(payload.reason ?? "");
    if (!(LIFT_REASONS as readonly string[]).includes(reason))
      throw new InputError("Choose a reason.", "reason");
    return {
      version: update(
        sql,
        row,
        {
          state: "lifted",
          lift_reason: reason as SuspensionRow["lift_reason"],
          lifted_at: now,
        },
        "lifted",
        who.actorId,
        now,
      ).version,
    };
  }
  if (action === "susp-restore") {
    if (row.state !== "lifted")
      throw new InputError("Only a lifted suspension can be restored.");
    return {
      version: update(
        sql,
        row,
        { state: "active", lift_reason: null, lifted_at: null },
        "restored",
        who.actorId,
        now,
      ).version,
    };
  }
  // susp-appeal
  if (row.state !== "active")
    throw new InputError("Only an active suspension can be appealed.");
  if (!appealOf(sql, row).appealable)
    throw new InputError("This suspension is too short to appeal.");
  const date = dateOf(payload.date, now, zone, APPEAL_ENTRY_DAYS);
  return {
    version: update(
      sql,
      row,
      { appeal_sent_on: date },
      "appeal",
      who.actorId,
      now,
    ).version,
  };
}

function addSuspension(ctx: DisciplineContext, payload: Payload): string {
  const { sql, who, now, zone } = ctx;
  const teamId = String(payload.teamId ?? "");
  if (!who.access.manager && !leads(who, teamId)) throw new InputError(ONLY);
  if (!sql.exec("SELECT 1 FROM teams WHERE id = ?", teamId).toArray().length)
    throw new InputError("Team not found.");
  const personId = String(payload.personId ?? "");
  if (!personId || !onTeam(sql, personId, teamId))
    throw new InputError("Choose a player on the team.", "personId");
  const length = gamesOf(payload);
  const league = sql
    .exec<{ provider: string; league_ref: string }>(
      "SELECT provider, league_ref FROM available_league_links WHERE team_id = ? ORDER BY confirmed_at DESC LIMIT 1",
      teamId,
    )
    .toArray()[0];
  return insert(
    sql,
    {
      person_id: personId,
      provider: league?.provider ?? null,
      league_ref: league?.league_ref ?? null,
      team_id: teamId,
      source: "entered",
      league_key: null,
      on_date: dateOf(payload.date, now, zone, ENTRY_DAYS),
      ...length,
      edited: "[]",
      note: noteOf(payload.note),
      appeal_sent_on: null,
      entered_by: who.actorId,
      created_at: now,
    },
    who.actorId,
  ).id;
}

/** A C/A's served mark for one game (`source='ca'`); the recount never overwrites it. */
function markGame(ctx: DisciplineContext, payload: Payload) {
  const { sql, who, now } = ctx;
  const game = sql
    .exec<{ id: string; team_id: string; kind: string; local_date: string }>(
      "SELECT id, team_id, kind, local_date FROM games WHERE id = ?",
      String(payload.gameId ?? ""),
    )
    .toArray()[0];
  if (!game) throw new InputError("Game not found.");
  if (!who.access.manager && !leads(who, game.team_id))
    throw new InputError(ONLY);
  if (!onTeam(sql, String(payload.personId ?? ""), game.team_id))
    throw new InputError("Choose a player on the team.", "personId");
  const state = String(payload.state ?? "");
  if (!(MARK_STATES as readonly string[]).includes(state))
    throw new InputError(
      "Choose served, not served or league decides.",
      "state",
    );
  const personId = String(payload.personId ?? "");
  const existing = sql
    .exec<{
      suspension_id: string | null;
      state: string;
      source: string;
      version: number;
    }>(
      "SELECT suspension_id, state, source, version FROM suspension_games WHERE person_id = ? AND game_id = ?",
      personId,
      game.id,
    )
    .toArray()[0];
  if ((payload.expectedVersion ?? 0) !== (existing?.version ?? 0))
    throw new InputError("This game changed. Reload and try again.");
  const owner = existing?.suspension_id
    ? suspension(sql, existing.suspension_id)
    : sql
        .exec<SuspensionRow>(
          `SELECT * FROM suspensions WHERE person_id = ? AND team_id = ? AND state IN ('active','lifted') AND on_date < ? ${FIFO} LIMIT 1`,
          personId,
          game.team_id,
          game.local_date,
        )
        .toArray()[0];
  if (!owner || !["game", "playoff"].includes(game.kind))
    throw new InputError("No suspension counts this game.");
  if (existing && existing.state === state && existing.source === "ca") return;
  sql.exec(
    `INSERT INTO suspension_games (person_id, game_id, suspension_id, state, source, reason, marked_by, marked_at, version)
     VALUES (?, ?, ?, ?, 'ca', '', ?, ?, 1)
     ON CONFLICT (person_id, game_id) DO UPDATE SET suspension_id = excluded.suspension_id, state = excluded.state,
       source = 'ca', reason = '', marked_by = excluded.marked_by, marked_at = excluded.marked_at, version = version + 1`,
    personId,
    game.id,
    owner.id,
    state,
    who.actorId,
    now,
  );
  sql.exec(
    "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    game.team_id,
    personId,
    `discipline:${owner.id}`,
    existing
      ? JSON.stringify({ gameId: game.id, state: existing.state })
      : null,
    JSON.stringify({ gameId: game.id, state }),
    who.actorId,
    now * 1000,
  );
  emit(sql, {
    kind: "marked",
    suspension: owner,
    before: null,
    actorId: who.actorId,
    gameId: game.id,
  });
}

type ReviewDetail = {
  league: unknown;
  yours: unknown;
  key: string;
  provider: string;
  leagueRef: string;
  personId?: string;
  suspensionId?: string;
  entryId?: string;
  teams?: string[];
  people?: string[];
};

/** A manager, or a C/A of the row's team, of a candidate team, or (no team) of a team the person is on. */
function mayDecide(sql: Sql, who: Who, row: ReviewRow, detail: ReviewDetail) {
  if (who.access.manager) return true;
  // A C/A of any candidate team may pick the origin among them.
  if (
    row.field === "origin" &&
    detail.teams?.some((teamId) => leads(who, teamId))
  )
    return true;
  if (row.team_id) return leads(who, row.team_id);
  if (detail.teams?.some((teamId) => leads(who, teamId))) return true;
  return detail.personId
    ? teamsOf(sql, detail.personId).some((teamId) => leads(who, teamId))
    : false;
}

/**
 * Decides a held suspension row: "apply" is Use league (or Lift for a row no
 * longer listed, or the chosen person, team or entry), "keep" is Keep ours.
 * Keep records the league value, so the same value is never raised again.
 */
function decideSuspension(ctx: DisciplineContext, payload: Payload) {
  const { sql, who, now } = ctx;
  const row = sql
    .exec<ReviewRow>(
      "SELECT * FROM league_review WHERE id = ? AND kind = ?",
      String(payload.reviewId ?? ""),
      KIND,
    )
    .toArray()[0];
  if (!row) throw new InputError("Change not found.");
  const detail = JSON.parse(row.detail) as ReviewDetail;
  if (!mayDecide(sql, who, row, detail))
    throw new InputError(
      "Only a Captain, an Alternate or a manager can decide this.",
    );
  const decision =
    payload.decision === "keep"
      ? "keep"
      : payload.decision === "apply"
        ? "apply"
        : null;
  if (!decision) throw new InputError("Choose a decision.", "decision");
  // The same answer delivered twice by the same person is already done.
  if (row.decision === decision && row.decided_by === who.actorId) return;
  if (row.decision) throw new InputError("Already decided.");
  // The answer applies what the person saw: a league row that changed since is shown again first.
  if (payload.version !== row.updated_at)
    throw new InputError(CHANGED_SHOWING_LATEST);
  const target = typeof payload.target === "string" ? payload.target : "";
  const league = leagueRow(sql, detail.provider, detail.leagueRef, detail.key);
  if (!league) throw new InputError("Change not found.");
  const run = runOf(sql, detail.provider, detail.leagueRef, now);
  let stored: Record<string, unknown> = { ...detail };
  let resettle = false;
  if (["person", "origin", "pair"].includes(row.field)) {
    if (decision !== "apply") throw new InputError("Choose one.", "target");
    if (row.field === "person") {
      if (
        !who.access.manager &&
        row.team_id &&
        !onTeam(sql, target, row.team_id)
      )
        throw new InputError("Choose a player on the team.", "target");
      if (!(detail.people ?? []).includes(target))
        throw new InputError("Choose a player.", "target");
    } else if (row.field === "origin") {
      if (!(detail.teams ?? []).includes(target))
        throw new InputError("Choose a team.", "target");
      if (!who.access.manager && !leads(who, target))
        throw new InputError(ONLY);
    } else if (
      target !== "none" &&
      !(detail.yours as string[]).includes(target)
    )
      throw new InputError("Choose a suspension.", "target");
    stored = { ...detail, target };
    resettle = true;
  } else if (detail.entryId) {
    // A league row paired with an entry of different length: no suspension exists yet.
    const entry = suspension(sql, detail.entryId);
    if (entry?.state !== "active")
      throw new InputError("That suspension can't be paired any more.");
    if (decision === "keep") stored = { ...detail, kept: detail.league };
    closeDecided(sql, row.id, decision, who.actorId, now, stored);
    create(
      run,
      league,
      entry.person_id,
      entry.team_id,
      entry,
      decision === "keep",
    );
    return;
  } else {
    const known = detail.suspensionId
      ? suspension(sql, detail.suspensionId)
      : undefined;
    if (!known) throw new InputError("Suspension not found.");
    if (decision === "keep") stored = { ...detail, kept: detail.league };
    else if (row.field === "listed") {
      if (known.state === "active")
        update(
          sql,
          known,
          { state: "lifted", lift_reason: "league", lifted_at: now },
          "lifted",
          who.actorId,
          now,
        );
    } else if (row.field === "games" || row.field === "on_date") {
      const edited = edits(known).filter((name) => name !== row.field);
      update(
        sql,
        known,
        row.field === "games"
          ? {
              games: league.games,
              open_ended: 0,
              edited: JSON.stringify(edited),
            }
          : { on_date: league.on_date, edited: JSON.stringify(edited) },
        "league",
        who.actorId,
        now,
      );
    }
  }
  closeDecided(sql, row.id, decision, who.actorId, now, stored);
  if (resettle) settle(run, league);
}

function closeDecided(
  sql: Sql,
  id: string,
  decision: "apply" | "keep",
  actorId: string,
  now: number,
  detail: Record<string, unknown>,
) {
  sql.exec(
    "UPDATE league_review SET decision = ?, decided_by = ?, decided_at = ?, updated_at = ?, detail = ? WHERE id = ?",
    decision,
    actorId,
    now,
    now,
    JSON.stringify(detail),
    id,
  );
}

// The read (`/api/team/discipline?team=`, design 18.12).

/** The values a held row compares: games, a date, a league id, listed or not, the entries to pair, or the row's length and date. */
type HeldValue =
  | string
  | number
  | boolean
  | null
  | string[]
  | { games: number; onDate: string };

/** The choices a held person, origin or pair row asks for, named; null for a row with none to make. */
function heldOptions(
  sql: Sql,
  row: ReviewRow,
  detail: ReviewDetail,
  today: Temporal.PlainDate,
): { value: string; label: string }[] | null {
  const names = (table: string, ids: string[]) =>
    ids.flatMap((id) => {
      const found = sql
        .exec<{ name: string }>(`SELECT name FROM ${table} WHERE id = ?`, id)
        .toArray()[0];
      return found ? [{ value: id, label: found.name }] : [];
    });
  if (row.field === "person") return names("people", detail.people ?? []);
  if (row.field === "origin") return names("teams", detail.teams ?? []);
  if (row.field === "pair")
    return [
      ...(detail.yours as string[]).flatMap((id) => {
        const entry = suspension(sql, id);
        return entry
          ? [
              {
                value: id,
                label: suspensionFrom(
                  entry.open_ended ? null : entry.games,
                  entry.on_date,
                  today,
                ),
              },
            ]
          : [];
      }),
      { value: "none", label: "None" },
    ];
  return null;
}

/** Match the exact held reference. A different league or season can reuse it. */
function heldLeagueLabel(sql: Sql, field: string, detail: ReviewDetail) {
  if (
    (field !== "person" && field !== "origin") ||
    typeof detail.league !== "string"
  )
    return;
  const league = leagueRow(sql, detail.provider, detail.leagueRef, detail.key);
  if (!league) return;
  if (field === "origin")
    return league.league_team_ref === detail.league
      ? leagueTeamLabel(sql, league)?.trim()
      : undefined;
  if (league.player_ref !== detail.league) return;
  const shown = leaguePrint(sql)(
    league.provider,
    league.league_ref,
    league.player_ref,
    "",
  ).name;
  if (shown) return shown;
  return sql
    .exec<{ name: string }>(
      `SELECT name FROM league_players
      WHERE provider = ?1 AND league_ref = ?2 AND player_ref = ?3
        AND NOT EXISTS (SELECT 1 FROM excluded_league_players
          WHERE provider = ?1 AND league_ref = ?2 AND player_ref = ?3)`,
      league.provider,
      league.league_ref,
      league.player_ref,
    )
    .toArray()[0]
    ?.name.trim();
}

export type SuspensionView = {
  id: string;
  personId: string;
  name: string;
  teamId: string | null;
  /** The league team's name when the origin is not a server team. */
  leagueTeam: string | null;
  source: SuspensionRow["source"];
  state: SuspensionRow["state"];
  onDate: string;
  games: number | null;
  openEnded: boolean;
  edited: string[];
  note: string;
  appealSentOn: string | null;
  appealDeadline: string | null;
  /** Long enough to appeal: the Appeal sent control is offered. */
  appealable: boolean;
  liftReason: SuspensionRow["lift_reason"];
  version: number;
  served: { gameId: string; state: string; source: string; version: number }[];
  /** The heaviest penalty the league's sheet has behind it. Null for one a person typed. */
  kind: string | null;
};

/** The classes from the heaviest to the lightest. */
const WEIGHT = [
  "match",
  "game",
  "major",
  "misconduct",
  "double",
  "shot",
  "minor",
  "bench",
  "unknown",
];

function kindOf(sql: Sql, suspensionId: string) {
  return (
    sql
      .exec<{ basis: string }>(
        "SELECT basis FROM discipline_events WHERE suspension_id = ? ORDER BY local_date, id",
        suspensionId,
      )
      .toArray()
      .flatMap((event) => penaltiesOf(sql, event.basis))
      .sort((a, b) => WEIGHT.indexOf(a.class) - WEIGHT.indexOf(b.class))[0]
      ?.infraction || null
  );
}

/** Whether a team's Captains and Alternates see a suspension: it arose on the team, or its person is on the team (18.12). */
export const suspensionShownTo = (
  sql: Sql,
  row: { person_id: string; team_id: string | null },
  teamId: string,
) => row.team_id === teamId || onTeam(sql, row.person_id, teamId);

/** A person and the team their row is read on. `teamIds` holds every team that shows them. */
type Shown = {
  personId: string;
  name: string;
  number: string;
  teamId: string;
  team: string;
  logoEmojiId: string | null;
  teamIds: string[];
};

/** What may still be appealed, or the day it was. */
type Appeal = { appealBy: string | null; appealSentOn: string | null };

export type Sitting = Shown &
  Appeal & {
    /** What the suspension they are sitting is for. */
    kind: string | null;
    openEnded: boolean;
    remaining: number;
    /** Of the suspensions still owing: the games served, and all of them. */
    served: number;
    games: number;
    /** The first game after the ones they miss, where it is on the schedule. */
    back: { opponent: string; localDate: string } | null;
  };

export type Suspensions = {
  suspended: Sitting[];
  /** Games whose penalties usually bring a suspension. */
  likely: (Shown & {
    id: string;
    opponent: string;
    localDate: string;
    games: number | null;
  })[];
  /** Differences with the league, for a manager to decide. */
  changes: {
    id: string;
    personId: string | null;
    name: string | null;
    teamId: string;
    team: string;
    teamIds: string[];
  }[];
  /** Everyone else on the record of the last 12 months. */
  record: (Shown &
    Appeal & { threePenalty: number; majors: number; lifted: boolean })[];
};

/** Suspensions across the teams: a manager's page, by the same rules as a team's record. */
export function sittingOut(
  sql: Sql,
  who: Who,
  clock: { now: number; zone: string },
): Suspensions | null {
  if (!who.access.manager) return null;
  const suspended = new Map<string, Sitting>();
  const likely = new Map<string, Suspensions["likely"][number]>();
  const changes = new Map<string, Suspensions["changes"][number]>();
  const record = new Map<string, Suspensions["record"][number]>();
  const today = todayIn(clock.now, clock.zone).toString();
  const numberOf = (personId: string) =>
    sql
      .exec<{ number: string }>(
        "SELECT number FROM people WHERE id = ?",
        personId,
      )
      .toArray()[0]?.number ?? "";
  // The second team a person is on is named beside the first.
  const again = (
    seen: { team: string; teamIds: string[] } | undefined,
    team: { id: string; name: string },
  ) => {
    if (!seen) return false;
    if (!seen.teamIds.includes(team.id)) {
      seen.teamIds.push(team.id);
      seen.team += `, ${team.name}`;
    }
    return true;
  };
  const teams = sql
    .exec<{ id: string; name: string; logo_emoji_id: string | null }>(
      "SELECT id, name, logo_emoji_id FROM teams ORDER BY name, id",
    )
    .toArray();
  for (const team of teams) {
    const view = disciplineView(sql, who, team.id, clock);
    if (!view) continue;
    const shown = (personId: string, name: string): Shown => ({
      personId,
      name,
      number: numberOf(personId),
      teamId: team.id,
      team: team.name,
      logoEmojiId: team.logo_emoji_id,
      teamIds: [team.id],
    });
    const names = new Map([
      ...view.record.map((row) => [row.personId, row.name] as const),
      ...view.suspensions.map((row) => [row.personId, row.name] as const),
    ]);
    for (const [personId, name] of names) {
      const own = view.suspensions.filter((row) => row.personId === personId);
      const active = own.filter((row) => row.state === "active");
      const dates = active
        .filter((row) => row.appealable && !row.appealSentOn)
        .flatMap((row) => row.appealDeadline ?? [])
        .sort();
      const appeal = {
        appealBy: dates.find((date) => date >= today) ?? dates.at(-1) ?? null,
        appealSentOn:
          active
            .flatMap((row) => row.appealSentOn ?? [])
            .sort()
            .at(-1) ?? null,
      };
      const owed = view.standing[personId];
      if (!owed || !(owed.openEnded || owed.remaining > 0)) {
        if (again(record.get(personId), team)) continue;
        const counts = view.record.find((row) => row.personId === personId);
        record.set(personId, {
          ...shown(personId, name),
          ...appeal,
          threePenalty: counts?.threePenalty ?? 0,
          majors: counts?.majors ?? 0,
          lifted: !active.length && own.some((row) => row.state === "lifted"),
        });
        continue;
      }
      // One entry for a person with several suspensions, so each team is named once.
      if (again(suspended.get(personId), team)) continue;
      const owing = owed.items.filter((item) => item.left !== 0);
      const counted = owing.filter((item) => !item.openEnded);
      const missed = new Set(owed.covered);
      const since = own.find((row) => row.id === owing[0]?.id)?.onDate ?? today;
      const next =
        owed.openEnded || missed.size < owed.remaining
          ? undefined
          : upcomingGames(sql, team.id, since, personId).find(
              (id) => !missed.has(id),
            );
      suspended.set(personId, {
        ...shown(personId, name),
        ...appeal,
        // The oldest one still owing is the one being sat.
        kind: own.find((row) => row.id === owing[0]?.id)?.kind ?? null,
        openEnded: owed.openEnded,
        remaining: owed.remaining,
        served: counted.reduce((sum, item) => sum + item.served, 0),
        games: counted.reduce((sum, item) => sum + item.owed, 0),
        back: next
          ? (sql
              .exec<{ opponent: string; localDate: string }>(
                "SELECT opponent, local_date AS localDate FROM games WHERE id = ?",
                next,
              )
              .toArray()[0] ?? null)
          : null,
      });
    }
    for (const row of view.warnings)
      if (!again(likely.get(row.id), team))
        likely.set(row.id, {
          ...shown(row.personId, names.get(row.personId) ?? "Player"),
          id: row.id,
          opponent: row.opponent,
          localDate: row.localDate,
          games: row.games,
        });
    for (const row of view.reviews)
      if (!again(changes.get(row.id), team))
        changes.set(row.id, {
          id: row.id,
          personId: row.personId,
          name:
            (row.personId &&
              (names.get(row.personId) ??
                namesOf(sql, [row.personId]).get(row.personId))) ||
            null,
          teamId: team.id,
          team: team.name,
          teamIds: [team.id],
        });
  }
  const byName = (a: { name: string }, b: { name: string }) =>
    a.name.localeCompare(b.name);
  return {
    suspended: [...suspended.values()].sort(byName),
    likely: [...likely.values()].sort(byName),
    changes: [...changes.values()],
    record: [...record.values()].sort(
      (a, b) =>
        b.threePenalty - a.threePenalty || b.majors - a.majors || byName(a, b),
    ),
  };
}
/**
 * One team's suspensions for its Captains, Alternates and managers: those of
 * the people on the team, whatever their origin, and those that arose on the
 * team; with each person's standing and the held league rows. Null for anyone
 * else and for a team that does not exist.
 */
export function disciplineView(
  sql: Sql,
  who: Who,
  teamId: string,
  clock: { now: number; zone: string } = {
    now: Math.floor(Date.now() / 1000),
    zone: DEFAULT_TIMEZONE,
  },
) {
  if (!sql.exec("SELECT 1 FROM teams WHERE id = ?", teamId).toArray().length)
    return null;
  if (!who.access.manager && !leads(who, teamId)) return null;
  const rows = sql
    .exec<SuspensionRow>(
      `SELECT * FROM suspensions WHERE state <> 'replaced' ORDER BY on_date DESC, created_at DESC, id`,
    )
    .toArray()
    .filter((row) => suspensionShownTo(sql, row, teamId));
  const people = [...new Set(rows.map((row) => row.person_id))];
  const names = namesOf(sql, people);
  const suspensions: SuspensionView[] = rows.map((row) => ({
    id: row.id,
    personId: row.person_id,
    name: names.get(row.person_id) ?? "Player",
    teamId: row.team_id,
    leagueTeam:
      row.team_id === null && row.provider && row.league_key
        ? leagueTeamName(sql, row)
        : null,
    source: row.source,
    state: row.state,
    onDate: row.on_date,
    games: row.games,
    openEnded: row.open_ended === 1,
    edited: edits(row),
    note: row.note,
    appealSentOn: row.appeal_sent_on,
    appealDeadline: row.state === "active" ? appealOf(sql, row).deadline : null,
    appealable: row.state === "active" && appealOf(sql, row).appealable,
    liftReason: row.lift_reason,
    version: row.version,
    kind: kindOf(sql, row.id),
    served: sql
      .exec<{
        game_id: string;
        state: string;
        source: string;
        version: number;
      }>(
        "SELECT g.game_id, g.state, g.source, g.version FROM suspension_games g JOIN games ON games.id = g.game_id WHERE g.suspension_id = ? ORDER BY games.starts_at, g.game_id",
        row.id,
      )
      .toArray()
      .map((game) => ({
        gameId: game.game_id,
        state: game.state,
        source: game.source,
        version: game.version,
      })),
  }));
  const reviews = sql
    .exec<ReviewRow>(
      "SELECT * FROM league_review WHERE kind = ? AND decision IS NULL ORDER BY created_at, id",
      KIND,
    )
    .toArray()
    .filter((row) => {
      const detail = JSON.parse(row.detail) as ReviewDetail;
      return (
        row.team_id === teamId ||
        detail.teams?.includes(teamId) ||
        (detail.personId !== undefined && onTeam(sql, detail.personId, teamId))
      );
    })
    .map((row) => {
      const detail = JSON.parse(row.detail) as ReviewDetail;
      const leagueLabel = who.access.manager
        ? heldLeagueLabel(sql, row.field, detail)
        : undefined;
      return {
        id: row.id,
        field: row.field,
        personId: detail.personId ?? null,
        suspensionId: detail.suspensionId ?? detail.entryId ?? null,
        league: detail.league as HeldValue,
        ...(leagueLabel ? { leagueLabel } : {}),
        yours: detail.yours as HeldValue,
        teams: detail.teams ?? null,
        version: row.updated_at,
        options: who.access.manager
          ? heldOptions(sql, row, detail, todayIn(clock.now, clock.zone))
          : null,
      };
    });
  const record = teamRecord(
    sql,
    todayIn(clock.now, clock.zone).toString(),
    (event) =>
      suspensionShownTo(
        sql,
        { person_id: event.person_id, team_id: event.team_id },
        teamId,
      ),
  );
  // A viewer gets only their own team's games; managers get all of them.
  const gameInfo = (id: string) =>
    sql
      .exec<{
        opponent: string;
        starts_at: number;
        local_date: string;
        team_id: string;
      }>(
        "SELECT opponent, starts_at, local_date, team_id FROM games WHERE id = ?",
        id,
      )
      .toArray()[0];
  const visibleGame = (id: string) => {
    const game = gameInfo(id);
    return (
      game !== undefined && (who.access.manager || game.team_id === teamId)
    );
  };
  for (const row of suspensions)
    row.served = row.served.filter((game) => visibleGame(game.gameId));
  const standings = Object.fromEntries(
    [...new Set([...people, ...record.rows.map((row) => row.personId)])].map(
      (personId) => {
        const own = standing(sql, personId);
        const items = own.items.map((item) => ({
          ...item,
          covered: item.covered.filter(visibleGame),
        }));
        return [
          personId,
          { ...own, items, covered: own.covered.filter(visibleGame) },
        ];
      },
    ),
  );
  // What a warning's suspension would take, after the games already owed.
  const likely = new Map(
    openWarningRows(sql, todayIn(clock.now, clock.zone).toString()).map(
      (row) => [row.id, row],
    ),
  );
  const warnings = record.warnings.map((warning) => {
    const row = likely.get(warning.id);
    const count = !row || row.open_ended ? null : row.minimum;
    const owed = new Set(standings[warning.personId]?.covered);
    const wouldMiss = row
      ? upcomingGames(sql, row.team_id, warning.localDate, warning.personId)
          .filter((id) => !owed.has(id) && visibleGame(id))
          .slice(0, count ?? 1)
      : [];
    return { ...warning, games: count, wouldMiss };
  });
  // The games the sheet names: those served, those still covered and those at stake.
  const gameIds = new Set([
    ...warnings.flatMap((row) => row.wouldMiss),
    ...suspensions.flatMap((row) => row.served.map((game) => game.gameId)),
    ...Object.values(standings).flatMap((row) => row.covered),
  ]);
  const dismissers = accountNames(
    sql,
    record.dismissed.flatMap((row) => (row.by ? [row.by] : [])),
  );
  const games = Object.fromEntries(
    [...gameIds].flatMap((id) => {
      const game = gameInfo(id);
      return game
        ? [
            [
              id,
              {
                opponent: game.opponent,
                startsAt: game.starts_at,
                localDate: game.local_date,
                teamId: game.team_id,
              },
            ],
          ]
        : [];
    }),
  );
  return {
    teamId,
    now: clock.now,
    timeZone: clock.zone,
    manager: who.access.manager,
    suspensions,
    reviews,
    standing: standings,
    record: record.rows,
    warnings,
    // Managers only, to bring one back.
    dismissed: who.access.manager
      ? record.dismissed
          .filter((row) => restorableWarning(sql, row.id, clock.now))
          .map((row) => ({
            ...row,
            by:
              dismissers.get(row.by ?? "") ??
              sql
                .exec<{ name: string }>(
                  "SELECT name FROM members WHERE id = ?",
                  row.by,
                )
                .toArray()[0]?.name ??
              null,
          }))
      : [],
    games,
  };
}

function leagueTeamName(sql: Sql, row: SuspensionRow) {
  const league = leagueRow(
    sql,
    row.provider as string,
    row.league_ref as string,
    row.league_key as string,
  );
  return league ? leagueTeamLabel(sql, league) : null;
}

function leagueTeamLabel(sql: Sql, league: LeagueSuspensionRow) {
  return (
    sql
      .exec<{ name: string }>(
        "SELECT name FROM league_teams WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ?",
        league.provider,
        league.league_ref,
        league.season_ref,
        league.league_team_ref,
      )
      .toArray()[0]?.name ?? null
  );
}
