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

const last = Math.max(...LATE_CHOICES);
export const lateNow = (row: PlayerGameRow) => row.mine?.runningLate != null;

/** The sign that opens the minutes says them, in one line. */
export function lateSign(row: PlayerGameRow) {
  const minutes = row.mine?.runningLate?.minutes;
  return minutes == null ? RUNNING_LATE : shortLateWords(minutes);
}

/** Those words as wide as the widest of them, so that no sign beside them moves. */
export function LateSign({ words }: { words: string }) {
  return (
    <span
      className="stride-late__sign"
      data-off={RUNNING_LATE}
      data-on={shortLateWords(last)}
    >
      {words}
    </span>
  );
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

const minutes = [
  { value: "0", label: ON_TIME },
  ...LATE_CHOICES.map((many) => ({
    value: String(many),
    label: many === last ? `${many}+ min` : `${many} min`,
    say: many === last ? `${many} minutes or more` : `${many} minutes`,
  })),
];

type LateProps = {
  answerer: ReturnType<typeof useAnswerer>;
  close(): void;
};

/** A press is saved and closes the minutes, so there is nothing to finish; the minutes
 * already held only close. */
export function LateChoice({
  answerer: { row, runningLate, onTime },
  close,
}: LateProps) {
  const held = lateNow(row)
    ? String(row.mine?.runningLate?.minutes ?? last)
    : "0";
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    place.current
      ?.querySelector<HTMLElement>("button[aria-pressed=true]")
      ?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      ref={place}
      className="stride-late"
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
  );
}

/** The minutes stand in the place of the answer. Escape only closes them. */
export function Late({
  className,
  ...choice
}: LateProps & { className?: string }) {
  const leave = useRef(choice.close);
  leave.current = choice.close;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) leave.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <Foot className={className}>
      <LateChoice {...choice} />
      <p className="stride-late__seen">Captains and Alternates see it</p>
      {/* While the minutes are picked, nothing else is offered. */}
      <span hidden>
        <DetailsPlace />
      </span>
    </Foot>
  );
}
