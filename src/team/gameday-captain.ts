import { namesOf } from "../people/facts";
import {
  appealOf,
  applyDisciplineAction,
  type SuspensionRow,
  suspensionShownTo,
} from "./discipline";
import { decideWarning, warningById } from "./discipline-warning";
import { applyApprovalAction } from "./eligibility";
import { saveFilm } from "./film";
import {
  coachingSeat,
  GamedayRefusal,
  gamedayTeam,
  type OpResult,
  refusing,
  resolveGame,
  revisionOf,
  touchGame,
  unseenGame,
} from "./gameday";
import { CAPTAIN_KINDS, postView } from "./gameday-captain-view";
import {
  captainWho,
  decideOp,
  type GameCaller,
  ownGame,
} from "./gameday-games";
import { retryGamePost } from "./games";
import { personOf } from "./positions";
import { adoptMethod, changeLineups } from "./roster";
import { seedRules } from "./rules/store";
import { answerSchedule } from "./schedule-alerts";
import { questionById } from "./schedule-question";
import {
  lineupOptions,
  lineupSettings,
  parseOptions,
  storeOptions,
  wireOptions,
} from "./smartmatch/method";
import { servedCount } from "./standing";

/**
 * The Captain and Alternate actions that have no dashboard path: retry a failed post, decide a league change, and the
 * suspension work a Captain may do (mark a game served, record an appeal; adding, editing, lifting and restoring are
 * manager work on the dashboard). Each calls the domain function the dashboard calls, as a Captain of the game's team:
 * a manager or administrator acting for the team gets what a Captain gets there and no more (`captainWho`).
 */
export const CAPTAIN_ACTIONS = [
  "film-save",
  "post-retry",
  "league-decide",
  "susp-game-mark",
  "susp-appeal",
  "susp-review",
  "approval-set",
  "approval-clear",
  "lineup-method",
] as const;
export type CaptainAction = (typeof CAPTAIN_ACTIONS)[number];
export const isCaptainAction = (action: unknown): action is CaptainAction =>
  CAPTAIN_ACTIONS.includes(action as CaptainAction);

function retry(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  // Without a key: the failed post, else the one still queued (which answers "still retrying"), else none.
  const key =
    typeof payload.key === "string"
      ? payload.key
      : (postView(sql, game, now).key ??
        sql
          .exec<{ id: string }>(
            "SELECT id FROM posts WHERE module = 'team' AND substr(id, 1, length(?1)) = ?1 AND message_id IS NULL ORDER BY publish_at, id LIMIT 1",
            `game:${game.id}:`,
          )
          .toArray()[0]
          ?.id.slice(`game:${game.id}:`.length) ??
        "");
  refusing(() =>
    retryGamePost(sql, captainWho(caller, game.team_id), now, game.id, key),
  );
  touchGame(sql, game.id);
  return {
    saved: true,
    changed: true,
    current: { gameId: game.id, key },
    revision: revisionOf(sql, game.id),
  };
}

function decide(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const asked = questionById(sql, String(payload.id ?? ""), now);
  const own = asked ? ownGame(caller, payload.gameId) : null;
  if (
    asked &&
    own &&
    asked.gameId !== own.id &&
    resolveGame(sql, asked.gameId)?.id === own.id
  )
    // A merge moved this question's game: say so and show the game as it stands.
    throw new GamedayRefusal("That game changed. Look again.", "bad-input");
  if (asked && asked.gameId === own?.id) {
    // A time, rink or locker room question: the one function Discord answers with.
    const decision = payload.decision;
    if (decision !== "apply" && decision !== "keep")
      throw new GamedayRefusal("Choose an answer.", "bad-input", "decision");
    const stands = ownGame(caller, payload.gameId);
    refusing(() =>
      answerSchedule(
        caller.core,
        captainWho(caller, stands.team_id),
        now,
        asked.id,
        decision,
        typeof payload.seenAt === "number" ? payload.seenAt : undefined,
      ),
    );
    touchGame(sql, stands.id);
    return {
      saved: true,
      changed: true,
      current: { reviewId: asked.id, decision, gameId: stands.id },
      revision: revisionOf(sql, stands.id),
    };
  }
  const { row, decision, game } = decideOp(caller, now, payload, CAPTAIN_KINDS);
  // A merge keeps the manual game and drops this one: the answer names the game that stands.
  const stands = resolveGame(sql, game.id) ?? game;
  touchGame(sql, stands.id);
  return {
    saved: true,
    changed: true,
    current: { reviewId: row.id, decision, gameId: stands.id },
    revision: revisionOf(sql, stands.id),
  };
}

/** The `susp-*` call as the team's Captain: the dashboard's function, its rules and refusals. */
function suspension(
  caller: GameCaller,
  now: number,
  teamId: string,
  payload: Record<string, unknown>,
) {
  const sql = caller.core.storage.sql;
  seedRules(caller.core.storage);
  return refusing(() =>
    applyDisciplineAction(
      {
        sql,
        who: captainWho(caller, teamId),
        personId: personOf(sql, caller.discordId),
        now,
        zone: caller.zone,
      },
      payload,
    ),
  );
}

function mark(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  const row = () =>
    sql
      .exec<{ state: string; version: number }>(
        "SELECT state, version FROM suspension_games WHERE person_id = ? AND game_id = ?",
        String(payload.personId ?? ""),
        game.id,
      )
      .toArray()[0];
  const before = row()?.version ?? 0;
  suspension(caller, now, game.team_id, { ...payload, gameId: game.id });
  const after = row();
  touchGame(sql, game.id);
  return {
    saved: true,
    changed: (after?.version ?? 0) !== before,
    current: {
      gameId: game.id,
      personId: payload.personId,
      state: after?.state ?? null,
      version: after?.version ?? 0,
    },
    revision: revisionOf(sql, game.id),
  };
}

/** An appeal is for a suspension, not a game: its result's `revision` is 0. */
function appeal(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const teamId = gamedayTeam(sql, caller, payload.teamId);
  const found = sql
    .exec<SuspensionRow>(
      "SELECT * FROM suspensions WHERE id = ?",
      String(payload.id ?? ""),
    )
    .toArray()[0];
  // A suspension the team's Captains may not see answers as a game of another team does.
  if (!found || !suspensionShownTo(sql, found, teamId)) throw unseenGame();
  suspension(caller, now, teamId, payload);
  const after = sql
    .exec<{ version: number; appeal_sent_on: string | null }>(
      "SELECT version, appeal_sent_on FROM suspensions WHERE id = ?",
      found.id,
    )
    .one();
  return {
    saved: true,
    changed: after.version !== found.version,
    current: {
      id: found.id,
      version: after.version,
      appealSentOn: after.appeal_sent_on,
    },
    revision: 0,
  };
}

/**
 * Decides an open early warning ("likely suspension") of a team the caller leads: `apply` is Add suspension and `keep` is
 * Dismiss (`target` names the dismissal's reason). The Discord alert calls the same `decideWarning`, so a decision made
 * in either place ends the alert in the other; a warning already decided is refused as "Already decided".
 */
function review(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const warning = warningById(caller.core, String(payload.reviewId ?? ""));
  if (!warning) throw unseenGame();
  gamedayTeam(sql, caller, warning.team_id);
  const decision = payload.decision;
  if (decision !== "apply" && decision !== "keep")
    throw new GamedayRefusal("This request is out of date.", "bad-input");
  seedRules(caller.core.storage);
  refusing(() =>
    decideWarning(
      caller.core,
      {
        sql,
        who: captainWho(caller, warning.team_id),
        personId: personOf(sql, caller.discordId),
        now,
        zone: caller.zone,
      },
      warning,
      {
        decision,
        reason: typeof payload.target === "string" ? payload.target : undefined,
        version: payload.version,
        games: payload.games,
        openEnded: payload.openEnded === true,
        date: payload.date,
      },
    ),
  );
  const game = resolveGame(sql, warning.game_id);
  if (game) touchGame(sql, game.id);
  return {
    saved: true,
    changed: true,
    current: { reviewId: warning.id, decision },
    revision: game ? revisionOf(sql, game.id) : 0,
  };
}

/**
 * Notes or removes a league approval for a player of a game the caller leads (`scope`: this game or the rest of the
 * season; `note` up to 60 characters). The dashboard and Discord call the same `applyApprovalAction`, so who may approve
 * is decided there; a player and another team's Captain get the not-captain refusal first. Repeating it changes nothing.
 */
function approval(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
  action: "approval-set" | "approval-clear",
): OpResult {
  const sql = caller.core.storage.sql;
  const game = ownGame(caller, payload.gameId);
  const done = refusing(() =>
    applyApprovalAction(
      { sql, who: captainWho(caller, game.team_id), now },
      action,
      {
        gameId: game.id,
        personId: payload.personId,
        scope: payload.scope,
        note: payload.note,
      },
    ),
  );
  if (done.changed) touchGame(sql, game.id);
  return {
    saved: true,
    changed: done.changed,
    current: { gameId: game.id, personId: String(payload.personId ?? "") },
    revision: revisionOf(sql, game.id),
  };
}

/**
 * Captains, Alternates and managers can change the team's lineup choices.
 * Format changes apply to upcoming games. A method change alone rebuilds the
 * selected draft and takes effect on the next rebuild of each other game.
 */
export function chooseMethod(
  caller: GameCaller,
  now: number,
  teamId: unknown,
  patch: Record<string, unknown>,
  gameId?: unknown,
) {
  const sql = caller.core.storage.sql;
  const id = gamedayTeam(sql, caller, teamId);
  const { saved: before, options } = lineupSettings(sql, id);
  // A stale or offline picker cannot enable Hone or overwrite the saved preference.
  if (!options.honeEnabled && patch.method !== undefined)
    throw new GamedayRefusal("Hone is off for this team.", "bad-input");
  const next = parseOptions(before, patch);
  if (!next)
    throw new GamedayRefusal("This request is out of date.", "bad-input");
  const game = gameId === undefined ? null : ownGame(caller, gameId);
  if (game && game.team_id !== id) throw unseenGame();
  const changed = storeOptions(sql, id, before, next, caller.discordId, now);
  if (
    before.lineupEnabled !== next.lineupEnabled ||
    (next.lineupEnabled && before.matchPositions !== next.matchPositions)
  ) {
    changeLineups(sql, id, next, caller.discordId, now);
  } else {
    if (
      next.lineupEnabled &&
      game &&
      game.status === "scheduled" &&
      game.starts_at > now
    )
      adoptMethod(sql, game.id, now);
    if (changed)
      sql.exec(
        "UPDATE games SET gameday_revision = gameday_revision + 1 WHERE team_id = ? AND starts_at > ? AND archived_at IS NULL",
        id,
        now,
      );
  }
  return {
    teamId: id,
    ...wireOptions(lineupOptions(sql, id)),
    changed,
    gameId: game?.id,
  };
}

function lineupMethod(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const done = chooseMethod(
    caller,
    now,
    payload.teamId ??
      (payload.gameId === undefined
        ? undefined
        : ownGame(caller, payload.gameId).team_id),
    payload,
    payload.gameId,
  );
  return {
    saved: true,
    changed: done.changed,
    current: {
      method: done.method,
      honeEnabled: done.honeEnabled,
      lineupEnabled: done.lineupEnabled,
      matchPositions: done.matchPositions,
      teamId: done.teamId,
      gameId: done.gameId,
    },
    revision: done.gameId ? revisionOf(sql, done.gameId) : 0,
  };
}

/** Applies one Captain action inside the caller's `runMutation` transaction; rank is read here, when the op is applied. */
export function applyCaptainOp(
  caller: GameCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  switch (payload.action) {
    case "film-save": {
      const game = ownGame(caller, payload.gameId);
      if (!coachingSeat(caller, game.team_id)) throw unseenGame();
      const sql = caller.core.storage.sql;
      refusing(() => saveFilm(sql, game, payload, caller.discordId, now));
      return {
        saved: true,
        changed: true,
        current: { gameId: game.id },
        revision: revisionOf(sql, game.id),
      };
    }
    case "post-retry":
      return retry(caller, now, payload);
    case "league-decide":
      return decide(caller, now, payload);
    case "susp-game-mark":
      return mark(caller, now, payload);
    case "susp-appeal":
      return appeal(caller, now, payload);
    case "susp-review":
      return review(caller, now, payload);
    case "approval-set":
    case "approval-clear":
      return approval(caller, now, payload, payload.action);
    case "lineup-method":
      return lineupMethod(caller, now, payload);
    default:
      throw new GamedayRefusal("Unknown action.", "unknown-action");
  }
}

const MATCHES = 30;
const CALLED_OFF = ["cancelled", "postponed"];

/**
 * `GET /api/gameday/discipline`: a team's open suspensions, the team's own games that can count toward each and what the
 * caller may do. One team at a time: a suspension that arose on another team of the caller's lists no games and offers
 * no mark here, but `served` and `remaining` are the person's, across teams. Refuses a team the caller may not open.
 */
export function gamedayDiscipline(
  caller: GameCaller,
  teamId: unknown,
  now: number,
) {
  const sql = caller.core.storage.sql;
  const id = gamedayTeam(sql, caller, teamId);
  const names = namesOf(
    sql,
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM suspensions WHERE state = 'active'",
      )
      .toArray()
      .map((row) => row.person_id),
  );
  return {
    now,
    teamId: id,
    open: sql
      .exec<SuspensionRow>(
        "SELECT * FROM suspensions WHERE state = 'active' ORDER BY on_date DESC, created_at DESC, id",
      )
      .toArray()
      .filter((row) => suspensionShownTo(sql, row, id))
      .map((row) => {
        const own = row.team_id === id;
        const marks = new Map(
          sql
            .exec<{ game_id: string; state: string; version: number }>(
              "SELECT game_id, state, version FROM suspension_games WHERE person_id = ?",
              row.person_id,
            )
            .toArray()
            .map((item) => [item.game_id, item]),
        );
        const matches = own
          ? sql
              .exec<{ id: string; local_date: string; opponent: string }>(
                `SELECT id, local_date, opponent FROM games
                 WHERE team_id = ? AND kind IN ('game','playoff') AND archived_at IS NULL
                   AND status NOT IN (${CALLED_OFF.map(() => "?").join(",")})
                   AND local_date > ? AND starts_at <= ?
                 ORDER BY starts_at DESC, id LIMIT ?`,
                id,
                ...CALLED_OFF,
                row.on_date,
                now,
                MATCHES,
              )
              .toArray()
              .reverse()
              .map((game) => ({
                gameId: game.id,
                date: game.local_date,
                opponent: game.opponent,
                state: marks.get(game.id)?.state ?? null,
                version: marks.get(game.id)?.version ?? 0,
              }))
          : [];
        const served = servedCount(sql, row.id);
        const appeal = appealOf(sql, row);
        return {
          id: row.id,
          personId: row.person_id,
          name: names.get(row.person_id) ?? "Player",
          onDate: row.on_date,
          games: row.games,
          openEnded: row.open_ended === 1,
          served,
          remaining:
            row.open_ended === 1
              ? null
              : Math.max(0, (row.games ?? 0) - served),
          appealSentOn: row.appeal_sent_on,
          appealDeadline: appeal.deadline,
          version: row.version,
          canAppeal: own && appeal.appealable,
          canMark: matches.length > 0,
          matches,
        };
      }),
  };
}
