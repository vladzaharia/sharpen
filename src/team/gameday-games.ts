import { KEEP_OURS, USE_LEAGUE } from "../copy";
import type { Core } from "../core/module";
import { accountNames } from "../people/facts";
import { shownAnswers } from "./availability";
import { teamMemberIds } from "./card";
import {
  captainForTeam,
  type GamedayCaller,
  GamedayRefusal,
  gamedayAccess,
  gamedayTeam,
  gamePeople,
  missingGame,
  nightGoalsView,
  type OpResult,
  opGame,
  refusing,
  resolveGame,
  revisionOf,
} from "./gameday";
import { resultView } from "./gameday-captain-view";
import {
  addGame,
  cancelGame,
  editGame,
  type GameEdit,
  type NewGame,
  restoreGame,
  type Who,
} from "./games";
import { decideReview } from "./league/sync";
import {
  goalsOf,
  type NightGoal,
  playedIn,
  replaceNightGoals,
  storedGoals,
} from "./night-goals";
import { nudgeReach, queueNudge } from "./nudges";
import { enterResult } from "./result";

/**
 * The Game Day actions that add, change, cancel and restore a game and nudge
 * its players. Each calls the function the dashboard's game forms call, with
 * the caller's rank on the team and manager flag, so a manager or administrator
 * gets what the dashboard gives them, with their own id as the actor, and the rules and refusals are the same.
 */
export const GAME_ACTIONS = [
  "game-add",
  "game-edit",
  "game-cancel",
  "game-restore",
  "game-nudge",
  "result-enter",
  "goals-set",
] as const;
export type GameAction = (typeof GAME_ACTIONS)[number];
export const isGameAction = (action: unknown): action is GameAction =>
  GAME_ACTIONS.includes(action as GameAction);

/** The caller as the game actions need it: the server's zone and the module's core. */
export type GameCaller = GamedayCaller & { zone: string; core: Core };

type Sql = Core["storage"]["sql"];

/** The fields of a form, in the order the dashboard form sends them; anything else in a payload is ignored. */
const pick = <T extends string>(payload: Record<string, unknown>, keys: T[]) =>
  Object.fromEntries(
    keys
      .filter((key) => payload[key] !== undefined)
      .map((key) => [key, payload[key]]),
  );

/** The game an op is for, refused unless the caller is Captain or Alternate of its team right now. */
export function ownGame(caller: GameCaller, gameId: unknown) {
  const { sql } = caller.core.storage;
  const game = resolveGame(sql, gameId);
  if (!game) throw missingGame(sql, caller, gameId);
  gamedayTeam(sql, caller, game.team_id);
  return game;
}

const revisionNow = (sql: Sql, gameId: string) =>
  sql
    .exec<{ revision: number }>(
      "SELECT revision FROM games WHERE id = ?",
      gameId,
    )
    .one().revision;
const statusNow = (sql: Sql, gameId: string) =>
  sql
    .exec<{ status: string }>("SELECT status FROM games WHERE id = ?", gameId)
    .one().status;

export function whoOf(caller: GameCaller): Who {
  return {
    access: { manager: caller.manager === true },
    rank: caller.rank,
    actorId: caller.discordId,
  };
}

/**
 * The caller for a discipline decision in Game Day: a manager acting on the game's team decides
 * what a Captain of that team does there (the dashboard keeps the manager's wider powers). Held
 * only for that team and only for this call; no rank is stored or shown.
 */
export function captainWho(caller: GameCaller, teamId: string): Who {
  return captainForTeam(
    caller,
    teamId,
    gamedayAccess(caller.core.storage.sql, caller, teamId),
  );
}

/**
 * Answers a league change of the caller's own game: `Use league` or `Keep ours`, for a change of one of `kinds` (any other
 * kind, another game's change and an unknown id all answer "Change not found."). The dashboard's `decideReview` applies it.
 */
export function decideOp(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
  kinds: readonly string[],
) {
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
      `SELECT id FROM league_review WHERE id = ? AND game_id = ? AND kind IN (${kinds.map(() => "?").join(",")})`,
      String(payload.id ?? ""),
      game.id,
      ...kinds,
    )
    .toArray()[0];
  if (!held) throw new GamedayRefusal("Change not found.", "bad-input");
  const row = refusing(() =>
    decideReview(
      sql,
      captainWho(caller, game.team_id),
      now,
      held.id,
      decision,
      undefined,
      caller.core,
    ),
  );
  return { row, decision, game };
}

function add(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
) {
  const sql = caller.core.storage.sql;
  const input = pick(payload, [
    "teamId",
    "kind",
    "date",
    "time",
    "pick",
    "minutes",
    "opponent",
    "opponentTeamId",
    "rink",
    "force",
  ]) as unknown as NewGame;
  gamedayTeam(sql, caller, input.teamId);
  // A game paired with another team lands on that team's schedule too: only its Captain or Alternate may.
  if (input.opponentTeamId && input.opponentTeamId !== input.teamId)
    gamedayTeam(sql, caller, String(input.opponentTeamId));
  const game = refusing(() =>
    addGame(sql, whoOf(caller), caller.zone, now, input),
  );
  return {
    saved: true,
    changed: true,
    current: { gameId: game.id, status: game.status },
    revision: revisionOf(sql, game.id),
  } satisfies OpResult;
}

function edit(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
) {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  const before = revisionNow(sql, game.id);
  const change = pick(payload, [
    "date",
    "time",
    "pick",
    "minutes",
    "opponent",
    "rink",
    "lockerRoom",
    "dressMinutes",
    "kind",
    "force",
  ]) as GameEdit;
  const row = refusing(() =>
    editGame(sql, whoOf(caller), now, game.id, change),
  );
  return {
    saved: true,
    changed: row.revision !== before,
    current: { gameId: game.id, status: row.status },
    revision: revisionOf(sql, game.id),
  } satisfies OpResult;
}

function cancel(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
) {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  const was = statusNow(sql, game.id);
  const row = refusing(() => cancelGame(sql, whoOf(caller), now, game.id));
  return {
    saved: true,
    changed: was !== row.status,
    current: { gameId: game.id, status: row.status },
    revision: revisionOf(sql, game.id),
  } satisfies OpResult;
}

function restore(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
) {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  const row = refusing(() => restoreGame(sql, whoOf(caller), now, game.id));
  return {
    saved: true,
    changed: true,
    current: { gameId: game.id, status: row.status },
    revision: revisionOf(sql, game.id),
  } satisfies OpResult;
}

type Score = { goalsFor: number; goalsAgainst: number; decidedIn: string };

const scoreOf = (value: unknown): Score | null => {
  if (!value || typeof value !== "object") return null;
  const { goalsFor, goalsAgainst, decidedIn } = value as Record<
    string,
    unknown
  >;
  const [gf, ga] = [goalsFor, goalsAgainst].map((n) =>
    /^\d{1,2}$/.test(String(n ?? "").trim()) ? Number(n) : Number.NaN,
  ) as [number, number];
  if (Number.isNaN(gf) || Number.isNaN(ga)) return null;
  return {
    goalsFor: gf,
    goalsAgainst: ga,
    decidedIn:
      gf === ga ? "REG" : String(decidedIn ?? "REG").toUpperCase() || "REG",
  };
};
const sameScore = (a: Score | null, b: Score | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.goalsFor === b.goalsFor &&
    a.goalsAgainst === b.goalsAgainst &&
    a.decidedIn === b.decidedIn);

/**
 * Enter or edit a result, the function Discord's Enter result calls. `expected` is the score the device saw (null for none):
 * a score entered since, that is not the one being written, is a conflict that shows what the game holds, never overwritten.
 */
function result(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
) {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  const held = resultView(sql, game.id);
  const stored = held
    ? scoreOf({ ...held, decidedIn: held.decidedIn ?? "REG" })
    : null;
  if (
    payload.expected !== undefined &&
    !sameScore(scoreOf(payload.expected), stored) &&
    !sameScore(scoreOf(payload), stored)
  ) {
    const account = sql
      .exec<{ result_by: string | null }>(
        "SELECT result_by FROM games WHERE id = ?",
        game.id,
      )
      .toArray()[0]?.result_by;
    const by = account ? accountNames(sql, [account]).get(account) : undefined;
    const at = sql
      .exec<{ updated_at: number }>(
        "SELECT updated_at FROM games WHERE id = ?",
        game.id,
      )
      .one().updated_at;
    return {
      conflict: {
        current: held ?? { goalsFor: null },
        by: held?.source === "league" ? "League" : (by ?? null),
        at,
      },
      revision: revisionOf(sql, game.id),
    } satisfies OpResult;
  }
  const done = refusing(() =>
    enterResult(
      sql,
      {
        discordId: caller.discordId,
        rank: caller.rank,
        manager: caller.manager,
      },
      now,
      {
        gameId: game.id,
        goalsFor: payload.goalsFor,
        goalsAgainst: payload.goalsAgainst,
        decidedIn: payload.decidedIn,
      },
    ),
  );
  return {
    saved: true,
    changed: done.changed,
    current: resultView(sql, game.id),
    revision: revisionOf(sql, game.id),
  } satisfies OpResult;
}

const outOfDate = () =>
  new GamedayRefusal("This request is out of date.", "bad-input");

/** The list as sent: each goal a scorer or nobody, and up to two helpers, no one twice. */
function goalList(value: unknown[]): NightGoal[] {
  return value.map((goal) => {
    const { scorerId, assistIds } = (goal ?? {}) as Partial<NightGoal>;
    if (
      (scorerId !== null && typeof scorerId !== "string") ||
      !Array.isArray(assistIds) ||
      assistIds.length > 2 ||
      assistIds.some((id) => typeof id !== "string")
    )
      throw outOfDate();
    const named = [...assistIds, ...(scorerId === null ? [] : [scorerId])];
    if (new Set(named).size !== named.length)
      throw new GamedayRefusal(
        "The same player is on one goal twice.",
        "bad-input",
      );
    return { scorerId, assistIds: [...assistIds] };
  });
}

/**
 * Who scored and who helped, the whole list in order. Open while the score may be
 * entered and the league has no goals. `version` is that of the list the device
 * read: a list written since is a conflict, never overwritten.
 */
function goals(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
) {
  const sql = caller.core.storage.sql;
  const game = opGame(sql, caller, now, payload.gameId);
  const closed = (message: string) =>
    new GamedayRefusal(message, "game-closed");
  if (game.starts_at > now) throw closed("The game hasn't started.");
  const score = sql
    .exec<{
      status: string;
      goals_for: number | null;
      result_source: string | null;
    }>(
      "SELECT status, goals_for, result_source FROM games WHERE id = ?",
      game.id,
    )
    .one();
  if (score.result_source === "league")
    throw closed("The league's result is in.");
  if (goalsOf(sql, game.id).league) throw closed("The league's goals are in.");
  if (
    score.goals_for === null ||
    (score.status !== "final" && score.status !== "forfeit")
  )
    throw closed("Enter the score first.");
  if (!Array.isArray(payload.goals)) throw outOfDate();
  if (payload.goals.length > score.goals_for)
    throw new GamedayRefusal("More goals than the score.", "bad-input");
  const list = goalList(payload.goals);
  if (typeof payload.version !== "string") throw outOfDate();
  const held = storedGoals(sql, game.id);
  const played = playedIn(sql, game.id);
  const may = new Set(played.length ? played : gamePeople(sql, game));
  if (
    list.some((goal) =>
      [goal.scorerId, ...goal.assistIds].some(
        (id) => id !== null && !may.has(id),
      ),
    )
  )
    throw new GamedayRefusal("That player did not play.", "not-on-roster");
  const same = JSON.stringify(list) === JSON.stringify(held.goals);
  if (!same && payload.version !== held.version) {
    const by = held.by ? accountNames(sql, [held.by]).get(held.by) : undefined;
    return {
      conflict: {
        current: nightGoalsView(sql, game),
        by: by ?? null,
        at: held.at ?? now,
      },
      revision: revisionOf(sql, game.id),
    } satisfies OpResult;
  }
  if (!same) {
    replaceNightGoals(sql, game.id, list, caller.discordId, now);
    sql.exec(
      "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES (?, ?, 'person', 'goals', ?, ?, ?)",
      game.id,
      now,
      String(held.goals.length),
      String(list.length),
      caller.discordId,
    );
  }
  return {
    saved: true,
    changed: !same,
    current: nightGoalsView(sql, game),
    revision: revisionOf(sql, game.id),
  } satisfies OpResult;
}

/** Messages the players who have not answered, or the one named by `personId`, as Discord's Send Nudge does; a player is nudged once per start time, whoever sends it. */
function nudge(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
) {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  if (game.status === "cancelled")
    throw new GamedayRefusal("Game cancelled.", "game-closed");
  if (game.status === "postponed")
    throw new GamedayRefusal("Game postponed.", "game-closed");
  if (game.archived_at || game.starts_at <= now)
    throw new GamedayRefusal("The game has started.", "game-closed");
  const self = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      caller.discordId,
    )
    .toArray()[0]?.person_id;
  const only = payload.personId;
  if (only !== undefined) {
    const no = (message: string) =>
      new GamedayRefusal(message, "bad-input", "personId");
    if (
      typeof only !== "string" ||
      !teamMemberIds(sql, game.team_id).includes(only)
    )
      throw no("That player is not on this team.");
    if (only === self) throw no("You cannot nudge yourself.");
    const answer = shownAnswers(sql, game.id).find(
      (row) => row.person_id === only,
    )?.status;
    if (answer === "in" || answer === "out")
      throw no("That player has already answered.");
  }
  // The sender is never one of the people nudged.
  const targets = nudgeReach(sql, game.id, now, caller.discordId).filter(
    (id) => id !== self && (only === undefined || id === only),
  );
  const result = targets.length
    ? queueNudge(caller.core, game.id, self ?? caller.discordId, targets, now)
    : { queued: 0, at: now, quiet: false };
  return {
    saved: true,
    changed: result.queued > 0,
    current: result,
    revision: revisionOf(sql, game.id),
  } satisfies OpResult;
}

/** Applies one game action inside the caller's `runMutation` transaction; rank is read here, when the op is applied. */
export function applyGameOp(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  switch (payload.action) {
    case "game-add":
      return add(caller, now, payload);
    case "game-edit":
      return edit(caller, now, payload);
    case "game-cancel":
      return cancel(caller, now, payload);
    case "game-restore":
      return restore(caller, now, payload);
    case "game-nudge":
      return nudge(caller, now, payload);
    case "result-enter":
      return result(caller, now, payload);
    case "goals-set":
      return goals(caller, now, payload);
    default:
      throw new GamedayRefusal("Unknown action.", "unknown-action");
  }
}
