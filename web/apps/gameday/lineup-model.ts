import {
  gameDaySlotOrder,
  onIce,
  slotKind,
  slotTitle,
} from "../../../src/team/lineup-slots";
import {
  type Conflict,
  type Game,
  type MethodPayload,
  type MovePayload,
  markPhrase,
  type Payload,
} from "./ops";

type Slot = NonNullable<Game["roster"]>["slots"][number];

export { slotTitle } from "../../../src/team/lineup-slots";

export type LineupRow = {
  slot: string;
  personId: string | null;
  position: string | null;
  /** A move waiting to be sent changed this place. */
  queued: boolean;
};
export type LineupGroup = { title: string; rows: LineupRow[] };

/** The place the server will make for one more spare or scratched player. */
function offIce(slots: Map<string, unknown>, to: string) {
  const prefix = to === "spare" ? "S" : "SC";
  let n = 1;
  while (slots.has(`${prefix}${n}`)) n++;
  return {
    slot: `${prefix}${n}`,
    position: "X",
    personId: null as string | null,
    queued: false,
  } as Slot & { queued: boolean };
}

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
    if (!from?.personId) continue;
    const off = op.to === "spare" || op.to === "scratch";
    const to = off ? offIce(slots, op.to) : slots.get(op.to);
    if (!to || (off && slotKind(from.slot) === op.to)) continue;
    const mover = from.personId;
    from.personId = to.personId;
    to.personId = mover;
    from.queued = true;
    to.queued = true;
    slots.set(to.slot, to);
    // A place off the ice is there for one person and goes with them.
    if (!from.personId && !onIce(from.slot)) slots.delete(from.slot);
  }
  const groups = new Map<string, LineupGroup>();
  const ordered = [...slots.values()].sort((a, b) =>
    gameDaySlotOrder(a.slot, b.slot),
  );
  for (const slot of ordered) {
    const kind = slotKind(slot.slot);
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
  waiting?: boolean;
  version: number | null;
  queued: boolean;
};

/** Each player's answer with the unsent answers made for them applied; the version stays the one the server answered. */
export function effectiveAnswers(game: Game, ops: { payload: object }[]) {
  const answers = new Map<string, AnswerState>(
    game.answers.map((a) => [
      a.personId,
      {
        status: a.status,
        version: a.version,
        queued: false,
        ...(a.waiting ? { waiting: true } : {}),
      },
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

/** An open goal already says a goalie is out. One who dropped out can still stand in net: then this is the only way to it. */
export const stripAlerts = (alerts: GameAlert[], goalOpen: boolean) =>
  alerts.filter(({ kind }) => kind !== "goalie-out" || !goalOpen);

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
    return {
      title: "Lineup",
      theirs,
      mine,
      keep: "Discard",
      replace: "Try again",
    };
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
  method: NonNullable<MethodPayload["method"]>,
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
): {
  method: NonNullable<MethodPayload["method"]>;
  queued: boolean;
  lineupEnabled?: boolean;
  matchPositions?: boolean;
} | null {
  if (!game.method) return null;
  const choices = {
    method: game.method,
    lineupEnabled: game.lineupEnabled,
    matchPositions: game.matchPositions,
    queued: false,
  };
  for (const { payload } of ops) {
    const patch = payload as Payload;
    if (patch.action !== "lineup-method" || patch.gameId !== game.id) continue;
    if (game.honeEnabled === false && patch.method !== undefined) continue;
    choices.method = patch.method ?? choices.method;
    choices.lineupEnabled = patch.lineupEnabled ?? choices.lineupEnabled;
    choices.matchPositions = patch.matchPositions ?? choices.matchPositions;
    choices.queued = true;
  }
  return choices;
}
