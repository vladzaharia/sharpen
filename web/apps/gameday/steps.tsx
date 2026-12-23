import { ROLL_CALL_BEFORE } from "../../../src/team/timing";
import { useSessionClock } from "../../session-clock";
import type { Game } from "./ops";
import { START_WINDOW_MS } from "./roll-bar";

export type GameStep = "lineup" | "roll" | "after";
export const STEPS: { key: GameStep; label: string }[] = [
  { key: "lineup", label: "Lineup" },
  { key: "roll", label: "Roll call" },
  { key: "after", label: "Wrap-up" },
];
export const isGameStep = (value: unknown): value is GameStep =>
  STEPS.some(({ key }) => key === value);

/** What a tour points at on the way to a page of the game. */
export const stepAnchor = (step: Exclude<GameStep, "lineup">) => ({
  "data-tour": step === "roll" ? "gd-step-roll" : "gd-step-after",
});

const MINUTE = 60;
/** Roll call is the step from 90 minutes before the start, and a game with no end time lasts 90 minutes. */
const LEAD = 90 * MINUTE;
const LENGTH = 90 * MINUTE;

/** When Roll call and Wrap-up begin, in seconds; used for the default step and the notes under each step. */
export function stepStarts(game: { startsAt: number; endsAt?: unknown }) {
  return {
    roll: game.startsAt - LEAD,
    after:
      typeof game.endsAt === "number" ? game.endsAt : game.startsAt + LENGTH,
  };
}

/** Roster edits share roll call's opening. Requests and planning may start earlier. */
export function useGameTime(game: Game) {
  const { roll, after } = stepStarts(game);
  const opens = game.startsAt - ROLL_CALL_BEFORE;
  const now = useSessionClock(
    [
      { startsAt: game.startsAt, endsAt: after },
      { startsAt: opens },
      { startsAt: game.startsAt - START_WINDOW_MS / 1000 },
      { startsAt: roll },
    ],
    game.timeZone,
    game.serverClock,
    true,
  );
  const beforeStart = game.status === "scheduled" && now < game.startsAt;
  return {
    nowMs: now * 1000,
    opens,
    beforeStart,
    lineupOpen: beforeStart && now >= opens,
  };
}

/** Lineup until 90 minutes before the start, Roll call until the game ends, then Wrap-up. */
export function defaultStep(
  game: { startsAt: number; endsAt?: unknown },
  nowMs: number,
): GameStep {
  const now = nowMs / 1000;
  const { roll, after } = stepStarts(game);
  if (now < roll) return "lineup";
  return now < after ? "roll" : "after";
}
