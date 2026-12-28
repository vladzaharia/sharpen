import { useRouter, useRouterState } from "@tanstack/react-router";
import { X } from "lucide-react";
import {
  type CSSProperties,
  useCallback,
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
  type TourStatus,
  type TourStep,
} from "../../src/core/tours";
import type { Search } from "../router";
import { Button, IconButton } from "../ui";
import {
  APP_MARK,
  DIALOG,
  over as dialogOver,
  loading,
  POPUP,
  shown,
  target,
} from "./anchors";
import { follow } from "./follow";
import { climbs, type Hole, Light, RIM, slat } from "./light";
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
import {
  ACROSS_MIN,
  type Box,
  DOCK_WIDTH,
  LEAST,
  type Placement,
  pastOf,
  placeCard,
  shortOf,
  withLine,
} from "./place";
import { matches } from "./plan";

/** How long a step waits for its anchor, or for its page, before it is skipped. */
const SEEK_MS = 1500;
/** How often the seek looks again. */
const LOOK_MS = 100;
/** How long a showing step may be without its anchor before it looks for it again. */
const LOST_MS = 170;
/** How long the light and the card take from one step to the next, with a moment to stand still. */
const MOVE_MS = 430;
const NARROW = `(max-width: ${DOCK_WIDTH}px)`;
const anchorOf = (tour: TourDescriptor | null, index: number) => {
  const step = tour?.steps[index];
  if (!step) return null;
  const narrow = matchMedia(NARROW).matches;
  // Between a phone and a desktop a page may show either of the two.
  const node =
    target(stepAnchor(step, narrow)) ?? target(stepAnchor(step, !narrow));
  if (!node || !step.within || node.closest(DIALOG)) return node ?? null;
  // A desktop stands in the side pane what a narrower page puts in a dialog.
  return node.closest("[data-tour-pane]") ? node : null;
};

/** The later steps of this page whose anchor it does not have. A step that presses may bring up
 * what follows it, so nothing after one is judged. */
function absent(tour: TourDescriptor, index: number) {
  const step = tour.steps[index];
  const gone: number[] = [];
  if (!tour.overview || step?.kind !== "point" || loading()) return gone;
  for (let i = index + 1; i < tour.steps.length; i++) {
    const next = tour.steps[i];
    if (!next || next.route !== step.route || next.within || next.search) break;
    if (!shown(next)) gone.push(i);
    if (next.kind === "do") break;
  }
  return gone;
}

/** The controls the card leaves free although the step is not about them: an answer beside
 * the act the step names, the line under the field it names. */
const kept = (anchor: Element) =>
  [...document.querySelectorAll("[data-tour-keep]")]
    .filter(
      (node) =>
        node.getClientRects().length &&
        !node.contains(anchor) &&
        !anchor.contains(node),
    )
    .map((node) => round(node.getBoundingClientRect()));

function scrollParent(anchor: HTMLElement) {
  for (
    let parent = anchor.parentElement;
    parent;
    parent = parent.parentElement
  ) {
    if (
      parent.scrollHeight > parent.clientHeight &&
      ["auto", "scroll"].includes(getComputedStyle(parent).overflowY)
    )
      return parent;
  }
  return document.scrollingElement;
}

/** The top edge of a foot the page holds over the anchor's lower end. */
function heldTop(anchor: HTMLElement, box: DOMRect) {
  let node: Element | null | undefined = document
    .elementsFromPoint(box.left + box.width / 2, box.bottom - 1)
    .find((over) => !over.closest(".coach"));
  for (; node && !node.contains(anchor); node = node.parentElement)
    if (["fixed", "sticky"].includes(getComputedStyle(node).position))
      return node.getBoundingClientRect().top;
  return Number.POSITIVE_INFINITY;
}

function inSight(anchor: HTMLElement, parent: Element | null) {
  const box = anchor.getBoundingClientRect();
  const frame = clearOf(
    { left: 0, top: 0, width: innerWidth, height: innerHeight },
    false,
    anchor,
  );
  const panel =
    parent && parent !== document.scrollingElement
      ? parent.getBoundingClientRect()
      : undefined;
  return (
    box.top >= Math.max(frame.top, panel?.top ?? 0) &&
    box.bottom <=
      Math.min(
        frame.top + frame.height,
        panel?.bottom ?? innerHeight,
        heldTop(anchor, box),
      )
  );
}

/** A fixed app frame clips its contents. scrollIntoView would scroll that
 * clipping ancestor too, carrying the header and the switcher off screen. */
function reveal(anchor: HTMLElement) {
  const parent = scrollParent(anchor);
  // What is in sight stays where it is: nearest scrolling also moves the clipping boxes of a
  // fixed frame, and with them the page under its menu.
  if (!anchor.closest(DIALOG) && inSight(anchor, parent)) return;
  if (parent && parent !== document.scrollingElement) {
    const panel = parent.getBoundingClientRect();
    const control = anchor.getBoundingClientRect();
    const sticky = (selector: string) => {
      const node = parent?.querySelector(selector);
      return node &&
        getComputedStyle(node).position === "sticky" &&
        !node.contains(anchor)
        ? node.getBoundingClientRect().height
        : 0;
    };
    const before = sticky(":scope > .layer-heading");
    const after = sticky(":scope > .layer-footer");
    const room = panel.height - before - after - control.height;
    const inset =
      before +
      (panel.height <= 540 && !parent.matches(DIALOG)
        ? 16
        : Math.max(12, room / 2));
    parent.scrollBy({
      top: control.top - panel.top - inset,
      behavior: "instant",
    });
    return;
  }
  anchor.scrollIntoView({
    block: "nearest",
    inline: "nearest",
    behavior: "instant",
  });
  // Nearest stops at the viewport's edge, which a header or a dock may cover.
  if (anchor.closest("[data-tour-clear], .app-header, .app-nav")) return;
  const frame = clearOf({
    left: 0,
    top: 0,
    width: innerWidth,
    height: innerHeight,
  });
  const box = anchor.getBoundingClientRect();
  const end = Math.min(frame.top + frame.height, heldTop(anchor, box));
  if (box.top < frame.top || box.bottom > end)
    window.scrollBy({ top: box.top - frame.top - 12, behavior: "instant" });
}

/** Nearest scrolling may leave a control halfway down a short page with
 * no room on either side. At first placement only, use the free document
 * scroll to put it near an edge, keeping the label and both bars clear. */
function makeRoom(anchor: HTMLElement, spot: Box, frame: Box) {
  const root = document.scrollingElement;
  if (!root || frame.height > 540 || scrollParent(anchor) !== root)
    return false;
  const above = spot.top - frame.top - 10;
  const below = frame.top + frame.height - spot.top - spot.height - 10;
  const up = Math.min(
    above,
    root.scrollHeight - root.clientHeight - root.scrollTop,
  );
  const down = Math.min(below, root.scrollTop);
  if (Math.max(above + down, below + up) <= Math.max(above, below))
    return false;
  const start = anchor.getBoundingClientRect().top;
  window.scrollBy({
    top: above + down > below + up ? -down : up,
    behavior: "instant",
  });
  return Math.abs(start - anchor.getBoundingClientRect().top) >= 1;
}

/** A target its panel already cuts off loses little by starting lower, and
 * the card above it gains the room for its words. */
function lower(anchor: HTMLElement, short: number) {
  const parent = scrollParent(anchor);
  if (!parent || parent === document.scrollingElement) return false;
  if (short <= 0 || parent.scrollTop < short) return false;
  const panel = parent.getBoundingClientRect();
  if (anchor.getBoundingClientRect().bottom <= panel.bottom) return false;
  parent.scrollBy({ top: -short, behavior: "instant" });
  return true;
}

/** A target that fills the little room there is goes further up, its end still in sight. */
function raise(anchor: HTMLElement, past: number) {
  const scroller = scrollParent(anchor) ?? document.scrollingElement;
  if (past <= 0 || !scroller) return false;
  const start = anchor.getBoundingClientRect().top;
  scroller.scrollBy({ top: past, behavior: "instant" });
  return Math.abs(start - anchor.getBoundingClientRect().top) >= 1;
}

/** The name of the part the anchor belongs to, which the card leaves in sight if it can. */
function headingOf(anchor: HTMLElement) {
  const part = anchor.closest(
    `section, article, form, fieldset, main, ${DIALOG}`,
  );
  const name = part?.querySelector("h1, h2, h3, legend");
  if (!name || anchor.contains(name) || name.contains(anchor)) return;
  return round(name.getBoundingClientRect());
}

const focusable =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const PRESSED = "a[href], button";

const actionOf = (anchor: HTMLElement | null | undefined) =>
  anchor?.matches(focusable)
    ? anchor
    : // In a row of radios the chosen one is where the keys go.
      (anchor?.querySelector<HTMLElement>(
        "input[type=radio]:checked:not(:disabled)",
      ) ??
      anchor?.querySelector<HTMLElement>(focusable) ??
      anchor?.closest("label")?.control ??
      // The words of a strip: the strip is what is pressed.
      anchor?.closest<HTMLElement>(PRESSED));

/** Whether a step may press this for somebody: a way in, never a field, a choice or a button
 * that sends a form. */
const opens = (control: HTMLElement | null | undefined) =>
  !!control?.matches(PRESSED) &&
  !control.matches("[role], [aria-pressed], [aria-checked], [type=submit]") &&
  !(
    control instanceof HTMLButtonElement &&
    control.type !== "button" &&
    control.form
  );

/** What a step's button says: the page's own word for the act. A row of several facts, or a
 * control without words, is only opened. */
const actName = (control: HTMLElement | null | undefined) => {
  const named = control?.getAttribute("aria-labelledby")?.split(" ")[0];
  const words = (
    control?.textContent?.trim() ||
    (named && document.getElementById(named)?.textContent?.trim()) ||
    control?.getAttribute("aria-label") ||
    ""
  ).replace(/\s+/g, " ");
  return words && words.length <= 18 && !/\d{2}/.test(words)
    ? words
    : TOUR_COPY.open;
};

const HEADLINE = ".ui-poster";
/** A headline's words; anything else as it stands. */
// A headline fills its box from top to bottom but seldom from side to side. Where the box climbs,
// its edges are followed from its own corners to the words' ends.
const wordsOf = (node: Element, climb = 0) => {
  const own = node.getBoundingClientRect();
  if (!node.matches(".ui-poster__text")) return own;
  const words = document.createRange();
  words.selectNodeContents(node);
  const said = words.getBoundingClientRect();
  const top = own.top + (own.right - said.right) * climb;
  const bottom = own.bottom - (said.left - own.left) * climb;
  return new DOMRect(said.left, top, said.width, bottom - top);
};
const around = (boxes: readonly DOMRect[]) => {
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  return new DOMRect(
    left,
    top,
    Math.max(...boxes.map((box) => box.right)) - left,
    Math.max(...boxes.map((box) => box.bottom)) - top,
  );
};
// A headline that climbs stands above its own box, and seldom fills it: the light takes in its words.
// Its edges climb as the words do, so a short first line needs more room above it than its own box says.
const litBox = (anchor: Element, tan: number) => {
  // An anchor on a block that holds more than the thing names its parts.
  const parts = anchor.getAttribute("data-tour-frame");
  if (parts)
    return around(
      [...anchor.querySelectorAll(parts)].map((node) => wordsOf(node)),
    );
  // The link of a row is stretched over the whole row, sign and arrow too.
  const row = anchor.matches(".list-row__open") && anchor.closest(".list-row");
  if (row) return row.getBoundingClientRect();
  const own = anchor.getBoundingClientRect();
  const alone =
    anchor.matches(HEADLINE) ||
    (anchor.childElementCount === 1 &&
      !!anchor.firstElementChild?.matches(HEADLINE));
  // More than the headline is lit whole: as it stands, or up the slope with all it holds.
  const climb = alone || climbs(anchor) ? tan : 0;
  const boxes = [
    ...anchor.querySelectorAll(".ui-poster__lede, .ui-poster__text"),
  ].flatMap((line) => {
    if (climb && line.matches(".ui-poster__text"))
      return line.textContent ? [wordsOf(line, climb)] : [];
    const words = document.createRange();
    words.selectNodeContents(line);
    const box = words.getBoundingClientRect();
    return box.width && box.height ? [box] : [];
  });
  if (!boxes.length) return own;
  if (!alone)
    boxes.push(
      own,
      ...[...anchor.children]
        .map((node) => node.getBoundingClientRect())
        .filter((box) => climb && box.width && box.height),
    );
  const left = Math.min(...boxes.map((box) => box.left));
  const width = Math.max(...boxes.map((box) => box.right)) - left;
  const top =
    Math.min(...boxes.map((box) => box.top + (box.right - left) * climb)) -
    width * climb;
  const bottom = Math.max(
    ...boxes.map((box) => box.bottom + (box.left - left) * climb),
  );
  return new DOMRect(left, top, width, bottom - top);
};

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

import { clearOf } from "./anchors";

export default function TourEngine({
  tour,
  record,
  at = 0,
  resting,
  reach,
  open,
  onEnd,
}: {
  tour: TourDescriptor;
  record: (status: TourStatus, step: number) => void;
  /** The step to start at: a reload resumes where the person was. */
  at?: number;
  /** The page's work is covered: the card is hidden and no wait runs. */
  resting: boolean;
  /** Whether this person can see that page. */
  reach: (pathname: string) => boolean;
  /** Goes to that page, keeping the server. */
  open: (pathname: string, search?: Search) => Promise<unknown>;
  onEnd: (outcome: TourState["outcome"]) => void;
}) {
  const router = useRouter();
  const location = useRouterState({ select: (s) => s.location });
  const { pathname } = location;
  const [state, dispatch] = useReducer(tourReducer, IDLE);
  /** The step whose way in was opened for the reader: once, so closing it stays closed. */
  const entered = useRef(-1);
  const [spot, setSpot] = useState<Box | null>(null);
  const [light, setLight] = useState<{
    hole: Hole;
    slat: string | null;
  } | null>(null);
  /** The light opens on the first step, and moves with the card to each step after it. */
  const [moves, setMoves] = useState<"open" | "on" | null>("open");
  const [place, setPlace] = useState<
    (Placement & { across: boolean; level: boolean }) | null
  >(null);
  const [host, setHost] = useState<Element | null>(null);
  const [reading, setReading] = useState<{
    track: number;
    top: number;
    length: number;
    offset: number;
  } | null>(null);
  const card = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const copy = useRef<HTMLElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const focusedStep = useRef<{
    index: number;
    node: HTMLElement | null;
  } | null>(null);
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
  const filters = useRef(new Map<number, Search>());
  const titleId = useId();
  const bodyId = useId();
  const positionId = useId();

  // Shown as it is attached, so the first measure sees its box. A dialog that just closed may still
  // be the host for one commit: off the page, showing the layer would throw.
  const attachLayer = useCallback((node: HTMLDivElement | null) => {
    layer.current = node;
    if (node?.popover && node.isConnected) node.showPopover?.();
  }, []);

  // The latest values, so the effects below run on state changes only.
  const live = useRef({ record, onEnd, reach, open });
  live.current = { record, onEnd, reach, open };

  // Start once; unmounting (the module went off) ends it without a record.
  useEffect(() => {
    opener.current =
      document.activeElement?.closest(APP_MARK) ??
      document.querySelector(APP_MARK);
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
    if (!active || active === document.body || active === host) {
      // A read-only fact has no action of its own. Keep focus inside the
      // current sheet or pane instead of reaching for the switcher behind it.
      const anchor = anchorOf(before.tour, before.index);
      const boundary =
        [...document.querySelectorAll<HTMLElement>(DIALOG)].at(-1) ??
        anchor?.closest("[data-tour-pane]");
      const local = actionOf(anchor);
      const from =
        boundary || (state.outcome === "done" && local)
          ? local
          : opener.current;
      const target: HTMLElement | null =
        from instanceof HTMLElement &&
        from.isConnected &&
        (!boundary || boundary.contains(from)) &&
        from.matches(focusable)
          ? from
          : boundary
            ? (boundary.querySelector<HTMLElement>(
                ".layer-heading > button:not(:disabled)",
              ) ?? boundary.querySelector<HTMLElement>(focusable))
            : document.querySelector<HTMLElement>(`${APP_MARK}, main h1`);
      if (target && !target.matches(focusable)) target.tabIndex = -1;
      target?.focus();
    }
    live.current.onEnd(state.outcome);
  }, [state, host]);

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
    const step = state.tour?.steps[state.index];
    const place = arrival(state, pathname, seen.current);
    const where =
      place.kind === "here" && step && !matches(step, location) && !state.wait
        ? { kind: "open" as const, to: pathname }
        : place;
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
        .open(where.to, filters.current.get(state.index) ?? step?.search)
        .catch(() => undefined)
        .then(() => {
          // Still away once the move settles: the page is closed to this person.
          if (
            !done &&
            (!onPage(where.to, router.state.location.pathname) ||
              (step && !matches(step, router.state.location)))
          )
            dispatch({ type: "stop" });
        });
      return () => {
        done = true;
      };
    }
    let waited = 0;
    const look = () => {
      if (done) return;
      const anchor =
        where.kind === "here" &&
        step &&
        matches(step, location) &&
        anchorOf(state.tour, state.index);
      // A route still on its way scrolls to its top once drawn, undoing the reveal.
      const moving = router.state.status !== "idle";
      if (anchor && !moving && !dialogOver(anchor)) {
        // A narrow page holds the step's control in a sheet: it is opened here, so that the
        // step comes once, beside the control. `opens` holds it to a way in.
        if (
          anchor.matches("[data-tour-through]") &&
          entered.current !== state.index &&
          opens(anchor)
        ) {
          entered.current = state.index;
          anchor.click();
          return;
        }
        done = true;
        reveal(anchor);
        dispatch({
          type: "found",
          absent: state.tour ? absent(state.tour, state.index) : [],
        });
        return;
      }
      // A dialog the person has open pauses the wait: they may be on their way.
      const loading = document.querySelector(
        "main .pending, main [aria-busy=true]:not(.coach)",
      );
      if (
        !resting &&
        !loading &&
        !moving &&
        (!dialogOver(null) || step?.within)
      )
        waited += LOOK_MS;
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
  }, [state, pathname, router, location, resting]);

  // Each step shown is recorded with its page, so a reload resumes and Back can return.
  useEffect(() => {
    if (state.phase !== "showing") return;
    seen.current.set(state.index, pathname);
    filters.current.set(state.index, { ...location.search });
    if (recorded.current === state.index) return;
    recorded.current = state.index;
    live.current.record("started", state.index);
  }, [state.phase, state.index, pathname, location.search]);

  // Hidden while covered, or while a dialog that does not hold the anchor is up.
  useEffect(() => {
    if (state.phase === "idle") return;
    const check = () =>
      dispatch({
        type: "dialog",
        open: resting || dialogOver(anchorOf(state.tour, state.index)),
      });
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [state.phase, state.index, state.tour, resting]);

  // A do step goes on when its anchor is used, even one remounted since it was found.
  const step = state.tour?.steps[state.index];
  useEffect(() => {
    if (state.phase !== "showing" || step?.kind !== "do") return;
    const selector = [step.anchor, step.narrowAnchor]
      .filter((name): name is string => Boolean(name))
      .map((name) => `[data-tour="${CSS.escape(name)}"]`)
      .join(", ");
    const used = (event: MouseEvent) => {
      if (
        !event.defaultPrevented &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        event.target instanceof Element &&
        !event.target.closest(".coach") &&
        // A press on a control that is off does nothing, so the step stays.
        !event.target.closest(":disabled, [aria-disabled=true]") &&
        // A way through to the anchor, such as the button of its sheet, is not its use.
        (
          event.target.closest(selector) ??
          event.target.closest(PRESSED)?.querySelector(selector)
        )?.matches(":not([data-tour-through])")
      )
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
      if (document.querySelector(POPUP)) return;
      // A dialog of the person's own takes its Esc; one holding the step leaves it to the tour.
      if (dialogOver(anchorOf(state.tour, state.index))) return;
      if (
        host &&
        !(event.target instanceof Element && event.target.closest(".coach"))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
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
      setLight(null);
      setPlace(null);
      return;
    }
    // While the next step is sought the last card stays and the page stays dark: the light then
    // moves on instead of going out and coming back.
    if (state.phase !== "showing") {
      setSpot(null);
      return;
    }
    let lost = 0;
    let watched: Element | null = null;
    // The width at which this step found too little room: from then on its card stands level.
    let tight = 0;
    let raised = false;
    let previous: {
      spot: Box;
      layer: Box;
      frame: Box;
      dialog: Box | null;
      height: number;
    } | null = null;
    const measure = () => {
      const anchor = anchorOf(state.tour, state.index);
      if (!anchor) {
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
        if (watched) {
          watching.unobserve(watched);
          const layer = anchor.closest(DIALOG);
          // A responsive replacement may live in a different scroll area, and the step's
          // own control may stand low in the sheet that its way in has just opened.
          if (
            (!watched.isConnected &&
              state.tour?.steps[state.index]?.within === "pane") ||
            (layer && !layer.contains(watched))
          )
            reveal(anchor);
        }
        watching.observe(anchor);
        watched = anchor;
      }
      // A page a phone shows as a sheet holds the card too, or the sheet keeps the focus and presses.
      const owner = anchor.closest(DIALOG);
      if (owner !== host) {
        setHost(owner);
        return;
      }
      if (!layer.current || !card.current) return;
      // Overlay scrollbars disappear even while copy remains hidden. Keep
      // the unread portion visible without changing the card's dimensions.
      const text = copy.current;
      if (text && text.scrollHeight > text.clientHeight + 2) {
        const track =
          text.clientWidth === text.offsetWidth
            ? Math.max(0, text.clientHeight - 8)
            : 0;
        const top = text.offsetTop + 4;
        const length = Math.round(
          (track * text.clientHeight) / text.scrollHeight,
        );
        const offset = Math.round((track * text.scrollTop) / text.scrollHeight);
        setReading((old) =>
          old?.track === track &&
          old.top === top &&
          old.length === length &&
          old.offset === offset
            ? old
            : { track, top, length, offset },
        );
      } else setReading(null);
      // The app's own look, also over a panel that stands level in it: the card is one card
      // through the whole tour.
      const tan =
        Number.parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue("--tan"),
        ) || 0;
      const calm = !tan;
      const rect = litBox(anchor, tan);
      // The input alone may not identify the decision (for example,
      // two scores). Reserve its label as part of the same target.
      const caption = anchor
        .closest(".field")
        ?.querySelector(":scope > label:not(.sr-only)")
        ?.getBoundingClientRect();
      const fieldTop =
        caption?.height && caption.bottom <= rect.top ? caption.top : rect.top;
      const pad = calm ? 5 : 7;
      const frame = clearOf(
        layer.current.getBoundingClientRect(),
        !!host,
        anchor,
      );
      // Rotation can move the same anchor into another column, outside
      // the scroll area. Leave intentional scrolling alone.
      if (
        previous &&
        previous.frame.width !== Math.round(frame.width) &&
        (rect.top < frame.top || rect.bottom > frame.top + frame.height)
      ) {
        previous = null;
        reveal(anchor);
        watching.schedule();
        return;
      }
      const next = {
        frame: round(frame),
        dialog: host && round(host.getBoundingClientRect()),
        spot: round({
          // An anchor from edge to edge keeps its outline on the screen.
          left: Math.max(0, rect.left - pad),
          top: fieldTop - pad,
          width:
            Math.min(innerWidth, rect.right + pad) -
            Math.max(0, rect.left - pad),
          height: rect.bottom - fieldTop + 2 * pad,
        }),
        layer: round(layer.current.getBoundingClientRect()),
        height:
          card.current.offsetHeight +
          // Only measure overflowing text when layout actually caps its height.
          (card.current.style.maxBlockSize
            ? Math.max(0, card.current.scrollHeight - card.current.clientHeight)
            : 0) +
          (copy.current
            ? Math.max(0, copy.current.scrollHeight - copy.current.clientHeight)
            : 0),
      };
      if (
        previous &&
        sameBox(previous.spot, next.spot) &&
        sameBox(previous.layer, next.layer) &&
        sameBox(previous.frame, next.frame) &&
        sameBox(previous.dialog, next.dialog) &&
        previous.height === next.height
      )
        return;
      const entering = !previous;
      previous = next;
      // Inside a dialog the layer's origin may not be the viewport's: place relative to it.
      const { left, top } = next.layer;
      setSpot({
        ...next.spot,
        left: next.spot.left - left,
        top: next.spot.top - top,
      });
      const across = matchMedia(
        "(min-width: 33rem) and (max-height: 430px)",
      ).matches;
      let placed = placeCard(
        frame,
        next.spot,
        next.height,
        across ? 462 : calm ? 344 : 400,
        {
          across,
          dialog: next.dialog ?? undefined,
          heading: headingOf(anchor),
          keep: kept(anchor),
          inset: calm ? 8 : 0,
          rim: calm ? 0 : RIM,
        },
      );
      if (
        entering &&
        placed.maxHeight &&
        ((!host && makeRoom(anchor, next.spot, frame)) ||
          lower(anchor, shortOf(placed, next.spot, next.height)))
      ) {
        measure();
        return;
      }
      // The height at which one line of the words shows.
      const say = card.current?.querySelector<HTMLElement>(".tour-card__say");
      const least = say
        ? Math.ceil(
            next.height -
              Math.max(
                0,
                say.offsetHeight -
                  Number.parseFloat(getComputedStyle(say).lineHeight),
              ),
          )
        : 0;
      const past = raised ? 0 : pastOf(placed, next.spot, next.height, least);
      if (past) {
        raised = true;
        if (raise(anchor, past)) {
          measure();
          return;
        }
      }
      if (least) placed = withLine(placed, least, next.spot);
      const flat = across && placed.width >= ACROSS_MIN;
      if (placed.maxHeight) tight = frame.width;
      const level = !flat && tight === frame.width;
      // The light's own edge stays on the screen.
      const edge = calm ? 6 : 5;
      const lit = {
        left: Math.max(edge, next.spot.left),
        top: Math.max(edge, next.spot.top),
        right: Math.min(innerWidth - edge, next.spot.left + next.spot.width),
        bottom: Math.min(innerHeight - edge, next.spot.top + next.spot.height),
      };
      const width = Math.max(0, lit.right - lit.left);
      const height = Math.max(0, lit.bottom - lit.top);
      const hole: Hole = {
        left: lit.left,
        top: lit.top,
        width,
        height,
        rise:
          calm || anchor.hasAttribute("data-tour-frame") || !climbs(anchor)
            ? 0
            : Math.min(width * tan, height * 0.7),
        calm,
      };
      setLight({
        hole,
        slat: slat(
          hole,
          {
            ...placed,
            height: placed.maxHeight ?? next.height,
            rise: flat || level ? 0 : placed.width * tan,
          },
          placed.side,
        ),
      });
      setPlace({
        ...placed,
        across: flat,
        level,
        left: placed.left - left,
        top: placed.top - top,
      });
    };
    const watching = follow(measure, pageEnv());
    if (card.current) watching.observe(card.current);
    measure();
    return () => {
      clearTimeout(lost);
      watching.stop();
    };
  }, [state.phase, state.hidden, state.index, state.tour, host]);

  // From one step to the next the light and the card move together. While the page scrolls or
  // changes under them they follow at once.
  const placed = !!place;
  useEffect(() => {
    if (!placed) setMoves("open");
    else if (state.phase === "seeking") setMoves("on");
    else {
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const rest = setTimeout(() => setMoves(null), still ? 0 : MOVE_MS);
      return () => clearTimeout(rest);
    }
  }, [placed, state.phase]);

  // The new words come in with the card's own move.
  const told = useRef(-1);
  useLayoutEffect(() => {
    if (!placed || state.phase !== "showing" || told.current === state.index)
      return;
    const way = Math.sign(state.index - told.current);
    const first = told.current < 0;
    told.current = state.index;
    if (first || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const node of copy.current?.querySelectorAll("h2, p") ?? [])
      node.animate?.([{ opacity: 0, translate: `${way * 28}px 0` }, {}], {
        duration: 260,
        easing: "cubic-bezier(0.2, 0.9, 0.25, 1)",
      });
  }, [placed, state.phase, state.index]);

  // Focus moves to the card once per step, when it first shows.
  useEffect(() => {
    if (
      !place ||
      state.phase !== "showing" ||
      state.hidden ||
      (focusedStep.current?.index === state.index &&
        focusedStep.current.node === heading.current) ||
      (state.tour?.steps[state.index]?.within &&
        anchorOf(state.tour, state.index)?.closest(DIALOG) !== host)
    )
      return;
    focusedStep.current = { index: state.index, node: heading.current };
    if (card.current) card.current.scrollTop = 0;
    if (copy.current) copy.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
    // A sheet that closes with the step before gives the focus back to its row in the same moment:
    // the card takes it once more when that has happened.
    const shown = focusedStep.current;
    requestAnimationFrame(() => {
      if (
        shown === focusedStep.current &&
        !card.current?.contains(document.activeElement)
      )
        shown.node?.focus({ preventScroll: true });
    });
  }, [place, state.phase, state.hidden, state.index, state.tour, host]);

  // The card stays up, marked busy, while the next step is sought: no flash of the bare page,
  // and focus stays on it.
  const showing = state.phase === "showing" && step;
  if (showing)
    held.current = {
      step,
      n: position(state).n,
      of: position(state).of,
      back:
        canGoBack(state) &&
        (!step.within || !!state.tour?.steps[state.index - 1]?.within),
      last: isLast(state),
    };
  else if (state.phase === "idle") held.current = null;
  const view = showing || state.phase === "seeking" ? held.current : null;
  if (!view || state.hidden) return null;
  const busy = !showing;
  const { n, of } = view;
  const cardStyle = (
    place
      ? {
          "--wide": `${place.width}px`,
          translate: `${place.left}px ${place.top}px`,
          maxBlockSize: place.maxHeight,
          overflowY: place.maxHeight !== undefined ? "auto" : undefined,
        }
      : { visibility: "hidden" }
  ) as CSSProperties;
  return createPortal(
    <div
      className="tour-layer"
      data-volume={document.documentElement.dataset.volume}
      data-in-dialog={host ? "" : undefined}
      // A sheet clips everything inside it to its cut head; the top layer is
      // the way out that leaves the card inside the dialog's focus trap.
      popover={host ? "manual" : undefined}
      ref={attachLayer}
    >
      {light && (
        <Light
          hole={light.hole}
          sought={busy}
          moves={!!moves}
          use={view.step.kind === "do"}
        />
      )}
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
      <section
        ref={card}
        className="coach tour-card"
        data-paint="snow"
        role="dialog"
        aria-modal="false"
        aria-busy={busy || undefined}
        aria-labelledby={of > 1 ? `${titleId} ${positionId}` : titleId}
        data-anchor={view.step.anchor}
        data-across={place?.across ? "" : undefined}
        data-level={place?.level ? "" : undefined}
        // Only the words between the title and the buttons scroll.
        data-limited={
          place?.maxHeight && place.maxHeight >= LEAST ? "" : undefined
        }
        data-moves={moves === "on" ? "" : undefined}
        aria-describedby={view.step.body ? bodyId : undefined}
        data-side={place?.side}
        style={cardStyle}
      >
        {!!reading?.track && (
          <span
            aria-hidden
            className="tour-card__scroll"
            style={{ top: reading.top, height: reading.track }}
          >
            <i style={{ top: reading.offset, height: reading.length }} />
          </span>
        )}
        <section
          className="coach-copy tour-card__copy"
          ref={copy}
          aria-labelledby={reading ? titleId : undefined}
          tabIndex={reading ? 0 : undefined}
        >
          <header className="tour-card__head">
            <h2
              className="tour-card__name"
              id={titleId}
              ref={heading}
              tabIndex={-1}
            >
              {view.step.title}
            </h2>
            <IconButton
              className="tour-card__close"
              label={TOUR_COPY.close}
              variant="quiet"
              onClick={() => dispatch({ type: "close" })}
            >
              <X size={20} aria-hidden />
            </IconButton>
          </header>
          {view.step.body && (
            <p className="tour-card__say" id={bodyId}>
              {view.step.body}
            </p>
          )}
        </section>
        <footer className="coach-footer tour-card__foot">
          {of > 1 && (
            <span id={positionId} className="coach-position tour-card__at">
              {TOUR_COPY.position(n, of)}
              <span className="tour-card__ticks" aria-hidden>
                {Array.from({ length: of }, (_, i) => (
                  <i
                    // biome-ignore lint/suspicious/noArrayIndexKey: one tick for each step, in order
                    key={i}
                    data-on={i < n ? "" : undefined}
                    data-here={i === n - 1 ? "" : undefined}
                  />
                ))}
              </span>
            </span>
          )}
          {view.back && (
            <Button
              className="tour-card__act"
              variant="quiet"
              disabled={busy}
              onClick={() => dispatch({ type: "back" })}
            >
              {TOUR_COPY.back}
            </Button>
          )}
          {view.step.kind === "do" ? (
            // It presses the page's own control, under that control's name, and only one that
            // opens something. To any other it leads the keys, and the person presses it.
            <Button
              className="tour-card__act--go"
              disabled={busy}
              onClick={() => {
                if (tour.overview) dispatch({ type: "skip" });
                else {
                  const control = actionOf(anchorOf(tour, state.index));
                  if (opens(control)) control?.click();
                  else control?.focus({ preventScroll: true });
                }
              }}
            >
              {tour.overview
                ? TOUR_COPY.skip
                : actName(actionOf(anchorOf(tour, state.index)))}
            </Button>
          ) : (
            <Button
              className="tour-card__act--go"
              variant="primary"
              disabled={busy}
              onClick={() => dispatch({ type: "next" })}
            >
              {view.last ? TOUR_COPY.done : TOUR_COPY.next}
            </Button>
          )}
        </footer>
      </section>
      {light?.slat && !busy && !moves && (
        <i
          className="tour-light__slat"
          aria-hidden="true"
          style={{ clipPath: light.slat }}
        />
      )}
    </div>,
    host ?? document.body,
  );
}
