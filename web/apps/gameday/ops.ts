import type {
  Attendance,
  GamedaySnapshot,
  OpResult,
} from "../../../src/team/gameday";
import { defaultClassify, type Outcome } from "../queue-controller";
import type { Op } from "../queue-store";

export type Viewer = { discordId: string; personId: string | null };
export type Game = GamedaySnapshot & {
  timeZone: string;
  csrf: string;
  guildId: string;
  viewer: Viewer;
  /** Device only: the newest revision a save or conflict answer reported; an older poll is not applied. */
  savedRevision?: number;
};
export type Today = {
  date: string;
  games: GamedaySnapshot[];
  timeZone: string;
  csrf: string;
  guildId: string;
  viewer: Viewer;
};
export type Mark = Attendance | null;
export type AttendanceRow = GamedaySnapshot["attendance"][number];
export type Person = GamedaySnapshot["people"][number];

export type MarkPayload = {
  action: "attendance-mark";
  gameId: string;
  personId: string;
  status: Mark;
  expectedVersion: number | null;
  deviceAt: number;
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
};
export type AnswerForPayload = {
  action: "availability-for";
  gameId: string;
  personId: string;
  status: "in" | "maybe" | "out";
  expectedVersion: number | null;
};
export type MovePayload = {
  action: "roster-move";
  gameId: string;
  from: string;
  to: string;
  expectedRevision: number;
};
export type MvpPayload = {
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
    };
/** The lineup actions a device does only online: it never queues them. */
export type DirectPayload =
  | {
      action: "roster-rebuild";
      gameId: string;
      expectedRevision: number | null;
    }
  | { action: "roster-publish"; gameId: string; expectedRevision: number }
  | { action: "roster-update"; gameId: string; expectedRevision: number };
export type Payload =
  | MarkPayload
  | ConfirmPayload
  | AllShowedPayload
  | AnswerForPayload
  | MovePayload
  | MvpPayload
  | AlertPayload;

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
};
export function classifyGameday(error: unknown): Outcome {
  const { code, status } = (error ?? {}) as {
    code?: unknown;
    status?: unknown;
  };
  if (typeof code === "string" && code in BY_CODE)
    return BY_CODE[code] as Outcome;
  // 401 and 403 keep the queue (sign in again, or not in the server); 405 never succeeds.
  if (status === 401 || status === 403) return "hold";
  if (status === 405) return "drop";
  return defaultClassify(error);
}

/** Why a held queue waits: a stale page needs fresh credentials, a signed-out person needs to sign in. */
export const holdKind = (error: unknown) => {
  const { code, status } = (error ?? {}) as {
    code?: unknown;
    status?: unknown;
  };
  return code === "stale-page"
    ? "stale"
    : status === 401
      ? "signed-out"
      : "refused";
};

/** A second tap on one row this soon after the last is a bounce, not a clear. */
export const BOUNCE_MS = 600;
export const tapBounced = (last: number | undefined, now: number) =>
  last !== undefined && now - last < BOUNCE_MS;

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
  if (payload.action !== "attendance-mark") return payload;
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

/** The queued ops chained to `op`, rewritten to the version its saved answer gave. */
export function followers(op: Op, result: OpResult, ops: Op[]): Op[] {
  const payload = op.payload as Payload;
  const next: Op[] = [];
  for (const item of ops) {
    const follow = item.payload as Payload;
    if (follow.action !== "attendance-mark" || follow.after !== op.opId)
      continue;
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
  if (payload.action !== "attendance-mark") return payload;
  const { after: _after, base, ...wire } = payload;
  if (base === "current")
    wire.expectedVersion =
      game?.attendance.find((row) => row.personId === payload.personId)
        ?.version ?? null;
  return wire;
}

/** A poll answer applied to the cached game; one older than a save this device saw is ignored. */
export function applyPoll(before: Game | undefined, next: Game): Game {
  if (!before) return next;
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
  if (payload.action !== "attendance-mark") return { ...game, ...floor };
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

/** How a finished batch of changes went, in words. */
export function resultWords(counts: {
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
  return game;
}

/** A version conflict waiting for Keep or Replace; stored so it survives a reload. */
export type Conflict = {
  opId: string;
  gameId: string;
  personId: string;
  /** What this device tried to set. */
  mine: Mark;
  /** When this device made the change, epoch ms. */
  madeAt: number;
  /** What the server holds. */
  current: AttendanceRow;
  by: string | null;
  at: number;
};

export function conflictOf(
  op: Op,
  result: Extract<OpResult, { conflict: unknown }>,
): Conflict | undefined {
  const payload = op.payload as Payload;
  if (payload.action !== "attendance-mark") return undefined;
  return {
    opId: op.opId,
    gameId: payload.gameId,
    personId: payload.personId,
    mine: payload.status,
    madeAt: op.at,
    current: result.conflict.current as unknown as AttendanceRow,
    by: result.conflict.by,
    at: result.conflict.at,
  };
}

/** Replace: a new operation for the value this device chose last, sent on the version the device holds when it goes out. */
export const replacement = (
  conflict: Conflict,
  mine = conflict.mine,
): MarkPayload => ({
  action: "attendance-mark",
  gameId: conflict.gameId,
  personId: conflict.personId,
  status: mine,
  expectedVersion: conflict.current.version,
  deviceAt: Date.now(),
  base: "current",
});

export const MARK_WORDS: Record<Attendance, string> = {
  here: "Here",
  late: "Late",
  no_show: "No-show",
  excused: "Excused",
};
export const markWord = (status: Mark) =>
  status ? MARK_WORDS[status] : "not marked";

const kindOf = (slot: string) =>
  slot.startsWith("L")
    ? "line"
    : slot.startsWith("P")
      ? "pair"
      : slot.startsWith("G")
        ? "goal"
        : slot.startsWith("SC")
          ? "scratch"
          : slot.startsWith("UN")
            ? "unplaced"
            : "spare";
const ORDER = ["goal", "line", "pair", "spare", "unplaced"];
const lineOf = (slot: string) => Number(/^[LPG](\d+)/.exec(slot)?.[1] ?? 0);
const within = (slot: string) =>
  /W1$/.test(slot)
    ? 0
    : /C$/.test(slot)
      ? 1
      : /W2$/.test(slot)
        ? 2
        : /L$/.test(slot)
          ? 0
          : 1;

export type RollRow = {
  person: Person;
  position: string | null;
  runningLateAt: number | null;
  answer: string | null;
};
export type RollGroup = { title: string; rows: RollRow[] };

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
    .filter((slot) => slot.personId && kindOf(slot.slot) !== "scratch")
    .sort(
      (a, b) =>
        ORDER.indexOf(kindOf(a.slot)) - ORDER.indexOf(kindOf(b.slot)) ||
        lineOf(a.slot) - lineOf(b.slot) ||
        within(a.slot) - within(b.slot) ||
        a.slot.localeCompare(b.slot),
    );
  for (const slot of slots) {
    const kind = kindOf(slot.slot);
    const title =
      kind === "goal"
        ? "Goalie"
        : kind === "line"
          ? `Line ${lineOf(slot.slot)}`
          : kind === "pair"
            ? `Pair ${lineOf(slot.slot)}`
            : kind === "spare"
              ? "Spare"
              : "Not placed";
    add(
      title,
      row(
        slot.personId as string,
        slot.position === "X" ? null : slot.position,
      ),
    );
  }
  // Without a lineup the roll call is everyone who answered In.
  if (!game.roster)
    for (const answer of game.answers)
      if (answer.status === "in") add("In", row(answer.personId, null));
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
    rest("out", "Out"),
    rest("maybe", "Maybe"),
    rest(null, "No reply"),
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
});

/** One stale-page answer fetches a fresh token and sends once more before anyone sees it. */
export async function sendFresh<T>(
  attempt: () => Promise<T>,
  refresh: () => Promise<unknown>,
): Promise<T> {
  try {
    return await attempt();
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== "stale-page")
      throw error;
    await refresh();
    return attempt();
  }
}

const rowKey = (gameId: string, personId: string) => `${gameId}:${personId}`;

/**
 * The queue listeners of the Game Day screen, without React: a row in conflict
 * blocks only its own ops until Keep or Replace, every answer is folded into
 * the cached game before the next op goes out, and the op chained to a saved
 * one is rewritten to the version that answer gave.
 */
export function gamedayWiring(deps: {
  game(gameId: string): Game | undefined;
  setGame(gameId: string, update: (game: Game) => Game): void;
  queue(): { ops(): Op[]; update(op: Op): Promise<void> } | undefined;
  /** Rows in conflict; `conflicts` below keeps it in step with the review store. */
  conflicted: Set<string>;
  saveConflict(record: Op): Promise<void>;
  now(): number;
  counts: { saved: number; conflicted: number };
}) {
  return {
    blocked(op: Op) {
      const payload = op.payload as Payload;
      return (
        payload.action === "attendance-mark" &&
        deps.conflicted.has(rowKey(payload.gameId, payload.personId))
      );
    },
    prepare(op: Op) {
      const payload = op.payload as Payload;
      return wirePayload(payload, deps.game(payload.gameId));
    },
    async onResult(op: Op, result: unknown) {
      const payload = op.payload as Payload;
      const body = result as OpResult;
      if ("conflict" in body) {
        deps.counts.conflicted += 1;
        deps.setGame(payload.gameId, (game) =>
          applyConflict(game, payload, body),
        );
        const conflict = conflictOf(op, body);
        if (!conflict) return;
        // Blocks the row before the next op goes out, then keeps it across a reload.
        deps.conflicted.add(rowKey(conflict.gameId, conflict.personId));
        await deps.saveConflict(reviewRecord(op, conflict, deps.now()));
        return;
      }
      deps.counts.saved += 1;
      deps.setGame(payload.gameId, (game) => applySaved(game, payload, body));
      const queue = deps.queue();
      for (const next of followers(op, body, queue?.ops() ?? []))
        await queue?.update(next);
    },
  };
}

/** The rows in conflict, as the wiring reads them. */
export const conflictRows = (conflicts: Conflict[]) =>
  new Set(conflicts.map((item) => rowKey(item.gameId, item.personId)));
