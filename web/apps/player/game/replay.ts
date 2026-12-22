import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { move } from "../../../../packages/ui/src";
import { feel } from "../../../../packages/ui/src/feel";
import { unseen, whileSeen } from "../../../../packages/ui/src/motion";
import { type GoalStep, spread } from "./goals";
import { clockAt } from "./lead";

const LONG = 3300;

/** Plays the goals along the sheet: the clock runs, and each goal lands at its own time.
 * `shown` counts the goals that fell. It is null when nothing plays. */
export function useReplay({
  steps,
  board,
  auto,
  onEnd,
}: {
  steps: GoalStep[];
  board: RefObject<HTMLElement | null>;
  /** Plays once by itself. */
  auto: boolean;
  onEnd: () => void;
}) {
  const [shown, setShown] = useState<number | null>(() =>
    auto && steps.length > 0 && !unseen() ? 0 : null,
  );
  const [time, setTime] = useState(1);
  const sheet = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLElement>(null);
  const latest = useRef({ steps, onEnd });
  latest.current = { steps, onEnd };
  const playing = shown !== null;

  const end = useCallback(() => {
    setShown(null);
    latest.current.onEnd();
  }, []);
  const stop = useCallback(() => setShown(null), []);
  const start = useCallback(() => {
    if (unseen()) return end();
    setShown(0);
    setTime((before) => before + 1);
  }, [end]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new `time` plays it again.
  useLayoutEffect(() => {
    if (!playing) return;
    const { steps } = latest.current;
    const at = spread(steps);
    const began = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      const x = Math.min(100, Math.max(0, ((now - began) / LONG) * 100));
      sheet.current?.style.setProperty("--now", String(x));
      if (clock.current) clock.current.textContent = clockAt(steps, at, x);
      setShown(at.filter((place) => place <= x).length);
      if (x < 100) frame = requestAnimationFrame(draw);
      else end();
    };
    draw(began);
    const release = whileSeen(end);
    return () => {
      cancelAnimationFrame(frame);
      release();
    };
  }, [playing, time, end]);

  // The goal that just fell hops onto its step, and its crest beats once.
  useEffect(() => {
    if (!shown) return;
    const step = latest.current.steps[shown - 1];
    const goal = sheet.current?.querySelector(`[data-goal="${shown - 1}"] > *`);
    const crest = board.current?.querySelector(
      `[data-side="${step?.ours ? "home" : "away"}"] .ui-score-entry__crest > *`,
    );
    feel("tick");
    if (goal)
      move(
        goal,
        [
          { translate: "0 -12px", opacity: 1, offset: 0.55 },
          { translate: "0 0", opacity: 1 },
        ],
        { from: { translate: "0 34px", opacity: 0 }, ms: 380 },
      );
    if (crest)
      move(crest, [{ scale: "1.16", offset: 0.35 }, { scale: "1" }], {
        from: { scale: "1" },
        ms: 360,
      });
  }, [shown, board]);

  return { shown, playing, start, stop, sheet, clock };
}
