import { useSearch } from "@tanstack/react-router";
import {
  createContext,
  type FocusEvent,
  type MouseEvent,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Search } from "../../router";
import { focusAfterDialog } from "../../ui";
import { scrollerOf, viewOf } from "../scroller";

type Position = {
  scope: string;
  /** The plan that stood open. */
  sheet?: string;
  top: number;
  row?: string;
  day?: boolean;
  venue?: boolean;
  related?: boolean;
};

const storageKey = "sharpen:calendar:position";
let fallback: Position | undefined;

function remember(position?: Position) {
  fallback = position;
  try {
    if (position) sessionStorage.setItem(storageKey, JSON.stringify(position));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // In a restricted browser Back still works in the current document.
  }
}

/** The place left in this list. A link to another plan does not take the reader back to it. */
function previous(scope: string, sheet?: string): Position | undefined {
  const same = (position?: Position) =>
    position?.scope === scope && (!sheet || sheet === position.sheet);
  try {
    const value = sessionStorage.getItem(storageKey);
    const position = value ? JSON.parse(value) : fallback;
    if (same(position) && Number.isFinite(position.top)) return position;
  } catch {
    if (same(fallback)) return fallback;
  }
}

/** The day that takes a focus whose row is gone: the pressed one, else the first that shows. */
function dayToFocus(root: HTMLElement | null) {
  const days = [
    ...(root?.querySelectorAll<HTMLElement>("[data-day]") ?? []),
  ].filter((day) => day.getClientRects().length);
  return (
    days.find((day) => day.getAttribute("aria-pressed") === "true") ??
    days[0] ??
    null
  );
}

/** The plan that the reader left from, while the way back is still to be taken. */
export function leftFrom() {
  try {
    const value = sessionStorage.getItem(storageKey);
    return value ? (JSON.parse(value) as Position).row : fallback?.row;
  } catch {
    return fallback?.row;
  }
}

function getRow(target: Element | null) {
  return target?.closest<HTMLElement>("[data-job]")?.dataset.job;
}

function findRow(calendar: HTMLElement, key?: string) {
  return [...calendar.querySelectorAll<HTMLElement>("[data-job]")].find(
    (entry) => entry.dataset.job === key,
  );
}

export const HoldReturn = createContext<(() => () => void) | null>(null);

/** An open plan that still reads is shorter than the one the reader left. The
 * way back waits for it, or the page ends before their place. */
export function useHoldReturn(reading: boolean) {
  const hold = useContext(HoldReturn);
  useLayoutEffect(() => (reading ? hold?.() : undefined), [hold, reading]);
}

/** Until the page has stopped moving: before that it is not at its full height,
 * and WebKit moves it again while a page's transition runs. */
async function atRest() {
  for (let look = 0; look < 3; look++) {
    const running = (document.getAnimations?.() ?? []).filter(
      (one) =>
        // A paused one never finishes, and one that loops never does either.
        one.playState === "running" &&
        one.timeline === document.timeline &&
        one.effect?.getComputedTiming().iterations !== Infinity,
    );
    if (!running.length) return;
    await Promise.allSettled(running.map((one) => one.finished));
    await new Promise(requestAnimationFrame);
  }
}

/** Save a scroll position and a stable key, never a selector or return URL.
 * Resolve it against a fresh, authorized list once both reads have settled. */
export function useCalendarReturn(
  guild: string,
  teamId: string | undefined,
  selection: Search,
  busy: boolean,
) {
  const root = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  const focused = useRef<HTMLElement | null>(null);
  const [holds, setHolds] = useState(0);
  const hold = useCallback(() => {
    setHolds((count) => count + 1);
    return () => setHolds((count) => count - 1);
  }, []);
  const sheet = useSearch({
    strict: false,
    select: ({ iceTime, replyGame, replyEvent }) => {
      if (iceTime) return `ice-${iceTime}`;
      if (replyGame) return `game-${replyGame}`;
      if (replyEvent) return `event-${replyEvent}`;
    },
  });
  const previousSheet = useRef(sheet);
  function track(event: FocusEvent<HTMLDivElement>) {
    // Portals carry the sheet's focus through React, but are outside the list.
    if (event.currentTarget.contains(event.target))
      focused.current = getRow(event.target) ? event.target : null;
  }
  useEffect(() => {
    const closed = previousSheet.current;
    previousSheet.current = sheet;
    // A reloaded or pasted sheet has no opener for the dialog to restore.
    if (
      closed &&
      !sheet &&
      !focused.current &&
      document.activeElement === document.body
    )
      return focusAfterDialog(
        () =>
          (root.current &&
            findRow(root.current, closed)?.querySelector<HTMLElement>(
              ".ui-strip__press",
            )) ??
          null,
      );
    if (!focused.current || focused.current.isConnected) return;
    focused.current = null;
    if (document.activeElement === document.body)
      return focusAfterDialog(() => dayToFocus(root.current));
  });
  const scope = JSON.stringify([location.pathname, guild, teamId, selection]);
  function save(event: MouseEvent) {
    if (
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const venue = !!target.closest(".rink-place-link");
    if (!venue && !target.closest("a[href]")) return;
    // What an open plan holds beside its row is that row's too.
    const row = getRow(target) ?? sheet;
    const page = scrollerOf(root.current);
    if (row && page)
      remember({
        scope,
        sheet,
        top: page.scrollTop,
        row,
        venue,
        related: !!target.closest(".calendar-related"),
      });
  }
  useEffect(() => {
    function reload() {
      const page = scrollerOf(root.current);
      const target = document.activeElement;
      if (page)
        remember({
          scope,
          sheet,
          top: page.scrollTop,
          row: getRow(target),
          venue: !!target?.closest(".rink-place-link"),
          related: !!target?.closest(".calendar-related"),
          day: target?.hasAttribute("data-day"),
        });
    }
    window.addEventListener("pagehide", reload);
    return () => window.removeEventListener("pagehide", reload);
  }, [scope, sheet]);
  useLayoutEffect(() => {
    if (restored.current || busy) return;
    if (holds) {
      // Whoever scrolls the page meanwhile has chosen their place.
      const stay = () => {
        restored.current = true;
        remember();
      };
      const signs = ["wheel", "touchmove"] as const;
      for (const sign of signs)
        window.addEventListener(sign, stay, { once: true, passive: true });
      return () => {
        for (const sign of signs) window.removeEventListener(sign, stay);
      };
    }
    const position = previous(scope, sheet);
    if (!position) {
      restored.current = true;
      return;
    }
    let gone = false;
    const frame = requestAnimationFrame(async () => {
      await atRest();
      if (gone) return;
      const calendar = root.current;
      const page = scrollerOf(calendar);
      if (!page || !calendar) return;
      const row = findRow(calendar, position.row);
      const line = row?.querySelector<HTMLElement>(".ui-strip__press");
      const target =
        (position.related
          ? row?.querySelector<HTMLElement>(".calendar-related")
          : null) ??
        (position.venue
          ? row?.querySelector<HTMLElement>(".rink-place-link")
          : null) ??
        line ??
        (position.row || position.day ? dayToFocus(calendar) : null);
      restored.current = true;
      remember();
      // A reader may already have tabbed to a control while another feed loaded.
      const active = document.activeElement;
      // The frame puts the focus on the heading of a page that arrives: nobody chose that.
      // On what was pressed in the row that was left, it stays.
      const pressed = !!active && active !== row && !!row?.contains(active);
      if (
        active !== document.body &&
        active !== page &&
        active !== target &&
        !active?.matches("h1") &&
        !pressed
      )
        return;
      page.scrollTop = position.top;
      // A row far down has a guessed height until it is near: the page is short
      // of the place until the rows there are drawn, so it is asked for again.
      if (page.scrollTop < position.top - 1)
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            page.scrollTop = position.top;
          }),
        );
      if (pressed) return;
      target?.focus({ preventScroll: true });
      if (target) {
        const view = viewOf(page);
        const bounds = target.getBoundingClientRect();
        if (bounds.top < view.top + 4 || bounds.bottom > view.bottom - 4) {
          target.scrollIntoView({ block: "nearest" });
        }
      }
    });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
    };
  }, [scope, sheet, busy, holds]);
  return {
    hold,
    position: { ref: root, onClickCapture: save, onFocusCapture: track },
  };
}
