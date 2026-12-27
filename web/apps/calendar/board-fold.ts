import { type RefObject, useLayoutEffect } from "react";
import { byHand, intoView, topOf } from "../../../packages/ui/src/in-view";
import { prefersReducedMotion } from "../../../packages/ui/src/motion";

const EASE = "cubic-bezier(0.2, 0.85, 0.25, 1)";

/**
 * A week that stays at the top gives its rows up to the strip of days while what
 * is opened under it does not fit, and says where the opened row begins. The
 * list moves there in one motion with the row that opens.
 */
export function useBoardFold(
  root: RefObject<HTMLElement | null>,
  open: string | null,
  /** Another week or list may hold other rows. */
  list: string,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: another list is another layout.
  useLayoutEffect(() => {
    const page = root.current;
    const top = page?.querySelector<HTMLElement>(
      ":scope > .calendar-schedule__top",
    );
    const days = page?.querySelector<HTMLElement>(
      ":scope > .calendar-schedule__days",
    );
    if (!page || !top || !days) return;

    const item = () =>
      open === null
        ? null
        : days.querySelector<HTMLElement>('[data-form="open"]');

    /** `anew`: another height of the window, where the week may have its room again. */
    function place(move: boolean, anew = false) {
      if (!page || !top || !days) return;
      const before = days.getBoundingClientRect().top;
      const folded = page.hasAttribute("data-folded");
      const held = document.activeElement;
      const day = top.contains(held) && held?.getAttribute("data-day");
      const row = item();
      // Folded for one row the week stays so for the next: the list keeps its
      // place, and nothing is unfolded only to be measured.
      const kept = folded && !anew && !!row;
      if (!kept) page.removeAttribute("data-folded");
      const stays = getComputedStyle(top).position === "sticky";
      // Said while nothing is open too: the list that opens a row brings it to
      // the right place at its first move.
      page.toggleAttribute("data-under", stays);
      if (stays) {
        const over = Number.parseFloat(getComputedStyle(top).top) || 0;
        // The list's first edge leans up into the foot of the week.
        const rise = -Number.parseFloat(getComputedStyle(days).marginTop) || 0;
        const end = () => over + top.offsetHeight - rise;
        if (row && row.offsetHeight > innerHeight - topOf(page) - end())
          page.setAttribute("data-folded", "");
        page.style.setProperty("--board-end", `${end()}px`);
        // The day that had the focus stands in the other form of the week now.
        if (day && !held?.getClientRects().length)
          [...top.querySelectorAll<HTMLElement>(`[data-day="${day}"]`)]
            .find((other) => other.getClientRects().length)
            ?.focus({ preventScroll: true });
        // The list brings the row into view by itself. Only a week that has
        // folded or unfolded since moves it from there, also when the row grew
        // after it opened: a second look while the rows still travel would read
        // them on their way.
        const head = row?.querySelector<HTMLElement>(".ui-strip");
        const turned = folded !== page.hasAttribute("data-folded");
        if (row && head && !anew && turned && !byHand)
          intoView(head, row, "instant");
      }
      if (!move) return;
      const by = before - days.getBoundingClientRect().top;
      if (by && !prefersReducedMotion())
        days.animate(
          { translate: [`0 ${by}px`, "0 0"] },
          { duration: 320, easing: EASE },
        );
    }

    place(true);
    const resized = () => place(false, true);
    addEventListener("resize", resized);
    // What is opened may still be on its way, and grows the row when it comes.
    const row = item();
    let height = row?.offsetHeight;
    const grown = new ResizeObserver(() => {
      if (!row || row.offsetHeight === height) return;
      height = row.offsetHeight;
      place(false);
    });
    if (row) grown.observe(row);
    return () => {
      removeEventListener("resize", resized);
      grown.disconnect();
    };
  }, [root, open, list]);
}
