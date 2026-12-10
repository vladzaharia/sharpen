import { SCRATCH } from "../../../src/copy";
import type { Game, MovePayload, Payload } from "./ops";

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
  status ? (ANSWER_WORDS[status] ?? status) : "No reply";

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
