import type { Core } from "../core/module";
import { InputError } from "../errors";
import {
  alertById,
  claimAlert,
  lateAction,
  lateOf,
  offerToken,
} from "./alerts";
import { answerForPlayer } from "./answer-for";
import {
  ANSWERS,
  type Answer,
  AnswersClosedError,
  answerOf,
  lastGoalieOut,
  NotOnTeamError,
} from "./availability";
import { publishLineup } from "./captain/lineup";
import { IssuesError } from "./eligibility";
import {
  answerRowView,
  coachingSeat,
  type GamedayCaller,
  GamedayRefusal,
  gamedayAccess,
  type OpResult,
  opGame,
  personNameOf,
  revisionOf,
} from "./gameday";
import { issuesDetail } from "./issues-view";
import { onIce } from "./lineup-slots";
import {
  ensureRoster,
  moveSlot,
  type Roster,
  readRoster,
  rebuildRoster,
  stagedChanges,
} from "./roster";

import { draftInsights } from "./smartmatch/insights";
import { lineupOptions } from "./smartmatch/method";
import {
  noteOffered,
  noteTaken,
  type OfferedSwap,
} from "./smartmatch/receipts";

/**
 * The Game Day actions of the Lineup and After tabs. Each reuses the function
 * Discord's button calls (`moveSlot`, `rebuildRoster`, `publishLineup`, `answer`,
 * `lateAction`, `claimAlert`), so the two surfaces share one rule and one set of
 * Lineup changed and Answered for you notices.
 */
export const LINEUP_ACTIONS = [
  "availability-for",
  "roster-move",
  "roster-rebuild",
  "roster-publish",
  "roster-update",
  "roster-advice-seen",
  "alert-claim",
  "alert-apply",
  "alert-add-spare",
  "alert-keep-off",
] as const;
export type LineupAction = (typeof LINEUP_ACTIONS)[number];
export const isLineupAction = (action: unknown): action is LineupAction =>
  LINEUP_ACTIONS.includes(action as LineupAction);

/** The caller as the lineup actions need it: the person behind the account, who is on a team, and the module's core. */
export type LineupCaller = GamedayCaller & {
  personId: string;
  onTeam: (teamId: string, personId: string) => boolean;
  core: Core;
};

type Sql = Core["storage"]["sql"];
const bad = (message = "This request is out of date.") =>
  new GamedayRefusal(message, "bad-input");

/** What the caller was shown and confirmed: `anyway` with the hash of the issues it was shown, or nothing. */
const acknowledgedOf = (payload: Record<string, unknown>) =>
  payload.anyway === true && typeof payload.hash === "string"
    ? payload.hash
    : null;

/** A refused gate, with the issues, their words and the hash to send back (a client shows them and resends with `anyway`). */
const gateRefusal = (sql: Sql, error: IssuesError) =>
  new GamedayRefusal(
    error.message,
    "issues",
    error.field,
    issuesDetail(sql, error),
  );

/** A game still open to lineup work: on, and not yet started (a started game's lineup is fixed). */
function openGame(caller: LineupCaller, now: number, payload: object) {
  const game = opGame(
    caller.core.storage.sql,
    caller,
    now,
    (payload as { gameId?: unknown }).gameId,
  );
  if (game.status !== "scheduled" || game.starts_at <= now)
    throw new GamedayRefusal("The game has started.", "game-closed");
  return game;
}

const revisionField = (value: unknown, nullable = false): number | null => {
  if (value === null && nullable) return null;
  if (typeof value === "number" && Number.isInteger(value) && value >= 0)
    return value;
  throw bad();
};
const text = (value: unknown, max = 40) => {
  if (typeof value !== "string" || !value || value.length > max) throw bad();
  return value;
};

/** What a device needs of a roster after a write: enough to redraw the dock before the next poll. */
const rosterView = (roster: Roster) => ({
  state: roster.state,
  revision: roster.revision,
  staged: stagedChanges(roster),
});

const rosterConflict = (
  sql: Sql,
  gameId: string,
  roster: Roster,
): OpResult => ({
  conflict: {
    current: rosterView(roster),
    by: roster.updatedBy ? personNameOf(sql, roster.updatedBy) : null,
    at: roster.updatedAt,
  },
  revision: revisionOf(sql, gameId),
});

/** The lineup the device edited, or a refusal; a stale revision is the conflict the device reviews with Try again and Discard. */
function rosterAt(
  sql: Sql,
  gameId: string,
  payload: Record<string, unknown>,
): { roster: Roster } | { conflict: OpResult } {
  const roster = readRoster(sql, gameId);
  if (!roster) throw bad("Lineup changed");
  const revision = revisionField(payload.expectedRevision);
  return roster.revision === revision
    ? { roster }
    : { conflict: rosterConflict(sql, gameId, roster) };
}

const adviceChanged = () =>
  bad("Draft advice changed. Check the lineup again.");

/** The swap the advice of this version offers a Captain or Alternate. */
function adviceShown(
  caller: LineupCaller,
  game: { id: string; team_id: string },
  now: number,
  evidenceVersion: unknown,
): OfferedSwap | undefined {
  if (!coachingSeat(caller, game.team_id)) throw adviceChanged();
  let swap: OfferedSwap | undefined;
  const advice = draftInsights(
    caller.core.storage.sql,
    game.team_id,
    game.id,
    now,
    undefined,
    (offered) => {
      swap = offered;
    },
  );
  if (!advice || advice.evidenceVersion !== evidenceVersion)
    throw adviceChanged();
  return swap;
}

/** The sheet was opened on a swap: from here on it counts as offered. */
function adviceSeenOp(
  caller: LineupCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = openGame(caller, now, payload);
  // A lineup that changed since the sheet was drawn: the swap on it was never this one.
  const at = rosterAt(sql, game.id, payload);
  if ("conflict" in at) return at.conflict;
  const swap = adviceShown(caller, game, now, payload.evidenceVersion);
  if (swap) noteOffered(sql, game.id, swap, now);
  return {
    saved: true,
    changed: false,
    current: {},
    revision: revisionOf(sql, game.id),
  };
}

function moveOp(
  caller: LineupCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = openGame(caller, now, payload);
  const from = text(payload.from);
  const to = text(payload.to);
  const at = rosterAt(sql, game.id, payload);
  if ("conflict" in at) return at.conflict;
  let swap: OfferedSwap | undefined;
  if (payload.evidenceVersion !== undefined) {
    swap = adviceShown(caller, game, now, payload.evidenceVersion);
    if (swap?.from !== from || swap.to !== to) throw adviceChanged();
  }
  let next: Roster;
  try {
    next = moveSlot(
      sql,
      game.id,
      caller.personId,
      from,
      to,
      at.roster.revision,
      now,
    );
  } catch (error) {
    if (error instanceof InputError) throw bad(error.message);
    throw error;
  }
  const changed = next.revision !== at.roster.revision;
  if (changed && swap) noteTaken(sql, game.id, swap, now);
  return {
    saved: true,
    changed,
    current: rosterView(next),
    revision: revisionOf(sql, game.id),
  };
}

/** Without a lineup the device has none to name: a null revision builds the first draft. */
function rebuildOp(
  caller: LineupCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = openGame(caller, now, payload);
  if (!lineupOptions(sql, game.team_id).lineupEnabled)
    throw bad("Lineups are off for this team.");
  if (!readRoster(sql, game.id)) {
    revisionField(payload.expectedRevision, true);
    const created = ensureRoster(sql, game.id, caller.personId, now);
    return {
      saved: true,
      changed: true,
      current: rosterView(created),
      revision: revisionOf(sql, game.id),
    };
  }
  const at = rosterAt(sql, game.id, payload);
  if ("conflict" in at) return at.conflict;
  try {
    const next = rebuildRoster(
      sql,
      game.id,
      caller.personId,
      at.roster.revision,
      now,
    );
    return {
      saved: true,
      changed: next.revision !== at.roster.revision,
      current: rosterView(next),
      revision: revisionOf(sql, game.id),
    };
  } catch (error) {
    if (error instanceof InputError) throw bad(error.message);
    throw error;
  }
}

/** "Put him in and publish": the one move the publish carries, saved with it or not at all. Never a swap. */
function putIn(
  sql: Sql,
  gameId: string,
  caller: LineupCaller,
  roster: Roster,
  payload: Record<string, unknown>,
  now: number,
): Roster {
  if (payload.put === undefined) return roster;
  const put = (payload.put ?? {}) as Record<string, unknown>;
  const personId = text(put.personId);
  const to = text(put.to);
  const from = roster.slots.find((slot) => slot.personId === personId);
  const target = roster.slots.find((slot) => slot.slot === to);
  if (!from || !target || !onIce(to)) throw bad("Lineup changed");
  if (from === target) return roster;
  if (target.personId) throw bad("Lineup changed");
  return moveSlot(
    sql,
    gameId,
    caller.personId,
    from.slot,
    to,
    roster.revision,
    now,
  );
}

/** Publish Lineup (a draft) and Update Lineup (a published one): the same write, card revision and told count as Discord's button. */
function publishOp(
  caller: LineupCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = openGame(caller, now, payload);
  const at = rosterAt(sql, game.id, payload);
  if ("conflict" in at) return at.conflict;
  const first = payload.action === "roster-publish";
  if ((at.roster.state === "draft") !== first)
    throw bad(first ? "Already published" : "Publish the lineup first");
  try {
    const { revision } = putIn(sql, game.id, caller, at.roster, payload, now);
    const result = publishLineup(
      caller.core,
      game.id,
      caller.personId,
      revision,
      now,
      { acknowledged: acknowledgedOf(payload) },
    );
    const next = readRoster(sql, game.id) as Roster;
    return {
      saved: true,
      changed: result.changed,
      current: { ...rosterView(next), told: result.told },
      revision: revisionOf(sql, game.id),
    };
  } catch (error) {
    if (error instanceof IssuesError) throw gateRefusal(sql, error);
    if (error instanceof InputError) throw bad(error.message);
    throw error;
  }
}

/**
 * A saved answer, with the lineup revisions it moved between: a lineup write
 * queued on `rosterFrom` goes out on `rosterRevision` (null without a lineup).
 */
const answeredView = (
  sql: Sql,
  gameId: string,
  personId: string,
  rosterFrom: number | null,
) => {
  const row = answerRowView(sql, gameId, personId);
  return (
    row && {
      ...row,
      rosterFrom,
      rosterRevision: readRoster(sql, gameId)?.revision ?? null,
    }
  );
};

/** Answer for a player (In, Maybe or Out): the answer rule, the Answered for you notice and the card's revision are Discord's. */
function answerForOp(
  caller: LineupCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const sql = caller.core.storage.sql;
  const game = openGame(caller, now, payload);
  const access = gamedayAccess(sql, caller, game.team_id);
  const personId = text(payload.personId);
  const status = payload.status as Answer;
  if (!ANSWERS.includes(status)) throw bad("Choose In, Maybe or Out.");
  const version = revisionField(payload.expectedVersion, true);
  const before = answerOf(sql, game.id, personId);
  const rosterFrom = readRoster(sql, game.id)?.revision ?? null;
  if (before && before.status === status && !before.reconfirm)
    return {
      saved: true,
      changed: false,
      current: answeredView(sql, game.id, personId, rosterFrom),
      revision: revisionOf(sql, game.id),
    };
  // An answer to confirm again is no answer on the device (the snapshot leaves it out): it is sent with no version.
  if (before && version !== (before.reconfirm ? null : before.version))
    return {
      conflict: {
        current: answerRowView(sql, game.id, personId) as object,
        by: personNameOf(sql, before.set_by),
        at: before.set_at,
      },
      revision: revisionOf(sql, game.id),
    };
  try {
    const result = answerForPlayer(
      caller.core,
      {
        personId: caller.personId,
        rank: caller.rank,
        onTeam: caller.onTeam,
        actingManager: access === "manager",
      },
      game,
      now,
      {
        personId,
        status,
        ...(payload.anyway === true
          ? { anyway: true, hash: String(payload.hash ?? "") }
          : {}),
      },
    );
    return {
      saved: true,
      changed: result.changed,
      current: answeredView(sql, game.id, personId, rosterFrom),
      revision: revisionOf(sql, game.id),
    };
  } catch (error) {
    if (error instanceof IssuesError) throw gateRefusal(sql, error);
    if (error instanceof InputError) {
      if (error instanceof AnswersClosedError)
        throw new GamedayRefusal("The game has started.", "game-closed");
      throw new GamedayRefusal(
        error.message,
        error instanceof NotOnTeamError ? "not-on-roster" : "bad-input",
      );
    }
    throw error;
  }
}

/** Who is on an alert. A claim only says so: any Captain or Alternate may still act, or take it over. */
const claimView = (sql: Sql, row: { claimed_by: string | null }) => ({
  claimedById: row.claimed_by,
  claimedBy: row.claimed_by ? personNameOf(sql, row.claimed_by) : null,
});

function alertOp(
  caller: LineupCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const core = caller.core;
  const sql = core.storage.sql;
  const game = openGame(caller, now, payload);
  // An alert id wraps a game id (up to 200 characters) with its kind and occurrence.
  const alertId = text(payload.alertId, 256);
  const alert = alertById(core, alertId);
  if (!alert || alert.game_id !== game.id) throw bad("Alert not found");
  const taken = (): OpResult => ({
    conflict: {
      current: {
        alertId,
        resolved: true,
        ...claimView(sql, alert),
      },
      by: alert.claimed_by ? personNameOf(sql, alert.claimed_by) : null,
      at: alert.claimed_at ?? alert.resolved_at ?? now,
    },
    revision: revisionOf(sql, game.id),
  });
  // Already dealt with: the device shows who, and does nothing.
  if (alert.resolved_at !== null) return taken();
  const action = payload.action;
  const placement = alert.kind === "late-in" || alert.kind === "late-out";
  if (action === "alert-claim") {
    if (placement && !lateOf(core, alert)) return taken();
    if (alert.kind === "goalie-out" && !lastGoalieOut(sql, game))
      return taken();
    const claim = claimAlert(core, alertId, caller.personId, now);
    const after = alertById(core, alertId) ?? alert;
    return {
      saved: true,
      changed: claim?.previous !== caller.personId,
      current: { alertId, ...claimView(sql, after) },
      revision: revisionOf(sql, game.id),
    };
  }
  if (!placement) throw bad("Alert not found");
  let token: string | undefined;
  if (action === "alert-apply") {
    const slot = text(payload.slot);
    const personId = text(payload.personId);
    const revision = revisionField(payload.revision) as number;
    token = offerToken({ slot, personId, revision });
  }
  try {
    const outcome = lateAction(
      core,
      alert,
      caller.personId,
      now,
      String(action).slice("alert-".length),
      token,
      { acknowledged: acknowledgedOf(payload) },
    );
    if (outcome.kind === "started")
      throw new GamedayRefusal("The game has started.", "game-closed");
    if (outcome.kind === "missing") throw bad("Lineup changed");
    if (outcome.kind === "dealt" || outcome.kind === "stale")
      return {
        conflict: {
          current: { alertId, resolved: outcome.kind === "dealt" },
          by: null,
          at: now,
        },
        revision: revisionOf(sql, game.id),
      };
    const roster = readRoster(sql, game.id);
    return {
      saved: true,
      changed: true,
      current: {
        alertId,
        notice: outcome.notice,
        told: outcome.told,
        ...(roster ? rosterView(roster) : {}),
      },
      revision: revisionOf(sql, game.id),
    };
  } catch (error) {
    if (error instanceof IssuesError) throw gateRefusal(sql, error);
    if (error instanceof InputError && !(error instanceof GamedayRefusal))
      throw bad(error.message);
    throw error;
  }
}

/** Applies one lineup op inside the caller's `runMutation` transaction; rank is read here, when it is applied. */
export function applyLineupOp(
  caller: LineupCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const action = payload.action;
  if (action === "availability-for") return answerForOp(caller, now, payload);
  if (action === "roster-move") return moveOp(caller, now, payload);
  if (action === "roster-advice-seen")
    return adviceSeenOp(caller, now, payload);
  if (action === "roster-rebuild") return rebuildOp(caller, now, payload);
  if (action === "roster-publish" || action === "roster-update")
    return publishOp(caller, now, payload);
  if (typeof action === "string" && action.startsWith("alert-"))
    return alertOp(caller, now, payload);
  throw new GamedayRefusal("Unknown action.", "unknown-action");
}
