import { type RefObject, useLayoutEffect } from "react";

const ROWS =
  "h2, h3, p, input, label, button, a, svg, meter, li:not(:has(li)), [role=meter], [role=progressbar], .chip, .rally-board__ticks";

/** Before anything is scrolled, the bar cuts no row of the list under the benches: as many
 * whole ones as fit stand above it, or the list begins below it. */
export function useRest(
  list: RefObject<HTMLElement | null>,
  bar: RefObject<HTMLElement | null>,
  on: boolean,
) {
  useLayoutEffect(() => {
    const people = list.current;
    const dock = bar.current;
    const page = people?.parentElement;
    if (!on || !people || !dock || !page) return;
    const upright = matchMedia("(min-height: 30.01em)");
    let push = 0;
    const settle = () => {
      const top = page.getBoundingClientRect().top;
      const at = getComputedStyle(dock);
      const { left, width } = dock.getBoundingClientRect();
      const climb = Math.abs(
        Number.parseFloat(getComputedStyle(dock, "::before").top) || 0,
      );
      const low =
        document.documentElement.clientHeight -
        (top + window.scrollY) -
        (Number.parseFloat(at.bottom) || 0) -
        dock.offsetHeight;
      // The bar's edge climbs to the right: a row is hidden once its left end is.
      const edge = (x: number) => low - (climb * (x - left)) / (width || 1);
      const rows = [...people.querySelectorAll<HTMLElement>(ROWS)]
        .map((row) => row.getBoundingClientRect())
        .filter(({ height }) => height > 0)
        .map((row) => ({
          start: row.top - top - push,
          end: row.bottom - top - push,
          hidden: edge(row.left),
          whole: edge(row.right),
        }));
      const cut = (by: number) =>
        rows.some(
          ({ start, end, hidden, whole }) =>
            start + by < hidden && end + by > whole,
        );
      const next = upright.matches
        ? ([0, ...rows.map(({ start, hidden }) => Math.ceil(hidden - start))]
            .filter((by) => by >= 0)
            .sort((a, b) => a - b)
            .find((by) => !cut(by)) ?? 0)
        : 0;
      if (next === push) return;
      push = next;
      people.style.setProperty("--push", `${push}px`);
    };
    settle();
    const seen = new ResizeObserver(settle);
    for (const part of page.children) seen.observe(part);
    window.addEventListener("resize", settle);
    return () => {
      seen.disconnect();
      window.removeEventListener("resize", settle);
      people.style.removeProperty("--push");
    };
  }, [list, bar, on]);
}
