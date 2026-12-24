import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../core/module";
import { InputError } from "../errors";
import { spellingsOf } from "../people/facts";
import { reopenWarningAlert, warningFacts } from "./discipline-record";
import {
  type DisciplineEvent,
  evaluateDiscipline,
  type PenaltyClass,
  type PenaltySource,
  type RuleValues,
} from "./evaluate";
import { gamePeople as peopleInGame } from "./gameday";
import { teamZone } from "./league/active";
import { onGameMerged } from "./league/game-merged";
import type { LeagueSheetRecord, Side } from "./league/provider";
import { leagueSource, reviveSheet } from "./league/source";
import { type Run, review } from "./league/sync";
import { normalizeName } from "./league/util";
import { isOnTeam } from "./ranks";
import { resolvedValue, rulesAt, seasonKey } from "./rules/resolve";
import type { RuleKey } from "./rules/values";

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
export type Stored = {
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
const NO_RANKS = { captainRoleId: "", alternateRoleId: "" };
type Incoming = Omit<Stored, "source" | "superseded_at">;

const periodOf = (value: string) => (PERIODS.has(value) ? value : "");

/**
 * Who a row is about, for comparing two versions of a game's penalties: the person it names or its player's confirmed
 * link, else the player's league id, else the name. Rows of the same person agree whatever name each version gives.
 */
export function identifier(sql: Sql, game: PenaltyGame) {
  const links = new Map(
    sql
      .exec<{ player_ref: string; person_id: string }>(
        "SELECT player_ref, person_id FROM player_league_links WHERE provider = ? AND league_ref = ? AND conflict IS NULL",
        game.provider,
        game.league_ref,
      )
      .toArray()
      .map((row) => [row.player_ref, row.person_id]),
  );
  const named = spelledOnTeam(sql, game.team_id);
  return (
    row: Pick<Stored, "person_id" | "player_ref" | "sheet_name">,
  ): string => {
    const name = normalizeName(row.sheet_name);
    const person =
      row.person_id ??
      (row.player_ref ? links.get(row.player_ref) : undefined) ??
      named(row.sheet_name);
    if (person) return `person:${person}`;
    return row.player_ref && !row.player_ref.startsWith("name:")
      ? `ref:${row.player_ref}`
      : `name:${name}`;
  };
}
type Identify = ReturnType<typeof identifier>;

/** One row the way two versions of a game's penalties are compared: who, class and period (18.5). */
const lineOf = (
  row: Pick<
    Stored,
    "person_id" | "player_ref" | "sheet_name" | "class" | "period"
  >,
  who: Identify,
) => `${who(row)} ${row.class} ${row.period}`;

/** The penalties a sheet lists for one side, with the name the sheet gives each player and the class inferred from the text. */
export function incomingOf(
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

export const rowsOf = (sql: Sql, gameId: string) =>
  sql
    .exec<Stored>(
      "SELECT id, seq, player_ref, person_id, sheet_name, period, clock, infraction, seconds, class, source, superseded_at FROM penalties WHERE game_id = ? ORDER BY seq, rowid",
      gameId,
    )
    .toArray();

/** A stored penalty with its game and the person it names: a person's own row, or the player's confirmed link. */
type PenaltyRow = {
  id: string;
  seq: number | null;
  game_id: string;
  team_id: string;
  pen_class: PenaltyClass;
  pen_source: PenaltySource;
  local_date: string;
  starts_at: number;
  zone: string;
  provider: string;
  league_ref: string;
  season_ref: string | null;
  person: string | null;
  /** The person was found by the league link, not named on the row. */
  by_link: number;
};

/** One query for every row asked for; `person` and `game` narrow it, and a superseded row is left out unless `all`. */
function penaltyRows(
  sql: Sql,
  where: { person?: string; game?: string; team?: string; all?: boolean } = {},
): PenaltyRow[] {
  const bound: string[] = [];
  const conditions = [where.all ? "1" : "p.superseded_at IS NULL"];
  if (where.person !== undefined) {
    conditions.push("COALESCE(p.person_id, l.person_id) = ?");
    bound.push(where.person);
  }
  if (where.team !== undefined) {
    conditions.push("g.team_id = ?");
    bound.push(where.team);
  }
  if (where.game !== undefined) {
    conditions.push("p.game_id = ?");
    bound.push(where.game);
  }
  const rows = sql
    .exec<PenaltyRow>(
      `SELECT p.person_id IS NULL AS by_link, p.id, p.seq, p.game_id, p.team_id, p.class AS pen_class, p.source AS pen_source,
              g.local_date, g.starts_at, g.time_zone AS zone, g.provider, g.league_ref, g.season_ref,
              COALESCE(p.person_id, l.person_id) AS person
         FROM penalties p JOIN games g ON g.id = p.game_id
         LEFT JOIN player_league_links l ON l.provider = g.provider AND l.league_ref = g.league_ref
           AND l.player_ref = p.player_ref AND l.conflict IS NULL
        WHERE ${conditions.join(" AND ")}`,
      ...bound,
    )
    .toArray();
  // An uploaded row names only somebody who is in that game; the league's and a person's rows name whom they name.
  const inGame = new Map<string, Set<string>>();
  const named = rows.map((row) => {
    if (row.pen_source !== "upload" || !row.by_link || !row.person) return row;
    let people = inGame.get(row.game_id);
    if (!people) {
      people = new Set(
        peopleInGame(sql, { id: row.game_id, team_id: row.team_id }),
      );
      inGame.set(row.game_id, people);
    }
    return people.has(row.person) ? row : { ...row, person: null };
  });
  // Asked for one person, a row that does not name them is not theirs.
  return where.person === undefined ? named : named.filter((row) => row.person);
}

const peopleOf = (rows: PenaltyRow[]) => [
  ...new Set(rows.flatMap((row) => (row.person ? [row.person] : []))),
];

/**
 * Who on the team a name on a sheet means. Typed names and the league's come first, and a Discord name counts only where
 * they name nobody: anyone can take a teammate's name on Discord, and must not take their penalty away with it.
 */
function spelledOnTeam(sql: Sql, teamId: string) {
  const ids = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM team_players WHERE team_id = ?",
      teamId,
    )
    .toArray()
    .map((row) => row.person_id)
    .filter((id) => isOnTeam(sql, NO_RANKS, id, teamId));
  const meant = (discord: boolean) => {
    const found = new Map<string, string[]>();
    for (const [id, spellings] of spellingsOf(sql, ids, { discord }))
      for (const key of new Set(spellings.map(normalizeName)))
        found.set(key, [...(found.get(key) ?? []), id]);
    return found;
  };
  const known = meant(false);
  const onDiscord = meant(true);
  return (name: string): string | null => {
    const key = normalizeName(name);
    const found = key ? (known.get(key) ?? onDiscord.get(key) ?? []) : [];
    return found.length === 1 ? (found[0] as string) : null;
  };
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
    // A class someone picked survives the same row coming again unclassified; a class the sheet states wins.
    const klass =
      row.class === "unknown" &&
      before &&
      before.infraction === row.infraction &&
      before.seconds === row.seconds
        ? before.class
        : row.class;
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
          klass,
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
      klass,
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

const quietRun = (sql: Sql, game: PenaltyGame, now: number): Run => ({
  sql,
  provider: game.provider,
  league: game.league_ref,
  now,
  zone: teamZone(sql, game.team_id, game.provider),
  result: {
    applied: true,
    inserted: [],
    changed: [],
    adopted: [],
    held: [],
    warnings: [],
  },
});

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
  if (!sheet.sections.penalties) return;
  const before = peopleOf(penaltyRows(sql, { game: game.id, all: true }));
  const incoming = incomingOf(sql, game, sheet, side);
  const existing = rowsOf(sql, game.id);
  const live = (from: PenaltySource) =>
    existing.filter((row) => row.source === from && row.superseded_at === null);
  if (source === "upload") {
    // The league's rows stand over an upload.
    if (live("league").length) return;
    const named = spelledOnTeam(sql, game.team_id);
    writeRows(
      sql,
      game,
      incoming.map((row, index) => ({
        ...row,
        id: `upload:${game.id}:${row.seq ?? index + 1}`,
        person_id: named(row.sheet_name),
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
    // Rows the league gave and a person's version replaced (kept on adoption) do not count as arrived.
    const arriving = !live("league").length;
    const who = identifier(sql, game);
    if (mine.length && !decided && (arriving || open)) {
      const run = quietRun(sql, game, now);
      const verdict = review(
        run,
        {
          kind: "penalties",
          subject: game.id,
          gameId: game.id,
          teamId: game.team_id,
          extra: { sheet, side },
        },
        incoming.map((row) => lineOf(row, who)).sort(),
        mine.map((row) => lineOf(row, who)).sort(),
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
  for (const person of new Set([
    ...before,
    ...peopleOf(penaltyRows(sql, { game: game.id, all: true })),
  ]))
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
  // A source with no sheet applies nothing, so the row stays open rather than marked decided.
  if (game && !leagueSource(game.provider)?.sheet)
    throw new InputError("That change can't be decided here.");
  if (game)
    applyPenalties(
      core,
      game,
      reviveSheet(game.provider, sheet),
      side,
      "league",
      now,
      true,
    );
}

/** Penalties of a game with no class a person could read: they count 0 until one is picked (18.5). */
export const unknownPenalties = (sql: Sql, gameId: string) =>
  rowsOf(sql, gameId).filter(
    (row) => row.class === "unknown" && row.superseded_at === null,
  );

// Evaluation (18.6 item 3).

/** The rules that applied when the penalty occurred, also shared with the Game Day view. */
export function ruleValuesOf(
  sql: Sql,
  row: {
    team_id?: unknown;
    local_date?: unknown;
    provider?: unknown;
    league_ref?: unknown;
    season_ref?: unknown;
  },
): RuleValues {
  const rules = rulesAt(sql, {
    teamId: typeof row.team_id === "string" ? row.team_id : null,
    date: String(row.local_date ?? ""),
    season: seasonKey(row),
  });
  const value = <T>(key: RuleKey) => resolvedValue<T>(rules, key);
  const limit = value<{
    limit: number;
    counts: {
      misconduct: number;
      doubleMinor: number;
      penaltyShot: number;
      benchMinor: number;
    };
  }>("three_penalty_limit");
  const window = value<{ months: number; rolling: boolean | null }>(
    "window_months",
  );
  const match = value<NonNullable<RuleValues["match"]>>("match_minimum");
  return {
    scope: rules.active
      ? (rules.book ?? seasonKey(row)?.split(":").slice(0, 2).join(":") ?? null)
      : null,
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
    windowMonths: window?.rolling === true ? window.months : null,
    countGameMisconductWithMajor: value<boolean>(
      "count_game_misconduct_with_major",
    ),
    countMatch: value<boolean>("count_match"),
    ineligible:
      value<{
        steps: {
          occurrence: number;
          effect?: string;
          captainGamesMin: number | null;
        }[];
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
  facts: string | null;
};

/** Whether `today` in the game's zone is later than the game's local date plus 14 days: its warning is no longer good. */
function pastWindow(now: number, game: { local_date: string; zone: string }) {
  const today = Temporal.Instant.fromEpochMilliseconds(now * 1000)
    .toZonedDateTimeISO(game.zone)
    .toPlainDate();
  return (
    Temporal.PlainDate.compare(
      today,
      Temporal.PlainDate.from(game.local_date).add({ days: WARNING_DAYS }),
    ) > 0
  );
}

/** Whether a dismissed warning still asks for a suspension and is inside its 14 days, so it can be brought back. */
export function restorableWarning(sql: Sql, id: string, now: number) {
  const [row] = sql
    .exec<{ local_date: string; zone: string }>(
      `SELECT g.local_date, g.time_zone AS zone FROM discipline_events e JOIN games g ON g.id = e.game_id
        WHERE e.id = ? AND (e.minimum IS NOT NULL OR e.open_ended = 1)`,
      id,
    )
    .toArray();
  return !!row && !pastWindow(now, row);
}

/**
 * Evaluates one person's discipline events from their stored penalties and upserts them by id. A new event with a
 * minimum or an open-ended review is an open warning, or an expired one when its game is more than 14 days past; one the penalties no longer
 * support is withdrawn while still open. Events a person decided, and those the league closed or time expired, are left
 * as they are. `rows` are the person's penalties when the caller already has them.
 */
export function evaluatePerson(
  sql: Sql,
  personId: string,
  now: number,
  rows = penaltyRows(sql, { person: personId }),
  preserveDecided = false,
) {
  const byGame = new Map(rows.map((row) => [row.game_id, row]));
  const resolved = new Map<string, RuleValues>();
  const valuesOf = (gameId: string) => {
    let values = resolved.get(gameId);
    if (!values) {
      const row = byGame.get(gameId);
      if (!row) throw new Error("Penalty game missing");
      values = ruleValuesOf(sql, row);
      resolved.set(gameId, values);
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
        "SELECT id, ordinal, minimum, open_ended, league_decides, basis, local_date, team_id, game_id, warning, version, facts FROM discipline_events WHERE person_id = ? AND kind <> 'ineligible-forfeit'",
        personId,
      )
      .toArray()
      .map((row) => [row.id, row]),
  );
  for (const event of events) {
    const row = stored.get(event.id);
    stored.delete(event.id);
    // A rule change leaves decisions alone, except a dismissal it now asks more of.
    const raised =
      row?.warning === "dismissed" &&
      (Number(event.openEnded) > row.open_ended ||
        (event.minimum ?? 0) > (row.minimum ?? 0));
    if (
      preserveDecided &&
      row?.warning &&
      ["dismissed", "published", "expired"].includes(row.warning) &&
      !raised
    )
      continue;
    const game = rows.find((r) => r.game_id === event.gameId);
    upsert(sql, personId, event, row, now, !!game && pastWindow(now, game));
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
    // A dismissed one asks for nothing now, so there is nothing to bring back.
    else if (
      row.warning === "dismissed" &&
      (row.minimum !== null || row.open_ended === 1)
    )
      sql.exec(
        "UPDATE discipline_events SET minimum = NULL, open_ended = 0, version = version + 1 WHERE id = ?",
        row.id,
      );
  }
  settleWarnings(sql, personId);
}

const factsOf = (sql: Sql, event: DisciplineEvent) =>
  warningFacts(sql, { ...event, basis: JSON.stringify(event.basis) });

function upsert(
  sql: Sql,
  personId: string,
  event: DisciplineEvent,
  row: EventRow | undefined,
  now: number,
  old: boolean,
) {
  const basis = JSON.stringify(event.basis);
  // A warning is good for 14 days after its game: for an older game it is stored as expired, never opened.
  const review = event.minimum !== null || event.openEnded;
  const fresh = !review ? null : old ? "expired" : "open";
  if (!row) {
    sql.exec(
      `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, open_ended, league_decides, basis, warning, opened_at, facts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      fresh,
      now,
      fresh && factsOf(sql, event),
    );
    return;
  }
  // A withdrawn warning the penalties support again is open again; one no longer requiring review is withdrawn.
  // A dismissal answers the facts the person saw: other facts for the same event are a new warning, while it is good.
  const changed =
    review &&
    !old &&
    row.warning === "dismissed" &&
    row.facts !== null &&
    row.facts !== factsOf(sql, event);
  const warning = !review
    ? row.warning === "open"
      ? "withdrawn"
      : row.warning
    : row.warning === null || row.warning === "withdrawn" || changed
      ? fresh
      : row.warning === "open" && old
        ? "expired"
        : row.warning;
  // The facts as they stand, so a correction moves the version; a dismissal keeps the ones it answered.
  const facts =
    warning === null || (warning === "dismissed" && row.facts !== null)
      ? row.facts
      : factsOf(sql, event);
  const same =
    row.ordinal === event.ordinal &&
    row.minimum === event.minimum &&
    row.open_ended === (event.openEnded ? 1 : 0) &&
    row.league_decides === (event.leagueDecides ? 1 : 0) &&
    row.basis === basis &&
    row.local_date === event.localDate &&
    row.team_id === event.teamId &&
    row.game_id === event.gameId &&
    row.warning === warning &&
    row.facts === facts;
  if (same) return;
  if (changed) {
    sql.exec(
      "UPDATE discipline_events SET dismiss_reason = NULL, decided_by = NULL, decided_at = NULL WHERE id = ?",
      event.id,
    );
    sql.exec(
      "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (?, ?, ?, 'dismissed', 'open', 'system', ?)",
      event.teamId,
      personId,
      `discipline-warning:${event.id}`,
      now * 1000,
    );
    reopenWarningAlert(sql, event.id);
  }
  sql.exec(
    `UPDATE discipline_events SET ordinal = ?, minimum = ?, open_ended = ?, league_decides = ?, basis = ?, local_date = ?, team_id = ?, game_id = ?,
       warning = ?, facts = ?, opened_at = CASE WHEN ? = 'open' AND warning IS NOT 'open' THEN ? ELSE opened_at END, version = version + 1 WHERE id = ?`,
    event.ordinal,
    event.minimum,
    event.openEnded ? 1 : 0,
    event.leagueDecides ? 1 : 0,
    basis,
    event.localDate,
    event.teamId,
    event.gameId,
    warning,
    facts,
    warning,
    now,
    event.id,
  );
}

/**
 * An open warning is closed by a suspension of the person (the league's or an entered one) dated from the game to 14 days
 * after it. A suspension belongs to the most recent game on or before its date, and closes every open or dismissed warning
 * of that game: the ruling stands whatever was dismissed.
 */
export function settleWarnings(sql: Sql, personId: string) {
  const open = new Map<string, { date: string; ids: string[] }>();
  for (const event of sql
    .exec<{ id: string; game_id: string; local_date: string }>(
      "SELECT id, game_id, local_date FROM discipline_events WHERE person_id = ? AND warning IN ('open','dismissed') ORDER BY local_date, id",
      personId,
    )
    .toArray()) {
    const game = open.get(event.game_id);
    if (game) game.ids.push(event.id);
    else open.set(event.game_id, { date: event.local_date, ids: [event.id] });
  }
  if (!open.size) return;
  // The game each suspension already closed warnings of.
  const used = new Map(
    sql
      .exec<{ suspension_id: string; game_id: string }>(
        "SELECT DISTINCT suspension_id, game_id FROM discipline_events WHERE person_id = ? AND suspension_id IS NOT NULL",
        personId,
      )
      .toArray()
      .map((row) => [row.suspension_id, row.game_id]),
  );
  for (const suspension of sql
    .exec<{ id: string; on_date: string }>(
      "SELECT id, on_date FROM suspensions WHERE person_id = ? AND state IN ('active','lifted') ORDER BY on_date, created_at, id",
      personId,
    )
    .toArray()) {
    let game = used.get(suspension.id);
    if (game === undefined) {
      let latest: string | undefined;
      for (const [id, one] of open)
        if (
          one.date <= suspension.on_date &&
          suspension.on_date <=
            Temporal.PlainDate.from(one.date)
              .add({ days: WARNING_DAYS })
              .toString() &&
          (latest === undefined ||
            one.date > (open.get(latest)?.date ?? "") ||
            (one.date === open.get(latest)?.date && id < latest))
        )
          latest = id;
      game = latest;
    }
    const closing = game === undefined ? undefined : open.get(game);
    if (game === undefined || !closing) continue;
    for (const id of closing.ids)
      sql.exec(
        "UPDATE discipline_events SET warning = 'published', suspension_id = ?, version = version + 1 WHERE id = ?",
        suspension.id,
        id,
      );
    open.delete(game);
    used.set(suspension.id, game);
    if (!open.size) return;
  }
}

/** Evaluates everyone with penalties or events: a rule value changed. */
export function evaluateAll(sql: Sql, now: number, preserveDecided = false) {
  const byPerson = new Map<string, PenaltyRow[]>();
  for (const row of penaltyRows(sql))
    if (row.person)
      byPerson.set(row.person, [...(byPerson.get(row.person) ?? []), row]);
  const people = new Set([
    ...byPerson.keys(),
    ...sql
      .exec<{ person_id: string }>(
        "SELECT DISTINCT person_id FROM discipline_events WHERE kind <> 'ineligible-forfeit'",
      )
      .toArray()
      .map((row) => row.person_id),
  ]);
  for (const person of [...people].sort())
    evaluatePerson(
      sql,
      person,
      now,
      byPerson.get(person) ?? [],
      preserveDecided,
    );
}

/** Include stale warnings as well as remaining penalties, then evaluate each player's full dated history. */
export function evaluateTeamPenalties(sql: Sql, teamId: string, now: number) {
  const people = new Set(peopleOf(penaltyRows(sql, { team: teamId })));
  for (const { person_id } of sql.exec<{ person_id: string }>(
    "SELECT DISTINCT person_id FROM discipline_events WHERE team_id=? AND kind <> 'ineligible-forfeit'",
    teamId,
  ))
    people.add(person_id);
  for (const person of people)
    evaluatePerson(sql, person, now, undefined, true);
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
      "SELECT e.id, g.local_date, g.time_zone AS zone FROM discipline_events e JOIN games g ON g.id = e.game_id WHERE e.warning = 'open'",
    )
    .toArray())
    if (pastWindow(now, row))
      sql.exec(
        "UPDATE discipline_events SET warning = 'expired', version = version + 1 WHERE id = ?",
        row.id,
      );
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

/** An event's id with its person (or game) swapped, keeping the rest. */
const rekeyed = (
  id: string,
  kind: string,
  game: string,
  from: string,
  to: string,
) => `${kind}:${game}:${to}${id.slice(`${kind}:${game}:${from}`.length)}`;

type EventRecord = Record<string, SqlStorageValue>;

/**
 * Where a person's events go on a merge or Unlink: to the other person, under the id that person's evaluation gives them.
 * Where the other person has the event already, theirs stays and the moved one is returned, so an Unlink can restore it.
 */
function moveEvents(sql: Sql, from: string, to: string, games?: string[]) {
  const dropped: EventRecord[] = [];
  for (const row of sql
    .exec<{ id: string; kind: string; game_id: string }>(
      "SELECT id, kind, game_id FROM discipline_events WHERE person_id = ?",
      from,
    )
    .toArray()) {
    if (games && !games.includes(row.game_id)) continue;
    const id = rekeyed(row.id, row.kind, row.game_id, from, to);
    if (
      sql.exec("SELECT 1 FROM discipline_events WHERE id = ?", id).toArray()
        .length
    ) {
      const kept = sql
        .exec<EventRecord>(
          "SELECT * FROM discipline_events WHERE id = ?",
          row.id,
        )
        .one();
      dropped.push(kept);
      sql.exec("DELETE FROM discipline_events WHERE id = ?", row.id);
    } else
      sql.exec(
        "UPDATE discipline_events SET id = ?, person_id = ?, version = version + 1 WHERE id = ?",
        id,
        to,
        row.id,
      );
  }
  return dropped;
}

/**
 * An account merge: the events of the account's person go to the player, decided states kept, and both are evaluated
 * again. The events the player already had in the same game stay theirs; the others are returned for the merge's record.
 */
export function mergeEvents(sql: Sql, from: string, to: string, now: number) {
  const dropped = moveEvents(sql, from, to);
  evaluatePerson(sql, to, now);
  evaluatePerson(sql, from, now);
  return dropped;
}

/**
 * Unlink: the events of the games whose penalties went back to `from` go back with them, and the events the merge set
 * aside come back as they were.
 */
export function unmergeEvents(
  sql: Sql,
  from: string,
  to: string,
  now: number,
  set: EventRecord[],
) {
  const back = new Set(
    penaltyRows(sql, { person: from }).map((r) => r.game_id),
  );
  for (const row of penaltyRows(sql, { person: to })) back.delete(row.game_id);
  moveEvents(sql, to, from, [...back]);
  for (const row of set) {
    const columns = Object.keys(row);
    if (
      sql
        .exec("SELECT 1 FROM games WHERE id = ?", row.game_id as string)
        .toArray().length
    )
      sql.exec(
        `INSERT OR IGNORE INTO discipline_events (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        ...columns.map((column) => row[column] as SqlStorageValue),
      );
  }
  evaluatePerson(sql, from, now);
  evaluatePerson(sql, to, now);
}

/** A league game absorbed by a manual one: its penalties and events follow the surviving game, decided states kept. */
export function moveGamePenalties(sql: Sql, from: string, to: string) {
  sql.exec("UPDATE penalties SET game_id = ? WHERE game_id = ?", to, from);
  for (const row of sql
    .exec<{ id: string; kind: string }>(
      "SELECT id, kind FROM discipline_events WHERE game_id = ?",
      from,
    )
    .toArray()) {
    const id = `${row.kind}:${to}${row.id.slice(`${row.kind}:${from}`.length)}`;
    if (
      sql.exec("SELECT 1 FROM discipline_events WHERE id = ?", id).toArray()
        .length
    )
      sql.exec("DELETE FROM discipline_events WHERE id = ?", row.id);
    else
      sql.exec(
        "UPDATE discipline_events SET id = ?, game_id = ?, version = version + 1 WHERE id = ?",
        id,
        to,
        row.id,
      );
  }
}

onGameMerged("penalties", moveGamePenalties, {
  tables: ["penalties", "discipline_events"],
});

/** Everyone with a penalty or an event in this game. */
export function gamePeople(sql: Sql, gameId: string) {
  const people = new Set(
    peopleOf(penaltyRows(sql, { game: gameId, all: true })),
  );
  for (const row of sql
    .exec<{ person_id: string }>(
      "SELECT DISTINCT person_id FROM discipline_events WHERE game_id = ? AND kind <> 'ineligible-forfeit'",
      gameId,
    )
    .toArray())
    people.add(row.person_id);
  return [...people].sort();
}

/** People are evaluated again, after a game's penalties and events went. */
export function evaluatePeople(sql: Sql, people: string[], now: number) {
  for (const person of people) evaluatePerson(sql, person, now);
}

/**
 * A manual game took a league game's rows (adoption). Compared as a sheet is: where a person's rows and the league's agree
 * the person's are superseded, so nothing counts twice; where they differ, one `penalties` review is held, the person's
 * rows stand and the league's are set aside until it is decided (Use league restores them, Keep leaves them aside).
 */
function settleAdopted(sql: Sql, gameId: string, now: number) {
  const game = sql
    .exec<PenaltyGame>(
      "SELECT id, team_id, provider, league_ref, game_ref FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];
  if (!game) return;
  const rows = rowsOf(sql, gameId).filter((row) => row.superseded_at === null);
  const league = rows.filter((row) => row.source === "league");
  const mine = rows.filter((row) => row.source !== "league");
  if (!league.length || !mine.length) return;
  const who = identifier(sql, game);
  const verdict = review(
    quietRun(sql, game, now),
    {
      kind: "penalties",
      subject: gameId,
      gameId,
      teamId: game.team_id,
      extra: {},
    },
    league.map((row) => lineOf(row, who)).sort(),
    mine.map((row) => lineOf(row, who)).sort(),
  );
  sql.exec(
    "UPDATE penalties SET superseded_at = ? WHERE game_id = ? AND superseded_at IS NULL AND source " +
      (verdict === "agree" ? "<> 'league'" : "= 'league'"),
    now,
    gameId,
  );
}

/** Use league on a review held at adoption: the league's stored rows count and the person's are superseded. */
export function takeStoredPenalties(sql: Sql, gameId: string, now: number) {
  sql.exec(
    "UPDATE penalties SET superseded_at = NULL WHERE game_id = ? AND source = 'league'",
    gameId,
  );
  sql.exec(
    "UPDATE penalties SET superseded_at = ? WHERE game_id = ? AND source <> 'league' AND superseded_at IS NULL",
    now,
    gameId,
  );
  evaluatePeople(sql, gamePeople(sql, gameId), now);
}

/** Everyone with a penalty or an event in this game is evaluated again: the game's date or team may have changed. */
export function evaluateGame(sql: Sql, gameId: string, now: number) {
  settleAdopted(sql, gameId, now);
  evaluatePeople(sql, gamePeople(sql, gameId), now);
}
