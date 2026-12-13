import { type KeyboardEvent, useEffect, useRef } from "react";
import { ROLL_CALL_BEFORE } from "../../../src/team/timing";
import { useSessionClock } from "../../session-clock";
import { clock, dayLabel } from "../../team/format";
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

const MINUTE = 60;
/** Roll call is the step from 90 minutes before the start, and a game with no end time lasts 90 minutes. */
const LEAD = 90 * MINUTE;
const LENGTH = 90 * MINUTE;

/** When Roll call and Wrap-up begin, in seconds; the default step and the track both read these. */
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

export const STEP_PANEL_ID = "game-panel";

/** The step a key press moved to: each step draws its own frame, so focus follows to the new track. */
let focusStep: GameStep | null = null;

type StepGame = Pick<Game, "roster" | "startsAt" | "endsAt" | "timeZone">;

/** What each step says under its name: the lineup's state, then when the next two begin. */
function stepNote(step: GameStep, game: StepGame) {
  if (step === "lineup")
    return game.roster
      ? game.roster.state === "published"
        ? "Published"
        : "Draft"
      : "No lineup";
  const starts = stepStarts(game);
  const at = step === "roll" ? starts.roll : starts.after;
  const day = dayLabel(at, game.timeZone);
  const same = day === dayLabel(game.startsAt, game.timeZone);
  return same
    ? clock(at, game.timeZone)
    : `${day}, ${clock(at, game.timeZone)}`;
}

/** The track under the hero: three steps, the current one filled; arrow keys move between them. */
export function Steps({
  step,
  onStep,
  game,
  home,
}: {
  /** The tour leaves the board for the other anchors. */
  home?: boolean;
  step: GameStep;
  onStep: (step: GameStep) => void;
  game: StepGame;
}) {
  const list = useRef<HTMLOListElement>(null);
  const at = STEPS.findIndex(({ key }) => key === step);
  useEffect(() => {
    if (focusStep !== step) return;
    focusStep = null;
    list.current
      ?.querySelector<HTMLButtonElement>(`[data-step="${step}"]`)
      ?.focus();
  }, [step]);
  const onKey = (event: KeyboardEvent) => {
    const next =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? Math.min(at + 1, STEPS.length - 1)
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? Math.max(at - 1, 0)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? STEPS.length - 1
              : -1;
    const target = STEPS[next];
    if (!target) return;
    event.preventDefault();
    focusStep = target.key;
    onStep(target.key);
  };
  return (
    <nav className="gd-steps" aria-label="Steps">
      <ol ref={list} onKeyDown={onKey} style={{ "--at": at } as never}>
        {STEPS.map(({ key, label }, index) => (
          <li
            key={key}
            data-state={index < at ? "done" : index === at ? "now" : "next"}
          >
            <button
              type="button"
              data-step={key}
              data-tour={
                key === "lineup"
                  ? "gd-step-lineup"
                  : home
                    ? undefined
                    : key === "roll"
                      ? "gd-step-roll"
                      : "gd-step-after"
              }
              aria-current={key === step ? "step" : undefined}
              onClick={() => onStep(key)}
            >
              <strong>{label}</strong>
              <small>{stepNote(key, game)}</small>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
