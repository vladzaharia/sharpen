import { useEffect, useEffectEvent, useRef, useState } from "react";

/** A line somebody pulls along. The film rests from the press to the release
 * and goes on afterwards if it played. The moves are heard on the window:
 * a captured pointer loses the picture in Safari. */
export function useDrag({
  disabled,
  hold,
  seek,
}: {
  disabled?: boolean;
  hold(): () => void;
  seek(part: number): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<number>();
  const stop = useRef<(() => void) | undefined>(undefined);
  const follow = useEffectEvent((part: number) => {
    setAt(part);
    seek(part);
  });
  useEffect(() => () => stop.current?.(), []);
  return {
    ref,
    at,
    onPointerDown(event: React.PointerEvent) {
      if (disabled || event.button || stop.current) return;
      const box = ref.current?.getBoundingClientRect();
      if (!box) return;
      const { pointerId, clientX } = event;
      const part = (x: number) =>
        Math.max(0, Math.min(1, (x - box.left) / box.width));
      let from: number | undefined =
        event.pointerType === "touch" ? clientX : undefined;
      const release = hold();
      const move = (next: PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        // A finger may only be scrolling the page.
        if (from !== undefined && Math.abs(next.clientX - from) < 4) return;
        from = undefined;
        follow(part(next.clientX));
      };
      const end = (last: PointerEvent) => {
        if (last.pointerId !== pointerId) return;
        if (from !== undefined && last.type === "pointerup")
          follow(part(last.clientX));
        stop.current?.();
      };
      stop.current = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        stop.current = undefined;
        setAt(undefined);
        release();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
      if (from === undefined) follow(part(clientX));
    },
  };
}
