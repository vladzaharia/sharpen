import { useCallback, useEffect, useRef } from "react";
import { Foot, type LateMinutes } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import {
  LATE_CHOICES,
  ON_TIME,
  RUNNING_LATE,
  shortLateWords,
} from "../../../src/copy";
import { DetailsPlace } from "../../shell/place";
import type { PlayerGameRow } from "./api";
import type { useAnswerer } from "./shared";

export const lateNow = (row: PlayerGameRow) => row.mine?.runningLate != null;

/** The sign that opens the minutes says them, in one line. */
export function lateSign(row: PlayerGameRow) {
  const minutes = row.mine?.runningLate?.minutes;
  return minutes == null ? RUNNING_LATE : shortLateWords(minutes);
}

/** The minutes take the place of the control that opened them, so they cannot hand focus
 * back to it: the control that comes back takes it. */
export function useReturnFocus() {
  const wanted = useRef(false);
  const want = useCallback(() => {
    wanted.current = true;
  }, []);
  const opener = useCallback((node: HTMLElement | null) => {
    if (!node || !wanted.current) return;
    wanted.current = false;
    node.focus({ preventScroll: true });
  }, []);
  return { opener, want };
}

const last = LATE_CHOICES[LATE_CHOICES.length - 1];
const minutes = [
  { value: "0", label: ON_TIME },
  ...LATE_CHOICES.map((many) => ({
    value: String(many),
    label: many === last ? `${many}+ min` : `${many} min`,
    say: many === last ? `${many} minutes or more` : `${many} minutes`,
  })),
];

/** The minutes stand in the place of the answer. A press is saved and closes them, so
 * there is nothing to finish; Escape and the minutes already held only close. */
export function Late({
  answerer: { row, runningLate, onTime },
  close,
  className,
}: {
  answerer: ReturnType<typeof useAnswerer>;
  close(): void;
  className?: string;
}) {
  const held = lateNow(row)
    ? String(row.mine?.runningLate?.minutes ?? last)
    : "0";
  const place = useRef<HTMLDivElement>(null);
  const leave = useRef(close);
  leave.current = close;
  useEffect(() => {
    place.current
      ?.querySelector<HTMLElement>("button[aria-pressed=true]")
      ?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) leave.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <Foot className={className} data-late>
      <div
        ref={place}
        // The group says nothing when the held one is pressed again.
        onClickCapture={({ target }) => {
          if (
            target instanceof Element &&
            target.closest("button[aria-pressed=true]")
          )
            close();
        }}
      >
        <Slab
          label="Minutes late"
          buttons
          options={minutes}
          value={held}
          onChange={(next) => {
            void (next === "0"
              ? onTime()
              : runningLate(Number(next) as LateMinutes));
            close();
          }}
        />
      </div>
      <p className="stride-late">Captains and Alternates see it</p>
      {/* While the minutes are picked, nothing else is offered. */}
      <span hidden>
        <DetailsPlace />
      </span>
    </Foot>
  );
}
