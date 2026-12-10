import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../core/module";
import {
  type DisciplineEvent,
  type EvaluatePenalty,
  evaluateDiscipline,
  type PenaltyClass,
  type PenaltySource,
  type RuleValues,
} from "./evaluate";
import type { LeagueSheetRecord, Side } from "./league/provider";
import { leagueSource } from "./league/source";
import { type Run, review } from "./league/sync";
import { normalizeName } from "./league/util";
import { boundSets, ruleValue } from "./rules/store";

/**
 * Penalties (design 18.5) and the early warnings they feed (18.6 item 3): the rows of a game's penalties from the
 * league's summary, an uploaded sheet or a person; the PIM cross-check; and the evaluation of a person's discipline events.
 * Everything runs in the caller's transaction. Penalties never create a suspension.
 */

type Sql = Pick<SqlStorage, "exec">;
const WARNING_DAYS = 14;
/** The extra suspensions fetch follows a new warning by this long (18.6). */
export const WARNING_FETCH_SECONDS = 2 * 3600;
const PERIODS = new Set(["1", "2", "3", "OT", ""]);

export type PenaltyGame = {
  id: string;
  team_id: string;
  provider: string;
  league_ref: string;
  game_ref: string;
};
type Stored = {
  id: string;
  seq: number | null;
  player_ref: string | null;
  person_id: string | null;
  sheet_name: string;
  period: string;
  clock: string;
  infraction: string;
  seconds: number | null;
  class: PenaltyClass;
  source: PenaltySource;
  superseded_at: number | null;
};
type Incoming = Omit<Stored, "source" | "superseded_at">;

const periodOf = (value: string) => (PERIODS.has(value) ? value : "");

/** One row the way two versions of a game's penalties are compared: who, class and period (18.5). */
const lineOf = (row: Pick<Stored, "sheet_name" | "class" | "period">) =>
  `${normalizeName(row.sheet_name)} ${row.class} ${row.period}`;

/** The penalties a sheet lists for one side, with the name the sheet gives each player and the class inferred from the text. */
function incomingOf(
  sql: Sql,
  game: PenaltyGame,
  sheet: LeagueSheetRecord,
  side: Side,
): Incoming[] {
  const names = new Map<string, string>();
  for (const p of [...sheet.players, ...sheet.goalies])
    names.set(p.playerRef, p.name);
  // A summary names players by id only: the league's player list gives the name when the team stats are not in.
  for (const row of sql
    .exec<{ player_ref: string; name: string }>(
      "SELECT player_ref, name FROM league_players WHERE provider = ? AND league_ref = ?",
      game.provider,
      game.league_ref,
    )
    .toArray())
    if (!names.has(row.player_ref)) names.set(row.player_ref, row.name);
  const classOf = leagueSource(game.provider)?.penaltyClass;
  return sheet.penalties
    .filter((p) => p.side === side)
    .map((p) => ({
      id: "",
      seq: p.seq,
      player_ref: p.playerRef,
      person_id: null,
      sheet_name: p.playerRef
        ? (names.get(p.playerRef) ?? p.playerRef.replace(/^name:/, ""))
        : "",
      period: periodOf(p.period),
      clock: p.clock,
      infraction: p.infraction,
      seconds: p.seconds,
      class:
        classOf?.({
          infraction: p.infraction,
          seconds: p.seconds,
          player: p.playerRef !== null,
        }) ?? "unknown",
    }));
}

const rowsOf = (sql: Sql, gameId: string) =>
  sql
    .exec<Stored>(
      "SELECT id, seq, player_ref, person_id, sheet_name, period, clock, infraction, seconds, class, source, superseded_at FROM penalties WHERE game_id = ? ORDER BY seq, id",
      gameId,
    )
    .toArray();

/** The person a stored row names: a person's own row, or the player's confirmed link. */
const PERSON = `COALESCE(p.person_id, (SELECT l.person_id FROM player_league_links l JOIN games g ON g.id = p.game_id
  WHERE l.provider = g.provider AND l.league_ref = g.league_ref AND l.player_ref = p.player_ref AND l.conflict IS NULL LIMIT 1))`;

function peopleOfGame(sql: Sql, gameId: string): string[] {
  return sql
    .exec<{ person: string | null }>(
      `SELECT DISTINCT ${PERSON} AS person FROM penalties p WHERE p.game_id = ?`,
      gameId,
    )
    .toArray()
    .flatMap((row) => (row.person ? [row.person] : []));
}

/** An uploaded row without a league id names its player by name within the team. */
function personByName(sql: Sql, teamId: string, name: string): string | null {
  const key = normalizeName(name);
  if (!key) return null;
  const found = sql
    .exec<{ id: string; name: string }>(
      "SELECT p.id, p.name FROM people p JOIN team_players t ON t.person_id = p.id WHERE t.team_id = ?",
      teamId,
    )
    .toArray()
    .filter((row) => normalizeName(row.name) === key);
  return found.length === 1 ? (found[0] as { id: string }).id : null;
}

/** Writes one version of a game's rows by id, deletes the ones of that source it no longer lists, and returns whether anything changed. */
function writeRows(
  sql: Sql,
  game: PenaltyGame,
  rows: (Incoming & { id: string })[],
  source: PenaltySource,
  now: number,
) {
  const stored = new Map(
    rowsOf(sql, game.id)
      .filter((row) => row.source === source)
      .map((row) => [row.id, row]),
  );
  const keep = new Set<string>();
  for (const row of rows) {
    keep.add(row.id);
    const before = stored.get(row.id);
    if (
      before &&
      before.superseded_at === null &&
      JSON.stringify([
        before.seq,
        before.player_ref,
        before.person_id,
        before.sheet_name,
        before.period,
        before.clock,
        before.infraction,
        before.seconds,
        before.class,
      ]) ===
        JSON.stringify([
          row.seq,
          row.player_ref,
          row.person_id,
          row.sheet_name,
          row.period,
          row.clock,
          row.infraction,
          row.seconds,
          row.class,
        ])
    )
      continue;
    sql.exec(
      `INSERT INTO penalties (id, game_id, team_id, seq, player_ref, person_id, sheet_name, period, clock, infraction, seconds, class, source, entered_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET seq = excluded.seq, player_ref = excluded.player_ref, person_id = excluded.person_id,
         sheet_name = excluded.sheet_name, period = excluded.period, clock = excluded.clock, infraction = excluded.infraction,
         seconds = excluded.seconds, class = excluded.class, pim_mismatch = 0, superseded_at = NULL`,
      row.id,
      game.id,
      game.team_id,
      row.seq,
      row.player_ref,
      row.person_id,
      row.sheet_name,
      row.period,
      row.clock,
      row.infraction,
      row.seconds,
      row.class,
      source,
      source === "league" ? "league" : "upload",
      now,
    );
  }
  for (const id of stored.keys())
    if (!keep.has(id)) sql.exec("DELETE FROM penalties WHERE id = ?", id);
}

/**
 * Per player the summed minutes must equal the PIM on the team's player table: a difference marks the player's rows
 * `pim_mismatch` (18.5). A bench minor names no player and a goalie has no PIM line, so neither is checked.
 */
function crossCheck(
  sql: Sql,
  game: PenaltyGame,
  sheet: LeagueSheetRecord,
  side: Side,
  source: PenaltySource,
) {
  if (!sheet.players.length) return;
  const pim = new Map(
    sheet.players
      .filter((p) => p.side === side)
      .map((p) => [p.playerRef, p.pim]),
  );
  const sums = new Map<string, number | null>();
  for (const row of rowsOf(sql, game.id))
    if (row.source === source && row.player_ref)
      sums.set(
        row.player_ref,
        row.seconds === null || sums.get(row.player_ref) === null
          ? null
          : (sums.get(row.player_ref) ?? 0) + row.seconds,
      );
  for (const [ref, seconds] of sums) {
    const printed = pim.get(ref);
    if (printed === undefined || seconds === null) continue;
    sql.exec(
      "UPDATE penalties SET pim_mismatch = ? WHERE game_id = ? AND source = ? AND player_ref = ? AND pim_mismatch <> ?",
      seconds === printed * 60 ? 0 : 1,
      game.id,
      source,
      ref,
      seconds === printed * 60 ? 0 : 1,
    );
  }
}

/**
 * Applies a sheet's penalties to one team's game (18.5), in the caller's transaction. League rows are keyed by the
 * game and the row's place on the page, so the same sheet again writes nothing and a corrected one replaces them. When
 * the league's version arrives over rows a person or an upload gave, identical rows are replaced silently and any
 * difference is held as one `penalties` review row until decided (`decided` skips the hold: Use league).
 */
export function applyPenalties(
  core: Core,
  game: PenaltyGame,
  sheet: LeagueSheetRecord,
  side: Side,
  source: "league" | "upload",
  now: number,
  decided = false,
): void {
  const sql = core.storage.sql;
  if (source === "league" && !sheet.pages.summary) return;
  const before = peopleOfGame(sql, game.id);
  const incoming = incomingOf(sql, game, sheet, side);
  const existing = rowsOf(sql, game.id);
  const live = (from: PenaltySource) =>
    existing.filter((row) => row.source === from && row.superseded_at === null);
  if (source === "upload") {
    // The league's rows stand over an upload.
    if (live("league").length) return;
    writeRows(
      sql,
      game,
      incoming.map((row, index) => ({
        ...row,
        id: `upload:${game.id}:${row.seq ?? index + 1}`,
        person_id: personByName(sql, game.team_id, row.sheet_name),
      })),
      "upload",
      now,
    );
  } else {
    const mine = [...live("upload"), ...live("ca")];
    const open = sql
      .exec(
        "SELECT 1 FROM league_review WHERE kind = 'penalties' AND subject = ? AND decision IS NULL LIMIT 1",
        game.id,
      )
      .toArray().length;
    const arriving = !existing.some((row) => row.source === "league");
    if (mine.length && !decided && (arriving || open)) {
      const run: Run = {
        sql,
        provider: game.provider,
        league: game.league_ref,
        now,
        result: {
          applied: true,
          inserted: [],
          changed: [],
          adopted: [],
          held: [],
          warnings: [],
        },
      };
      const verdict = review(
        run,
        {
          kind: "penalties",
          subject: game.id,
          gameId: game.id,
          teamId: game.team_id,
          extra: { sheet, side },
        },
        incoming.map(lineOf).sort(),
        mine.map(lineOf).sort(),
      );
      // Held, or kept by a person: their rows stand and the league's are not stored.
      if (verdict !== "agree") return;
    }
    writeRows(
      sql,
      game,
      incoming.map((row, index) => ({
        ...row,
        id: `${game.provider}:${game.league_ref}:${game.game_ref}:${row.seq ?? index + 1}`,
      })),
      "league",
      now,
    );
    sql.exec(
      "UPDATE penalties SET superseded_at = ? WHERE game_id = ? AND source <> 'league' AND superseded_at IS NULL",
      now,
      game.id,
    );
  }
  crossCheck(sql, game, sheet, side, source);
  for (const person of new Set([...before, ...peopleOfGame(sql, game.id)]))
    evaluatePerson(sql, person, now);
}

/** Use league on a held `penalties` row: the league's rows are applied past the hold. */
export function takeLeaguePenalties(
  core: Core,
  gameId: string,
  sheet: LeagueSheetRecord,
  side: Side,
  now: number,
) {
  const game = core.storage.sql
    .exec<PenaltyGame>(
      "SELECT id, team_id, provider, league_ref, game_ref FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];
  if (game) applyPenalties(core, game, sheet, side, "league", now, true);
}

/** Penalties of a game with no class a person could read: they count 0 until one is picked (18.5). */
export const unknownPenalties = (sql: Sql, gameId: string) =>
  rowsOf(sql, gameId).filter(
    (row) => row.class === "unknown" && row.superseded_at === null,
  );

// Evaluation (18.6 item 3).

type Values = Parameters<typeof ruleValue>[2];
const seasonKey = (row: {
  provider: string | null;
  league_ref: string | null;
  season_ref: string | null;
}) =>
  row.provider && row.league_ref && row.season_ref
    ? `${row.provider}:${row.league_ref}:${row.season_ref}`
    : null;

/** The typed values the evaluator reads, for a linked season; with no link every value is unset. */
export function ruleValuesOf(sql: Sql, season: string | null): RuleValues {
  const sets = season ? boundSets(sql, season) : { league: null, usah: null };
  const value = <T>(key: Values) => ruleValue<T>(sql, sets, key);
  const limit = value<{
    limit: number;
    counts: {
      misconduct: number;
      doubleMinor: number;
      penaltyShot: number;
      benchMinor: number;
    };
  }>("three_penalty_limit");
  const match = value<{ games: number; openEnded: boolean }>("match_minimum");
  return {
    limit: limit ? { limit: limit.limit, ...limit.counts } : null,
    ladder: value("three_penalty_ladder"),
    majorMinimum: value<{ games: number }>("major_minimum")?.games ?? null,
    secondMajorMinimum:
      value<{ games: number }>("second_major_minimum")?.games ?? null,
    thirdMajorMinimum:
      value<{ games: number }>("third_major_minimum")?.games ?? null,
    gameMisconductGames:
      value<{ games: number }>("game_misconduct_games")?.games ?? null,
    match,
    windowMonths: value<{ months: number }>("window_months")?.months ?? null,
    countGameMisconductWithMajor: value<boolean>(
      "count_game_misconduct_with_major",
    ),
    countMatch: value<boolean>("count_match"),
    ineligible:
      value<{
        steps: { occurrence: number; captainGamesMin: number | null }[];
      }>("ineligible_ladder")?.steps ?? null,
  };
}

type EventRow = {
  id: string;
  ordinal: number;
  minimum: number | null;
  open_ended: number;
  league_decides: number;
  basis: string;
  local_date: string;
  team_id: string;
  game_id: string;
  warning: string | null;
  version: number;
};

/**
 * Evaluates one person's discipline events from their stored penalties and upserts them by id. A new event with a
 * minimum is an open warning; one the penalties no longer support is withdrawn while still open. Events a person
 * decided, and those the league closed or time expired, are left as they are.
 */
export function evaluatePerson(sql: Sql, personId: string, now: number) {
  const rows = sql
    .exec<
      EvaluatePenalty & {
        provider: string;
        league_ref: string;
        season_ref: string | null;
        local_date: string;
        starts_at: number;
        game_id: string;
        team_id: string;
        pen_class: PenaltyClass;
        pen_source: PenaltySource;
      }
    >(
      `SELECT p.id, p.seq, p.game_id, p.team_id, p.class AS pen_class, p.source AS pen_source,
              g.local_date, g.starts_at, g.provider, g.league_ref, g.season_ref
         FROM penalties p JOIN games g ON g.id = p.game_id
        WHERE p.superseded_at IS NULL AND ${PERSON} = ?`,
      personId,
    )
    .toArray();
  const seasons = new Map<string, RuleValues>();
  const seasonOfGame = new Map<string, string | null>();
  const valuesOf = (gameId: string) => {
    const row = rows.find((r) => r.game_id === gameId);
    const season = row ? seasonKey(row) : null;
    seasonOfGame.set(gameId, season);
    const key = season ?? "";
    let values = seasons.get(key);
    if (!values) {
      values = ruleValuesOf(sql, season);
      seasons.set(key, values);
    }
    return values;
  };
  const { events } = evaluateDiscipline({
    personId,
    penalties: rows.map((r) => ({
      id: r.id,
      seq: r.seq,
      gameId: r.game_id,
      teamId: r.team_id,
      localDate: r.local_date,
      startsAt: r.starts_at,
      class: r.pen_class,
      source: r.pen_source,
    })),
    forfeits: [],
    values: valuesOf,
  });
  const stored = new Map(
    sql
      .exec<EventRow>(
        "SELECT id, ordinal, minimum, open_ended, league_decides, basis, local_date, team_id, game_id, warning, version FROM discipline_events WHERE person_id = ? AND kind <> 'ineligible-forfeit'",
        personId,
      )
      .toArray()
      .map((row) => [row.id, row]),
  );
  for (const event of events) {
    const row = stored.get(event.id);
    stored.delete(event.id);
    upsert(sql, personId, event, row, now);
  }
  // What the penalties no longer support.
  for (const row of stored.values()) {
    if (row.warning === null)
      sql.exec("DELETE FROM discipline_events WHERE id = ?", row.id);
    else if (row.warning === "open")
      sql.exec(
        "UPDATE discipline_events SET warning = 'withdrawn', version = version + 1 WHERE id = ?",
        row.id,
      );
  }
  settleWarnings(sql, personId);
}

function upsert(
  sql: Sql,
  personId: string,
  event: DisciplineEvent,
  row: EventRow | undefined,
  now: number,
) {
  const basis = JSON.stringify(event.basis);
  if (!row) {
    sql.exec(
      `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, open_ended, league_decides, basis, warning, opened_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      event.id,
      event.kind,
      personId,
      event.teamId,
      event.gameId,
      event.localDate,
      event.ordinal,
      event.minimum,
      event.openEnded ? 1 : 0,
      event.leagueDecides ? 1 : 0,
      basis,
      event.minimum === null ? null : "open",
      now,
    );
    return;
  }
  // A withdrawn warning the penalties support again is open again; one with no minimum any more is withdrawn.
  const warning =
    event.minimum === null
      ? row.warning === "open"
        ? "withdrawn"
        : row.warning
      : row.warning === null || row.warning === "withdrawn"
        ? "open"
        : row.warning;
  const same =
    row.ordinal === event.ordinal &&
    row.minimum === event.minimum &&
    row.open_ended === (event.openEnded ? 1 : 0) &&
    row.league_decides === (event.leagueDecides ? 1 : 0) &&
    row.basis === basis &&
    row.local_date === event.localDate &&
    row.team_id === event.teamId &&
    row.game_id === event.gameId &&
    row.warning === warning;
  if (same) return;
  sql.exec(
    `UPDATE discipline_events SET ordinal = ?, minimum = ?, open_ended = ?, league_decides = ?, basis = ?, local_date = ?, team_id = ?, game_id = ?,
       warning = ?, opened_at = CASE WHEN ? = 'open' AND warning IS NOT 'open' THEN ? ELSE opened_at END, version = version + 1 WHERE id = ?`,
    event.ordinal,
    event.minimum,
    event.openEnded ? 1 : 0,
    event.leagueDecides ? 1 : 0,
    basis,
    event.localDate,
    event.teamId,
    event.gameId,
    warning,
    warning,
    now,
    event.id,
  );
}

/**
 * An open warning is closed by a suspension of the person (the league's or an entered one) dated from the event game to
 * 14 days after it; one suspension closes one warning.
 */
export function settleWarnings(sql: Sql, personId: string) {
  for (const event of sql
    .exec<{ id: string; local_date: string }>(
      "SELECT id, local_date FROM discipline_events WHERE person_id = ? AND warning = 'open' ORDER BY local_date, id",
      personId,
    )
    .toArray()) {
    const last = Temporal.PlainDate.from(event.local_date)
      .add({ days: WARNING_DAYS })
      .toString();
    const found = sql
      .exec<{ id: string }>(
        `SELECT s.id FROM suspensions s
          WHERE s.person_id = ? AND s.state IN ('active','lifted') AND s.on_date BETWEEN ? AND ?
            AND NOT EXISTS (SELECT 1 FROM discipline_events e WHERE e.suspension_id = s.id)
          ORDER BY s.on_date, s.created_at, s.id LIMIT 1`,
        personId,
        event.local_date,
        last,
      )
      .toArray()[0];
    if (found)
      sql.exec(
        "UPDATE discipline_events SET warning = 'published', suspension_id = ?, version = version + 1 WHERE id = ?",
        found.id,
        event.id,
      );
  }
}

/** Evaluates everyone with penalties or events: a rule value changed. */
export function evaluateAll(sql: Sql, now: number) {
  for (const row of sql
    .exec<{ person: string }>(
      `SELECT person_id AS person FROM discipline_events WHERE kind <> 'ineligible-forfeit'
       UNION SELECT ${PERSON} AS person FROM penalties p WHERE ${PERSON} IS NOT NULL`,
    )
    .toArray())
    evaluatePerson(sql, row.person, now);
}

/** Evaluates the people with a stored penalty from this league player: their link was confirmed. */
export function evaluateLinked(
  sql: Sql,
  provider: string,
  leagueRef: string,
  playerRef: string,
  now: number,
) {
  for (const row of sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM player_league_links WHERE provider = ? AND league_ref = ? AND player_ref = ?",
      provider,
      leagueRef,
      playerRef,
    )
    .toArray())
    evaluatePerson(sql, row.person_id, now);
}

/** Warnings with no league row 14 days after their game end as expired, kept in history as "Not published". */
export function expireWarnings(sql: Sql, now: number) {
  for (const row of sql
    .exec<{ id: string; local_date: string; zone: string }>(
      "SELECT e.id, e.local_date, g.time_zone AS zone FROM discipline_events e JOIN games g ON g.id = e.game_id WHERE e.warning = 'open'",
    )
    .toArray()) {
    const today = Temporal.Instant.fromEpochMilliseconds(now * 1000)
      .toZonedDateTimeISO(row.zone)
      .toPlainDate();
    if (
      Temporal.PlainDate.compare(
        today,
        Temporal.PlainDate.from(row.local_date).add({ days: WARNING_DAYS }),
      ) > 0
    )
      sql.exec(
        "UPDATE discipline_events SET warning = 'expired', version = version + 1 WHERE id = ?",
        row.id,
      );
  }
}

/**
 * The games of a league with an open warning, each with when its extra suspensions fetch is due: 2 h after the newest
 * warning of the game opened. A warning closed before then leaves nothing to plan.
 */
export function warningFetches(
  sql: Sql,
  provider: string,
  leagueRef: string,
): { game: string; at: number }[] {
  return sql
    .exec<{ game: string; opened: number }>(
      `SELECT e.game_id AS game, MAX(e.opened_at) AS opened FROM discipline_events e JOIN games g ON g.id = e.game_id
        WHERE e.warning = 'open' AND g.provider = ? AND g.league_ref = ? GROUP BY e.game_id ORDER BY e.game_id`,
      provider,
      leagueRef,
    )
    .toArray()
    .map((row) => ({ game: row.game, at: row.opened + WARNING_FETCH_SECONDS }));
}
