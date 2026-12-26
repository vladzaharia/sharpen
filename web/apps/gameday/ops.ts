import {
  goalsChanged,
  NO_REPLY,
  resultChanged,
  timingWords,
  WAITLIST_CHANGED,
} from "../../../src/copy";
import type { JerseyColors } from "../../../src/core/jerseys";
import type { Film } from "../../../src/team/film-types";
import type {
  Attendance,
  CheckedSuspension,
  GamedaySnapshot,
  OpResult,
} from "../../../src/team/gameday";
import {
  gameDaySlotOrder,
  slotKind,
  slotTitle,
} from "../../../src/team/lineup-slots";
import type { NightGoal } from "../../../src/team/night-goals";
import { ApiError } from "../../client";
import { isStale, mayPass } from "../../refusals";
import type { ServerClock } from "../../server-clock";
import { defaultClassify, type Outcome } from "../queue-controller";
import type { Op } from "../queue-store";

export type Viewer = { discordId: string; personId: string | null };
export type Game = GamedaySnapshot & {
  timeZone: string;
  csrf: string;
  guildId: string;
  viewer: Viewer;
  /** Anchored on receipt of the most recent server time, even for an unchanged game. */
  serverClock?: ServerClock;
  /** Device only: the newest revision a save or conflict answer reported; an older poll is not applied. */
  savedRevision?: number;
  /** Home seeds the cache before the first full single-game read. */
  fromHome?: boolean;
};
/** An older offline game or a lineup receipt can have a newer method grant
 * than the nested team label. Never promote a disabled or player-only read. */
export function gameTeam(game?: Game) {
  if (!game?.team) return;
  if (!game.method || game.team.coaching === false)
    return { ...game.team, coaching: false as const, hone: undefined };
  if (game.honeEnabled === false)
    return { ...game.team, hone: "training" as const };
  return game.team;
}

export type Today = {
  now?: number;
  serverClock?: ServerClock;
  date: string;
  games: GamedaySnapshot[];
  /** Upcoming cancelled or postponed games of the caller's teams, so one can be restored. */
  calledOff: GamedaySnapshot[];
  /** Every team the viewer may open, including active teams they manage. */
  teams: {
    id: string;
    name: string;
    color?: string;
    jerseyColors?: JerseyColors;
    logo: string | null;
    hone?: "training" | "plus";
    coaching?: false;
  }[];
  /** The team schedule on a phone requires a Captain or Alternate seat. */
  canPlanTrips: boolean;
  timeZone: string;
  csrf: string;
  guildId: string;
  viewer: Viewer;
};
export type Mark = Attendance | null;
export type ResultScore = {
  goalsFor: number | null;
  goalsAgainst: number | null;
  decidedIn: string | null;
};
export type AttendanceRow = GamedaySnapshot["attendance"][number];
export type Person = GamedaySnapshot["people"][number];

export type MarkPayload = {
  action: "attendance-mark";
  gameId: string;
  personId: string;
  status: Mark;
  expectedVersion: number | null;
  deviceAt: number;
  checkedSuspensions?: CheckedSuspension[];
  /** Device only: the queued op for this row this one follows; its answer gives the version. */
  after?: string;
  /** Device only: Replace, sent on the version the device holds when it goes out. */
  base?: "current";
};
export type ConfirmPayload = { action: "attendance-confirm"; gameId: string };
export type AllShowedPayload = {
  action: "attendance-all-showed";
  gameId: string;
  noShow: string[];
  checkedSuspensions?: CheckedSuspension[];
};
/** Device-only fields of a versioned op: see `MarkPayload`. */
type Chained = { after?: string; base?: "current" };
export type AnswerStatus = "in" | "maybe" | "out";
export type AnswerForPayload = Chained & {
  action: "availability-for";
  gameId: string;
  personId: string;
  status: AnswerStatus;
  expectedVersion: number | null;
  /** Sent after an "Answer In anyway?" refusal, with the hash it gave. */
  anyway?: boolean;
  hash?: string;
};
export type MovePayload = Chained & {
  action: "roster-move";
  evidenceVersion?: number;
  gameId: string;
  from: string;
  to: string;
  expectedRevision: number | null;
};
export type MvpPayload = Chained & {
  action: "mvp-set";
  gameId: string;
  personId: string | null;
  expectedVersion: number | null;
};
export type AlertPayload =
  | { action: "alert-claim"; gameId: string; alertId: string }
  | { action: "alert-add-spare"; gameId: string; alertId: string }
  | { action: "alert-keep-off"; gameId: string; alertId: string }
  | {
      action: "alert-apply";
      gameId: string;
      alertId: string;
      slot: string;
      personId: string;
      revision: number;
      anyway?: boolean;
      hash?: string;
    };
/** Rebuild, Publish and Update: sent in turn after the changes queued before them, only while online. */
export type RosterPayload = Chained & {
  action: "roster-rebuild" | "roster-publish" | "roster-update";
  gameId: string;
  expectedRevision: number | null;
  /** Sent after a "Publish anyway?" refusal, with the hash it gave. */
  anyway?: boolean;
  hash?: string;
  /** Seated first, in the same write. */
  put?: { personId: string; to: string };
};
/** The team's lineup method, chosen from a game: its draft takes it now, locks kept. */
export type MethodPayload = {
  action: "lineup-method";
  gameId: string;
  teamId: string;
  method?: "smart" | "traditional";
  lineupEnabled?: boolean;
  matchPositions?: boolean;
};
/** What a Captain or Alternate changes on a game; the fields are the ones the edit form sends. */
export type GamePayload =
  | {
      action: "film-save";
      gameId: string;
      revision: number;
      reports: { personId: string; report: Film }[];
      note: string;
    }
  | {
      action: "game-edit";
      gameId: string;
      date?: string;
      time?: string;
      pick?: string;
      minutes?: number;
      opponent?: string;
      rink?: string;
      kind?: string;
      force?: boolean;
    }
  | { action: "game-cancel" | "game-restore" | "game-nudge"; gameId: string }
  /** Enter or edit the result; `expected` is the score this device saw, so a score entered since answers with the server's. */
  | {
      action: "result-enter";
      gameId: string;
      goalsFor: string;
      goalsAgainst: string;
      decidedIn: string;
      expected: ResultScore | null;
    }
  /** Our goals as said on the night: the whole list in order, over the version this device saw. */
  | {
      action: "goals-set";
      gameId: string;
      version: string;
      goals: NightGoal[];
    }
  /** Send the game's failed post again. */
  | { action: "post-retry"; gameId: string; key?: string }
  /** Answer a difference from the league: its side or ours. */
  | {
      action: "league-decide";
      gameId: string;
      id: string;
      decision: "apply" | "keep";
      target?: string;
      seenAt?: number;
    }
  /** Note a league approval for a player not on the roster, or remove it. */
  | {
      action: "approval-set";
      gameId: string;
      personId: string;
      scope: "game" | "season";
      note: string;
    }
  | {
      action: "approval-clear";
      gameId: string;
      personId: string;
      scope: "game" | "season";
    }
  /** Answer an early warning: Add suspension (`apply`) or Dismiss (`keep`). */
  | {
      action: "susp-review";
      gameId: string;
      reviewId: string;
      decision: "apply" | "keep";
      /** Dismiss: the reason, and the version of the warning shown. */
      target?: string;
      version?: number;
      /** Add suspension: the length and the day it starts. */
      games?: string;
      openEnded?: boolean;
      date?: string;
    };
/** A game's penalties: a Captain's row, its removal, a class for a row with none, and the answer to a held difference. */
export type PenaltyPayload =
  | {
      action: "penalty-add";
      gameId: string;
      personId: string;
      infraction: string;
      minutes: number;
      class: string;
      period?: string;
      clock?: string;
    }
  | { action: "penalty-remove"; gameId: string; penaltyId: string }
  | {
      action: "penalty-class";
      gameId: string;
      penaltyId: string;
      class: string;
    }
  | {
      action: "penalty-decide";
      gameId: string;
      id: string;
      decision: "apply" | "keep";
    };
/**
 * A waitlist move, sent to the bench action (`/api/gameday/bench/action`) with the op id as its request id.
 * `team` and the version come from the waitlist read; a stale version is a conflict that changes nothing.
 */
export const WAITLIST_ACTIONS = [
  "move-in",
  "to-waitlist",
  "move-up",
  "move-down",
] as const;
export type WaitlistPayload = {
  action: (typeof WAITLIST_ACTIONS)[number];
  gameId: string;
  team: string;
  personId: string;
  expectedVersion: number | null;
  /** Set on the resend after the server said the seat is full and the person chose to go over. */
  anyway?: boolean;
};
/** The server's answer to a move in past a seat's maximum: nothing changed, ask first. */
export type WaitlistAsk = {
  personId: string;
  seat: "skaters" | "goalies";
  in: number;
  max: number;
};
export const isWaitlistPayload = (
  payload: Payload,
): payload is WaitlistPayload =>
  (WAITLIST_ACTIONS as readonly string[]).includes(payload.action);

export type Payload =
  | WaitlistPayload
  | GamePayload
  | PenaltyPayload
  | MarkPayload
  | ConfirmPayload
  | AllShowedPayload
  | AnswerForPayload
  | MovePayload
  | RosterPayload
  | MvpPayload
  | AlertPayload
  | MethodPayload;

const ROSTER_WRITES = new Set<string>([
  "roster-move",
  "roster-rebuild",
  "roster-publish",
  "roster-update",
]);
/** The ops whose saved answer gives the lineup's next revision. */
const ROSTER_CHANGERS = new Set<string>([
  ...ROSTER_WRITES,
  "lineup-method",
  "alert-apply",
  "alert-add-spare",
  "alert-keep-off",
]);
export const isRosterWrite = (
  payload: Payload,
): payload is MovePayload | RosterPayload => ROSTER_WRITES.has(payload.action);

/**
 * The stored value a versioned op writes: one attendance row, one answer, the
 * MVP, or the lineup. Ops with one key go out in order, each on the version
 * the answer before it gave; a conflict holds only the ops with its key.
 */
export function opKey(payload: Payload): string | null {
  if (payload.action === "attendance-mark")
    return rowKey(payload.gameId, payload.personId);
  if (payload.action === "availability-for")
    return `${payload.gameId}:answer:${payload.personId}`;
  if (payload.action === "mvp-set") return `${payload.gameId}:mvp`;
  if (isRosterWrite(payload)) return `${payload.gameId}:roster`;
  return null;
}

/**
 * What a failed Game Day send means (the contract in `src/team/gameday.ts`):
 * a refusal that may pass later is kept and held, one that never will is
 * dropped, and anything without a code is decided on the HTTP status.
 */
const BY_CODE: Record<string, Outcome> = {
  "not-captain": "hold",
  "teams-off": "hold",
  "stale-page": "hold",
  "unknown-action": "hold",
  "unknown-game": "drop",
  "game-closed": "drop",
  "bad-input": "drop",
  "not-on-roster": "drop",
  // A gate that asks first: the dialog sends it again with the hash.
  issues: "drop",
};
export function classifyGameday(error: unknown): Outcome {
  const { code, status } = (error ?? {}) as {
    code?: unknown;
    status?: unknown;
  };
  if (typeof code === "string" && code in BY_CODE)
    return BY_CODE[code] as Outcome;
  // 401 and 403 keep the queue (sign in again, or not in the server), and so does a 404 that may pass; 405 never succeeds.
  if (status === 401 || status === 403 || mayPass(error as { status?: number }))
    return "hold";
  if (status === 405) return "drop";
  return defaultClassify(error);
}

/** A withdrawn grant must never turn into a new post if the person is later
 * made captain again. A stale page still follows the normal token refresh,
 * and a refusal that may pass holds. */
export function classifyTeamWrite(error: unknown) {
  const refusal = (error ?? {}) as { status?: number; code?: string };
  if (refusal.status === 403 && !isStale(refusal) && !mayPass(refusal))
    return "drop";
  return classifyGameday(error);
}

/** The disc's cycle: each tap moves a row to the next, and the last goes back to not marked. */
export const CYCLE: Mark[] = [null, "here", "late", "no_show", "excused"];

/**
 * Where a tap on the disc goes. A player who said they are running late starts at Late
 * (the disc shows it as a suggestion until it is saved), then the cycle carries on.
 */
export function nextMark(status: Mark, runningLate = false): Mark {
  if (status === null && runningLate) return "late";
  return CYCLE[(CYCLE.indexOf(status) + 1) % CYCLE.length] ?? null;
}

/** A cycled mark is sent once its row has stayed unchanged this long. */
export const SETTLE_MS = 1200;

/** Whether a mark made on this device is still the one that stands. */
export const standsAsMade = (
  made: { personId: string; status: Mark; deviceAt: number },
  mark: Pick<RowState, "status" | "queued"> | undefined,
  rows: Pick<AttendanceRow, "personId" | "byId" | "deviceAt">[],
  viewerId: string,
) =>
  mark?.status === made.status &&
  (mark.queued ||
    rows.some(
      (row) =>
        row.personId === made.personId &&
        row.byId === viewerId &&
        row.deviceAt === made.deviceAt,
    ));

/** Which queued marks are still settling: stored on the device, not yet sent. */
export function createSettle(now: () => number) {
  const until = new Map<string, number>();
  return {
    hold: (opId: string) => void until.set(opId, now() + SETTLE_MS),
    release: (opId: string) => void until.delete(opId),
    /** Everything settling may go now (a bulk mark, Confirm, the page hidden). */
    flush: () => until.clear(),
    wait(op: Op) {
      const at = until.get(op.opId);
      if (at === undefined) return 0;
      const left = at - now();
      if (left <= 0) until.delete(op.opId);
      return Math.max(0, left);
    },
  };
}

/**
 * Rapid taps on one row are one queued op carrying the latest value: the op this mark
 * rewrites, or none when it must be queued after the others. Never an op that was sent
 * (the server may have applied it under its id), a row in conflict, nor a row a later
 * bulk mark has touched.
 */
export function coalesceMark(
  payload: Payload,
  ops: Op[],
  rewritable: (opId: string) => boolean,
  blocked: (op: Op) => boolean,
): Op | undefined {
  if (payload.action !== "attendance-mark") return undefined;
  let last: Op | undefined;
  for (const op of ops) {
    const queued = op.payload as Payload;
    if (queued.gameId !== payload.gameId) continue;
    if (
      queued.action === "attendance-all-showed" ||
      (queued.action === "attendance-mark" &&
        queued.personId === payload.personId)
    )
      last = op;
  }
  const queued = last?.payload as Payload | undefined;
  if (!last || queued?.action !== "attendance-mark") return undefined;
  if (!rewritable(last.opId) || blocked(last)) return undefined;
  return {
    ...last,
    payload: {
      ...queued,
      status: payload.status,
      deviceAt: payload.deviceAt,
      checkedSuspensions: payload.checkedSuspensions,
    },
  };
}

/**
 * Stores one change and sends it in turn. A cycled mark (`settles`) waits on the device
 * until its row is unchanged for SETTLE_MS, so a mark passed through on the way never
 * reaches the server; anything else (More, a bulk mark, Confirm) flushes what waits
 * and goes at once.
 */
export async function submitOp(
  deps: {
    queue: {
      ops(): Op[];
      rewritable(opId: string): boolean;
      update(op: Op): Promise<boolean>;
      enqueue(payload: object, opId?: string): Promise<Op>;
      replay(): Promise<void>;
    };
    blocked(op: Op): boolean;
    settle: ReturnType<typeof createSettle>;
    stamp(payload: Payload, ops: Op[]): Payload;
    newId(): string;
  },
  payload: Payload,
  settles: boolean,
) {
  const { queue, settle } = deps;
  if (!settles) settle.flush();
  const merged = coalesceMark(
    payload,
    queue.ops(),
    queue.rewritable,
    deps.blocked,
  );
  if (merged) {
    if (settles) settle.hold(merged.opId);
    else settle.release(merged.opId);
    if (await queue.update(merged)) {
      if (!settles) await queue.replay();
      return merged.opId;
    }
    // Another tab sent that operation first; this mark goes in as a new one.
    settle.release(merged.opId);
  }
  const opId = deps.newId();
  if (settles) settle.hold(opId);
  await queue.enqueue(deps.stamp(payload, queue.ops()), opId);
  return opId;
}

/** Where a row's mark is: on the server, waiting, on the wire, held, or in conflict. */
export type SyncState = "saved" | "queued" | "sending" | "held" | "conflict";

export type RowState = {
  status: Mark;
  /** The version of the last answer the server gave for the row; null while it has no row. */
  version: number | null;
  /** A change not yet saved on the server. */
  queued: boolean;
  state: SyncState;
  /** The last queued op that changes the row, if any. */
  lastOp: string | null;
};

/** What the sender is doing, for the per-row state. */
export type Live = {
  sending?: string | null;
  held?: string | null;
  /** Rows in conflict, by personId. */
  conflicts?: Iterable<string>;
};

/**
 * The marks as the device sees them: the saved rows with every unsent
 * operation applied in order. The version is never guessed: it stays the one
 * the server last answered, and a queued op is chained to the one before it.
 */
export function effectiveMarks(
  rows: Pick<AttendanceRow, "personId" | "status" | "version">[],
  ops: { opId?: string; payload: object }[],
  gameId: string,
  lineup: string[],
  live: Live = {},
) {
  const marks = new Map<string, RowState>();
  for (const row of rows)
    marks.set(row.personId, {
      status: row.status,
      version: row.version,
      queued: false,
      state: "saved",
      lastOp: null,
    });
  const touched = new Map<string, string[]>();
  const write = (personId: string, status: Mark, opId: string) => {
    const before = marks.get(personId);
    marks.set(personId, {
      status,
      version: before?.version ?? null,
      queued: true,
      state: "queued",
      lastOp: opId,
    });
    touched.set(personId, [...(touched.get(personId) ?? []), opId]);
  };
  for (const { opId = "", payload } of ops) {
    const op = payload as Payload;
    if (op.gameId !== gameId) continue;
    if (op.action === "attendance-mark") write(op.personId, op.status, opId);
    else if (op.action === "attendance-all-showed")
      for (const id of lineup)
        if (!marks.get(id)?.status)
          write(id, op.noShow.includes(id) ? "no_show" : "here", opId);
  }
  const conflicted = new Set(live.conflicts ?? []);
  for (const [personId, mark] of marks) {
    const opIds = touched.get(personId) ?? [];
    mark.state = conflicted.has(personId)
      ? "conflict"
      : live.held && opIds.includes(live.held)
        ? "held"
        : live.sending && opIds.includes(live.sending)
          ? "sending"
          : mark.queued
            ? "queued"
            : "saved";
  }
  return marks;
}

/** The version a row has after this answer, when the answer set it to `status`. */
export function answeredVersion(
  payload: Payload,
  result: OpResult,
  personId: string,
  status: Mark,
): number | undefined {
  if (!("saved" in result) || !result.current) return undefined;
  const rows =
    payload.action === "attendance-mark"
      ? [result.current as unknown as AttendanceRow]
      : payload.action === "attendance-all-showed"
        ? (result.current as unknown as { rows: AttendanceRow[] }).rows
        : [];
  const row = rows.find((item) => item.personId === personId);
  return row && row.status === status ? row.version : undefined;
}

/**
 * A mark as it is queued: based on the version the server last answered for
 * the row, and chained to the queued op that last changed the row, whose
 * answer gives the version instead.
 */
export function stampMark(
  payload: Payload,
  game: Game | undefined,
  ops: Op[],
): Payload {
  if (payload.action !== "attendance-mark")
    return stampOther(payload, game, ops);
  const rows = game?.attendance ?? [];
  const before = game
    ? effectiveMarks(
        rows,
        ops,
        game.id,
        lineupIds(rollGroups(game).lineup),
      ).get(payload.personId)
    : undefined;
  const { after: _after, base: _base, ...plain } = payload;
  return {
    ...plain,
    expectedVersion:
      rows.find((row) => row.personId === payload.personId)?.version ?? null,
    ...(before?.lastOp ? { after: before.lastOp } : {}),
  };
}

/**
 * An answer, the MVP or a lineup change as it is queued: on the version (or
 * revision) the server last answered, chained to the queued op before it with
 * the same key (any lineup change before it, for the lineup), whose answer
 * gives the version instead. Nothing is ever guessed.
 */
function stampOther(
  payload: Payload,
  game: Game | undefined,
  ops: Op[],
): Payload {
  const key = opKey(payload);
  if (!key) return payload;
  const { after: _after, base: _base, ...plain } = payload as Chained & Payload;
  const before = ops
    .filter((op) => {
      const queued = op.payload as Payload;
      return isRosterWrite(payload)
        ? queued.gameId === payload.gameId && ROSTER_CHANGERS.has(queued.action)
        : opKey(queued) === key;
    })
    .at(-1);
  const chained = before ? { after: before.opId } : {};
  if (payload.action === "availability-for")
    return {
      ...(plain as AnswerForPayload),
      expectedVersion:
        game?.answers.find((row) => row.personId === payload.personId)
          ?.version ?? null,
      ...chained,
    };
  if (payload.action === "mvp-set")
    return {
      ...(plain as MvpPayload),
      expectedVersion: game?.mvp?.version ?? null,
      ...chained,
    };
  return {
    ...(plain as MovePayload | RosterPayload),
    expectedRevision: game?.roster?.revision ?? null,
    ...chained,
  };
}

/** The version (or revision) a saved answer gives the op chained to it. */
function answeredBase(result: OpResult, follow: Payload): number | undefined {
  if (!("saved" in result) || !result.current) return undefined;
  const current = result.current as {
    personId?: string;
    version?: number;
    revision?: number;
  };
  if (isRosterWrite(follow)) return current.revision;
  if (follow.action === "availability-for")
    return current.personId === follow.personId ? current.version : undefined;
  if (follow.action === "mvp-set") return current.version;
  return undefined;
}

/**
 * The lineup revisions a saved answer for a player moved between. An answer
 * rebuilds a draft or opens a place, so the lineup's revision moves; the
 * server says from which revision to which, and only a write queued on that
 * same revision takes the new one. A change by someone else in between keeps
 * the old revision, and is a conflict in their name.
 */
function answerMoved(payload: Payload, result: OpResult) {
  if (payload.action !== "availability-for" || !("saved" in result))
    return null;
  const current = result.current as {
    rosterFrom?: unknown;
    rosterRevision?: unknown;
  } | null;
  const from = current?.rosterFrom;
  const to = current?.rosterRevision;
  return typeof from === "number" && typeof to === "number" && from !== to
    ? { from, to }
    : null;
}

/** The queued ops chained to `op`, rewritten to the version its saved answer gave. */
export function followers(op: Op, result: OpResult, ops: Op[]): Op[] {
  const payload = op.payload as Payload;
  const next: Op[] = [];
  const moved = answerMoved(payload, result);
  for (const item of ops) {
    const follow = item.payload as Payload;
    // A lineup write queued on the revision this answer moved from goes out on the one it left.
    if (
      moved &&
      isRosterWrite(follow) &&
      follow.gameId === payload.gameId &&
      follow.expectedRevision === moved.from
    ) {
      next.push({
        ...item,
        payload: { ...follow, expectedRevision: moved.to },
      });
      continue;
    }
    // A result queued behind a saved result replaces the score just saved, so it is an edit of it and not a stale write.
    if (
      payload.action === "result-enter" &&
      follow.action === "result-enter" &&
      follow.gameId === payload.gameId &&
      "saved" in result &&
      result.current
    ) {
      const { goalsFor, goalsAgainst, decidedIn } =
        result.current as ResultScore;
      next.push({
        ...item,
        payload: {
          ...follow,
          expected: { goalsFor, goalsAgainst, decidedIn },
        },
      });
      continue;
    }
    if ((follow as Chained).after !== op.opId) continue;
    if (follow.action !== "attendance-mark") {
      // A move behind a method change keeps the revision it was made against: if the rebuild changed the lineup, the server refuses it and it goes to review.
      const base =
        payload.action === "lineup-method" && isRosterWrite(follow)
          ? undefined
          : answeredBase(result, follow);
      const { after: _after, ...rest } = follow as Chained & Payload;
      const field = isRosterWrite(follow)
        ? "expectedRevision"
        : "expectedVersion";
      next.push({
        ...item,
        payload: base === undefined ? rest : { ...rest, [field]: base },
      });
      continue;
    }
    const intended =
      payload.action === "attendance-mark"
        ? payload.status
        : payload.action === "attendance-all-showed"
          ? payload.noShow.includes(follow.personId)
            ? "no_show"
            : "here"
          : null;
    const version = answeredVersion(payload, result, follow.personId, intended);
    const { after: _after, ...rest } = follow;
    next.push({
      ...item,
      payload: { ...rest, expectedVersion: version ?? rest.expectedVersion },
    });
  }
  return next;
}

/** The body sent for a queued op: device-only fields removed, Replace on the version held now. */
export function wirePayload(payload: Payload, game: Game | undefined): Payload {
  if (payload.action !== "attendance-mark") {
    if (!opKey(payload)) return payload;
    const { after: _after, base, ...wire } = payload as Chained & Payload;
    if (base !== "current") return wire as Payload;
    if (wire.action === "availability-for")
      wire.expectedVersion =
        game?.answers.find((row) => row.personId === wire.personId)?.version ??
        null;
    else if (wire.action === "mvp-set")
      wire.expectedVersion = game?.mvp?.version ?? null;
    else
      (wire as MovePayload).expectedRevision = game?.roster?.revision ?? null;
    return wire as Payload;
  }
  const { after: _after, base, ...wire } = payload;
  if (base === "current")
    wire.expectedVersion =
      game?.attendance.find((row) => row.personId === payload.personId)
        ?.version ?? null;
  return wire;
}

/** A poll answer applied to the cached game; one older than a save this device saw is ignored, unless it is the game this one was merged into. */
export function applyPoll(before: Game | undefined, next: Game): Game {
  if (!before || before.id !== next.id) return next;
  const floor = before.savedRevision ?? 0;
  if (next.revision < floor)
    return { ...before, csrf: next.csrf, viewer: next.viewer };
  return { ...next, savedRevision: before.savedRevision };
}

/** A conflict answer folded into the cached game: the row the server holds. */
export function applyConflict(
  game: Game,
  payload: Payload,
  result: Extract<OpResult, { conflict: unknown }>,
): Game {
  const floor = {
    savedRevision: Math.max(game.savedRevision ?? 0, result.revision),
  };
  if (payload.action !== "attendance-mark")
    return { ...withStored(game, payload, result.conflict.current), ...floor };
  const row = result.conflict.current as unknown as AttendanceRow;
  return {
    ...game,
    ...floor,
    attendance: [
      ...game.attendance.filter((item) => item.personId !== row.personId),
      row,
    ],
  };
}

type AnswerRow = Game["answers"][number];
type MvpRow = NonNullable<Game["mvp"]>;
type RosterView = { state: string; revision: number; staged: number };

/** An answer, the MVP or the lineup's revision as the server says it is stored now. */
function withStored(
  game: Game,
  payload: Payload,
  current: unknown,
  saved = false,
): Game {
  if (payload.action === "availability-for") {
    const { rosterFrom, rosterRevision, ...row } = (current ??
      {}) as AnswerRow & {
      rosterFrom?: number | null;
      rosterRevision?: number | null;
    };
    const roster =
      saved &&
      game.roster &&
      typeof rosterRevision === "number" &&
      game.roster.revision === rosterFrom
        ? { ...game.roster, revision: rosterRevision }
        : game.roster;
    return {
      ...game,
      roster,
      answers: [
        ...game.answers.filter((item) => item.personId !== payload.personId),
        ...(current ? [row as AnswerRow] : []),
      ],
    };
  }
  if (payload.action === "mvp-set")
    return { ...game, mvp: current as MvpRow | null };
  if (payload.action === "goals-set")
    return { ...game, nightGoals: current as Game["nightGoals"] };
  // A conflict answers with no score at all when the game holds none.
  if (payload.action === "result-enter") {
    const held = current as Game["result"];
    return { ...game, result: held && held.goalsFor !== null ? held : null };
  }
  const view = current as Partial<RosterView> | null;
  if (
    ROSTER_CHANGERS.has(payload.action) &&
    game.roster &&
    typeof view?.revision === "number"
  ) {
    let slots = game.roster.slots;
    // A saved swap of two places shows at once; anything else waits for the poll.
    if (saved && payload.action === "roster-move") {
      const from = slots.find((slot) => slot.slot === payload.from);
      const to = slots.find((slot) => slot.slot === payload.to);
      if (from && to)
        slots = slots.map((slot) =>
          slot === from
            ? { ...slot, personId: to.personId }
            : slot === to
              ? { ...slot, personId: from.personId }
              : slot,
        );
    }
    return {
      ...game,
      roster: {
        ...game.roster,
        slots,
        state: (view.state ?? game.roster.state) as typeof game.roster.state,
        revision: view.revision,
        staged: view.staged ?? game.roster.staged,
      },
    };
  }
  return game;
}

/** How a finished batch of changes went, in words. */
export function savedWords(counts: {
  saved: number;
  conflicted: number;
  held: number;
}) {
  const parts = [
    counts.saved
      ? `${counts.saved} ${counts.saved === 1 ? "change" : "changes"} saved`
      : "",
    counts.conflicted ? `${counts.conflicted} to review` : "",
    counts.held ? `${counts.held} not sent` : "",
  ].filter(Boolean);
  const text = parts.join(", ");
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}.` : "";
}

/** A saved result folded into the cached game: the row the server holds now. */
export function applySaved(before: Game, payload: Payload, result: OpResult) {
  if (!("saved" in result)) return before;
  const game = {
    ...before,
    savedRevision: Math.max(before.savedRevision ?? 0, result.revision),
  };
  const current = result.current as Record<string, unknown> | null;
  if (payload.action === "attendance-mark" && current) {
    const row = current as unknown as AttendanceRow;
    return {
      ...game,
      attendance: [
        ...game.attendance.filter((item) => item.personId !== row.personId),
        row,
      ],
    };
  }
  if (payload.action === "attendance-all-showed" && current) {
    const { rows, confirmed } = current as unknown as {
      rows: { personId: string; status: Mark; version: number }[];
      confirmed: { by: string | null; at: number | null };
    };
    const known = new Map(game.attendance.map((row) => [row.personId, row]));
    for (const row of rows)
      known.set(row.personId, {
        ...(known.get(row.personId) ?? {
          source: "confirm" as const,
          by: null,
          byId: game.viewer?.discordId ?? "",
          at: 0,
          deviceAt: null,
          sheetPlayed: null,
          disagreement: null,
        }),
        personId: row.personId,
        status: row.status,
        version: row.version,
      });
    return {
      ...game,
      attendance: [...known.values()],
      rollCall: {
        by: confirmed.by,
        byId: confirmed.at ? (game.viewer?.discordId ?? null) : null,
        at: confirmed.at,
      },
    };
  }
  if (payload.action === "attendance-confirm" && current === null) return game;
  if (payload.action === "lineup-method" && current) {
    // A replay may acknowledge an old choice after a newer poll withdrew Hone.
    if (result.revision < game.revision || result.revision < game.savedRevision)
      return game;
    return {
      ...game,
      method: (current.method as MethodPayload["method"]) ?? game.method,
      ...(typeof current.honeEnabled === "boolean" && {
        honeEnabled: current.honeEnabled,
      }),
      ...(typeof current.matchPositions === "boolean" && {
        matchPositions: current.matchPositions,
      }),
      ...(typeof current.lineupEnabled === "boolean" && {
        lineupEnabled: current.lineupEnabled,
      }),
      ...(current.lineupEnabled === false && {
        roster: null,
        fallbackLineup: game.information?.seated ?? game.fallbackLineup,
      }),
    };
  }
  return withStored(game, payload, current, true);
}

type ConflictBase = {
  opId: string;
  gameId: string;
  /** When this device made the change, epoch ms. */
  madeAt: number;
  by: string | null;
  at: number;
};
/** A mark conflict (records stored before kinds existed have no `kind`). */
export type MarkConflict = ConflictBase & {
  kind?: "mark";
  personId: string;
  /** What this device tried to set. */
  mine: Mark;
  checkedSuspensions?: CheckedSuspension[];
  /** What the server holds. */
  current: AttendanceRow;
};
export type AnswerConflict = ConflictBase & {
  kind: "answer";
  personId: string;
  mine: AnswerStatus;
  current: AnswerRow | null;
};
export type MvpConflict = ConflictBase & {
  kind: "mvp";
  personId: "";
  mine: string | null;
  current: MvpRow | null;
};
/** A lineup change made on a lineup someone else changed first: Try again or Discard. */
export type RosterConflict = ConflictBase & {
  kind: "roster";
  personId: "";
  mine: MovePayload | RosterPayload;
  current: RosterView;
  /** The places as this device held them when the change was made, to say what the other change moved. */
  seen?: { slot: string; personId: string | null }[];
};
/** A version conflict waiting for review; stored so it survives a reload. */
export type Conflict =
  MarkConflict | AnswerConflict | MvpConflict | RosterConflict;
export const isMarkConflict = (conflict: Conflict): conflict is MarkConflict =>
  !conflict.kind || conflict.kind === "mark";

export function conflictOf(
  op: Op,
  result: Extract<OpResult, { conflict: unknown }>,
  game?: Game,
): Conflict | undefined {
  const payload = op.payload as Payload;
  const base = {
    opId: op.opId,
    gameId: payload.gameId,
    madeAt: op.at,
    by: result.conflict.by,
    at: result.conflict.at,
  };
  const current = result.conflict.current as never;
  if (payload.action === "attendance-mark")
    return {
      ...base,
      kind: "mark",
      personId: payload.personId,
      mine: payload.status,
      checkedSuspensions: payload.checkedSuspensions,
      current,
    };
  if (payload.action === "availability-for")
    return {
      ...base,
      kind: "answer",
      personId: payload.personId,
      mine: payload.status,
      current,
    };
  if (payload.action === "mvp-set")
    return {
      ...base,
      kind: "mvp",
      personId: "",
      mine: payload.personId,
      current,
    };
  if (isRosterWrite(payload)) {
    const { after: _after, base: _base, ...mine } = payload;
    const seen = game?.roster?.slots.map(({ slot, personId }) => ({
      slot,
      personId,
    }));
    return {
      ...base,
      kind: "roster",
      personId: "",
      mine,
      current,
      ...(seen ? { seen } : {}),
    };
  }
  return undefined;
}

/**
 * A conflict as the review shows it: theirs is what the cached game holds now,
 * which a poll may have moved past the stored conflict. Keep and Replace act
 * on exactly this.
 */
export function shownConflict(
  conflict: Conflict,
  game: Game | undefined,
): Conflict {
  if (!game || game.id !== conflict.gameId) return conflict;
  const newer = (
    row: { version: number } | null | undefined,
    stored: { version: number } | null,
  ) => !!row && (!stored || row.version > stored.version);
  if (conflict.kind === "answer") {
    const row = game.answers.find(
      (item) => item.personId === conflict.personId,
    );
    return newer(row, conflict.current)
      ? { ...conflict, current: row as AnswerRow, by: row?.by ?? conflict.by }
      : conflict;
  }
  if (conflict.kind === "mvp")
    return newer(game.mvp, conflict.current)
      ? { ...conflict, current: game.mvp, by: game.mvp?.by ?? conflict.by }
      : conflict;
  if (conflict.kind === "roster") {
    const roster = game.roster;
    return roster && roster.revision > conflict.current.revision
      ? {
          ...conflict,
          current: {
            state: roster.state,
            revision: roster.revision,
            staged: roster.staged,
          },
        }
      : conflict;
  }
  const row = game.attendance.find(
    (item) => item.personId === conflict.personId,
  );
  return newer(row, conflict.current)
    ? { ...conflict, current: row as AttendanceRow, by: row?.by ?? conflict.by }
    : conflict;
}

/** The key of the ops a conflict holds. */
export const conflictKey = (conflict: Conflict) =>
  conflict.kind === "answer"
    ? `${conflict.gameId}:answer:${conflict.personId}`
    : conflict.kind === "mvp"
      ? `${conflict.gameId}:mvp`
      : conflict.kind === "roster"
        ? `${conflict.gameId}:roster`
        : rowKey(conflict.gameId, conflict.personId);

/** The ops a conflict holds, and the latest intent among them: later taps for the row merge into it. */
export function latestFor(conflict: Conflict, ops: Op[]) {
  const key = conflictKey(conflict);
  const rowOps = ops.filter((op) => opKey(op.payload as Payload) === key);
  const last = rowOps.at(-1)?.payload as Payload | undefined;
  const mine =
    !last || conflict.kind === "roster"
      ? conflict.mine
      : last.action === "attendance-mark" || last.action === "availability-for"
        ? last.status
        : last.action === "mvp-set"
          ? last.personId
          : conflict.mine;
  return { rowOps, mine: mine as never };
}

/**
 * Replace: a new operation for the value this device chose last, sent on the
 * version the review showed (see `shownConflict`), so a change made since
 * conflicts again and is shown instead of being overwritten.
 */
export function replacement(conflict: MarkConflict, mine?: Mark): MarkPayload;
export function replacement(conflict: Conflict, mine?: unknown): Payload;
export function replacement(
  conflict: Conflict,
  mine: unknown = conflict.mine,
): Payload {
  const base = { gameId: conflict.gameId };
  if (conflict.kind === "answer")
    return {
      ...base,
      action: "availability-for",
      personId: conflict.personId,
      status: mine as AnswerStatus,
      expectedVersion: conflict.current?.version ?? null,
    } satisfies AnswerForPayload;
  if (conflict.kind === "mvp")
    return {
      ...base,
      action: "mvp-set",
      personId: mine as string | null,
      expectedVersion: conflict.current?.version ?? null,
    } satisfies MvpPayload;
  if (conflict.kind === "roster")
    return { ...conflict.mine, expectedRevision: conflict.current.revision };
  return {
    ...base,
    action: "attendance-mark",
    personId: conflict.personId,
    status: mine as Mark,
    expectedVersion: conflict.current.version,
    deviceAt: Date.now(),
    checkedSuspensions: conflict.checkedSuspensions ?? [],
  } satisfies MarkPayload;
}

/**
 * Keep (or Discard) and Replace (or Try again), the same for every kind: the ops
 * the conflict holds are removed while still blocked, then the review record;
 * Replace sends the latest intent on the version held when it goes out, and a
 * lineup Try again sends the conflicted change and the held ones after it again,
 * in order, each on the answer before it.
 */
export async function resolveConflict(
  deps: {
    queue: {
      ops(): Op[];
      remove(opIds: string[]): Promise<void>;
      enqueue(payload: object): Promise<Op>;
      replay(): Promise<void>;
    };
    store: { remove(name: string, opId: string): Promise<void> };
    reviewName: string;
    /** Reads the review store again (it clears the held keys). */
    reload(): Promise<void>;
  },
  conflict: Conflict,
  replace: boolean,
) {
  const { rowOps, mine } = latestFor(conflict, deps.queue.ops());
  await deps.queue.remove(rowOps.map((op) => op.opId));
  await deps.store.remove(deps.reviewName, `review:${conflict.opId}`);
  await deps.reload();
  if (!replace) return void deps.queue.replay();
  const next = replacement(conflict, mine);
  // A later mark can carry a different acknowledgement than the original conflict.
  const latest = rowOps.at(-1)?.payload as Payload | undefined;
  if (next.action === "attendance-mark" && latest?.action === "attendance-mark")
    next.checkedSuspensions = latest.checkedSuspensions ?? [];
  const first = await deps.queue.enqueue(next);
  if (conflict.kind !== "roster") return;
  let after = first.opId;
  for (const op of rowOps) {
    const { base: _base, ...payload } = op.payload as Chained & Payload;
    after = (await deps.queue.enqueue({ ...payload, after })).opId;
  }
}

/** Both recap and Wrap-up reflect an MVP change waiting to be saved. */
export function effectiveMvp(game: Game, ops: { payload: object }[]) {
  let mvpId = game.mvp?.personId ?? null;
  for (const { payload } of ops) {
    const op = payload as Payload;
    if (op.action === "mvp-set" && op.gameId === game.id)
      mvpId = op.personId ?? null;
  }
  return game.people.find((person) => person.id === mvpId);
}

export const MARK_WORDS: Record<Attendance, string> = {
  here: "Here",
  late: "Late",
  no_show: "No-show",
  excused: "Excused",
};
/**
 * The badge of a mark, the one map both the roll call and After use: Late is a
 * warning; No-show and Excused are outcomes, not failures, and Here has none.
 */
export const MARK_BADGE = {
  late: [MARK_WORDS.late, "warning"],
  no_show: [MARK_WORDS.no_show, "neutral"],
  excused: [MARK_WORDS.excused, "neutral"],
} as const;
export const markWord = (status: Mark) =>
  status ? MARK_WORDS[status] : "not marked";
/** The mark as it reads inside a sentence. */
const MARK_PHRASES: Record<Attendance, string> = {
  here: "here",
  late: "late",
  no_show: "no-show",
  excused: "excused",
};
export const markPhrase = (status: Mark) =>
  status ? MARK_PHRASES[status] : "not marked";

export type RollRow = {
  person: Person;
  position: string | null;
  runningLateAt: number | null;
  timing: string | null;
  answer: string | null;
};
export type RollGroup = { title: string; rows: RollRow[] };

/** The report time records when the player tapped. Only the duration describes their arrival. */
export const arrival = (
  answer?: Pick<
    Game["answers"][number],
    "timing" | "runningLateMinutes" | "runningLateAt"
  >,
) =>
  answer
    ? timingWords(
        answer.runningLateAt && answer.timing !== "late_early"
          ? "late"
          : answer.timing,
        answer.runningLateMinutes,
      )
    : null;

/** Goalie, lines, pairs, Spare and Not placed, then everyone else by their answer. Rows never move when a mark changes. */
export function rollGroups(game: GamedaySnapshot) {
  const byId = new Map(game.people.map((person) => [person.id, person]));
  const answers = new Map(game.answers.map((a) => [a.personId, a]));
  const row = (personId: string, position: string | null): RollRow | null => {
    const person = byId.get(personId);
    if (!person) return null;
    const answer = answers.get(personId);
    return {
      person,
      position,
      runningLateAt: answer?.runningLateAt ?? null,
      timing: arrival(answer),
      answer: answer?.status ?? null,
    };
  };
  const groups = new Map<string, RollGroup>();
  const placed = new Set<string>();
  const add = (title: string, value: RollRow | null) => {
    if (!value || placed.has(value.person.id)) return;
    placed.add(value.person.id);
    const group = groups.get(title) ?? { title, rows: [] };
    group.rows.push(value);
    groups.set(title, group);
  };
  const slots = [...(game.roster?.slots ?? [])]
    .filter((slot) => slot.personId && slotKind(slot.slot) !== "scratch")
    .sort((a, b) => gameDaySlotOrder(a.slot, b.slot));
  for (const slot of slots) {
    add(
      slotTitle(slot.slot),
      row(
        slot.personId as string,
        slot.position === "X" ? null : slot.position,
      ),
    );
  }
  if (!game.roster) {
    // The server's fallback uses the same seats and order when everybody is marked at once.
    const seated =
      game.fallbackLineup ??
      game.answers.filter((a) => a.status === "in").map((a) => a.personId);
    for (const id of seated) add("In", row(id, null));
  }
  const lineup = [...groups.values()];
  const rest = (status: string | null, title: string): RollGroup => ({
    title,
    rows: game.people
      .filter((person) => !placed.has(person.id))
      .map((person) => row(person.id, null) as RollRow)
      .filter((value) =>
        status === null
          ? !value.answer
          : value.answer === status ||
            (status === "out" && value.answer === "scratch"),
      ),
  });
  const others = [
    rest(
      "in",
      game.lineupEnabled === false ? "Other replies" : "Outside lineup",
    ),
    rest("out", "Out"),
    rest("maybe", "Maybe"),
    rest(null, NO_REPLY),
  ].filter((group) => group.rows.length);
  // Whoever is left over (another answer value) is listed with the unanswered.
  return { lineup, others };
}

export const lineupIds = (groups: RollGroup[]) =>
  groups.flatMap((group) => group.rows.map((value) => value.person.id));

/** A conflict's review record: its own id, so it never collides with the op's record. */
export const reviewRecord = (op: Op, conflict: Conflict, at: number): Op => ({
  opId: `review:${op.opId}`,
  at,
  payload: conflict,
  ...(op.team ? { team: op.team } : {}),
});

/** A token and the person it belongs to, as one read returned them. */
export type SessionRead = {
  csrf: string;
  viewer?: { discordId: string | null } | null;
};

/**
 * Every attempt sends one person's change with the token of that same person's read. One
 * stale-page answer reads again and sends once more before anyone sees it.
 */
export async function sendFresh<T>(
  owner: string,
  read: SessionRead | undefined,
  reread: () => Promise<SessionRead | undefined>,
  attempt: (csrf: string) => Promise<T>,
): Promise<T> {
  const send = async (from: SessionRead | undefined) => {
    if (!owner || !from?.csrf || from.viewer?.discordId !== owner)
      throw new ApiError("Sign in again.", 401);
    return attempt(from.csrf);
  };
  try {
    return await send(read);
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== "stale-page")
      throw error;
    return send(await reread());
  }
}

const rowKey = (gameId: string, personId: string) => `${gameId}:${personId}`;

const REREAD = new Set<string>(["lineup-method", "result-enter", "goals-set"]);

/**
 * The queue listeners of the Game Day screen, without React: a row in conflict
 * blocks only its own ops until Keep or Replace, every answer is folded into
 * the cached game before the next op goes out, and the op chained to a saved
 * one is rewritten to the version that answer gave.
 */
export function gamedayWiring(deps: {
  game(gameId: string): Game | undefined;
  setGame(gameId: string, update: (game: Game) => Game): void;
  queue(): { ops(): Op[]; update(op: Op): Promise<unknown> } | undefined;
  /** Rows in conflict; `conflicts` below keeps it in step with the review store. */
  conflicted: Set<string>;
  saveConflict(record: Op): Promise<void>;
  /** A result the person is told about with no review: an alert already dealt with. */
  notice?(message: string): void;
  /** A move in that the server held back because the seat is full. */
  ask?(gameId: string, ask: WaitlistAsk, op: Op): void | Promise<void>;
  /** Reads the game again from the server and puts it in the cache. */
  refresh?(gameId: string): Promise<unknown>;
  now(): number;
  counts: { saved: number; conflicted: number };
}) {
  return {
    blocked(op: Op) {
      const payload = op.payload as Payload;
      const key = opKey(payload);
      if (key !== null && deps.conflicted.has(key)) return true;
      // A publish waits for the answers the Captain still has to settle: the answers and the lineup are kept apart, so it would go out without the one they meant.
      if (
        payload.action === "roster-publish" ||
        payload.action === "roster-update"
      ) {
        const answers = `${payload.gameId}:answer:`;
        for (const held of deps.conflicted)
          if (held.slice(0, answers.length) === answers) return true;
        // And for the answers still queued, so a replacement answer goes out first.
        for (const queued of deps.queue()?.ops() ?? []) {
          const queuedKey = opKey(queued.payload as Payload);
          if (queuedKey?.slice(0, answers.length) === answers) return true;
        }
      }
      return false;
    },
    prepare(op: Op) {
      const payload = op.payload as Payload;
      return wirePayload(payload, deps.game(payload.gameId));
    },
    async onResult(op: Op, result: unknown) {
      const payload = op.payload as Payload;
      const body = result as OpResult;
      if (isWaitlistPayload(payload)) {
        // The waitlist is read apart from the game: a stale move shows what stands and never overwrites it.
        if ("confirm" in body)
          await deps.ask?.(
            payload.gameId,
            {
              personId: payload.personId,
              ...(body as { confirm: Omit<WaitlistAsk, "personId"> }).confirm,
            },
            op,
          );
        else if ("conflict" in body)
          deps.notice?.(
            body.conflict.by
              ? `${body.conflict.by} changed this`
              : WAITLIST_CHANGED,
          );
        else deps.counts.saved += 1;
        return;
      }
      if ("conflict" in body) {
        const seen = deps.game(payload.gameId);
        deps.setGame(payload.gameId, (game) =>
          applyConflict(game, payload, body),
        );
        const conflict = conflictOf(op, body, seen);
        if (!conflict) {
          if (payload.action === "film-save") return;
          if (payload.action === "result-enter") {
            deps.notice?.(
              resultChanged(
                body.conflict.by,
                (body.conflict.current as { words?: string | null })?.words ??
                  null,
              ),
            );
            return;
          }
          if (payload.action === "goals-set") {
            deps.notice?.(goalsChanged(body.conflict.by));
            return;
          }
          // An alert someone already dealt with, or an offer the lineup moved past: nothing to review.
          const resolved = (body.conflict.current as { resolved?: boolean })
            ?.resolved;
          deps.notice?.(
            resolved === false
              ? "Lineup changed"
              : body.conflict.by
                ? `${body.conflict.by} dealt with this`
                : "Already dealt with",
          );
          return;
        }
        deps.counts.conflicted += 1;
        // Blocks the row before the next op goes out, then keeps it across a reload.
        deps.conflicted.add(conflictKey(conflict));
        await deps.saveConflict(reviewRecord(op, conflict, deps.now()));
        return;
      }
      deps.counts.saved += 1;
      deps.setGame(payload.gameId, (game) => applySaved(game, payload, body));
      // A method change rebuilds the draft, a score opens the goals and the goals change the sheet: the screen reads it again. The change is already saved, so a failed read changes nothing.
      if (REREAD.has(payload.action)) {
        try {
          await deps.refresh?.(payload.gameId);
        } catch {
          // The next poll brings the draft.
        }
      }
      const queue = deps.queue();
      for (const next of followers(op, body, queue?.ops() ?? []))
        await queue?.update(next);
    },
  };
}

/** The rows in conflict, as the wiring reads them. */
export const conflictRows = (conflicts: Conflict[]) =>
  new Set(conflicts.map(conflictKey));

/** A 403 on the game read, even after load: the person lost Captain or Teams went off. */
export const deniedBy = (error: unknown) =>
  error instanceof Error && (error as { status?: unknown }).status === 403
    ? (error as Error & { status: 403; code?: string })
    : null;

const readStatus = (error: unknown) =>
  error instanceof Error && "status" in error ? error.status : undefined;

/** A missing game may stay cached for attendance. Never open a team's
 * announcements, gatherings or editors from a stale authorization read. */
export const privateGameUnavailable = (error: unknown) => {
  const status = readStatus(error);
  return status === 401 || status === 403 || status === 404 || status === 409;
};

/** A refusal on the poll wins over the cached game. */
export function gameScreen(game: unknown, error: unknown) {
  if (deniedBy(error)) return "denied";
  const status = readStatus(error);
  if (status === 401 || status === 409) return "waiting";
  return game ? "game" : "waiting";
}

export const VOLATILE = "Changes not saved yet are lost if you close the app.";
/** Tells the person once per page, not on every change, that the browser keeps no queue on disk. */
export function volatileWarning(tell: (message: string) => void) {
  let told = false;
  return (store: { durable(): boolean }) => {
    if (told || store.durable()) return;
    told = true;
    tell(VOLATILE);
  };
}
