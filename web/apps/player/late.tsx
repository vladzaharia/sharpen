import { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Foot,
  type LateMinutes,
  LatePick,
} from "../../../packages/ui/src";
import { DetailsPlace } from "../../shell/place";
import type { PlayerGameRow } from "./api";
import type { useAnswerer } from "./shared";

export const lateNow = (row: PlayerGameRow) => row.mine?.runningLate != null;

/** The minutes take the place of the control that opened them, so Done cannot hand focus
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

/** A press is the answer. The minutes stand in the place of the answer until Done. */
export function Late({
  answerer: { row, isBusy, runningLate, onTime },
  close,
}: {
  answerer: ReturnType<typeof useAnswerer>;
  close(): void;
}) {
  const [pressed, setPressed] = useState<LateMinutes | null>(null);
  const minutes = row.mine?.runningLate?.minutes ?? null;
  const busy = isBusy("running-late");
  const under = useRef<HTMLDivElement>(null);
  const leave = useRef(close);
  leave.current = close;
  // It is opened by a press: focus goes to the minutes, and Escape is Done.
  useEffect(() => {
    under.current?.previousElementSibling
      ?.querySelector<HTMLElement>("input:checked, button[aria-pressed=true]")
      ?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) leave.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <Foot>
      <LatePick
        value={lateNow(row) ? ((minutes ?? null) as LateMinutes | null) : 0}
        pending={busy ? pressed : null}
        onChange={(next) => {
          setPressed(next);
          void (next === 0 ? onTime() : runningLate(next));
        }}
      />
      <div className="stride-late" ref={under}>
        <p>Captains and Alternates see it</p>
        <Button variant="primary" onClick={close}>
          Done
        </Button>
      </div>
      {/* While the minutes are picked, nothing else is offered. */}
      <span hidden>
        <DetailsPlace />
      </span>
    </Foot>
  );
}
