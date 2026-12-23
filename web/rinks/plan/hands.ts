import { type RefObject, useEffect, useRef } from "react";
import type { Camera } from "./camera";

/** A mouse drags the picture. A finger scrolls it by itself. The answer tells a drag from a press. */
export function useDrag(box: RefObject<HTMLElement | null>) {
  const dragged = useRef(false);
  useEffect(() => {
    const window = box.current;
    if (!window) return;
    let held: {
      view: HTMLElement;
      x: number;
      y: number;
      left: number;
      top: number;
    } | null = null;
    const down = (event: PointerEvent) => {
      dragged.current = false;
      const view =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>(".rinks-plan__view[data-loose]")
          : null;
      if (event.pointerType !== "mouse" || event.button || !view) return;
      held = {
        view,
        x: event.clientX,
        y: event.clientY,
        left: view.scrollLeft,
        top: view.scrollTop,
      };
    };
    const go = (event: PointerEvent) => {
      if (!held) return;
      const dx = event.clientX - held.x;
      const dy = event.clientY - held.y;
      if (!dragged.current && Math.hypot(dx, dy) < 5) return;
      dragged.current = true;
      held.view.dataset.held = "";
      held.view.scrollTo(held.left - dx, held.top - dy);
    };
    const up = () => {
      delete held?.view.dataset.held;
      held = null;
      // The click that ends a drag comes first; a key press after it is a press.
      setTimeout(() => {
        dragged.current = false;
      });
    };
    const end = new AbortController();
    const { signal } = end;
    window.addEventListener("pointerdown", down, { signal });
    addEventListener("pointermove", go, { signal });
    addEventListener("pointerup", up, { signal });
    addEventListener("pointercancel", up, { signal });
    return () => end.abort();
  }, [box]);
  return dragged;
}

const between = ({ touches: [a, b] }: TouchEvent) =>
  a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;

/** Two fingers come closer or go further off. */
export function usePinch(
  box: RefObject<HTMLElement | null>,
  camera: RefObject<Camera | null>,
  zoomed: () => void,
) {
  useEffect(() => {
    const window = box.current;
    if (!window) return;
    let pinch: { far: number; scale: number } | null = null;
    const end = new AbortController();
    const { signal } = end;
    window.addEventListener(
      "touchstart",
      (event) => {
        const eye = camera.current;
        if (event.touches.length !== 2 || !eye) return;
        eye.stop();
        pinch = { far: between(event) || 1, scale: eye.scale };
      },
      { passive: true, signal },
    );
    window.addEventListener(
      "touchmove",
      (event) => {
        if (!pinch || event.touches.length !== 2) return;
        event.preventDefault();
        camera.current?.pinch(pinch.scale * (between(event) / pinch.far));
        zoomed();
      },
      { passive: false, signal },
    );
    window.addEventListener(
      "touchend",
      () => {
        if (pinch) camera.current?.settle();
        pinch = null;
      },
      { signal },
    );
    return () => end.abort();
  }, [box, camera, zoomed]);
}
