import { useRouter, useRouterState } from "@tanstack/react-router";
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
import {
  onPage,
  type TourDescriptor,
  type TourProgress,
  type TourStatus,
  type TourStep,
} from "../../src/core/tours";
import { get, post } from "../client";
import { Button, IconButton } from "../ui";
import { follow } from "./follow";
import {
  arrival,
  canGoBack,
  IDLE,
  isLast,
  moved,
  position,
  stepAnchor,
  type TourState,
  tourReducer,
} from "./machine";
import { pageEnv } from "./page-env";
import { type Box, DOCK_WIDTH, type Placement, placeCard } from "./place";

/** How long a step waits for its anchor, or for its page, before it is skipped. */
const SEEK_MS = 1500;
/** How often the seek looks again. */
const LOOK_MS = 100;
/** How long a showing step may be without its anchor before it looks for it again. */
const LOST_MS = 170;
/** Room between the anchor and the spotlight's outline. */
const SPOT_PAD = 5;
const NARROW = `(max-width: ${DOCK_WIDTH}px)`;
const DIALOG = '[role="dialog"], [role="alertdialog"]';

type Tours = {
  progress: Record<string, TourProgress>;
  available: string[];
  csrf: string;
};

const anchorOf = (tour: TourDescriptor | null, index: number) => {
  const step = tour?.steps[index];
  if (!step) return null;
  const name = stepAnchor(step, matchMedia(NARROW).matches);
  const node = document.querySelector<HTMLElement>(
    `[data-tour="${CSS.escape(name)}"]`,
  );
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? node : null;
};

/** A Modal, Sheet or ConfirmDialog is open that does not hold the anchor. */
const dialogOver = (anchor: Element | null) =>
  [...document.querySelectorAll(DIALOG)].some(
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
 * Runs one tour across its pages: a spotlight on each step's anchor and the coach card beside
 * it. Opens a step's page on Next or Back, waits while a used do step takes the person there,
 * and ends quietly when they leave the tour's pages or a page is closed to them. Records each
 * step shown, so a reload resumes there, and how it ended; a quiet end records nothing more.
 */
/**
 * The part of the layer a card may use: not under a bar the page marks `data-tour-clear` (Game
 * Day's header and dock), which sits in the top or bottom half of the screen.
 */
function clearOf(layer: Box): Box {
  let top = layer.top;
  let bottom = layer.top + layer.height;
  for (const node of document.querySelectorAll("[data-tour-clear]")) {
    const rect = node.getBoundingClientRect();
    if (rect.width === 0) continue;
    if (rect.top > layer.top + layer.height / 2)
      bottom = Math.min(bottom, rect.top);
    else top = Math.max(top, rect.bottom);
  }
  return { ...layer, top, height: Math.max(0, bottom - top) };
}

export default function TourEngine({
  tour,
  guild,
  at = 0,
  reach,
  open,
  onEnd,
}: {
  tour: TourDescriptor;
  guild: string;
  /** The step to start at: a reload resumes where the person was. */
  at?: number;
  /** Whether this person can see that page. */
  reach: (pathname: string) => boolean;
  /** Goes to that page, keeping the server. */
  open: (pathname: string) => Promise<unknown>;
  onEnd: (outcome: TourState["outcome"]) => void;
}) {
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [state, dispatch] = useReducer(tourReducer, IDLE);
  const [spot, setSpot] = useState<Box | null>(null);
  const [place, setPlace] = useState<Placement | null>(null);
  const [host, setHost] = useState<Element | null>(null);
  const card = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const focusedStep = useRef(-1);
  const held = useRef<{
    step: TourStep;
    n: number;
    of: number;
    back: boolean;
    last: boolean;
  } | null>(null);
  const recorded = useRef(-1);
  /** Where each step showed, so Back can return to a page the engine cannot name. */
  const seen = useRef(new Map<number, string>());
  const csrf = useRef<Promise<string> | null>(null);
  const titleId = useId();
  const bodyId = useId();
  const positionId = useId();

  function record(status: TourStatus, step: number) {
    csrf.current ??= get<Tours>("/api/tours", { guild }).then((t) => t.csrf);
    const token = csrf.current;
    void token
      .then((value) =>
        post("/api/tours", guild, value, {
          requestId: crypto.randomUUID(),
          tour: tour.id,
          status,
          step,
          version: tour.version,
        }),
      )
      .catch(() => {
        // An unrecorded tour is offered again; the next write fetches a fresh token.
        if (csrf.current === token) csrf.current = null;
      });
  }

  // The latest values, so the effects below run on state changes only.
  const live = useRef({ record, onEnd, reach, open });
  live.current = { record, onEnd, reach, open };

  // Start once; unmounting (the module went off) ends it without a record.
  useEffect(() => {
    opener.current = document.activeElement;
    dispatch({ type: "start", tour, at });
    return () => dispatch({ type: "stop" });
  }, [tour, at]);

  // The end: record it, give focus back if the person is not busy elsewhere, let the host go.
  const ended = useRef(false);
  const last = useRef(state);
  useEffect(() => {
    const before = last.current;
    last.current = state;
    if (state.phase !== "idle" || !state.outcome || ended.current) return;
    ended.current = true;
    if (state.outcome !== "quiet")
      live.current.record(state.outcome, Math.max(0, before.index));
    const active = document.activeElement;
    if (!active || active === document.body) {
      // The control that started the tour, else the page's heading; never a panel the tour
      // made focusable.
      const from = opener.current;
      const target: HTMLElement | null =
        from instanceof HTMLElement &&
        from.isConnected &&
        from.matches(focusable)
          ? from
          : document.querySelector<HTMLElement>("main h1");
      if (target && !target.matches(focusable)) target.tabIndex = -1;
      target?.focus();
    }
    live.current.onEnd(state.outcome);
  }, [state]);

  // A new page: carry on there, jump to a later step on it, or end if the tour has none.
  const page = useRef(pathname);
  useEffect(() => {
    if (page.current === pathname) return;
    page.current = pathname;
    const action = moved(last.current, pathname);
    if (action) dispatch(action);
  }, [pathname]);

  // Seeking: reach the step's page, wait for the anchor, then bring it into view.
  useEffect(() => {
    if (state.phase !== "seeking") return;
    const where = arrival(state, pathname, seen.current);
    if (where.kind === "missing") {
      dispatch({ type: "missing" });
      return;
    }
    let done = false;
    if (where.kind === "open") {
      if (!live.current.reach(where.to)) {
        dispatch({ type: "stop" });
        return;
      }
      void live.current
        .open(where.to)
        .catch(() => undefined)
        .then(() => {
          // Still away once the move settles: the page is closed to this person.
          if (!done && !onPage(where.to, router.state.location.pathname))
            dispatch({ type: "stop" });
        });
      return () => {
        done = true;
      };
    }
    let waited = 0;
    const look = () => {
      if (done) return;
      const anchor = where.kind === "here" && anchorOf(state.tour, state.index);
      if (anchor) {
        done = true;
        anchor.scrollIntoView({
          block: "center",
          inline: "nearest",
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth",
        });
        dispatch({ type: "found" });
        return;
      }
      // A dialog the person has open pauses the wait: they may be on their way.
      if (!dialogOver(null)) waited += LOOK_MS;
      if (waited >= SEEK_MS) {
        done = true;
        dispatch({ type: "missing" });
      }
    };
    look();
    const poll = setInterval(look, LOOK_MS);
    return () => {
      done = true;
      clearInterval(poll);
    };
  }, [state, pathname, router]);

  // Each step shown is recorded with its page, so a reload resumes and Back can return.
  useEffect(() => {
    if (state.phase !== "showing") return;
    seen.current.set(state.index, pathname);
    if (recorded.current === state.index) return;
    recorded.current = state.index;
    live.current.record("started", state.index);
  }, [state.phase, state.index, pathname]);

  // Hidden while a dialog that does not hold the anchor is up.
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

  // A do step goes on when its anchor is used, even one remounted since it was found.
  const step = state.tour?.steps[state.index];
  useEffect(() => {
    if (state.phase !== "showing" || step?.kind !== "do") return;
    const selector = [step.anchor, step.narrowAnchor]
      .filter((name): name is string => Boolean(name))
      .map((name) => `[data-tour="${CSS.escape(name)}"]`)
      .join(", ");
    const used = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(selector))
        dispatch({ type: "used" });
    };
    document.addEventListener("click", used, true);
    return () => document.removeEventListener("click", used, true);
  }, [state.phase, step]);

  // Esc ends the tour, also while it looks for a step; an outside click never does.
  useEffect(() => {
    if (state.phase === "idle" || state.hidden) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (
        (event.target as Element | null)?.closest?.(
          '[role="listbox"], [role="menu"]',
        )
      )
        return;
      // A dialog of the person's own takes its Esc; one holding the step leaves it to the tour.
      if (dialogOver(anchorOf(state.tour, state.index))) return;
      if (host) event.stopPropagation();
      dispatch({ type: "close" });
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [state.phase, state.hidden, state.tour, state.index, host]);

  // Follow the anchor while the card shows: scrolling, resizing, layout shifts and removal. Each
  // trigger measures once on the next frame; nothing runs while the page holds still.
  useLayoutEffect(() => {
    if (state.phase === "idle" || state.hidden) {
      setSpot(null);
      setPlace(null);
      return;
    }
    // While the next step is sought only the last card stays; a spotlight would mark a stale place.
    if (state.phase !== "showing") {
      setSpot(null);
      return;
    }
    let lost = 0;
    let watched: Element | null = null;
    let previous: { spot: Box; layer: Box; height: number } | null = null;
    const measure = () => {
      const anchor = anchorOf(state.tour, state.index);
      if (!anchor) {
        setSpot(null);
        previous = null;
        // A moment's grace: a list that re-renders brings its anchor straight back.
        lost ||= window.setTimeout(() => {
          lost = 0;
          if (anchorOf(state.tour, state.index)) watching.schedule();
          else dispatch({ type: "lost" });
        }, LOST_MS);
        return;
      }
      clearTimeout(lost);
      lost = 0;
      if (watched !== anchor) {
        if (watched) watching.unobserve(watched);
        watching.observe(anchor);
        watched = anchor;
      }
      setHost(
        state.tour?.steps[state.index]?.within ? anchor.closest(DIALOG) : null,
      );
      if (!layer.current || !card.current) return;
      const rect = anchor.getBoundingClientRect();
      const next = {
        spot: round({
          left: rect.left - SPOT_PAD,
          top: rect.top - SPOT_PAD,
          width: rect.width + 2 * SPOT_PAD,
          height: rect.height + 2 * SPOT_PAD,
        }),
        layer: round(layer.current.getBoundingClientRect()),
        height:
          card.current.offsetHeight +
          Math.max(0, card.current.scrollHeight - card.current.clientHeight),
      };
      if (
        previous &&
        sameBox(previous.spot, next.spot) &&
        sameBox(previous.layer, next.layer) &&
        previous.height === next.height
      )
        return;
      previous = next;
      // Inside a dialog the layer's origin may not be the viewport's: place relative to it.
      const { left, top } = next.layer;
      setSpot({
        ...next.spot,
        left: next.spot.left - left,
        top: next.spot.top - top,
      });
      const placed = placeCard(
        clearOf(next.layer),
        next.spot,
        next.height,
        18 *
          Number.parseFloat(
            getComputedStyle(document.documentElement).fontSize,
          ),
      );
      setPlace({ ...placed, left: placed.left - left, top: placed.top - top });
    };
    const watching = follow(measure, pageEnv());
    if (card.current) watching.observe(card.current);
    measure();
    return () => {
      clearTimeout(lost);
      watching.stop();
    };
  }, [state.phase, state.hidden, state.index, state.tour]);

  // Focus moves to the card once per step, when it first shows.
  useEffect(() => {
    if (
      !place ||
      state.phase !== "showing" ||
      state.hidden ||
      focusedStep.current === state.index
    )
      return;
    focusedStep.current = state.index;
    if (card.current) card.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [place, state.phase, state.hidden, state.index]);

  // The card stays up, marked busy, while the next step is sought: no flash of the bare page,
  // and focus stays on it.
  const showing = state.phase === "showing" && step;
  if (showing)
    held.current = {
      step,
      n: position(state).n,
      of: position(state).of,
      back: canGoBack(state),
      last: isLast(state),
    };
  else if (state.phase === "idle") held.current = null;
  const view = showing || state.phase === "seeking" ? held.current : null;
  if (!view || state.hidden) return null;
  const busy = !showing;
  const { n, of } = view;
  const cardStyle: CSSProperties = place
    ? {
        left: place.left,
        top: place.top,
        inlineSize: place.width,
        maxBlockSize: place.maxHeight,
        overflowY: place.maxHeight !== undefined ? "auto" : undefined,
      }
    : { left: 0, top: 0, visibility: "hidden" };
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
          aria-busy={busy || undefined}
          aria-labelledby={`${titleId} ${positionId}`}
          aria-describedby={view.step.body ? bodyId : undefined}
          data-side={place?.side}
          style={cardStyle}
        >
          {place?.arrow !== undefined && (
            <i className="coach-arrow" style={{ left: place.arrow }} />
          )}
          <header className="coach-heading">
            <h2 id={titleId} ref={heading} tabIndex={-1}>
              {view.step.title}
            </h2>
            <IconButton
              label={TOUR_COPY.close}
              variant="quiet"
              onClick={() => dispatch({ type: "close" })}
            >
              <X size={16} aria-hidden />
            </IconButton>
          </header>
          {view.step.body && <p id={bodyId}>{view.step.body}</p>}
          <footer className="coach-footer">
            <span id={positionId} className="coach-position">
              {TOUR_COPY.position(n, of)}
              <span aria-hidden>
                <i style={{ transform: `scaleX(${n / of})` }} />
              </span>
            </span>
            {view.back && (
              <Button
                variant="quiet"
                disabled={busy}
                onClick={() => dispatch({ type: "back" })}
              >
                {TOUR_COPY.back}
              </Button>
            )}
            {view.step.kind === "do" ? (
              // The person uses the highlighted control itself; the card repeats none of it.
              <Button
                variant="quiet"
                disabled={busy}
                onClick={() => dispatch({ type: "skip" })}
              >
                {TOUR_COPY.skip}
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => dispatch({ type: "next" })}
              >
                {view.last ? TOUR_COPY.done : TOUR_COPY.next}
              </Button>
            )}
          </footer>
        </section>
      </div>
    </>,
    host ?? document.body,
  );
}
