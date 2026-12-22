import { useSearch } from "@tanstack/react-router";
import {
  type FocusEvent,
  type MouseEvent,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import type { Search } from "../../router";
import { focusAfterDialog } from "../../ui";
import { scrollerOf, viewOf } from "../scroller";

type Position = {
  scope: string;
  top: number;
  row?: string;
  day?: boolean;
  action?: boolean;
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

function previous(scope: string): Position | undefined {
  try {
    const value = sessionStorage.getItem(storageKey);
    const position = value ? JSON.parse(value) : fallback;
    if (position?.scope === scope && Number.isFinite(position.top))
      return position;
  } catch {
    if (fallback?.scope === scope) return fallback;
  }
}

function getRow(target: Element | null) {
  return target?.closest<HTMLElement>("[data-calendar-key]")?.dataset
    .calendarKey;
}

function findRow(calendar: HTMLElement, key?: string) {
  return [
    ...calendar.querySelectorAll<HTMLElement>("[data-calendar-key]"),
  ].find((entry) => entry.dataset.calendarKey === key);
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
  const sheet = useSearch({
    strict: false,
    select: ({ iceTime, replyGame, preference }) => {
      if (preference === "ice") return;
      if (iceTime) return `ice-${iceTime}`;
      if (replyGame) return `game-${replyGame}`;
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
              ".calendar-action button:enabled",
            )) ??
          null,
      );
    if (!focused.current || focused.current.isConnected) return;
    focused.current = null;
    if (document.activeElement === document.body)
      return focusAfterDialog(
        () =>
          root.current?.querySelector<HTMLElement>(
            "[data-day][aria-pressed=true]",
          ) ?? null,
      );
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
    const row = getRow(target);
    const page = scrollerOf(root.current);
    if (row && page)
      remember({
        scope,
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
          top: page.scrollTop,
          row: getRow(target),
          action: !!target?.closest(".calendar-action"),
          venue: !!target?.closest(".rink-place-link"),
          related: !!target?.closest(".calendar-related"),
          day: target?.hasAttribute("data-day"),
        });
    }
    window.addEventListener("pagehide", reload);
    return () => window.removeEventListener("pagehide", reload);
  }, [scope]);
  useLayoutEffect(() => {
    if (restored.current || busy) return;
    const position = previous(scope);
    if (!position) {
      restored.current = true;
      return;
    }
    const frame = requestAnimationFrame(() => {
      const calendar = root.current;
      const page = scrollerOf(calendar);
      if (!page || !calendar) return;
      const row = findRow(calendar, position.row);
      const action = row?.querySelector<HTMLElement>(
        ".calendar-action button:enabled, .calendar-action a[href]",
      );
      const link = row?.querySelector<HTMLElement>(
        ".calendar-link a[href], a[href], .calendar-link button",
      );
      const target =
        (position.related
          ? row?.querySelector<HTMLElement>(".calendar-related")
          : null) ??
        (position.venue
          ? row?.querySelector<HTMLElement>(".rink-place-link")
          : null) ??
        (position.action ? (action ?? link) : (link ?? action)) ??
        (position.row || position.day
          ? calendar.querySelector<HTMLElement>("[data-day][aria-pressed=true]")
          : null);
      restored.current = true;
      remember();
      // A reader may already have tabbed to a control while another feed loaded.
      const active = document.activeElement;
      // The frame puts the focus on the heading of a page that arrives: nobody chose that.
      if (
        active !== document.body &&
        active !== page &&
        active !== target &&
        !active?.matches("h1")
      )
        return;
      page.scrollTop = position.top;
      target?.focus({ preventScroll: true });
      if (target) {
        const view = viewOf(page);
        const bounds = target.getBoundingClientRect();
        if (bounds.top < view.top + 4 || bounds.bottom > view.bottom - 4) {
          target.scrollIntoView({ block: "nearest" });
        }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [scope, busy]);
  return { ref: root, onClickCapture: save, onFocusCapture: track };
}
