import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { follow } from "../../packages/ui/src/tour-follow";
import { pageEnv } from "../../packages/ui/src/tour-page-env";
import { type Placement, placeCard } from "../../packages/ui/src/tour-place";
import { TOUR_COPY } from "../../src/copy";
import type { TourDescriptor } from "../../src/core/tours";
import { Button } from "../ui";
import { clearOf, interrupted, returnFocus, shown } from "./anchors";

export default function Offer({
  tour,
  at,
  resume,
  start,
  hide,
}: {
  tour: TourDescriptor;
  at: number;
  resume: boolean;
  start: () => void;
  hide: (dismiss: boolean) => void;
}) {
  const title = useId();
  const layer = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const before = useRef<HTMLElement | null>(null);
  const [place, setPlace] = useState<Placement | null>(null);
  const step = tour.steps[at];
  const dismiss = (remember: boolean) => {
    hide(remember);
    if (
      remember &&
      (card.current?.contains(document.activeElement) ||
        document.activeElement === document.body)
    )
      returnFocus(before.current);
  };
  const latest = useRef(dismiss);
  latest.current = dismiss;

  useLayoutEffect(() => {
    const bounds = layer.current;
    const panel = card.current;
    if (!step || !panel || !bounds) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body)
      before.current = active;
    const measure = () => {
      const anchor = shown(step);
      if (!anchor || interrupted()) return latest.current(false);
      const frame = clearOf(bounds.getBoundingClientRect());
      if (frame.height < 96 || frame.width < 96) return latest.current(false);
      const rect = anchor.getBoundingClientRect();
      const height =
        panel.offsetHeight +
        Math.max(0, panel.scrollHeight - panel.clientHeight);
      let pos = placeCard(
        frame,
        rect,
        height,
        Math.max(328, Math.min(384, frame.width * 0.295)),
      );
      // On short screens use the switcher as a reference. Never scroll the
      // underlying app for an unsolicited invitation.
      if (
        rect.bottom > frame.top + frame.height ||
        rect.top < frame.top ||
        pos.maxHeight
      ) {
        const trigger = document.querySelector(".app-switcher .app-wordmark");
        if (!trigger) return latest.current(false);
        const box = trigger.getBoundingClientRect();
        pos = {
          ...pos,
          left: frame.left + 12,
          top: frame.top + 12,
          side: "below",
          maxHeight: frame.height - 24,
          arrow: Math.max(
            20,
            Math.min(
              pos.width - 20,
              box.left + box.width / 2 - frame.left - 12,
            ),
          ),
        };
      }
      setPlace((old) =>
        JSON.stringify(old) === JSON.stringify(pos) ? old : pos,
      );
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || interrupted())
        return;
      event.preventDefault();
      latest.current(true);
    };
    const outside = (event: Event) => {
      if (event.target instanceof Node && !panel.contains(event.target))
        latest.current(false);
    };
    const watch = follow(measure, pageEnv());
    watch.observe(panel);
    const anchor = shown(step);
    if (anchor) watch.observe(anchor);
    measure();
    document.addEventListener("keydown", dismissOnEscape);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      watch.stop();
      document.removeEventListener("keydown", dismissOnEscape);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [step]);
  return createPortal(
    <div className="tour-layer" ref={layer}>
      <section
        className="coach coach--offer"
        role="dialog"
        aria-modal="false"
        aria-labelledby={title}
        data-anchor={step?.anchor}
        ref={card}
        data-side={place?.side}
        style={
          place
            ? {
                left: place.left,
                top: place.top,
                inlineSize: place.width,
                maxBlockSize: place.maxHeight,
                overflowY: place.maxHeight ? "auto" : undefined,
              }
            : { visibility: "hidden", inlineSize: 328 }
        }
      >
        {place?.arrow !== undefined && (
          <i className="coach-arrow" style={{ left: place.arrow }} />
        )}
        <header className="coach-heading">
          <h2 id={title}>{tour.label}</h2>
        </header>
        <footer className="coach-footer">
          <Button variant="quiet" onClick={() => dismiss(true)}>
            {TOUR_COPY.later}
          </Button>
          <Button variant="primary" onClick={start}>
            {resume ? TOUR_COPY.resume : TOUR_COPY.start}
          </Button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
