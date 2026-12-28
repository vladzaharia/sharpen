import { HOLLOW_CHANGE_PASSES } from "../../../src/copy";
import {
  bookingOutcome,
  ringCycles,
  sessionReview,
} from "../../../src/sharpening/work";
import type { Job } from "../../../src/shell/jobs";
import {
  ApiError,
  type EventRoster,
  type SharpeningEvents,
} from "../../client";

export type OtherSession = SharpeningEvents["events"][number];
export type BenchJob =
  | (Job & { kind: "pair"; player: string; booked: boolean })
  | (Job & { kind: "walkin" })
  | (Job & { kind: "done" })
  | (Job & { kind: "empty" })
  | (Job & { kind: "session"; session: OtherSession });

export type Waiting =
  | (EventRoster["reservations"][number] & { booked: true })
  | (EventRoster["walkIns"][number] & { booked: false });

export function waitingOf(event: EventRoster, player: string) {
  const booking = event.reservations.find(({ user_id }) => user_id === player);
  if (booking) return { ...booking, booked: true } as Waiting;
  const walkIn = event.walkIns.find(({ user_id }) => user_id === player);
  return walkIn && ({ ...walkIn, booked: false } as Waiting);
}

/** A Walk-in of the session with an outcome, which only a correction turns round. */
export function walkedOf(event: EventRoster, player: string) {
  const mine = ({ user_id }: { user_id: string }) => user_id === player;
  const cut = event.walkups.find(mine);
  if (cut?.completed_at)
    return { completedAt: cut.completed_at, sharpened: true };
  const left = event.walkIns.find(mine);
  return left?.completed_at
    ? { completedAt: left.completed_at, sharpened: false }
    : undefined;
}

/** Who is next on the bench, in the server's order. */
export function nextWaiting(event: EventRoster, except?: string) {
  const player = event.order.find((id) => id !== except);
  return player ? waitingOf(event, player) : undefined;
}

/** Between two labels: how far the session is, and who is next. The roster may not have been
 * read again since the record of `player`, or since its Undo. */
export function betweenLabels(
  event: EventRoster,
  player: string,
  undone: boolean,
) {
  const waits = !undone && event.order.includes(player);
  const { total, reviewed } = sessionReview(event);
  return {
    total,
    done: Math.min(total, reviewed + (waits ? 1 : 0)),
    next: nextWaiting(event, undone ? undefined : player),
  };
}

const PLACE = "bench";
export const WALK_IN_JOB = "walkin";
export const DONE_JOB = "done";

/** A pair keeps its id while it waits, whatever is before it. */
export const pairJob = (player: string) => `pair-${player}`;

const sessionJobs = (sessions: OtherSession[], after: number): BenchJob[] =>
  sessions.map((session, index) => ({
    id: `session-${session.id}`,
    kind: "session",
    place: PLACE,
    rank: after + index,
    session,
  }));

/** What stands on the bench: the pairs in the server's order, what is finished under them, and
 * the other sessions once this one has nothing left. */
export function benchJobs(
  event: EventRoster,
  sessions: OtherSession[],
  adding: boolean,
): BenchJob[] {
  const booked = new Set(
    event.reservations.map(({ user_id }) => String(user_id)),
  );
  const pairs: BenchJob[] = event.order.map((player, index) => ({
    id: pairJob(player),
    kind: "pair",
    place: PLACE,
    rank: 1 + index,
    player,
    booked: booked.has(player),
  }));
  const walkIn: BenchJob[] = adding
    ? [{ id: WALK_IN_JOB, kind: "walkin", place: PLACE, rank: 0 }]
    : [];
  const after = 1 + pairs.length;
  if (pairs.length)
    return [
      ...walkIn,
      ...pairs,
      ...(finishedWork(event).length
        ? [{ id: DONE_JOB, kind: "done", place: PLACE, rank: after } as const]
        : []),
    ];
  return [
    ...walkIn,
    finishedWork(event).length
      ? { id: DONE_JOB, kind: "done", place: PLACE, rank: after }
      : { id: "empty", kind: "empty", place: PLACE, rank: after },
    ...sessionJobs(sessions, after + 1),
  ];
}

export const walkInJobs = (sessions: OtherSession[]): BenchJob[] => [
  { id: WALK_IN_JOB, kind: "walkin", place: PLACE, rank: 0 },
  ...sessionJobs(sessions, 1),
];

export type Finished = {
  /** The booked pair’s place, which names its receipt. */
  slot?: number;
  player: string;
  name: string;
  number: string | null;
  letter?: "C" | "A";
  booked: boolean;
  sharpened: boolean;
  /** What was put on, and what was booked where that differs. */
  hollow: string;
  was?: string;
  passes?: number;
  at: number;
};

/** The work of this session that has an outcome, the last one first. */
export function finishedWork(event: EventRoster): Finished[] {
  const booked = event.reservations.flatMap((entry): Finished[] => {
    if (!entry.completed_at) return [];
    const hollow = entry.actual_hollow_id || entry.hollow_id;
    return [
      {
        player: entry.user_id,
        name: entry.name,
        number: entry.number,
        letter: entry.letter,
        booked: true,
        slot: entry.slot,
        sharpened: bookingOutcome(entry) === "sharpened",
        hollow,
        was: hollow === entry.hollow_id ? undefined : entry.hollow_id,
        passes: entry.actual_cycles_per_blade ?? undefined,
        at: entry.completed_at,
      },
    ];
  });
  const walkIns = event.walkups.map(
    (entry): Finished => ({
      player: entry.user_id,
      name: entry.name,
      number: entry.number,
      letter: entry.letter,
      booked: false,
      sharpened: true,
      hollow: entry.hollow_id,
      passes: entry.passes_per_blade ?? undefined,
      at: entry.completed_at ?? entry.created_at,
    }),
  );
  const left = event.walkIns.flatMap((entry): Finished[] =>
    entry.completed_at
      ? [
          {
            player: entry.user_id,
            name: entry.name,
            number: entry.number,
            letter: entry.letter,
            booked: false,
            sharpened: false,
            hollow: entry.hollow_id,
            at: entry.completed_at,
          },
        ]
      : [],
  );
  return [...booked, ...walkIns, ...left].sort((a, b) => b.at - a.at);
}

export const MOST_PASSES = 20;

/** What the work form asks of a pair: a new hollow takes at least ten passes. */
export function passRule({
  hollow,
  booked,
  hollowChange,
  current,
  usual,
}: {
  hollow: string;
  /** The hollow of the reservation. */
  booked?: string;
  hollowChange?: boolean;
  current?: string | null;
  /** The passes of the settings. */
  usual: number;
}) {
  const changed = hollow !== (booked || current || "");
  const least =
    changed || (!!booked && hollowChange) ? HOLLOW_CHANGE_PASSES : 1;
  // A booked change is said while its own hollow is picked, too.
  const warns = changed || (!!booked && !!hollowChange);
  return { changed, warns, least, start: Math.max(least, usual) };
}

/** The rings that will not last for the pairs that still wait, each with what those pairs take, in the order they are asked for. */
export function ringsShort(
  event: EventRoster,
  rings: { id: string; left: number }[],
  usual: number,
) {
  const needed = new Map<string, number>();
  for (const player of event.order) {
    const pair = waitingOf(event, player);
    if (!pair?.hollow_id) continue;
    const { start } = passRule({
      hollow: pair.hollow_id,
      booked: pair.hollow_id,
      hollowChange: !!pair.hollow_change,
      usual,
    });
    needed.set(
      pair.hollow_id,
      (needed.get(pair.hollow_id) ?? 0) + ringCycles(start),
    );
  }
  return [...needed].flatMap(([id, cycles]) => {
    const ring = rings.find((one) => one.id === id);
    return ring && cycles > ring.left
      ? [{ id, left: ring.left, needed: cycles }]
      : [];
  });
}

/** What moved on under the person before the press. From the press on nothing did: a pair that
 * is recorded is done, so its next read is expected to differ. */
export function movedUnder({
  sent,
  gone,
  reservation,
  ring,
  hollows,
}: {
  /** The record is on its way or saved. */
  sent: boolean;
  gone?: boolean;
  reservation?: boolean;
  ring?: boolean;
  hollows?: boolean;
}) {
  if (sent) return undefined;
  if (gone) return "gone";
  if (reservation) return "reservation";
  if (ring) return "ring";
  return hollows ? "hollows" : undefined;
}

/** Whether a ring has less life than the pair on it takes. It can still be recorded. */
export const runsShort = (
  ring: { remaining: number } | undefined,
  needed: number,
) => !!ring && (ring.remaining <= 0 || ring.remaining < needed);

/** The passes field once it is left: empty goes back to the usual count. */
export function leftPasses(typed: string | undefined, least: number) {
  if (!typed) return undefined;
  return String(Math.min(MOST_PASSES, Math.max(least, Number(typed))));
}

/** What was set on a pair, for the hollow that was booked then. */
export type Draft = {
  booked: string;
  passes?: string;
  hollow?: string;
  note?: string;
};
/** What is set on a pair, whatever it was booked at. */
export type PairSet = Omit<Draft, "booked">;
export function draftFor(kept: Draft | undefined, booked: string) {
  const changed = !!kept && kept.booked !== booked;
  return {
    draft: kept && !changed ? kept : ({ booked } as Draft),
    changed,
  };
}

const OUTCOMES = {
  sharpened: {
    said: (name: string) => `${name}, sharpened`,
    tone: "success",
    undoable: true,
  },
  skipped: {
    said: (name: string) => `${name}, not sharpened`,
    tone: "neutral",
    undoable: true,
  },
  removed: {
    said: (name: string) => `${name} is off the bench`,
    tone: "neutral",
    undoable: false,
  },
} as const;
export type Outcome = keyof typeof OUTCOMES;
export type Attempt = {
  input: Record<string, unknown> & { requestId: string };
  said: string;
  tone: "success" | "neutral";
  undoable: boolean;
  /** It was not acknowledged, so it may or may not have been recorded. */
  failed?: boolean;
  /** What it failed with, for its words. */
  error?: unknown;
};

/** One thing tried on a pair, with its own message. The same input again is the same request. */
export function attemptOf(
  kept: Attempt | undefined,
  outcome: Outcome,
  name: string,
  input: object,
): Attempt {
  const { said, tone, undoable } = OUTCOMES[outcome];
  const { requestId, ...before } = kept?.input ?? { requestId: "" };
  return {
    input: {
      ...input,
      requestId:
        requestId && JSON.stringify(before) === JSON.stringify(input)
          ? requestId
          : crypto.randomUUID(),
    },
    said: said(name),
    tone,
    undoable,
  };
}

/** No refusal came back, so what was sent may or may not have been recorded. */
export const lostAnswer = (error: unknown) =>
  !(error instanceof ApiError && error.status < 500);

/** Takes a record back. A lost answer offers the same request again. */
export function takeBack(
  send: (body: object) => Promise<unknown>,
  input: object,
  failed: (error: Error, again?: () => void) => void,
) {
  const body = { ...input, requestId: crypto.randomUUID() };
  const run = () => {
    void send(body).catch((error: Error) =>
      failed(error, lostAnswer(error) ? run : undefined),
    );
  };
  run();
}

/** The record of a pair. The bench and the pair page send the same, field for field, so that
 * what one of them lost the other sends again as the same request. */
export function recordInput({
  player,
  booking,
  eventId,
  walkedAt,
  skipped,
  correct,
  hollow,
  passes,
  changed,
  equipment,
  holes,
  profile,
  note,
}: {
  player: string;
  booking?: {
    session_id: string;
    slot: number;
    hollow_id?: string | null;
    completed_at?: number | null;
  };
  eventId?: string;
  /** When the Walk-in being corrected was recorded. */
  walkedAt?: number;
  skipped: boolean;
  correct: boolean;
  hollow: string;
  passes: number;
  changed: boolean;
  equipment?: {
    epoch?: number;
    rings?: { id: string; generation: number }[];
  } | null;
  /** The player’s hollows as the form has them. */
  holes: { current: string; preferred: string };
  profile: {
    current_hollow: string | null;
    preferred_hollow: string | null;
  };
  note?: string;
}) {
  return {
    action: booking ? "profile-complete" : "profile-sharpen",
    profileId: player,
    sessionId: booking?.session_id,
    slot: booking?.slot,
    expectedBookedHollow: booking?.hollow_id,
    expectedCompletedAt: booking ? (booking.completed_at ?? null) : walkedAt,
    eventId: booking ? undefined : eventId,
    hollow: skipped ? booking?.hollow_id : hollow,
    pairs: skipped ? 0 : undefined,
    correct,
    equipmentEpoch: equipment?.epoch,
    ringGeneration: skipped
      ? undefined
      : equipment?.rings?.find(({ id }) => id === hollow)?.generation,
    cyclesPerBlade: skipped ? 0 : passes,
    hollowChangeConfirmed: !skipped && changed,
    confirmProfileHollows:
      !skipped && Boolean(holes.current && holes.preferred),
    note,
    currentHollow: holes.current,
    preferredHollow: holes.preferred,
    expectedCurrentHollow: profile.current_hollow,
    expectedPreferredHollow: profile.preferred_hollow,
  };
}

/** Drops what was tried on a pair that is over: recorded, or gone from the order it was in. */
export function dropAttempts(
  kept: { attempts: Map<string, Attempt>; listed?: string[] },
  event: EventRoster,
) {
  const over = [
    ...(kept.listed ?? []),
    ...finishedWork(event).map(({ player }) => player),
  ];
  for (const player of over)
    if (!event.order.includes(player)) kept.attempts.delete(player);
  kept.listed = event.order;
}

/** What goes out. A second try is the first request itself, its id with it. */
export function requestOf(
  kept: Attempt | undefined,
  outcome: Outcome | "hollows",
  name: string,
  input: object,
): { input: object; tried?: Attempt } {
  if (outcome === "hollows" || "requestId" in input) return { input };
  const tried = attemptOf(kept, outcome, name, input);
  return { input: tried.input, tried };
}

type Skate = {
  user_id: string;
  name: string;
  number: string | null;
};
export const sessionPeople = (event: EventRoster): Skate[] => [
  ...event.reservations,
  ...event.walkIns,
  ...event.walkups,
];

/** Tells two people of one name and number apart, by the booked place of the one asked about. */
export function slotWord(event: EventRoster, person: Skate, among: Skate[]) {
  const twin = among.some(
    (other) =>
      other.user_id !== person.user_id &&
      other.name === person.name &&
      other.number === person.number,
  );
  const booking = event.reservations.find(
    ({ user_id }) => user_id === person.user_id,
  );
  return twin && booking ? `Slot ${booking.slot + 1}` : undefined;
}
/** Everybody of the session who wears this number. */
export function wearing(event: EventRoster, number: string): Skate[] {
  const seen = new Map<string, Skate>();
  for (const entry of sessionPeople(event))
    if (entry.number === number && !seen.has(entry.user_id))
      seen.set(entry.user_id, entry);
  return [...seen.values()];
}
