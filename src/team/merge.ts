import {
  counted,
  JOIN_CHOOSE,
  JOIN_GONE,
  JOIN_KEEP_ACCOUNT,
  JOIN_LEFT_OUT,
  JOIN_TWO_ACCOUNTS,
} from "../copy";
import { InputError } from "../errors";
import { namesOf, numbersOf } from "../people/facts";
import { repointProfile } from "../profiles";
import { moveSeats } from "./captain/first-evening";
import { dropSelfHandovers } from "./captain/handover-store";
import { inFilm } from "./coaching/forget";
import {
  checkReviewJerseys,
  filmReceipt,
  recheckFilm,
  replaceReleased,
  withdrawSkates,
} from "./coaching/people";
import { recountPerson } from "./discipline";
import { moveGamedayPerson } from "./gameday";
import type { Who } from "./games";
import { refreshHone } from "./hone";
import { mergeEvents, unmergeEvents } from "./penalties";
import { sourcePrecedence } from "./positions";
import { WAITING } from "./ranks";
import { onMerged, onUnmerged } from "./smartmatch/store";
import { bumpSubLists } from "./subs";

type Sql = Pick<SqlStorage, "exec">;
type Row = Record<string, SqlStorageValue>;

/** The three fields a merge settles (design 6.5); Team is the registration team with its free text. */
export const MERGE_FIELDS = ["name", "number", "team"] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];
export type MergeChoice = "account" | "player";
export type MergeChoices = Record<MergeField, MergeChoice>;

/** A field keeps the chosen side's value, or the other side's when the chosen one is empty. */
export const resolveField = (
  choice: MergeChoice,
  account: string,
  player: string,
) => (choice === "account" ? account || player : player || account);

/** The account holder's values win by default. */
export const DEFAULT_CHOICES: MergeChoices = {
  name: "account",
  number: "account",
  team: "account",
};

/**
 * A team-module table keyed by a person. `key` with the person names a row; `unique` with the person
 * must stay unique (defaults to `key`). A row of `from` that collides keeps `to`'s and is recorded:
 * deleted, or for a lineup slot vacated. Position ranks move as one ranking. `remap` rewrites a column
 * that only names the person (`vacated_by`).
 */
type Spec = {
  table: string;
  column: string;
  key: string[];
  unique?: string[];
  prefix?: string;
  where?: string;
  collide?: "delete" | "vacate";
  whole?: boolean;
  remap?: boolean;
  /** Moved by its own module's function (`moveGamedayPerson`), not by `moveRows`; listed for Unlink and the guard. */
  external?: boolean;
  /** On a collision the row with the later value of this column stays; `to`'s is dropped when `from`'s is newer. */
  newest?: string;
  /** On a collision `from`'s row replaces `to`'s where this says so; `to`'s is dropped, and Unlink restores it. */
  replaces?: (from: Row, to: Row) => boolean;
};
const ROWS: Spec[] = [
  { table: "team_players", column: "person_id", key: ["team_id"] },
  {
    table: "team_rank_overrides",
    column: "person_id",
    key: ["team_id"],
    // "Player" set on an account is a manager's answer; a letter that still waits does not undo it.
    replaces: (from, to) =>
      from.rank === "player" && String(to.set_by).startsWith(WAITING),
  },
  {
    table: "position_ranks",
    column: "person_id",
    key: ["position"],
    whole: true,
  },
  { table: "player_kinds", column: "person_id", key: ["team_id"] },
  { table: "game_film", column: "person_id", key: ["game_id"] },
  // Unlink follows the original number, sweater and role. A later dispute stays with it.
  {
    table: "hone_numbers",
    column: "person_id",
    key: ["job", "number", "color", "goalie"],
    unique: ["job"],
  },
  {
    table: "hone_film_sides",
    column: "person_id",
    key: ["team_id", "game"],
    unique: ["team_id", "game"],
  },
  { table: "availability", column: "person_id", key: ["game_id"] },
  { table: "availability_log", column: "person_id", key: ["id"] },
  { table: "time_away", column: "person_id", key: ["id"] },
  { table: "captain_lists", column: "person_id", key: ["id"] },
  { table: "review_told", column: "person_id", key: ["game_id"] },
  {
    table: "hone_taps",
    column: "person_id",
    key: ["team_id", "film", "path", "first"],
    unique: ["team_id", "film", "path", "first"],
  },
  {
    table: "hone_ratings",
    column: "person_id",
    key: ["id"],
    unique: ["team_id", "kind", "game", "key"],
    newest: "at",
  },
  {
    table: "hone_sweaters",
    column: "person_id",
    key: ["game_id"],
    newest: "at",
  },
  { table: "clip_sends", column: "person_id", key: ["team_id", "clip_id"] },
  {
    table: "clip_sends",
    column: "sender_person",
    key: ["team_id", "person_id", "clip_id"],
  },
  { table: "nudges", column: "person_id", key: ["game_id", "at"] },
  // A queued manual nudge must still have the same sender at delivery.
  {
    table: "nudges",
    column: "by",
    key: ["game_id", "person_id", "at"],
    remap: true,
  },
  {
    table: "roster_slots",
    column: "person_id",
    key: ["game_id", "slot"],
    unique: ["game_id"],
    collide: "vacate",
  },
  {
    table: "roster_slots",
    column: "vacated_by",
    key: ["game_id", "slot"],
    remap: true,
  },
  {
    table: "player_league_links",
    column: "person_id",
    key: ["provider", "league_ref"],
  },
  // The next match run deletes a suggestion for a player who is linked, and computes it again.
  {
    table: "link_suggestions",
    column: "subject_id",
    key: ["kind", "target_ref"],
    where: "kind IN ('player-account','player-league')",
  },
  // review_flags (Ignore, Keep) are not moved: they describe the account's old person, who stays as the
  // tombstone, and they would hide the league player.
  { table: "suspensions", column: "person_id", key: ["id"] },
  { table: "join_requests", column: "person_id", key: ["id"] },
  { table: "join_requests", column: "answered_by", key: ["id"], remap: true },
  { table: "suspension_games", column: "person_id", key: ["game_id"] },
  // Entered or uploaded penalties follow the person; a league penalty names its player and moves with the link. The
  // early warnings (`discipline_events`) are not in this list: `recountMoved` re-keys them to follow the penalties, then evaluates both people. An event the player already had in the same game stays theirs; the moved one is kept in `dropped` for Unlink.
  { table: "penalties", column: "person_id", key: ["id"] },
  // A hand-made game's sheet line names the person it was matched to.
  {
    table: "game_player_stats",
    column: "person_id",
    key: ["provider", "league_ref", "game_ref", "player_ref"],
  },
  {
    table: "league_approvals",
    column: "person_id",
    key: ["team_id", "season_ref", "game_id"],
  },
  {
    table: "playoff_exemptions",
    column: "person_id",
    key: ["team_id", "season_ref"],
  },
  { table: "ca_alerts", column: "claimed_by", key: ["id"] },
  {
    table: "game_announcements",
    column: "created_by",
    key: ["id"],
    remap: true,
  },
  {
    table: "game_announcements",
    column: "updated_by",
    key: ["id"],
    remap: true,
  },
  {
    table: "game_room_reports",
    column: "reported_by",
    key: ["game_id", "version"],
    remap: true,
  },
  { table: "team_events", column: "created_by", key: ["id"], remap: true },
  { table: "team_events", column: "updated_by", key: ["id"], remap: true },
  {
    table: "event_answers",
    column: "person_id",
    key: ["event_id"],
    newest: "set_at",
  },
  // Player app. A remap sits after the column that moves with it: an Unlink undoes the moves last to first.
  { table: "duty_optins", column: "person_id", key: ["team_id", "duty"] },
  { table: "game_duties", column: "person_id", key: ["game_id", "duty"] },
  // A hand-set duty names who set it; a pass list (`pass:a,~b`) is rewritten by `rewriteDutyPasses`.
  {
    table: "game_duties",
    column: "set_by",
    key: ["game_id", "duty"],
    remap: true,
  },
  { table: "team_subs", column: "person_id", key: ["team_id"] },
  {
    table: "team_subs",
    column: "added_by",
    key: ["team_id", "person_id"],
    remap: true,
  },
  { table: "sub_asks", column: "started_by", key: ["id"], remap: true },
  {
    table: "season_goals",
    column: "set_by",
    key: ["team_id", "season", "kind"],
    remap: true,
  },
  { table: "sub_ask_people", column: "person_id", key: ["ask_id"] },
  {
    table: "sub_ask_people",
    column: "answered_by",
    key: ["ask_id", "person_id"],
    remap: true,
  },
  { table: "sub_ask_sends", column: "person_id", key: ["notice_id"] },
  { table: "person_phones", column: "person_id", key: [] },
  { table: "person_phone_meta", column: "person_id", key: [] },
  {
    table: "person_phones",
    column: "set_by",
    key: ["person_id"],
    remap: true,
  },
  { table: "player_prefs", column: "person_id", key: [] },
  ...["scorer_id", "assist1_id", "assist2_id"].map((column) => ({
    table: "night_goals",
    column,
    key: ["game_id", "seq"],
    remap: true,
  })),
  {
    table: "hone_privacy_seen",
    column: "person_id",
    key: [],
    newest: "version",
  },
  {
    table: "attendance",
    column: "person_id",
    key: ["game_id"],
    external: true,
  },
  {
    table: "game_awards",
    column: "person_id",
    key: ["game_id", "award"],
    external: true,
  },
  // One answer a person to a question: the newer one stays.
  {
    table: "team_question_votes",
    column: "person_id",
    key: ["question_id"],
    newest: "at",
  },
  { table: "team_questions", column: "asked_by", key: ["id"], remap: true },
  {
    table: "captain_handovers",
    column: "from_person",
    key: ["team_id"],
    newest: "made_at",
  },
  {
    table: "captain_handovers",
    column: "to_person",
    key: ["id"],
    remap: true,
  },
  // A lineup receipt's number: an Unlink gives it back.
  {
    table: "lineup_receipt_people",
    column: "person_id",
    key: ["n"],
    remap: true,
  },
];
/** Every `table.column` a merge rewrites; the guard in the tests checks no person-keyed column is missing. */
export const MERGED_COLUMNS = [
  ...ROWS.map((s) => `${s.table}.${s.column}`),
  "rosters.published_slots",
  // Re-keyed by its owner (`onMerged`).
  "lineup_forecasts.person_id",
  // Cleared on account changes. A new jersey association requires a fresh review.
  "hone_scrimmage_links.person_id",
  // withdrawSkates removes both sides of a share, including its participant list.
  "hone_skates.owner_person",
  "hone_skaters.person_id",
];

/** The word for what Unlink could not restore, by table, in the order a message lists them. */
const KINDS = [
  ["teams", "team", "teams"],
  ["ranks", "rank change", "rank changes"],
  ["positions", "position ranking", "position rankings"],
  ["answers", "answer", "answers"],
  ["nudges", "nudge", "nudges"],
  ["lineups", "lineup spot", "lineup spots"],
  ["links", "league link", "league links"],
  ["matches", "match", "matches"],
  ["suspensions", "suspension", "suspensions"],
  ["penalties", "penalty", "penalties"],
  ["sheetLines", "game sheet line", "game sheet lines"],
  ["approvals", "approval", "approvals"],
  ["goals", "goal", "goals"],
  ["exemptions", "exemption", "exemptions"],
  ["alerts", "alert", "alerts"],
  ["film", "film review", "film reviews"],
  ["attendance", "attendance record", "attendance records"],
  ["awards", "award", "awards"],
  ["duties", "duty", "duties"],
  ["subs", "sub", "subs"],
  ["subRequests", "sub request", "sub requests"],
  ["goals", "season goal", "season goals"],
  ["joins", "join request", "join requests"],
  ["phones", "phone number", "phone numbers"],
  ["prefs", "preference", "preferences"],
] as const;
const KIND_OF: Record<string, (typeof KINDS)[number][0]> = {
  team_players: "teams",
  team_rank_overrides: "ranks",
  position_ranks: "positions",
  player_kinds: "positions",
  availability: "answers",
  availability_log: "answers",
  event_answers: "answers",
  nudges: "nudges",
  roster_slots: "lineups",
  rosters: "lineups",
  player_league_links: "links",
  link_suggestions: "matches",
  suspensions: "suspensions",
  suspension_games: "suspensions",
  penalties: "penalties",
  game_player_stats: "sheetLines",
  league_approvals: "approvals",
  playoff_exemptions: "exemptions",
  ca_alerts: "alerts",
  game_film: "film",
  review_told: "film",
  hone_numbers: "film",
  hone_uploads: "film",
  attendance: "attendance",
  game_awards: "awards",
  night_goals: "goals",
  duty_optins: "duties",
  game_duties: "duties",
  team_subs: "subs",
  sub_asks: "subRequests",
  sub_ask_people: "subRequests",
  sub_ask_sends: "subRequests",
  season_goals: "goals",
  join_requests: "joins",
  person_phones: "phones",
  player_prefs: "prefs",
  hone_privacy_seen: "prefs",
};
/** "1 answer and 2 lineup spots were not restored." */
export function notRestoredMessage(lost: Record<string, number>) {
  const parts = KINDS.filter(([kind]) => lost[kind]).map(([kind, one, many]) =>
    counted(lost[kind] ?? 0, one, many),
  );
  if (!parts.length) return "";
  const total = Object.values(lost).reduce((sum, n) => sum + n, 0);
  const list =
    parts.length > 1
      ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`
      : parts[0];
  return `${list} ${total === 1 ? "was" : "were"} not restored.`;
}

/** A published lineup is rewritten whole: `originals` are the entries it changed, `opened` the slots left open. */
type Moved = {
  table: string;
  column?: string;
  key: Row;
  film?: string;
  originals?: Stored[];
  opened?: string[];
  /** A value rewritten in place: before and after. */
  before?: string;
  after?: string;
};
type Stored = { slot: string; personId: string | null; rankUsed?: unknown };
type Dropped = { table: string; row: Row; vacated?: true };
type Fields = {
  name: string;
  number: string;
  team_id: string | null;
  team_override: string;
};
type MergeRecord = {
  id: string;
  from_person: string;
  to_person: string;
  discord_id: string;
  at: number;
  fields: string;
  moved: string;
  dropped: string;
};

const exists = (sql: Sql, table: string) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
      table,
    )
    .toArray().length > 0;
const spec = (table: string, column?: string) => {
  const found = ROWS.find(
    (s) => s.table === table && (!column || s.column === column),
  );
  if (!found) throw new Error(`No merge rule for ${table}`);
  return found;
};
const personValue = (s: Spec, id: string) => `${s.prefix ?? ""}${id}`;
/** `col = ?` for each column, with the values in the same order. */
const match = (columns: string[], row: Row) => ({
  sql: columns.map((c) => ` AND ${c} = ?`).join(""),
  values: columns.map((c) => row[c] as SqlStorageValue),
});
const pick = (row: Row, columns: string[]) =>
  Object.fromEntries(columns.map((c) => [c, row[c] ?? null])) as Row;

function fieldsOf(sql: Sql, personId: string) {
  return sql
    .exec<Fields & { team_name: string | null }>(
      "SELECT people.name, people.number, people.team_id, people.team_override, teams.name AS team_name FROM people LEFT JOIN teams ON teams.id = people.team_id WHERE people.id = ?",
      personId,
    )
    .toArray()[0];
}
/** What a person's Team field reads: the free text, else the team's name. */
export const teamText = (f: {
  team_override: string;
  team_name: string | null;
}) => f.team_override || f.team_name || "";

/** How a person's ranking ranks: the best source among its rows, lower is better. */
function ownRank(sql: Sql, s: Spec, personId: string) {
  const sources = sql
    .exec<{ source: string }>(
      `SELECT DISTINCT source FROM ${s.table} WHERE ${s.column} = ?`,
      personId,
    )
    .toArray()
    .map((row) => sourcePrecedence(row.source));
  return Math.min(...sources);
}

/**
 * A person who refused a held number keeps that refusal through a merge. When either side has refused, no number survives
 * (each is dropped, so Unlink restores it) and the refusal outlasts the other side's meta row, so Captains cannot write again.
 */
function settlePhones(sql: Sql, from: string, to: string, dropped: Dropped[]) {
  const refused = (personId: string) =>
    sql
      .exec(
        "SELECT 1 FROM person_phone_meta WHERE person_id = ? AND refused_at IS NOT NULL",
        personId,
      )
      .toArray().length > 0;
  const fromRefused = refused(from);
  if (!fromRefused && !refused(to)) return;
  for (const personId of [from, to])
    for (const row of sql
      .exec<Row>("SELECT * FROM person_phones WHERE person_id = ?", personId)
      .toArray()) {
      dropped.push({ table: "person_phones", row });
      sql.exec("DELETE FROM person_phones WHERE person_id = ?", personId);
    }
  if (!fromRefused || refused(to)) return;
  // Only the account's refusal is set: the survivor's row would shadow it, so it steps aside.
  for (const row of sql
    .exec<Row>("SELECT * FROM person_phone_meta WHERE person_id = ?", to)
    .toArray()) {
    dropped.push({ table: "person_phone_meta", row });
    sql.exec("DELETE FROM person_phone_meta WHERE person_id = ?", to);
  }
}

/**
 * Decides once whose answer to "Skater or Goalie" stands, from each person's default kind row, or their best team row when they have none: the best source wins,
 * the account holder's on a tie. All of the loser's kind rows are dropped, and the ranks follow the same winner, so kind and
 * ranks never come from two people. Null when neither person has answered.
 */
function settleKind(
  sql: Sql,
  from: string,
  to: string,
  dropped: Dropped[],
): boolean | null {
  // A person's answer is their own default; a hand-added player has only the Captain's answer for a team.
  const best = (personId: string) =>
    sql
      .exec<Row>("SELECT * FROM player_kinds WHERE person_id = ?", personId)
      .toArray()
      .sort(
        (x, y) =>
          Number(x.team_id !== "") - Number(y.team_id !== "") ||
          sourcePrecedence(x.source as string) -
            sourcePrecedence(y.source as string),
      )[0];
  const a = best(from);
  const b = best(to);
  if (!a && !b) return null;
  const fromWins =
    !!a &&
    (!b ||
      sourcePrecedence(a.source as string) <=
        sourcePrecedence(b.source as string));
  const loser = fromWins ? b : a;
  if (loser) {
    // Every row of the loser goes, so no team's answer survives beside the winner's.
    for (const row of sql
      .exec<Row>(
        "SELECT * FROM player_kinds WHERE person_id = ?",
        loser.person_id as string,
      )
      .toArray())
      dropped.push({ table: "player_kinds", row });
    sql.exec(
      "DELETE FROM player_kinds WHERE person_id = ?",
      loser.person_id as string,
    );
  }
  return fromWins;
}

/** Whoever turned off Discord messages in either record stays unreachable. The other choices follow `to`. */
function keepMessagesOff(sql: Sql, from: string, to: string, moved: Moved[]) {
  const off = sql.exec(
    `UPDATE player_prefs SET discord_messages = 0
     WHERE person_id = ? AND discord_messages = 1
       AND EXISTS (SELECT 1 FROM player_prefs WHERE person_id = ? AND discord_messages = 0)`,
    to,
    from,
  ).rowsWritten;
  if (off)
    moved.push({
      table: "player_prefs",
      column: "discord_messages",
      key: { person_id: to },
      before: "1",
      after: "0",
    });
}

/** Moves `from`'s rows of one table to `to`, recording what moved and what collided. */
function moveRows(
  sql: Sql,
  s: Spec,
  from: string,
  to: string,
  moved: Moved[],
  dropped: Dropped[],
  fromWins: boolean | null = null,
) {
  const where = s.where ? ` AND ${s.where}` : "";
  const rows = sql
    .exec<Row>(
      `SELECT * FROM ${s.table} WHERE ${s.column} = ?${where}`,
      personValue(s, from),
    )
    .toArray();
  if (!rows.length && !(s.whole && fromWins)) return;
  if (s.remap) {
    for (const row of rows) {
      const key = match(s.key, row);
      sql.exec(
        `UPDATE ${s.table} SET ${s.column} = ? WHERE ${s.column} = ?${key.sql}`,
        to,
        from,
        ...key.values,
      );
      moved.push({ table: s.table, column: s.column, key: pick(row, s.key) });
    }
    return;
  }
  if (s.whole && fromWins === false) {
    // The kind answer stays with `to`, so `from`'s ranking goes with the answer it belonged to.
    sql.exec(`DELETE FROM ${s.table} WHERE ${s.column} = ?${where}`, from);
    for (const row of rows) dropped.push({ table: s.table, row });
    return;
  }
  let held =
    s.whole &&
    sql
      .exec(
        `SELECT 1 FROM ${s.table} WHERE ${s.column} = ?${where} LIMIT 1`,
        personValue(s, to),
      )
      .toArray().length > 0;
  // A whole ranking: the person's own beats a Captain's beats an import; the account holder's wins a tie.
  if (held && (fromWins ?? ownRank(sql, s, from) <= ownRank(sql, s, to))) {
    for (const row of sql
      .exec<Row>(
        `SELECT * FROM ${s.table} WHERE ${s.column} = ?${where}`,
        personValue(s, to),
      )
      .toArray()) {
      sql.exec(
        `DELETE FROM ${s.table} WHERE ${s.column} = ?${where}${match(s.key, row).sql}`,
        personValue(s, to),
        ...match(s.key, row).values,
      );
      dropped.push({ table: s.table, row });
    }
    held = false;
  }
  for (const row of rows) {
    const key = match(s.key, row);
    const unique = match(s.unique ?? s.key, row);
    const collides = s.whole
      ? held
      : sql
          .exec(
            `SELECT 1 FROM ${s.table} WHERE ${s.column} = ?${where}${unique.sql}`,
            personValue(s, to),
            ...unique.values,
          )
          .toArray().length > 0;
    // Where `to` holds a row too and `from`'s is newer, `to`'s goes (kept in `dropped` for Unlink) and `from`'s moves.
    let fromNewer = false;
    if (collides && (s.newest || s.replaces)) {
      const theirs = sql
        .exec<Row>(
          `SELECT * FROM ${s.table} WHERE ${s.column} = ?${where}${unique.sql}`,
          personValue(s, to),
          ...unique.values,
        )
        .toArray()[0];
      fromNewer =
        !!theirs &&
        (s.newest
          ? Number(row[s.newest]) > Number(theirs[s.newest])
          : !!s.replaces?.(row, theirs));
      if (theirs && fromNewer) {
        sql.exec(
          `DELETE FROM ${s.table} WHERE ${s.column} = ?${where}${unique.sql}`,
          personValue(s, to),
          ...unique.values,
        );
        dropped.push({ table: s.table, row: theirs });
      }
    }
    if (!collides || fromNewer) {
      sql.exec(
        `UPDATE ${s.table} SET ${s.column} = ? WHERE ${s.column} = ?${where}${key.sql}`,
        personValue(s, to),
        personValue(s, from),
        ...key.values,
      );
      const item: Moved = { table: s.table, key: pick(row, s.key) };
      if (s.table === "game_film")
        item.film = filmReceipt(sql, row.game_id as string, to);
      moved.push(item);
    } else if (s.collide === "vacate") {
      sql.exec(
        `UPDATE ${s.table} SET ${s.column} = NULL WHERE ${s.column} = ?${key.sql}`,
        personValue(s, from),
        ...key.values,
      );
      dropped.push({ table: s.table, row, vacated: true });
    } else {
      sql.exec(
        `DELETE FROM ${s.table} WHERE ${s.column} = ?${where}${key.sql}`,
        personValue(s, from),
        ...key.values,
      );
      dropped.push({ table: s.table, row });
    }
  }
}

/** Game Day: attendance and awards move with the person; where both have a row for a game, `to`'s stays. */
function moveGameday(
  sql: Sql,
  from: string,
  to: string,
  moved: Moved[],
  dropped: Dropped[],
) {
  if (!exists(sql, "attendance") || !exists(sql, "game_awards")) return;
  const attendance = sql
    .exec<Row>("SELECT * FROM attendance WHERE person_id = ?", from)
    .toArray();
  const awards = sql
    .exec<Row>("SELECT * FROM game_awards WHERE person_id = ?", from)
    .toArray();
  const result = moveGamedayPerson(sql, from, to);
  const lost = new Set(result.attendance.map((row) => row.game_id));
  rekeySheetAlerts(sql, from, to, lost);
  for (const row of result.attendance)
    dropped.push({ table: "attendance", row: row as unknown as Row });
  for (const row of attendance)
    if (!lost.has(row.game_id as string))
      moved.push({ table: "attendance", key: pick(row, ["game_id"]) });
  for (const row of awards)
    moved.push({ table: "game_awards", key: pick(row, ["game_id", "award"]) });
}

/** An open "sheet differs" alert is keyed by person and disagreement: it follows the moved attendance row so Use sheet and Keep ours still find it; where the survivor had a row too, the old alert is resolved. */
function rekeySheetAlerts(
  sql: Sql,
  from: string,
  to: string,
  lost: Set<unknown>,
) {
  for (const row of sql
    .exec<{ id: string; game_id: string | null; detail: string }>(
      "SELECT id, game_id, detail FROM ca_alerts WHERE kind = 'sheet-differs' AND resolved_at IS NULL AND instr(detail, ?) > 0",
      from,
    )
    .toArray()) {
    // Both people had a row for the game: the survivor's stays and the old person's alert ends with it.
    if (lost.has(row.game_id)) {
      sql.exec(
        "UPDATE ca_alerts SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL",
        Math.floor(Date.now() / 1000),
        row.id,
      );
      continue;
    }
    const detail = JSON.parse(row.detail) as { key?: string };
    if (!detail.key?.startsWith(`${from}:`)) continue;
    detail.key = `${to}${detail.key.slice(from.length)}`;
    sql.exec(
      "UPDATE ca_alerts SET detail = ? WHERE id = ?",
      JSON.stringify(detail),
      row.id,
    );
  }
}

/**
 * A duty's `set_by` can be a pass list (`pass:a,~b`: who passed it, `~` for one who left). The merged person is
 * renamed inside the list, markers kept, and listed once.
 */
function rewriteDutyPasses(sql: Sql, from: string, to: string, moved: Moved[]) {
  for (const row of sql
    .exec<{ game_id: string; duty: string; set_by: string }>(
      "SELECT game_id, duty, set_by FROM game_duties WHERE set_by LIKE 'pass:%' AND instr(set_by, ?) > 0",
      from,
    )
    .toArray()) {
    const ids = row.set_by
      .slice("pass:".length)
      .split(",")
      .map((id) => (id === from ? to : id === `~${from}` ? `~${to}` : id));
    const after = `pass:${[...new Set(ids)].join(",")}`;
    if (after === row.set_by) continue;
    sql.exec(
      "UPDATE game_duties SET set_by = ? WHERE game_id = ? AND duty = ?",
      after,
      row.game_id,
      row.duty,
    );
    moved.push({
      table: "game_duties",
      column: "set_by",
      key: { game_id: row.game_id, duty: row.duty },
      before: row.set_by,
      after,
    });
  }
}

/** A goalie's clip that no one has said yes to names its person in `goalie_camera`: it follows the person. */
function rewriteHeldClips(sql: Sql, from: string, to: string, moved: Moved[]) {
  if (!exists(sql, "hone_uploads")) return;
  for (const row of sql
    .exec<{ id: string; camera: string }>(
      "SELECT id, goalie_camera camera FROM hone_uploads WHERE held IN ('waiting', 'no') AND json_extract(goalie_camera, '$.personId') = ?",
      from,
    )
    .toArray()) {
    const after = JSON.stringify({ ...JSON.parse(row.camera), personId: to });
    sql.exec(
      "UPDATE hone_uploads SET goalie_camera = ? WHERE id = ?",
      after,
      row.id,
    );
    moved.push({
      table: "hone_uploads",
      column: "goalie_camera",
      key: { id: row.id },
      before: row.camera,
      after,
    });
  }
}

/**
 * An alert's detail names the person in its key (`<person>:<log row>`) and in its Move In suggestion. The key
 * follows the person, and the suggestion is dropped so Apply cannot act on the merged-away person: the next
 * detection offers a fresh one, and the post is drawn again.
 */
function rewriteAlerts(sql: Sql, from: string, to: string) {
  if (!exists(sql, "ca_alerts")) return;
  for (const row of sql
    .exec<{ id: string; detail: string }>(
      "SELECT id, detail FROM ca_alerts WHERE instr(detail, ?) > 0",
      from,
    )
    .toArray()) {
    const detail = JSON.parse(row.detail) as {
      key?: string;
      suggest?: { personId?: string };
      about?: string[];
    };
    let changed = false;
    if (detail.key?.startsWith(`${from}:`)) {
      detail.key = `${to}${detail.key.slice(from.length)}`;
      changed = true;
    }
    if (detail.about?.includes(from)) {
      detail.about = detail.about.map((one) => (one === from ? to : one));
      changed = true;
    }
    if (detail.suggest?.personId === from) {
      delete detail.suggest;
      changed = true;
    }
    if (!changed) continue;
    sql.exec(
      "UPDATE ca_alerts SET detail = ? WHERE id = ?",
      JSON.stringify(detail),
      row.id,
    );
    if (exists(sql, "posts"))
      sql.exec(
        "UPDATE posts SET revision = revision + 1 WHERE id = ?",
        `ca:${row.id}`,
      );
  }
}

/**
 * The published lineup names people in JSON, so every game's snapshot is rewritten: the account's person
 * becomes the player, or the spot is left open where the player already holds one.
 */
function rewritePublished(sql: Sql, from: string, to: string, moved: Moved[]) {
  for (const row of sql
    .exec<{ game_id: string; published_slots: string }>(
      "SELECT game_id, published_slots FROM rosters WHERE published_slots IS NOT NULL AND instr(published_slots, ?) > 0",
      JSON.stringify(from),
    )
    .toArray()) {
    const slots = JSON.parse(row.published_slots) as Stored[];
    const has = slots.some((slot) => slot.personId === to);
    const originals: Stored[] = [];
    const opened: string[] = [];
    for (const [i, slot] of slots.entries()) {
      if (slot.personId !== from) continue;
      originals.push(slot);
      if (has) {
        opened.push(slot.slot);
        slots[i] = { ...slot, personId: null, rankUsed: null };
      } else slots[i] = { ...slot, personId: to };
    }
    if (!originals.length) continue;
    sql.exec(
      "UPDATE rosters SET published_slots = ? WHERE game_id = ?",
      JSON.stringify(slots),
      row.game_id,
    );
    moved.push({
      table: "rosters",
      column: "published_slots",
      key: { game_id: row.game_id },
      originals,
      opened,
    });
  }
}

/** Puts back the entries the merge rewrote, where they still stand as the merge left them. Returns how many could not return. */
function restorePublished(sql: Sql, item: Moved, to: string) {
  const gameId = item.key.game_id;
  const row = sql
    .exec<{ published_slots: string | null }>(
      "SELECT published_slots FROM rosters WHERE game_id = ?",
      gameId,
    )
    .toArray()[0];
  if (!row?.published_slots) return item.originals?.length ?? 0;
  const slots = JSON.parse(row.published_slots) as Stored[];
  let lost = 0;
  for (const original of item.originals ?? []) {
    const i = slots.findIndex((slot) => slot.slot === original.slot);
    const expected = item.opened?.includes(original.slot) ? null : to;
    if (i >= 0 && slots[i]?.personId === expected) slots[i] = original;
    else lost++;
  }
  sql.exec(
    "UPDATE rosters SET published_slots = ? WHERE game_id = ?",
    JSON.stringify(slots),
    gameId,
  );
  return lost;
}

/** Whether every row a recorded row refers to is still there. */
function referencesHold(sql: Sql, table: string, row: Row) {
  return sql
    .exec<{ table: string; from: string; to: string | null }>(
      'SELECT "table", "from", "to" FROM pragma_foreign_key_list(?)',
      table,
    )
    .toArray()
    .every(
      (fk) =>
        row[fk.from] === null ||
        row[fk.from] === undefined ||
        sql
          .exec(
            `SELECT 1 FROM ${fk.table} WHERE ${fk.to ?? "rowid"} = ?`,
            row[fk.from] as SqlStorageValue,
          )
          .toArray().length > 0,
    );
}

const activeMerge = (sql: Sql, discordId: string) =>
  sql
    .exec<MergeRecord>(
      "SELECT * FROM player_merges WHERE discord_id = ? AND undone_at IS NULL ORDER BY at DESC, id DESC LIMIT 1",
      discordId,
    )
    .toArray()[0];

const audit = (
  sql: Sql,
  personId: string,
  before: string | null,
  after: string | null,
  actorId: string,
) =>
  sql.exec(
    "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (NULL, ?, 'merge', ?, ?, ?, ?)",
    personId,
    before,
    after,
    actorId,
    Date.now(),
  );

/**
 * Served games follow the attendance and suspension rows a merge moved: both people are counted again. Their early
 * warnings move with the penalties, decided states kept; an Unlink gives back those of the games whose penalties went back.
 */
function recountMoved(
  sql: Sql,
  from: string,
  to: string,
  now: number,
  back?: Row[],
): Row[] {
  if (!exists(sql, "suspensions") || !exists(sql, "suspension_games"))
    return [];
  recountPerson(sql, to, now);
  recountPerson(sql, from, now);
  if (!exists(sql, "penalties") || !exists(sql, "discipline_events")) return [];
  if (back) {
    unmergeEvents(sql, from, to, now, back);
    return [];
  }
  return mergeEvents(sql, from, to, now);
}

export type NamedLetter = { teamId: string; rank: string };

/** A player's letters as their account arrives: a named one takes effect, any other waits. */
function settleLetters(
  sql: Sql,
  personId: string,
  named: readonly NamedLetter[],
  actorId: string,
) {
  if (!exists(sql, "team_rank_overrides")) return;
  for (const row of sql
    .exec<{ team_id: string; rank: string; set_by: string }>(
      "SELECT team_id, rank, set_by FROM team_rank_overrides WHERE person_id = ? AND rank <> 'player'",
      personId,
    )
    .toArray()) {
    const takes = named.some(
      (letter) => letter.teamId === row.team_id && letter.rank === row.rank,
    );
    const by = row.set_by.replace(WAITING, "");
    sql.exec(
      "UPDATE team_rank_overrides SET set_by = ? WHERE team_id = ? AND person_id = ?",
      takes ? actorId : `${WAITING}${by}`,
      row.team_id,
      personId,
    );
    if (takes)
      sql.exec(
        "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (?, ?, 'rank', NULL, ?, ?, ?)",
        row.team_id,
        personId,
        row.rank,
        actorId,
        Date.now(),
      );
  }
}

/**
 * Links an account to a player who is another person (design 6.5): the account's person is merged into
 * `personId` and kept as a tombstone, and the account is repointed, in the caller's transaction.
 * Sharpening data is keyed by the Discord id and never moves.
 */
export function linkAccount(
  sql: Sql,
  discordId: string,
  personId: string,
  choices: MergeChoices,
  actorId: string,
  now: number,
  /** The waiting letters the link step named; only these take effect. */
  letters: readonly NamedLetter[] = [],
) {
  const from = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      discordId,
    )
    .toArray()[0]?.person_id;
  if (!from) throw new InputError("Account not found.");
  if (activeMerge(sql, discordId))
    throw new InputError("That account is already merged.");
  if (from === personId)
    throw new InputError("That account is linked to this player.");
  const to = sql
    .exec<{ merged_into: string | null; account: string | null }>(
      "SELECT people.merged_into, profiles.discord_id AS account FROM people LEFT JOIN profiles ON profiles.person_id = people.id WHERE people.id = ?",
      personId,
    )
    .toArray()[0];
  if (!to || to.merged_into) throw new InputError("Player not found.");
  if (to.account) throw new InputError("That player has an account.");
  if (exists(sql, "hone_numbers")) checkReviewJerseys(sql, from, personId);
  checkLeftOut(sql, from, personId);
  settleLetters(sql, personId, letters, actorId);
  return mergePeople(sql, from, personId, discordId, choices, actorId, now);
}

/**
 * The one mover: `from`'s rows go to `to` and `from` stays as the tombstone. An account's link passes its Discord id
 * (Unlink undoes it); a join of two records passes none and cannot be undone.
 */
function mergePeople(
  sql: Sql,
  from: string,
  personId: string,
  discordId: string,
  choices: MergeChoices,
  actorId: string,
  now: number,
) {
  const account = fieldsOf(sql, from);
  const player = fieldsOf(sql, personId);
  if (!account || !player) throw new InputError("Player not found.");
  const moved: Moved[] = [];
  const dropped: Dropped[] = [];
  const subTeams = exists(sql, "team_subs")
    ? sql
        .exec<{ team_id: string }>(
          "SELECT team_id FROM team_subs WHERE person_id = ?",
          from,
        )
        .toArray()
        .map((row) => row.team_id)
    : [];
  const fromWins = exists(sql, "player_kinds")
    ? settleKind(sql, from, personId, dropped)
    : null;
  if (exists(sql, "person_phone_meta") && exists(sql, "person_phones"))
    settlePhones(sql, from, personId, dropped);
  const scrimmageTeams = exists(sql, "hone_skates")
    ? withdrawSkates(sql, from, personId, discordId)
    : [];
  if (exists(sql, "player_prefs")) keepMessagesOff(sql, from, personId, moved);
  for (const s of ROWS)
    if (!s.external && exists(sql, s.table))
      moveRows(sql, s, from, personId, moved, dropped, fromWins);
  dropSelfHandovers(sql);
  moveSeats(sql, from, personId);
  if (exists(sql, "game_duties")) rewriteDutyPasses(sql, from, personId, moved);
  moveGameday(sql, from, personId, moved, dropped);
  rewriteAlerts(sql, from, personId);
  rewriteHeldClips(sql, from, personId, moved);
  if (exists(sql, "hone_numbers"))
    sql.exec(replaceReleased("=?1", "?2"), from, personId);
  bumpSubLists(sql, subTeams, now);
  if (exists(sql, "rosters")) rewritePublished(sql, from, personId, moved);
  const team =
    resolveField(choices.team, teamText(account), teamText(player)) ===
      teamText(account) && teamText(account)
      ? account
      : player;
  sql.exec(
    "UPDATE people SET name = ?, number = ?, team_id = ?, team_override = ? WHERE id = ?",
    resolveField(choices.name, account.name, player.name),
    resolveField(choices.number, account.number, player.number),
    team.team_id,
    team.team_override,
    personId,
  );
  sql.exec(
    "UPDATE people SET merged_into = ?, merged_at = ? WHERE id = ?",
    personId,
    now,
    from,
  );
  if (discordId) repointProfile(sql, discordId, personId);
  onMerged(sql, from, personId, now);
  for (const row of recountMoved(sql, from, personId, now))
    dropped.push({ table: "discipline_events", row });
  for (const teamId of scrimmageTeams) refreshHone(sql, now, teamId);
  const id = crypto.randomUUID();
  const prior: Fields = {
    name: player.name,
    number: player.number,
    team_id: player.team_id,
    team_override: player.team_override,
  };
  sql.exec(
    "INSERT INTO player_merges (id, from_person, to_person, discord_id, actor_id, at, fields, moved, dropped) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    from,
    personId,
    discordId,
    actorId,
    now,
    JSON.stringify(prior),
    JSON.stringify(moved),
    // A join cannot be undone, so no phone number is kept in its snapshot. No snapshot keeps a comment.
    JSON.stringify(
      (discordId
        ? dropped
        : dropped.filter(
            (item) =>
              item.table !== "person_phones" &&
              item.table !== "person_phone_meta",
          )
      ).map((item) =>
        item.table === "hone_ratings"
          ? { ...item, row: { ...item.row, comment: null } }
          : item,
      ),
    ),
  );
  audit(
    sql,
    personId,
    null,
    JSON.stringify({ merge: id, from, discordId }),
    actorId,
  );
  return { mergeId: id, moved: moved.length, dropped: dropped.length };
}

/**
 * Undoes the account's merge (Unlink): the tombstone is restored and the account repointed to it, the
 * rows that moved go back, the colliding rows return, and the player's fields are restored. Rows the
 * player had before the merge stay with it.
 */
export function unlinkAccount(
  sql: Sql,
  discordId: string,
  actorId: string,
  now: number,
) {
  const merge = activeMerge(sql, discordId);
  if (!merge) throw new InputError("That account is not joined.");
  const from = merge.from_person;
  const to = merge.to_person;
  const scrimmageTeams = exists(sql, "hone_skates")
    ? withdrawSkates(sql, from, to, discordId)
    : [];
  const lost: Record<string, number> = {};
  const miss = (table: string, count = 1) => {
    const kind = KIND_OF[table];
    if (kind && count) lost[kind] = (lost[kind] ?? 0) + count;
  };
  sql.exec(
    "UPDATE people SET merged_into = NULL, merged_at = NULL WHERE id = ?",
    from,
  );
  // What the account did as the player after the merge goes back with the account, so nobody is
  // asked or sent a second nudge or game-day DM.
  for (const [table, query] of [
    [
      "availability",
      "UPDATE OR IGNORE availability SET person_id = ? WHERE person_id = ? AND set_by = ? AND first_set_at >= ?",
    ],
    [
      "availability_log",
      "UPDATE OR IGNORE availability_log SET person_id = ? WHERE person_id = ? AND set_by = ? AND at >= ?",
    ],
  ] as const)
    if (exists(sql, table)) sql.exec(query, from, to, discordId, merge.at);
  if (exists(sql, "nudges"))
    sql.exec(
      "UPDATE OR IGNORE nudges SET person_id = ? WHERE person_id = ? AND at >= ?",
      from,
      to,
      merge.at,
    );
  // Last move first, so a column keyed by a person that moved is restored before it.
  for (const item of (JSON.parse(merge.moved) as Moved[]).reverse()) {
    if (!exists(sql, item.table)) continue;
    if (item.table === "rosters") {
      miss(item.table, restorePublished(sql, item, to));
      continue;
    }
    if (item.before !== undefined) {
      const key = match(Object.keys(item.key), item.key);
      if (
        !sql.exec(
          `UPDATE ${item.table} SET ${item.column} = ? WHERE ${item.column} = ?${key.sql}`,
          item.before,
          item.after as string,
          ...key.values,
        ).rowsWritten
      )
        miss(item.table);
      continue;
    }
    const s = spec(item.table, item.column);
    const where = s.where ? ` AND ${s.where}` : "";
    // A later import belongs to the reviewed roster row. Older moves
    // without a receipt cannot prove that this is the original assignment.
    if (
      s.table === "game_film" &&
      (!item.film ||
        filmReceipt(sql, item.key.game_id as string, to) !== item.film)
    ) {
      miss(s.table);
      continue;
    }
    // A pre-color move can only reclaim the original uncolored assignment.
    const priorKey =
      s.table === "hone_numbers" ? { color: 0, ...item.key } : item.key;
    const key = match(Object.keys(priorKey), priorKey);
    if (
      !sql.exec(
        `UPDATE OR IGNORE ${s.table} SET ${s.column} = ? WHERE ${s.column} = ?${where}${key.sql}`,
        personValue(s, from),
        personValue(s, to),
        ...key.values,
      ).rowsWritten
    )
      miss(item.table);
  }
  const set: Row[] = [];
  for (const item of JSON.parse(merge.dropped) as Dropped[]) {
    if (item.table === "discipline_events") {
      set.push(item.row);
      continue;
    }
    if (!exists(sql, item.table)) continue;
    // New links refuse a duplicate report. Never resurrect an old collision
    // over a later correction or a withdrawn import.
    if (item.table === "game_film") {
      miss(item.table);
      continue;
    }
    const s = spec(item.table);
    if (item.vacated) {
      const key = match(s.key, item.row);
      if (
        !sql.exec(
          `UPDATE OR IGNORE ${s.table} SET ${s.column} = ? WHERE ${s.column} IS NULL${key.sql}`,
          personValue(s, from),
          ...key.values,
        ).rowsWritten
      )
        miss(item.table);
      continue;
    }
    const columns = Object.keys(item.row);
    if (
      !referencesHold(sql, s.table, item.row) ||
      !sql.exec(
        `INSERT OR IGNORE INTO ${s.table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        ...columns.map((c) => item.row[c] as SqlStorageValue),
      ).rowsWritten
    )
      miss(item.table);
  }
  if (exists(sql, "person_phone_meta") && exists(sql, "person_phones")) {
    // A refusal made while merged belongs to the account too, and no number comes back past it.
    const refusedAt = sql
      .exec<{ refused_at: number }>(
        "SELECT refused_at FROM person_phone_meta WHERE person_id = ? AND refused_at >= ?",
        to,
        merge.at,
      )
      .toArray()[0]?.refused_at;
    if (refusedAt !== undefined) {
      sql.exec(
        `INSERT INTO person_phone_meta (person_id, refused_at) VALUES (?, ?)
         ON CONFLICT(person_id) DO UPDATE SET set_role = NULL, refused_at = excluded.refused_at`,
        from,
        refusedAt,
      );
      sql.exec("DELETE FROM person_phones WHERE person_id = ?", from);
    }
  }
  bumpSubLists(
    sql,
    [
      ...(JSON.parse(merge.moved) as Moved[])
        .filter((item) => item.table === "team_subs" && !item.column)
        .map((item) => String(item.key.team_id)),
      ...(JSON.parse(merge.dropped) as Dropped[])
        .filter((item) => item.table === "team_subs")
        .map((item) => String(item.row.team_id)),
    ],
    now,
  );
  const prior = JSON.parse(merge.fields) as Fields;
  sql.exec(
    "UPDATE people SET name = ?, number = ?, team_id = ?, team_override = ? WHERE id = ?",
    prior.name,
    prior.number,
    prior.team_id &&
      sql.exec("SELECT 1 FROM teams WHERE id = ?", prior.team_id).toArray()
        .length
      ? prior.team_id
      : null,
    prior.team_override,
    to,
  );
  repointProfile(sql, discordId, from);
  if (exists(sql, "hone_numbers")) {
    recheckFilm(sql, from, to);
    // The player they were linked to never had those sweaters.
    sql.exec(replaceReleased("=?1"), to);
  }
  onUnmerged(sql, to, from, now);
  recountMoved(sql, from, to, now, set);
  for (const teamId of scrimmageTeams) refreshHone(sql, now, teamId);
  sql.exec(
    "UPDATE player_merges SET undone_at = ? WHERE id = ?",
    now,
    merge.id,
  );
  audit(
    sql,
    to,
    JSON.stringify({ merge: merge.id, from, discordId, notRestored: lost }),
    null,
    actorId,
  );
  const message = notRestoredMessage(lost);
  return { personId: from, notRestored: lost, ...(message ? { message } : {}) };
}

/** The account merged into each player, for the Players page. */
export function activeMerges(sql: Sql) {
  return new Map(
    sql
      .exec<{ to_person: string; discord_id: string; at: number }>(
        "SELECT to_person, discord_id, at FROM player_merges WHERE undone_at IS NULL AND discord_id <> ''",
      )
      .toArray()
      .map((row) => [row.to_person, { discordId: row.discord_id, at: row.at }]),
  );
}

const MERGE_ACTIONS = [
  "player-merge",
  "player-account-unlink",
  "player-join",
] as const;
export const isMergeAction = (action: string) =>
  (MERGE_ACTIONS as readonly string[]).includes(action);

function choicesOf(raw: unknown): MergeChoices {
  const value =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const out = { ...DEFAULT_CHOICES };
  for (const field of MERGE_FIELDS) {
    const choice = value[field];
    if (choice === undefined) continue;
    if (choice !== "account" && choice !== "player")
      throw new InputError("Choose a value for each field.");
    out[field] = choice;
  }
  return out;
}

/** Merge profiles, Unlink and Join records on the Players page; managers only. */
export function applyMergeAction(
  { sql, who, now }: { sql: Sql; who: Who; now: number },
  payload: Record<string, unknown>,
): Record<string, unknown> {
  if (!who.access.manager) throw new InputError("Only a manager can do this.");
  if (payload.action === "player-join") {
    const keepId = String(payload.keepId ?? "");
    const dropId = String(payload.dropId ?? "");
    if (payload.expectedJoin !== undefined)
      checkJoinReview(sql, keepId, dropId, payload.expectedJoin);
    return joinPlayers(sql, keepId, dropId, who.actorId, now);
  }
  const discordId = String(payload.discordId ?? "");
  if (!/^\d{17,20}$/.test(discordId))
    throw new InputError("Choose an account.");
  if (payload.action === "player-merge")
    return linkAccount(
      sql,
      discordId,
      String(payload.personId ?? ""),
      choicesOf(payload.fields),
      who.actorId,
      now,
      namedLetters(payload.letters),
    );
  return unlinkAccount(sql, discordId, who.actorId, now);
}

const namedLetters = (value: unknown): NamedLetter[] =>
  Array.isArray(value)
    ? value.map((item) => ({
        teamId: String(item?.teamId ?? ""),
        rank: String(item?.rank ?? ""),
      }))
    : [];

/**
 * The mark of a player left out of film follows the record that stays, so film of the other record would name them
 * again. It is not cleared here: a mistaken join would delete it for good, and `forgetFilm` takes the saved merges of
 * that record too, so an earlier Unlink would be gone as well.
 */
function checkLeftOut(sql: Sql, a: string, b: string) {
  if (!exists(sql, "lineup_excluded")) return;
  const [out, both] = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM lineup_excluded WHERE person_id IN (?, ?)",
      a,
      b,
    )
    .toArray();
  if (out && !both && inFilm(sql, out.person_id === a ? b : a))
    throw new InputError(JOIN_LEFT_OUT);
}

/** Both records of a join, checked: the refusals a manager can read. */
function checkJoin(sql: Sql, keepId: string, dropId: string) {
  if (!keepId || !dropId || keepId === dropId)
    throw new InputError(JOIN_CHOOSE);
  const record = (id: string) =>
    sql
      .exec<{ merged_into: string | null; account: string | null }>(
        "SELECT people.merged_into, profiles.discord_id AS account FROM people LEFT JOIN profiles ON profiles.person_id = people.id WHERE people.id = ?",
        id,
      )
      .toArray()[0];
  const keep = record(keepId);
  const drop = record(dropId);
  if (!keep || !drop) throw new InputError("Player not found.");
  if (keep.merged_into || drop.merged_into) throw new InputError(JOIN_GONE);
  if (keep.account && drop.account) throw new InputError(JOIN_TWO_ACCOUNTS);
  // An account moved by a join could not be taken back, so the record with the account is the one to keep.
  if (drop.account) throw new InputError(JOIN_KEEP_ACCOUNT);
  if (exists(sql, "hone_numbers")) checkReviewJerseys(sql, dropId, keepId);
  checkLeftOut(sql, dropId, keepId);
}

const count = (sql: Sql, table: string, column: string, id: string) =>
  exists(sql, table)
    ? Number(
        sql
          .exec<{ n: number }>(
            `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`,
            id,
          )
          .one().n,
      )
    : 0;

/** Rows of `table` the dropped record has for a key the kept record has too, and the ones it has alone. */
function overlap(
  sql: Sql,
  table: string,
  column: string,
  key: string,
  keepId: string,
  dropId: string,
) {
  if (!exists(sql, table)) return { alone: 0, both: 0 };
  const both = Number(
    sql
      .exec<{ n: number }>(
        `SELECT COUNT(*) AS n FROM ${table} a WHERE a.${column} = ? AND EXISTS (SELECT 1 FROM ${table} b WHERE b.${column} = ? AND b.${key} = a.${key})`,
        dropId,
        keepId,
      )
      .one().n,
  );
  return { alone: count(sql, table, column, dropId) - both, both };
}

/** What a join moves, and what it replaces, in numbers, for the confirm; refuses what the join itself refuses. */
export function joinPreview(sql: Sql, keepId: string, dropId: string) {
  checkJoin(sql, keepId, dropId);
  const ids = (id: string) =>
    exists(sql, "team_players")
      ? sql
          .exec<{ k: string }>(
            "SELECT team_id AS k FROM team_players WHERE person_id = ?",
            id,
          )
          .toArray()
          .map((row) => row.k)
      : [];
  const kept = new Set(ids(keepId));
  const answers = overlap(
    sql,
    "availability",
    "person_id",
    "game_id",
    keepId,
    dropId,
  );
  const events = overlap(
    sql,
    "event_answers",
    "person_id",
    "event_id",
    keepId,
    dropId,
  );
  const attendance = overlap(
    sql,
    "attendance",
    "person_id",
    "game_id",
    keepId,
    dropId,
  );
  const refused = exists(sql, "person_phone_meta")
    ? sql
        .exec(
          "SELECT 1 FROM person_phone_meta WHERE person_id IN (?, ?) AND refused_at IS NOT NULL",
          keepId,
          dropId,
        )
        .toArray().length > 0
    : false;
  return {
    teams: ids(dropId).filter((id) => !kept.has(id)).length,
    answers: answers.alone + events.alone,
    replaced: answers.both + events.both + attendance.both,
    stats: attendance.alone,
    penalties: count(sql, "penalties", "person_id", dropId),
    suspensions: count(sql, "suspensions", "person_id", dropId),
    // Said as facts, never printed: a held number moves unless someone refused it.
    phone: !refused && count(sql, "person_phones", "person_id", dropId) > 0,
    leagueLink: count(sql, "player_league_links", "person_id", dropId) > 0,
    lineupSpots: overlap(
      sql,
      "roster_slots",
      "person_id",
      "game_id",
      keepId,
      dropId,
    ).alone,
  };
}

/** Every record a manager may join: tell-apart facts only (name, number, whether it has an account, games answered). */
export function joinCandidates(sql: Sql, pair?: [string, string]) {
  const found = sql
    .exec<{
      id: string;
      number: string;
      account: number;
      games: number;
    }>(
      `SELECT p.id, p.number,
         EXISTS (SELECT 1 FROM profiles f WHERE f.person_id = p.id) AS account,
         ${exists(sql, "availability") ? "(SELECT COUNT(*) FROM availability a WHERE a.person_id = p.id)" : "0"} AS games
       FROM people p WHERE p.merged_into IS NULL ${pair ? "AND p.id IN (?,?)" : ""} ORDER BY p.id`,
      ...(pair ?? []),
    )
    .toArray()
    .map((row) => ({
      personId: row.id,
      number: row.number,
      account: !!row.account,
      games: Number(row.games),
    }));
  const worn = numbersOf(
    sql,
    found.map((row) => row.personId),
    undefined,
    { teamOn: exists(sql, "teams") },
  );
  const called = namesOf(
    sql,
    found.map((row) => row.personId),
    { teamOn: exists(sql, "teams") },
  );
  return found
    .map((row) => ({
      ...row,
      name: called.get(row.personId) ?? "Player",
      number: worn.get(row.personId) ?? row.number,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Recheck both identities and every consequence shown in an irreversible join.
 * Only the presence of a phone number enters the preview. */
function checkJoinReview(
  sql: Sql,
  keepId: string,
  dropId: string,
  expected: unknown,
) {
  const moved = joinPreview(sql, keepId, dropId);
  const pair = joinCandidates(sql, [keepId, dropId]);
  const same = (a: object | undefined, b: unknown) =>
    !!a &&
    !!b &&
    typeof b === "object" &&
    Object.entries(a).every(
      ([key, value]) => (b as Record<string, unknown>)[key] === value,
    );
  const review = expected as {
    keep?: unknown;
    drop?: unknown;
    moved?: unknown;
  } | null;
  if (
    !same(moved, review?.moved) ||
    !same(
      pair.find((row) => row.personId === keepId),
      review?.keep,
    ) ||
    !same(
      pair.find((row) => row.personId === dropId),
      review?.drop,
    )
  )
    throw new InputError(
      "These records changed. Review them again.",
      "expectedJoin",
    );
}

/**
 * Joins a second record of the same person into the one to keep, with the same mover as an account link. It cannot be
 * undone, so the record being dropped has no Discord account (the manager keeps the one that has it) and no phone number
 * is kept in its snapshot. A refusal to hold a number survives on the kept record, and a forgotten person stays forgotten
 * (`onMerged`). Nobody's rank changes: the dropped record's rank overrides are removed and recorded. Where both records hold
 * a result of completed work, it wins: a served suspension game stays served and an accepted sub stays accepted.
 */
export function joinPlayers(
  sql: Sql,
  keepId: string,
  dropId: string,
  actorId: string,
  now: number,
) {
  checkJoin(sql, keepId, dropId);
  if (exists(sql, "suspension_games"))
    for (const row of sql
      .exec<Row>(
        "SELECT * FROM suspension_games WHERE person_id = ? AND state = 'served'",
        dropId,
      )
      .toArray())
      sql.exec(
        "UPDATE suspension_games SET state = 'served', source = ?, marked_by = ?, marked_at = ?, version = version + 1 WHERE person_id = ? AND game_id = ? AND state <> 'served'",
        row.source as string,
        row.marked_by as string,
        row.marked_at as number,
        keepId,
        row.game_id as string,
      );
  if (exists(sql, "sub_ask_people"))
    for (const row of sql
      .exec<Row>(
        "SELECT * FROM sub_ask_people WHERE person_id = ? AND state = 'accepted'",
        dropId,
      )
      .toArray())
      sql.exec(
        "UPDATE sub_ask_people SET state = 'accepted', answered_at = ?, answered_by = ? WHERE person_id = ? AND ask_id = ? AND state IN ('waiting', 'asked')",
        row.answered_at as number | null,
        row.answered_by as string | null,
        keepId,
        row.ask_id as string,
      );
  // An "I'm in" still waits to be read, whichever record it came from.
  if (exists(sql, "sub_ask_people"))
    for (const row of sql
      .exec<Row>(
        "SELECT ask_id, tapped_at FROM sub_ask_people WHERE person_id = ? AND tapped_at IS NOT NULL",
        dropId,
      )
      .toArray())
      sql.exec(
        "UPDATE sub_ask_people SET tapped_at = ? WHERE person_id = ? AND ask_id = ? AND IFNULL(tapped_at, 0) < ?",
        row.tapped_at as number,
        keepId,
        row.ask_id as string,
        row.tapped_at as number,
      );
  const ranks = exists(sql, "team_rank_overrides")
    ? sql
        .exec<Row>(
          "SELECT team_id, rank FROM team_rank_overrides WHERE person_id = ?",
          dropId,
        )
        .toArray()
    : [];
  if (ranks.length)
    sql.exec("DELETE FROM team_rank_overrides WHERE person_id = ?", dropId);
  const result = mergePeople(
    sql,
    dropId,
    keepId,
    "",
    { name: "player", number: "player", team: "player" },
    actorId,
    now,
  );
  if (ranks.length)
    audit(
      sql,
      keepId,
      JSON.stringify({ rankOverridesRemoved: ranks }),
      JSON.stringify({ merge: result.mergeId }),
      actorId,
    );
  return { personId: keepId, ...result };
}
