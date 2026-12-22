import { createContext, useContext } from "react";
import type { BlockProps } from "../../../../packages/ui/src";
import type { Paint } from "../../../../packages/ui/src/paint";
import type { AnnouncementChange } from "../announcement-queue";
import type { Home } from "../data";
import type { useDuties } from "../duties";
import type { ScreenProps } from "../frame";
import type { useGameActions } from "../game-actions";
import type { DayGame, RallyJob, Roll } from "../jobs";
import type { AnswerStatus } from "../ops";
import type { GoalieAsk } from "./ask";

/** The game of today, with what a Captain can do about it. */
export type Night = {
  props: ScreenProps;
  game: DayGame;
  roll: Roll;
  duties: ReturnType<typeof useDuties>;
  ask: GoalieAsk;
  acts: ReturnType<typeof useGameActions>;
  findGoalie(): void;
  announce(change: AnnouncementChange): void;
  give(duty: string): void;
  mark(person: string, status: AnswerStatus): void;
};
export type Day = {
  home: Home;
  guild: string;
  online: boolean;
  /** Epoch seconds, by the server's clock. */
  now: number;
  zone: string;
  /** The team has Hone+. */
  plus: boolean;
  night?: Night;
};
const DayContext = createContext<Day | null>(null);
export const DayProvider = DayContext.Provider;
export function useDay() {
  const day = useContext(DayContext);
  if (!day) throw new Error("Outside of Next");
  return day;
}
export function useNight() {
  const { night } = useDay();
  if (!night) throw new Error("No game today");
  return night;
}

/** What a job looks like: its paint and its two lines. */
export type Look = Pick<BlockProps, "shut" | "opened" | "quiet"> & {
  paint: Paint;
};
export type JobOf<Kind extends RallyJob["kind"]> = Extract<
  RallyJob,
  { kind: Kind }
>;
