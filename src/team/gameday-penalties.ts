import { KEEP_OURS, USE_LEAGUE } from "../copy";
import { PENALTY_CLASSES } from "./evaluate";
import {
  GamedayRefusal,
  gamePeople,
  type OpResult,
  personNameOf,
  revisionOf,
} from "./gameday";
import {
  captainWho,
  type GameCaller,
  ownGame,
  refusing,
} from "./gameday-games";
import { isFinalStatus } from "./games";
import { decideReview } from "./league/sync";
import {
  evaluatePeople,
  evaluatePerson,
  gamePeople as penaltyPeople,
  rowsOf,
} from "./penalties";

/**
 * The Game Day actions of a game's penalties: add and remove a Captain or Alternate row, and decide the held difference
 * between the league's penalties and the ones a person gave. Decisions go through the same `decideReview` as the
 * dashboard's, with the caller's rank and manager flag; every change evaluates the people it touches again.
 */
export const PENALTY_ACTIONS = [
  "penalty-add",
  "penalty-remove",
  "penalty-class",
  "penalty-decide",
] as const;
export type PenaltyAction = (typeof PENALTY_ACTIONS)[number];
export const isPenaltyAction = (action: unknown): action is PenaltyAction =>
  PENALTY_ACTIONS.includes(action as PenaltyAction);

const PERIODS = ["1", "2", "3", "OT"];
/** The classes a person can give: `unknown` is what a row is before one is picked. */
const CLASSES = PENALTY_CLASSES.filter((value) => value !== "unknown");
const INFRACTION_MAX = 40;

const done = (
  caller: GameCaller,
  gameId: string,
  current: object,
): OpResult => ({
  saved: true,
  changed: true,
  current,
  revision: revisionOf(caller.core.storage.sql, gameId),
});

function add(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  if (!isFinalStatus(game.status))
    throw new GamedayRefusal(
      "Penalties are added once the game is final.",
      "bad-input",
    );
  const personId = payload.personId;
  if (typeof personId !== "string" || !gamePeople(sql, game).includes(personId))
    throw new GamedayRefusal(
      "That player is not on this team.",
      "not-on-roster",
    );
  const bad = (message: string, field: string) =>
    new GamedayRefusal(message, "bad-input", field);
  const infraction =
    typeof payload.infraction === "string" ? payload.infraction.trim() : "";
  if (infraction.length > INFRACTION_MAX)
    throw bad(`Use up to ${INFRACTION_MAX} characters.`, "infraction");
  const klass = CLASSES.find((value) => value === payload.class);
  if (!klass) throw bad("Choose a class.", "class");
  // A penalty shot counts no minutes; every other class counts 1 to 99.
  const least = klass === "shot" ? 0 : 1;
  const minutes = payload.minutes;
  if (
    !Number.isInteger(minutes) ||
    (minutes as number) < least ||
    (minutes as number) > (klass === "shot" ? 0 : 99)
  )
    throw bad(
      klass === "shot"
        ? "A penalty shot has no minutes."
        : "Use 1 to 99 minutes.",
      "minutes",
    );
  const period = payload.period ?? "";
  if (typeof period !== "string" || (period && !PERIODS.includes(period)))
    throw bad("Choose a period.", "period");
  const clock = payload.clock ?? "";
  if (typeof clock !== "string" || (clock && !/^\d{1,2}:[0-5]\d$/.test(clock)))
    throw bad("Use minutes and seconds, like 5:18.", "clock");
  // The league's penalties stand over a person's, so a row added now would count twice.
  if (
    rowsOf(sql, game.id).some(
      (row) => row.source === "league" && row.superseded_at === null,
    )
  )
    throw bad("The league's penalties are in.", "personId");
  const id = `ca:${game.id}:${crypto.randomUUID()}`;
  sql.exec(
    `INSERT INTO penalties (id, game_id, team_id, seq, player_ref, person_id, sheet_name, period, clock, infraction, seconds, class, source, entered_by, created_at)
     VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, 'ca', ?, ?)`,
    id,
    game.id,
    game.team_id,
    personId,
    personNameOf(sql, personId) ?? "",
    period,
    clock,
    infraction,
    (minutes as number) * 60,
    klass,
    caller.discordId,
    now,
  );
  evaluatePerson(sql, personId, now);
  return done(caller, game.id, { penaltyId: id });
}

function remove(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  const row = rowsOf(sql, game.id).find(
    (item) => item.id === payload.penaltyId && item.superseded_at === null,
  );
  if (!row) throw new GamedayRefusal("Penalty not found.", "bad-input");
  // The league's and an upload's rows are the record: only a row a Captain or Alternate added can go.
  if (row.source !== "ca")
    throw new GamedayRefusal(
      "Only a penalty added here can be removed.",
      "bad-input",
    );
  sql.exec("DELETE FROM penalties WHERE id = ?", row.id);
  if (row.person_id) evaluatePerson(sql, row.person_id, now);
  return done(caller, game.id, { penaltyId: row.id });
}

/** The class of a penalty that came with none a person could read; until one is picked it counts 0 (18.5). */
function pickClass(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  const row = rowsOf(sql, game.id).find(
    (item) => item.id === payload.penaltyId && item.superseded_at === null,
  );
  if (!row) throw new GamedayRefusal("Penalty not found.", "bad-input");
  const klass = CLASSES.find((value) => value === payload.class);
  if (!klass) throw new GamedayRefusal("Choose a class.", "bad-input", "class");
  if (row.class !== "unknown")
    throw new GamedayRefusal("That penalty has a class.", "bad-input");
  sql.exec("UPDATE penalties SET class = ? WHERE id = ?", klass, row.id);
  evaluatePeople(sql, penaltyPeople(sql, game.id), now);
  return done(caller, game.id, { penaltyId: row.id, class: klass });
}

function decide(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  const decision = payload.decision;
  if (decision !== "apply" && decision !== "keep")
    throw new GamedayRefusal(
      `Choose ${USE_LEAGUE} or ${KEEP_OURS}.`,
      "bad-input",
      "decision",
    );
  const held = sql
    .exec<{ id: string }>(
      "SELECT id FROM league_review WHERE id = ? AND kind = 'penalties' AND game_id = ?",
      String(payload.id ?? ""),
      game.id,
    )
    .toArray()[0];
  if (!held) throw new GamedayRefusal("Change not found.", "bad-input");
  const row = refusing(() =>
    decideReview(
      sql,
      captainWho(sql, caller, game.team_id),
      now,
      held.id,
      decision,
      undefined,
      caller.core,
    ),
  );
  return done(caller, game.id, { reviewId: row.id, decision });
}

/** Applies one penalty action inside the caller's `runMutation` transaction; rank is read here, when the op is applied. */
export function applyPenaltyOp(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  switch (payload.action) {
    case "penalty-add":
      return add(caller, now, payload);
    case "penalty-remove":
      return remove(caller, now, payload);
    case "penalty-class":
      return pickClass(caller, now, payload);
    case "penalty-decide":
      return decide(caller, now, payload);
    default:
      throw new GamedayRefusal("Unknown action.", "unknown-action");
  }
}
