import { CircleQuestionMark, Timer } from "lucide-react";
import type { DayLook } from "./model";

/** What makes a row of the agenda wait: the person's word, or the clock. */
export type Waits = "answer" | "underway";

/** The words and the bar come from one state. */
export const asking = () => ({
  sign: <CircleQuestionMark aria-hidden />,
  text: "In or out?",
  waits: "answer" as const,
});

export const underway = () => ({
  sign: <Timer aria-hidden />,
  text: "In progress",
  waits: "underway" as const,
});

export const isUnderway = (
  { startsAt, endsAt }: { startsAt: number; endsAt: number },
  now: number,
) => now >= startsAt && now < endsAt;

export const waitsOf = ({ off, states }: DayLook) =>
  off ? undefined : states?.find(({ waits }) => waits)?.waits;
