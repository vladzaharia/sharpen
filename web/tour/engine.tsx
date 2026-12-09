import { X } from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { TOUR_COPY } from "../../src/copy";
import type {
  TourDescriptor,
  TourProgress,
  TourStatus,
} from "../../src/core/tours";
import { get, post } from "../client";
import { Button, IconButton } from "../ui";
import {
  canGoBack,
  IDLE,
  isLast,
  position,
  type TourState,
  tourReducer,
} from "./machine";
import { type Box, type Placement, placeCard } from "./place";

/** How long a step waits for its anchor before it is skipped. */
const SEEK_MS = 1500;
/** Room between the anchor and the spotlight's outline. */
const SPOT_PAD = 5;

type Tours = {
  progress: Record<string, TourProgress>;
  available: string[];
  csrf: string;
};

const anchorOf = (tour: TourDescriptor | null, index: number) => {
  const step = tour?.steps[index];
  if (!step) return null;
  const node = document.querySelector<HTMLElement>(
    `[data-tour="${CSS.escape(step.anchor)}"]`,
  );
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? node : null;
};

/** A Modal, Sheet or ConfirmDialog is open that does not hold the anchor. */
const dialogOver = (anchor: Element | null) =>
  [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].some(
    (dialog) =>
      !dialog.classList.contains("coach") &&
      !(anchor && dialog.contains(anchor)),
  );

const focusable =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const sameBox = (a: Box | null, b: Box | null) =>
  a === b ||
  Boolean(
    a &&
      b &&
      a.left === b.left &&
      a.top === b.top &&
      a.width === b.width &&
      a.height === b.height,
  );
const round = (rect: DOMRect | Box): Box => ({
  left: Math.round(rect.left),
  top: Math.round(rect.top),
  width: Math.round(rect.width),
  height: Math.round(rect.height),
});

/**
 * Runs one tour: a spotlight on each step's anchor and the coach card beside it. Records the
 * caller's progress when it starts and when it ends; a quiet end records nothing.
 */
export default function TourEngine({
  tour,
  guild,
  onEnd,
}: {
  tour: TourDescriptor;
  guild: string;
  onEnd: (outcome: TourState["outcome"]) => void;
}) {
  const [state, dispatch] = useReducer(tourReducer, IDLE);
  const [spot, setSpot] = useState<Box | null>(null);
  const [place, setPlace] = useState<Placement | null>(null);
  const card = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const focusedStep = useRef(-1);
  const csrf = useRef<Promise<string> | null>(null);
  const titleId = useId();
  const bodyId = useId();

  function record(status: TourStatus, step: number) {
    csrf.current ??= get<Tours>("/api/tours", { guild }).then((t) => t.csrf);
    void csrf.current
      .then((token) =>
        post("/api/tours", guild, token, {
          requestId: crypto.randomUUID(),
          tour: tour.id,
          status,
          step,
          version: tour.version,
        }),
      )
      .catch(() => {
        // An unrecorded tour is offered again; nothing else depends on it.
      });
  }

  // The latest callbacks, so the effects below run on state changes only.
  const live = useRef({ record, onEnd });
  live.current = { record, onEnd };

  // Start once; the page going away ends the tour quietly.
  useEffect(() => {
    opener.current = document.activeElement;
    dispatch({ type: "start", tour });
    live.current.record("started", 0);
    return () => dispatch({ type: "stop" });
  }, [tour]);

  // The end: record it, give focus back, and let the host unmount.
  const ended = useRef(false);
  const last = useRef(state);
  useEffect(() => {
    const before = last.current;
    last.current = state;
    if (state.phase !== "idle" || !state.outcome || ended.current) return;
    ended.current = true;
    if (state.outcome !== "quiet")
      live.current.record(state.outcome, Math.max(0, before.index));
    const anchor = anchorOf(before.tour, before.index);
    const target =
      (anchor?.matches(focusable)
        ? anchor
        : anchor?.querySelector(focusable)) ?? opener.current;
    if (target instanceof HTMLElement && target.isConnected) target.focus();
    live.current.onEnd(state.outcome);
  }, [state]);

  // Seeking: wait for the anchor, then bring it into view.
  useEffect(() => {
    if (state.phase !== "seeking") return;
    let done = false;
    const look = () => {
      if (done) return;
      const anchor = anchorOf(state.tour, state.index);
      if (!anchor) return;
      done = true;
      anchor.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
      dispatch({ type: "found" });
    };
    look();
    const poll = setInterval(look, 100);
    const give = setTimeout(() => {
      if (!done) dispatch({ type: "missing" });
      done = true;
    }, SEEK_MS);
    return () => {
      done = true;
      clearInterval(poll);
      clearTimeout(give);
    };
  }, [state.phase, state.index, state.tour]);

  // Hidden while a dialog it did not open is up.
  useEffect(() => {
    if (state.phase === "idle") return;
    const check = () =>
      dispatch({
        type: "dialog",
        open: dialogOver(anchorOf(state.tour, state.index)),
      });
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [state.phase, state.index, state.tour]);

  // A do step goes on when its anchor is used.
  const step = state.tour?.steps[state.index];
  useEffect(() => {
    if (state.phase !== "showing" || step?.kind !== "do") return;
    const anchor = anchorOf(state.tour, state.index);
    if (!anchor) return;
    const used = () => dispatch({ type: "skip" });
    anchor.addEventListener("click", used);
    return () => anchor.removeEventListener("click", used);
  }, [state.phase, state.index, state.tour, step?.kind]);

  // Esc ends the tour; an outside click never does.
  useEffect(() => {
    if (state.phase !== "showing" || state.hidden) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (
        (event.target as Element | null)?.closest?.(
          '[role="listbox"], [role="menu"]',
        )
      )
        return;
      dispatch({ type: "close" });
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [state.phase, state.hidden]);

  // Follow the anchor while the card shows: scrolling, resizing and layout shifts.
  useLayoutEffect(() => {
    if (state.phase !== "showing" || state.hidden) {
      setSpot(null);
      setPlace(null);
      return;
    }
    let frame = 0;
    let previous: { spot: Box; area: Box; height: number } | null = null;
    const follow = () => {
      frame = requestAnimationFrame(follow);
      const anchor = anchorOf(state.tour, state.index);
      if (!anchor || !layer.current || !card.current) return;
      const rect = anchor.getBoundingClientRect();
      const next = {
        spot: round({
          left: rect.left - SPOT_PAD,
          top: rect.top - SPOT_PAD,
          width: rect.width + 2 * SPOT_PAD,
          height: rect.height + 2 * SPOT_PAD,
        }),
        area: round(layer.current.getBoundingClientRect()),
        height: Math.ceil(card.current.offsetHeight),
      };
      if (
        previous &&
        sameBox(previous.spot, next.spot) &&
        sameBox(previous.area, next.area) &&
        previous.height === next.height
      )
        return;
      previous = next;
      setSpot(next.spot);
      setPlace(placeCard(next.area, next.spot, next.height));
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [state.phase, state.hidden, state.index, state.tour]);

  // Focus moves to the card once per step, when it first shows.
  useEffect(() => {
    if (!place || state.hidden || focusedStep.current === state.index) return;
    focusedStep.current = state.index;
    heading.current?.focus();
  }, [place, state.hidden, state.index]);

  if (state.phase !== "showing" || state.hidden || !step) return null;
  const { n, of } = position(state);
  const cardStyle: CSSProperties = place
    ? { left: place.left, top: place.top, inlineSize: place.width }
    : { left: 0, top: 0, visibility: "hidden" };
  const action = () => anchorOf(state.tour, state.index)?.click();
  return createPortal(
    <>
      {spot && (
        <div
          className="tour-spot"
          aria-hidden="true"
          style={{
            left: spot.left,
            top: spot.top,
            inlineSize: spot.width,
            blockSize: spot.height,
          }}
        />
      )}
      <div className="tour-layer" ref={layer}>
        <section
          ref={card}
          className="coach"
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          aria-describedby={step.body ? bodyId : undefined}
          data-side={place?.side}
          style={cardStyle}
        >
          {place?.arrow !== undefined && (
            <i className="coach-arrow" style={{ left: place.arrow }} />
          )}
          <header className="coach-heading">
            <h2 id={titleId} ref={heading} tabIndex={-1}>
              {step.title}
            </h2>
            <IconButton
              label={TOUR_COPY.close}
              variant="quiet"
              onClick={() => dispatch({ type: "close" })}
            >
              <X size={16} aria-hidden />
            </IconButton>
          </header>
          {step.body && <p id={bodyId}>{step.body}</p>}
          <footer className="coach-footer">
            <span className="coach-position" aria-live="polite">
              {TOUR_COPY.position(n, of)}
            </span>
            {canGoBack(state) && (
              <Button
                variant="quiet"
                onClick={() => dispatch({ type: "back" })}
              >
                {TOUR_COPY.back}
              </Button>
            )}
            {step.kind === "do" ? (
              <>
                <Button
                  variant="quiet"
                  onClick={() => dispatch({ type: "skip" })}
                >
                  {TOUR_COPY.skip}
                </Button>
                <Button variant="primary" onClick={action}>
                  {step.action}
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                onClick={() => dispatch({ type: "next" })}
              >
                {isLast(state) ? TOUR_COPY.done : TOUR_COPY.next}
              </Button>
            )}
          </footer>
        </section>
      </div>
    </>,
    document.body,
  );
}
