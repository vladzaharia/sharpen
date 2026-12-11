import { Temporal } from "@js-temporal/polyfill";
import type { GameRow } from "../games";
import {
  openRow,
  type Run,
  review,
  settleDueReviews,
  takeRinkField,
} from "../league/sync";
import { ANSWER_SECONDS, AT, BY, type Field, seen } from "./provenance";

/**
 * What a team's rink schedule sets in its games: time, rink and locker room (league cadence design 4.2 and 4.3). It runs
 * in the Workshop's transaction right after the matches are stored, and on its own from the stored rows, so a repeat
 * changes nothing. The latest change wins between the league and the rink; a person's value is never replaced
 * without an answer: the difference is raised as an `edited` review that names its source.
 */
type Sql = Pick<SqlStorage, "exec">;

type EventRow = {
  team_id: string;
  game_id: string;
  starts_at: number;
  rink: string;
  sheet: string;
  locker_room: string | null;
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

/**
 * Applies the matched events of every linked team to their games. A game that started, ended or was called off keeps
 * what it has.
 */
export function applyRinkGames(sql: Sql, now: number): RinkApplied {
  const out: RinkApplied = { applied: 0, held: 0, answered: 0 };
  const events = sql
    .exec<EventRow>(
      `SELECT e.team_id, e.game_id, e.starts_at, e.rink, e.sheet, e.locker_room, e.changed_at, e.fetched_at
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
    if (event.locker_room) wanted.push(["locker_room", event.locker_room]);
    for (const [field, value] of wanted) {
      const result = one(run, game, event, field, value);
      if (result === "applied") out.applied++;
      if (result === "held") out.held++;
    }
  }
  out.answered = settleDueReviews(sql, now);
  return out;
}

function one(
  run: Run,
  game: GameRow,
  event: EventRow,
  field: Field,
  value: string | number,
): "applied" | "held" | "same" | "kept" {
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
  const subject = `game:${game.id}`;
  if (shown === value) {
    // Agreeing closes a question that was open.
    if (openRow(sql, "edited", subject, field))
      review(
        run,
        { kind: "edited", subject, field },
        String(value),
        String(shown),
      );
    return "same";
  }
  const by = game[BY[field]];
  const empty = shown === "";
  // A person's value is theirs unless the field is empty (a cleared one is filled only by a new change).
  if (by === "person" && !(empty && saw.changed)) {
    if (empty) return "same";
    const text = (at: number | string) =>
      field === "time" ? wall(Number(at), game.time_zone) : String(at);
    const clash =
      field === "time" && text(value) === text(shown)
        ? (at: number | string) => wall(Number(at), game.time_zone, true)
        : text;
    const result = review(
      run,
      {
        kind: "edited",
        subject,
        field,
        gameId: game.id,
        teamId: game.team_id,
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
    return result === "held" ? "held" : "kept";
  }
  // The latest change wins: the league's value stands unless the rink's changed after it.
  if (by === "league" && !saw.changed) return "same";
  takeRinkField(sql, game, field, value, now, "Sharpen");
  return "applied";
}

/**
 * Whether the rink schedule covers a game, so the league's pre-game check can be left out: a game matched to a live rink
 * event whose feed was read less than three hours before `now`.
 */
export function rinkCovers(sql: Sql, gameId: string, now: number): boolean {
  return (
    sql
      .exec(
        "SELECT 1 FROM game_rink_events WHERE game_id = ? AND gone_at IS NULL AND fetched_at > ? LIMIT 1",
        gameId,
        now - ANSWER_SECONDS,
      )
      .toArray().length > 0
  );
}
