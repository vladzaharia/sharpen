import { Temporal } from "@js-temporal/polyfill";
import { type GameRow, rerender } from "../games";
import { normalizeName } from "../league/matching";
import {
  closeRow,
  closeStaleRoomReview,
  openRow,
  type Run,
  review,
  settleDueReviews,
  takeRinkFields,
} from "../league/sync";
import { postedRoom } from "./assignment";
import { AT, BY, type Field, questionSubject, seen } from "./provenance";
import { refreshRoom } from "./room";

/**
 * What a team's rink schedule sets in its games: time, rink and locker room (league cadence design 4.2 and 4.3). It runs
 * in the Workshop's transaction right after the matches are stored, and on its own from the stored rows, so a repeat
 * changes nothing. The latest change wins between the league and the rink; a person's value is never replaced
 * without an answer: the difference is raised as an `edited` review that names its source.
 */
type Sql = Pick<SqlStorage, "exec">;

/** The live match can change without changing the staff-editable game fields. */
export function officialRoomChanged(
  sql: Sql,
  gameId: string,
  now = Math.floor(Date.now() / 1000),
) {
  closeStaleRoomReview(sql, gameId, now);
  sql.exec(
    `INSERT INTO game_room_reports (game_id) SELECT id FROM games WHERE id=?
     ON CONFLICT(game_id) DO UPDATE SET version=version+1, label=NULL, reported_by=NULL, reported_at=NULL`,
    gameId,
  );
  rerender(sql, gameId);
  refreshRoom(sql, gameId);
}

type EventRow = {
  team_id: string;
  game_id: string;
  starts_at: number;
  rink: string;
  sheet: string;
  locker_room: string | null;
  opponent: string | null;
  changed_at: number;
  fetched_at: number;
};

/** The rink name the way the league writes it: "<rink>, <sheet>". */
const rinkText = (event: Pick<EventRow, "rink" | "sheet">) =>
  event.sheet ? `${event.rink}, ${event.sheet}` : event.rink;

/** A game's date and time as the dashboard shows a held time, in the game's own zone. */
function wall(at: number, zone: string, offset = false) {
  const local = Temporal.Instant.fromEpochMilliseconds(
    at * 1000,
  ).toZonedDateTimeISO(zone);
  return `${local.toPlainDate().toString()} ${local.toPlainTime().toString({ smallestUnit: "minute" })}${offset ? local.offset : ""}`;
}

export type RinkApplied = { applied: number; held: number; answered: number };

/** A rink time may move a time the league published without asking only this far, and only for the same opponent. */
const SURE_SECONDS = 90 * 60;

/**
 * Applies the matched events of every linked team to their games. A game that started, ended or was called off keeps
 * what it has.
 */
export function applyRinkGames(sql: Sql, now: number): RinkApplied {
  const out: RinkApplied = { applied: 0, held: 0, answered: 0 };
  const events = sql
    .exec<EventRow>(
      `SELECT e.team_id, e.game_id, e.starts_at, e.rink, e.sheet, e.locker_room, e.opponent, e.changed_at, e.fetched_at
       FROM game_rink_events e JOIN games g ON g.id = e.game_id AND g.team_id = e.team_id
       WHERE e.game_id IS NOT NULL AND e.gone_at IS NULL AND g.archived_at IS NULL
         AND g.status IN ('scheduled','postponed') AND g.starts_at > ?
       ORDER BY e.team_id, e.game_id`,
      now,
    )
    .toArray();
  const run: Run = {
    sql,
    provider: "rink",
    league: "",
    now,
    zone: "",
    result: {
      applied: true,
      inserted: [],
      changed: [],
      adopted: [],
      held: [],
      warnings: [],
    },
  };
  for (const event of events) {
    const game = sql
      .exec<GameRow>("SELECT * FROM games WHERE id = ?", event.game_id)
      .toArray()[0];
    if (!game) continue;
    const wanted: [Field, string | number][] = [];
    if (event.starts_at > now) wanted.push(["time", event.starts_at]);
    if (event.rink) wanted.push(["rink", rinkText(event)]);
    const take: Partial<Record<Field, string | number>> = {};
    for (const [field, value] of wanted) {
      const result = one(run, game, event, field, value);
      if (result === "take") take[field] = value;
      if (result === "held") out.held++;
    }
    // A review may leave the game at a different venue from this event.
    const room = postedRoom(
      String(take.rink ?? game.rink),
      event.rink,
      event.sheet,
      event.locker_room,
    );
    if (room) {
      const result = one(run, game, event, "locker_room", room);
      if (result === "take") take.locker_room = room;
      if (result === "held") out.held++;
    }
    // One event is one change: one write, one told-about move.
    if (Object.keys(take).length) {
      takeRinkFields(sql, game, take, now, "Sharpen");
      out.applied += Object.keys(take).length;
    }
  }
  out.answered = settleDueReviews(sql, now);
  return out;
}

/** The rink's time is a move the match is sure of: same opponent as the game and not far from it. */
const sure = (game: GameRow, event: EventRow) =>
  !!event.opponent &&
  normalizeName(event.opponent) === normalizeName(game.opponent) &&
  Math.abs(event.starts_at - game.starts_at) <= SURE_SECONDS;

function one(
  run: Run,
  game: GameRow,
  event: EventRow,
  field: Field,
  value: string | number,
): "take" | "held" | "same" | "kept" {
  const { sql, now } = run;
  const saw = seen(
    sql,
    game.id,
    field,
    "rink",
    String(value),
    now,
    event.changed_at,
  );
  const shown: string | number =
    field === "time"
      ? game.starts_at
      : field === "rink"
        ? game.rink
        : game.locker_room;
  const subject = questionSubject(game.id, "rink");
  const open = openRow(sql, "edited", subject, field);
  const by = game[BY[field]];
  const held = () => {
    const text = (at: number | string) =>
      field === "time" ? wall(Number(at), game.time_zone) : String(at);
    const clash =
      field === "time" && text(value) === text(shown)
        ? (at: number | string) => wall(Number(at), game.time_zone, true)
        : text;
    return review(
      run,
      {
        kind: "edited",
        subject,
        field,
        gameId: game.id,
        teamId: game.team_id,
        key: String(value),
        extra: {
          source: "rink",
          value,
          seenAt: saw.seenAt,
          changedAt: saw.changedAt,
          mineBy: by,
          mineAt: game[AT[field]],
        },
      },
      clash(value),
      clash(shown),
    );
  };
  if (shown === value) {
    // Agreeing closes the rink's own question that was open, and no one else's.
    if (open) held();
    return "same";
  }
  const empty = shown === "";
  // A person's value is theirs unless the field is empty (a cleared one is filled only by a new change).
  if (by === "person") {
    if (empty) return saw.changed ? "take" : "same";
    // A game made by hand has no other source: the rink's first rink name is taken, not asked about.
    if (saw.first && game.source === "manual" && field === "rink")
      return "take";
    return held() === "held" ? "held" : "kept";
  }
  // The later of the two sources' stored times decides, a tie goes to the league.
  const leagueAt = sql
    .exec<{ seen_at: number }>(
      "SELECT seen_at FROM game_field_values WHERE game_id = ? AND field = ? AND source = 'league'",
      game.id,
      field,
    )
    .toArray()[0]?.seen_at;
  if (leagueAt !== undefined && saw.seenAt <= leagueAt) {
    if (open) closeRow(run, open, "rink");
    return "same";
  }
  // A time the league published moves only when the match is sure; otherwise the Captains are asked.
  if (field === "time" && by === "league" && !sure(game, event))
    return held() === "held" ? "held" : "kept";
  if (open) closeRow(run, open, "rink");
  return "take";
}
