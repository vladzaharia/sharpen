import { activeControl, controlLabels, type Log } from "./game-log";
import { replayClock, type Window } from "./timeline";
import { gaps } from "./way";

const hundredths = (seconds: number) => Math.round(seconds * 100) / 100;

/** What makes a line of film a slider: its words, its numbers and its keys. */
export function clockSlider({
  name,
  range: { start, end },
  now,
  spans,
  controls,
  seek,
  disabled,
}: {
  name: string;
  range: Window;
  now: number;
  /** The film there is within the range. */
  spans: readonly Window[];
  controls: Log["controls"];
  seek(seconds: number): void;
  disabled?: boolean;
}) {
  const missing = gaps(spans).length;
  const control = activeControl(controls, now);
  return {
    role: "slider",
    tabIndex: disabled ? -1 : 0,
    "aria-disabled": disabled,
    "aria-label": `${name}${missing ? `, ${missing} ${missing === 1 ? "gap" : "gaps"} in the film` : ""}`,
    "aria-valuemin": hundredths(start),
    "aria-valuemax": hundredths(end),
    "aria-valuenow": hundredths(now),
    "aria-valuetext": `${replayClock(now)} of ${replayClock(end)}${control ? `, ${controlLabels[control.control]}` : ""}`,
    onKeyDown(event: React.KeyboardEvent) {
      const step = {
        ArrowLeft: -1,
        ArrowDown: -1,
        ArrowRight: 1,
        ArrowUp: 1,
      }[event.key];
      const next =
        event.key === "Home"
          ? start
          : event.key === "End"
            ? end
            : step && now + step * (event.shiftKey ? 5 : 1);
      if (next === undefined || disabled) return;
      event.preventDefault();
      event.stopPropagation();
      seek(Math.max(start, Math.min(end, next)));
    },
  } as const;
}
