import { createContext, type ReactNode, useContext } from "react";
import { clock } from "../../../../src/core/game-clock";
import type { Profile } from "../../../../src/profiles";
import { useSignal } from "../../../offline/signal";
import type { Attempt, Draft, OtherSession } from "../jobs";

/** The ways to a pair that stand outside the stack: the camera, the search, the code. */
export type BenchActions = {
  onScan: () => void;
  onFind: () => void;
  onImage: () => void;
  onCode: () => void;
  onSwitch: () => void;
  /** Opens the whole work form of a player. */
  pick: (profile: Profile) => void;
  /** The scanner shows a player of its own. */
  reviewing: boolean;
};
export type Bench = BenchActions & {
  zone: string;
  now: number;
  /** False when the session has closed or its state could not be read again. */
  canWork: boolean;
  /** What stands in the way of everything on this bench, with what puts it right. */
  fault?: ReactNode;
  add: () => void;
  cancelAdd: () => void;
  /** Brings a pair of this session up. */
  show: (player: string) => void;
  /** The page of one pair: its receipt, its correction, its hollows. */
  details: (player: string) => void;
  /** The same page at its correction, once an undo came too late. */
  correct: (player: string) => void;
  choose: (session: string) => void;
  sessions: OtherSession[];
  /** Passes, hollow and note set on a pair, kept while another one is open. */
  drafts: Map<string, Draft>;
  /** Shows a draft again that the page of the pair has changed. */
  redraw: () => void;
  edition: number;
  /** What was last tried on a pair, until it is acknowledged or refused. */
  attempts: Map<string, Attempt>;
};
export type { Draft };

const Context = createContext<Bench | undefined>(undefined);
export const BenchProvider = Context.Provider;
export function useBenchState() {
  const bench = useContext(Context);
  if (!bench) throw new Error("No bench around this part.");
  return bench;
}

export const useNeedsSignal = (reason: string) =>
  useSignal().on ? undefined : reason;

/** The digits and the half of the day, for the clock face. */
export function clockParts(seconds: number, zone: string) {
  const [time = "", half] = clock(seconds, zone).split(/\s+/u);
  return { time, suffix: half as "AM" | "PM" | undefined };
}
