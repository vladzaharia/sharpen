import { HOLLOW_CHANGE_PASSES } from "../../../src/copy";
import { bookingOutcome } from "../../../src/sharpening/work";
import type { Job } from "../../../src/shell/jobs";
import type { EventRoster, SharpeningEvents } from "../../client";

export type OtherSession = SharpeningEvents["events"][number];
export type BenchJob =
  | (Job & { kind: "pair"; player: string; booked: boolean })
  | (Job & { kind: "walkin" })
  | (Job & { kind: "done" })
  | (Job & { kind: "empty" })
  | (Job & { kind: "session"; session: OtherSession });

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
  return { changed, least, start: Math.max(least, usual) };
}

type Skate = {
  user_id: string;
  name: string;
  number: string | null;
};
/** Everybody of the session who wears this number. */
export function wearing(event: EventRoster, number: string): Skate[] {
  const seen = new Map<string, Skate>();
  for (const entry of [
    ...event.reservations,
    ...event.walkIns,
    ...event.walkups,
  ])
    if (entry.number === number && !seen.has(entry.user_id))
      seen.set(entry.user_id, entry);
  return [...seen.values()];
}

/** The passes field once it is left: empty goes back to the usual count. */
export function leftPasses(typed: string | undefined, least: number) {
  if (!typed) return undefined;
  return String(Math.min(MOST_PASSES, Math.max(least, Number(typed))));
}
