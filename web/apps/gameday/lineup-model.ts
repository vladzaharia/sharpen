import { SCRATCH } from "../../../src/copy";
import {
  type Conflict,
  type Game,
  type MethodPayload,
  type MovePayload,
  markPhrase,
  type Payload,
} from "./ops";

type Slot = NonNullable<Game["roster"]>["slots"][number];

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
const ORDER = ["goal", "line", "pair", "spare", "unplaced", "scratch"];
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

export const slotTitle = (slot: string) => {
  const kind = kindOf(slot);
  return kind === "goal"
    ? "Goalie"
    : kind === "line"
      ? `Line ${lineOf(slot)}`
      : kind === "pair"
        ? `Pair ${lineOf(slot)}`
        : kind === "spare"
          ? "Spare"
          : kind === "scratch"
            ? SCRATCH
            : "Not placed";
};

export type LineupRow = {
  slot: string;
  personId: string | null;
  position: string | null;
  /** A move waiting to be sent changed this place. */
  queued: boolean;
};
export type LineupGroup = { title: string; rows: LineupRow[] };

/**
 * The lineup as the device sees it: the saved places with every unsent move
 * applied in order. The revision is never guessed: it is the one the server
 * last answered; a queued move is chained to the change before it instead.
 */
export function effectiveLineup(game: Game, ops: { payload: object }[]) {
  const slots = new Map<string, Slot & { queued: boolean }>(
    (game.roster?.slots ?? []).map((slot) => [
      slot.slot,
      { ...slot, queued: false },
    ]),
  );
  const revision = game.roster?.revision ?? null;
  for (const { payload } of ops) {
    const op = payload as Payload;
    if (op.action !== "roster-move" || op.gameId !== game.id) continue;
    // Answered already: the saved lineup moved past the revision it was sent on.
    if (
      !(op as { after?: string }).after &&
      revision !== null &&
      op.expectedRevision !== null &&
      op.expectedRevision < revision
    )
      continue;
    const from = slots.get(op.from);
    const to = slots.get(op.to);
    if (!from || !to) continue;
    const mover = from.personId;
    from.personId = to.personId;
    to.personId = mover;
    from.queued = true;
    to.queued = true;
  }
  const groups = new Map<string, LineupGroup>();
  const ordered = [...slots.values()].sort(
    (a, b) =>
      ORDER.indexOf(kindOf(a.slot)) - ORDER.indexOf(kindOf(b.slot)) ||
      lineOf(a.slot) - lineOf(b.slot) ||
      within(a.slot) - within(b.slot) ||
      a.slot.localeCompare(b.slot),
  );
  for (const slot of ordered) {
    const kind = kindOf(slot.slot);
    // Spare, Not placed and Scratch list people only; the open places are for lines, pairs and the goalie.
    if (!slot.personId && !["line", "pair", "goal"].includes(kind)) continue;
    const title = slotTitle(slot.slot);
    const group = groups.get(title) ?? { title, rows: [] };
    group.rows.push({
      slot: slot.slot,
      personId: slot.personId,
      position: slot.position === "X" ? null : slot.position,
      queued: slot.queued,
    });
    groups.set(title, group);
  }
  return { groups: [...groups.values()], revision };
}

/** A move as the person asks for it; the queue stamps the revision when it is queued. */
export const moveOp = (game: Game, from: string, to: string): MovePayload => ({
  action: "roster-move",
  gameId: game.id,
  from,
  to,
  expectedRevision: game.roster?.revision ?? null,
});

export type AnswerState = {
  status: string;
  version: number | null;
  queued: boolean;
};

/** Each player's answer with the unsent answers made for them applied; the version stays the one the server answered. */
export function effectiveAnswers(game: Game, ops: { payload: object }[]) {
  const answers = new Map<string, AnswerState>(
    game.answers.map((a) => [
      a.personId,
      { status: a.status, version: a.version, queued: false },
    ]),
  );
  for (const { payload } of ops) {
    const op = payload as Payload;
    if (op.action !== "availability-for" || op.gameId !== game.id) continue;
    const before = answers.get(op.personId);
    answers.set(op.personId, {
      status: op.status,
      version: before?.version ?? null,
      queued: true,
    });
  }
  return answers;
}

export const ANSWER_WORDS: Record<string, string> = {
  in: "In",
  maybe: "Maybe",
  out: "Out",
  scratch: "Out",
};
export const answerWord = (status: string | null | undefined) =>
  (status && ANSWER_WORDS[status]) || "No reply";
/** The answer as it reads inside a sentence. */
const ANSWER_PHRASES: Record<string, string> = {
  in: "in",
  maybe: "maybe",
  out: "out",
  scratch: "out",
};
export const answerPhrase = (status: string | null | undefined) =>
  (status && ANSWER_PHRASES[status]) || "no reply";

export type GameAlert = Game["alerts"][number];
/** The alerts the Lineup tab shows as banners. */
export const BANNER_KINDS = [
  "late-out",
  "late-in",
  "goalie-out",
  "below-min",
  "sheet-differs",
] as const;
export const bannerAlerts = (game: Game) =>
  game.alerts.filter((alert) =>
    (BANNER_KINDS as readonly string[]).includes(alert.kind),
  );

/** What someone else did, and what this device tried, for one conflict as the review shows it. */
export function conflictWords(conflict: Conflict, game: Game) {
  const name = (id: string | null | undefined) =>
    (id && game.people.find((person) => person.id === id)?.name) || "Nobody";
  const by = conflict.by ?? "Someone";
  if (conflict.kind === "answer")
    return {
      title: name(conflict.personId),
      theirs: `${by} answered ${answerPhrase(conflict.current?.status)}`,
      mine: `You answered ${answerPhrase(conflict.mine)}`,
      keep: "Keep",
      replace: "Replace",
    };
  if (conflict.kind === "mvp")
    return {
      title: "MVP",
      theirs: `${by} chose ${name(conflict.current?.personId)}`,
      mine: `You chose ${name(conflict.mine)}`,
      keep: "Keep",
      replace: "Replace",
    };
  if (conflict.kind === "roster") {
    const change = conflict.mine;
    const seen = new Map(
      (conflict.seen ?? []).map((slot) => [slot.slot, slot.personId]),
    );
    const slots = game.roster?.slots ?? [];
    const slot = (id: string) =>
      seen.get(id) ?? slots.find((item) => item.slot === id)?.personId;
    const mine =
      change.action === "roster-move"
        ? `You moved ${name(slot(change.from) ?? slot(change.to))} to ${slotTitle(change.to)}`
        : change.action === "roster-publish"
          ? "You posted the lineup"
          : change.action === "roster-update"
            ? "You updated the lineup"
            : "You rebuilt the lineup";
    // Who now sits in a place they did not hold when this change was made.
    const was = new Map(
      (conflict.seen ?? []).flatMap((item) =>
        item.personId ? [[item.personId, item.slot] as const] : [],
      ),
    );
    const moved = conflict.seen
      ? slots.filter(
          (item) =>
            item.personId &&
            was.has(item.personId) &&
            slotTitle(was.get(item.personId) as string) !==
              slotTitle(item.slot),
        )
      : [];
    const theirs = moved.length
      ? `${by} moved ${moved
          .map((item) => `${name(item.personId)} to ${slotTitle(item.slot)}`)
          .join(", ")}`
      : `${by} changed the lineup`;
    return { title: "Lineup", theirs, mine, keep: "Discard", replace: "Retry" };
  }
  return {
    title: name(conflict.personId),
    theirs: `${by} marked ${markPhrase(conflict.current.status)}`,
    mine: `You marked ${markPhrase(conflict.mine)}`,
    keep: "Keep",
    replace: "Replace",
  };
}

/** The lineup method change for this game: its draft takes it now. */
export const methodOp = (
  game: Game,
  method: MethodPayload["method"],
): MethodPayload => ({
  action: "lineup-method",
  gameId: game.id,
  teamId: game.teamId,
  method,
});

/**
 * The method the control shows: the saved one with the last unsent change for
 * this game applied. `queued` is true while that change has not been saved.
 */
export function effectiveMethod(
  game: Game,
  ops: { payload: object }[],
): { method: MethodPayload["method"]; queued: boolean } | null {
  if (!game.method) return null;
  const last = ops
    .map(({ payload }) => payload as Payload)
    .filter((op) => op.action === "lineup-method" && op.gameId === game.id)
    .at(-1) as MethodPayload | undefined;
  return last
    ? { method: last.method, queued: true }
    : { method: game.method, queued: false };
}
