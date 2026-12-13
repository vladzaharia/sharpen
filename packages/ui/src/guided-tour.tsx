import { X } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Button, IconButton } from "./buttons.js";
import { follow } from "./tour-follow.js";
import { clearOf, pageEnv } from "./tour-page-env.js";
import { type Box, type Placement, placeCard } from "./tour-place.js";

type Target = RefObject<HTMLElement | null>;
export type TourStep = { target: Target; title: string; content?: ReactNode };
type Guided = {
  steps: readonly TourStep[];
  current: number;
  onStepChange: (step: number) => void;
  onClose: (completed: boolean) => void;
  returnFocus: Target;
  labels?: {
    back?: string;
    next?: string;
    done?: string;
    close?: string;
    position?: (current: number, total: number) => string;
  };
};
/** A controlled tour of mounted elements. Use the same placement, reflow
 * tracking and card as the app's route-aware tours. Dismissing leaves the
 * target usable. It never triggers or changes the underlying control. */
export function GuidedTour({
  steps,
  current,
  onStepChange,
  onClose,
  returnFocus,
  labels,
}: Guided) {
  const step = steps[current - 1];
  const target = step?.target;
  const panel = useRef<HTMLElement>(null);
  const bounds = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const positionId = useId();
  const [mounted, mount] = useState(false);
  const [layout, place] = useState<{
    index: number;
    card: Placement;
    spot: Box;
  } | null>(null);
  const latest = useRef(onClose);
  useLayoutEffect(() => {
    latest.current = onClose;
  });
  useLayoutEffect(() => {
    mount(true);
  }, []);
  useLayoutEffect(() => {
    if (!mounted || !target) return;
    const anchor = target.current;
    const layer = bounds.current;
    const box = panel.current;
    if (!anchor || !layer || !box || !anchor.getClientRects().length) {
      latest.current(false);
      return;
    }
    const doc = box.ownerDocument;
    anchor.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: "instant",
    });
    const measure = () => {
      if (!anchor.isConnected || !anchor.getClientRects().length) {
        latest.current(false);
        return;
      }
      const area = clearOf(layer.getBoundingClientRect());
      const rect = anchor.getBoundingClientRect();
      const spot = {
        left: rect.left - 3,
        top: rect.top - 3,
        width: rect.width + 6,
        height: rect.height + 6,
      };
      const height =
        box.offsetHeight + Math.max(0, box.scrollHeight - box.clientHeight);
      const card = placeCard(area, spot, height, 328);
      const result = {
        index: current,
        spot,
        card: {
          ...card,
          left: card.left - area.left,
          top: card.top - layer.getBoundingClientRect().top,
        },
      };
      place((old) =>
        JSON.stringify(old) === JSON.stringify(result) ? old : result,
      );
    };
    const observer = follow(measure, pageEnv());
    observer.observe(box);
    observer.observe(anchor);
    measure();
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
        return;
      event.preventDefault();
      latest.current(false);
    };
    const leave = (event: Event) => {
      const node = event.target;
      if (node instanceof Node && !box.contains(node)) latest.current(false);
    };
    doc.addEventListener("keydown", dismissOnEscape);
    doc.addEventListener("focusin", leave, true);
    doc.addEventListener("pointerdown", leave, true);
    return () => {
      observer.stop();
      doc.removeEventListener("keydown", dismissOnEscape);
      doc.removeEventListener("focusin", leave, true);
      doc.removeEventListener("pointerdown", leave, true);
    };
  }, [target, current, mounted]);
  const ready = layout?.index === current;
  useLayoutEffect(() => {
    if (ready) {
      if (panel.current) panel.current.scrollTop = 0;
      title.current?.focus({ preventScroll: true });
    }
  }, [ready]);
  useLayoutEffect(() => {
    const opener = returnFocus.current;
    return () => {
      if (
        opener?.isConnected &&
        (document.activeElement === document.body ||
          panel.current?.contains(document.activeElement))
      )
        opener.focus();
    };
  }, [returnFocus]);
  if (!mounted || !step) return null;
  const card = ready ? layout?.card : null;
  const total = steps.length;
  return createPortal(
    <>
      {ready && <div className="tour-spot" aria-hidden style={layout?.spot} />}
      <div className="tour-layer" ref={bounds}>
        <section
          className="coach"
          role="dialog"
          ref={panel}
          aria-labelledby={titleId}
          aria-describedby={
            step.content ? `${bodyId} ${positionId}` : positionId
          }
          data-side={card?.side}
          style={
            card
              ? {
                  left: card.left,
                  top: card.top,
                  inlineSize: card.width,
                  maxBlockSize: card.maxHeight,
                  overflowY: card.maxHeight ? "auto" : undefined,
                }
              : { visibility: "hidden", inlineSize: 328 }
          }
        >
          {card?.arrow !== undefined && (
            <i
              aria-hidden
              className="coach-arrow"
              style={{ left: card.arrow }}
            />
          )}
          <header className="coach-heading">
            <h2 id={titleId} ref={title} tabIndex={-1}>
              {step.title}
            </h2>
            <IconButton
              variant="quiet"
              label={labels?.close ?? "Close tour"}
              onClick={() => onClose(false)}
            >
              <X size={16} aria-hidden />
            </IconButton>
          </header>
          {step.content && <div id={bodyId}>{step.content}</div>}
          <footer className="coach-footer">
            <span className="coach-position" id={positionId}>
              {labels?.position?.(current, total) ?? `${current} of ${total}`}
              <span aria-hidden>
                <i style={{ transform: `scaleX(${current / total})` }} />
              </span>
            </span>
            {current > 1 && (
              <Button variant="quiet" onClick={() => onStepChange(current - 1)}>
                {labels?.back ?? "Back"}
              </Button>
            )}
            <Button
              variant="primary"
              onClick={() =>
                current === total ? onClose(true) : onStepChange(current + 1)
              }
            >
              {current === total
                ? (labels?.done ?? "Done")
                : (labels?.next ?? "Next")}
            </Button>
          </footer>
        </section>
      </div>
    </>,
    document.body,
  );
}
