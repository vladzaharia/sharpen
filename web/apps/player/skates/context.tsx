import { createContext, useContext, useEffect } from "react";
import type { Hollow } from "../../../client";
import type {
  PlayerGameRow,
  PlayerSharpening,
  Read,
  SharpeningReservation,
  SharpeningSession,
} from "../api";
import { opponentOf } from "../next/words";
import { weekday, weekdayLong } from "../shared";
import type { SkateEntry } from "../skate-log";
import type { LogState } from "./use-skate-log";

/** What stands under the ice. */
export type Deck =
  | { is: "home" }
  | { is: "reserve"; sessionId: string }
  /** With a slot, the hollow of that slot; without one, the hollow for the next. */
  | {
      is: "change";
      sessionId: string;
      slot: SharpeningReservation | null;
      /** Opened while reserving, so going back returns there. */
      from?: "reserve";
    }
  | { is: "request" };

/** What lies over the page: the log and its forms. */
export type Sheet =
  | { is: "log" }
  | { is: "skate"; entry?: SkateEntry; pairId?: string }
  | { is: "link"; entry?: SkateEntry; pairId?: string }
  | { is: "pair"; pairId?: string; next?: "skate" };

/** What the shop said no to, and about which session or hollow. */
export type Refusal = { words: string; about: string; session?: string };

export type Skates = {
  data: Read<PlayerSharpening>;
  now: number;
  zone: string;
  /** The zone is not the server's word for sure, so a typed time names it. */
  namesZone?: boolean;
  log: LogState;
  /** The pair in the holder. */
  pairId: string | undefined;
  hold: (pairId: string) => void;
  /** Slots of mine, soonest first. */
  booked: SharpeningReservation[];
  /** Sessions without a slot of mine, soonest first. */
  sessions: SharpeningSession[];
  /** What the shop has on the wheel. */
  available: Hollow[];
  /** The hollow under this pair, by its id, when it is known. */
  onSkates: string | null;
  /** The hollow a slot is taken with. */
  want: string;
  setWant: (hollow: string) => void;
  /** Said by the person when the shop does not know it. */
  told: string;
  setTold: (hollow: string) => void;
  /** Games by id, for the names of what was skated. */
  games: Map<string, PlayerGameRow>;
  deck: Deck;
  go: (deck: Deck) => void;
  /** What a deck sends is still on its way: nothing leaves it. */
  busy: boolean;
  setBusy: (busy: boolean) => void;
  /** Stands over the buttons until something else is chosen. */
  refusal: Refusal | null;
  setRefusal: (refusal: Refusal | null) => void;
  open: (sheet: Sheet) => void;
  cancel: (slot: SharpeningReservation) => void;
};

const Shared = createContext<Skates | null>(null);
export const SkatesProvider = Shared.Provider;
export function useSkates(): Skates {
  const skates = useContext(Shared);
  if (!skates) throw new Error("My skates is not mounted");
  return skates;
}

/** A session the shop has said I can no longer have, and why. */
export type Ended = SharpeningSession & { ended?: string };

export const bookable = (session: Ended, now: number) =>
  !session.ended &&
  !session.closed &&
  !session.full &&
  (session.opensAt === null || session.opensAt <= now);

/** The next session a slot can be reserved in now. */
export const nextOpening = ({ available, sessions, now }: Skates) =>
  available.length
    ? sessions.find((session) => bookable(session, now))
    : undefined;

/** The time I would get, when it is certain: nobody has a slot yet, and my
    hollow stays, so the first one is the start itself. A changed hollow goes last. */
export const firstSlot = (
  session: SharpeningSession,
  { onSkates, want }: Pick<Skates, "onSkates" | "want">,
) =>
  session.free === session.capacity && want && want === onSkates
    ? session.startsAt
    : null;

/** A session goes by its game, by its own words, or by its day. */
export function sessionName(session: SharpeningSession, zone: string) {
  if (session.game) return session.game.opponent ?? session.game.teamName;
  const long = weekdayLong(session.startsAt, zone);
  const own = session.description?.trim();
  return own && own !== weekday(session.startsAt, zone) ? own : long;
}

/** What was skated, in a word or two. */
export function entryName(entry: SkateEntry, games: Skates["games"]) {
  if (entry.kind === "practice") return "Practice";
  if (entry.kind === "outing") return "Skate";
  if (entry.kind === "cut") return "Sharpening";
  const game = games.get(entry.ref);
  return game?.opponent ? opponentOf(game) : "Game";
}

/** Holds the way back while a deck sends what it asks. */
export function useHeld(busy: boolean) {
  const { setBusy } = useSkates();
  useEffect(() => {
    setBusy(busy);
    return () => setBusy(false);
  }, [busy, setBusy]);
}
