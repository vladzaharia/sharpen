import type {
  Attendance,
  GamedaySnapshot,
  OpResult,
} from "../../../src/team/gameday";
import { defaultClassify, type Outcome } from "../queue-controller";
import type { Op } from "../queue-store";

export type Game = GamedaySnapshot & {
  timeZone: string;
  csrf: string;
  guildId: string;
};
export type Today = {
  date: string;
  games: GamedaySnapshot[];
  timeZone: string;
  csrf: string;
  guildId: string;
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

export type RowState = {
  status: Mark;
  /** The version a next write is based on; null while the person has no row. */
  version: number | null;
  /** A change not yet saved on the server. */
  queued: boolean;
};

/**
 * The marks as the device sees them: the saved rows with every unsent
 * operation applied in order. An applied write adds 1 to the version, the
 * first one inserts it at 0.
 */
export function effectiveMarks(
  rows: Pick<AttendanceRow, "personId" | "status" | "version">[],
  ops: { payload: object }[],
  gameId: string,
  lineup: string[],
) {
  const marks = new Map<string, RowState>();
  for (const row of rows)
    marks.set(row.personId, {
      status: row.status,
      version: row.version,
      queued: false,
    });
  const write = (personId: string, status: Mark) => {
    const before = marks.get(personId);
    marks.set(personId, {
      status,
      version: before?.version == null ? 0 : before.version + 1,
      queued: true,
    });
  };
  for (const { payload } of ops) {
    const op = payload as Payload;
    if (op.gameId !== gameId) continue;
    if (op.action === "attendance-mark") write(op.personId, op.status);
    else if (op.action === "attendance-all-showed")
      for (const id of lineup)
        if (!marks.get(id)?.status)
          write(id, op.noShow.includes(id) ? "no_show" : "here");
  }
  return marks;
}

/** A saved result folded into the cached game: the row the server holds now. */
export function applySaved(game: Game, payload: Payload, result: OpResult) {
  if (!("saved" in result)) return game;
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
      rollCall: { by: confirmed.by, at: confirmed.at },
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

/** Replace: a new operation for the value this device chose, based on the version the server holds now. */
export const replacement = (conflict: Conflict): MarkPayload => ({
  action: "attendance-mark",
  gameId: conflict.gameId,
  personId: conflict.personId,
  status: conflict.mine,
  expectedVersion: conflict.current.version,
  deviceAt: Date.now(),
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
