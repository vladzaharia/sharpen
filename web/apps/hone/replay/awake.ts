import {
  type FocusEvent,
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

const rest = 3000;

/** Whether what stands over a film is seen. It goes after three seconds of play
 * in which nobody touched it, and stays while something is open or the keyboard
 * stands on a key. */
export function useAwake(playing: boolean, held: boolean) {
  const [asleep, sleep] = useState(false);
  const view = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const awake = !asleep || !playing || held;
  /** Seen again, for three seconds from now. */
  const stir = () => {
    sleep(false);
    clearTimeout(timer.current);
    if (!playing || held) return;
    timer.current = setTimeout(() => {
      // The key that is left starts the count again.
      if (!view.current?.querySelector(".hone-keys__console :focus-visible"))
        sleep(true);
    }, rest);
  };
  const begin = useEffectEvent(stir);
  // biome-ignore lint/correctness/useExhaustiveDependencies: every start of play counts anew
  useEffect(() => {
    begin();
    return () => clearTimeout(timer.current);
  }, [playing, held]);
  // A finger wakes the glass with its press, not before: the press asks whether it was awake.
  const seen = (event: PointerEvent) => {
    if (awake || event.pointerType === "mouse") stir();
  };
  return {
    awake,
    stir,
    /** For the element that holds the picture and its keys. */
    view: {
      ref: view,
      "data-awake": awake || undefined,
      onClick: stir,
      // A finger moves the focus too, before its press has arrived.
      onFocus: (event: FocusEvent<HTMLElement>) => {
        if (event.target.matches(":focus-visible")) stir();
      },
      onBlur: () => {
        if (awake) stir();
      },
      onPointerDown: seen,
      onPointerMove: seen,
      onPointerLeave: (event: PointerEvent) => {
        if (event.pointerType !== "mouse" || !playing || held) return;
        clearTimeout(timer.current);
        sleep(true);
      },
    },
  };
}
