import { type KeyboardEvent, useLayoutEffect, useRef } from "react";

/** Where a key takes the focus among rows of buttons, or null when there is nothing that way. */
export function boardStep(
  lengths: readonly number[],
  [row, at]: readonly [number, number],
  key: string,
): [number, number] | null {
  const to: [number, number] | null =
    key === "ArrowLeft"
      ? [row, at - 1]
      : key === "ArrowRight"
        ? [row, at + 1]
        : key === "Home"
          ? [row, 0]
          : key === "End"
            ? [row, (lengths[row] ?? 0) - 1]
            : key === "ArrowUp"
              ? [row - 1, Math.min(at, (lengths[row - 1] ?? 0) - 1)]
              : key === "ArrowDown"
                ? [row + 1, Math.min(at, (lengths[row + 1] ?? 0) - 1)]
                : null;
  return to && to[1] >= 0 && to[1] < (lengths[to[0]] ?? 0) ? to : null;
}

/** One Tab stop for all the buttons of a board's rows, with the arrow keys between them.
 * The stop is where the focus was last, else what is pressed, else today, else the first. */
export function useBoardKeys(rows: string) {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<HTMLElement | null>(null);
  const grid = () =>
    [...(root.current?.querySelectorAll(rows) ?? [])].map((row) =>
      row.matches("button")
        ? [row as HTMLElement]
        : [...row.querySelectorAll<HTMLElement>("button:not([role])")],
    );
  const stop = (on: HTMLElement | undefined) => {
    for (const button of grid().flat())
      button.tabIndex = button === on ? 0 : -1;
  };
  useLayoutEffect(() => {
    const all = grid().flat();
    stop(
      (last.current && all.includes(last.current) && last.current) ||
        all.find((b) => b.getAttribute("aria-pressed") === "true") ||
        all.find((b) => b.hasAttribute("data-today")) ||
        all[0],
    );
  });
  return {
    ref: root,
    onFocus({ target }: { target: EventTarget }) {
      if (
        !grid()
          .flat()
          .includes(target as HTMLElement)
      )
        return;
      last.current = target as HTMLElement;
      stop(last.current);
    },
    onKeyDown(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return;
      const buttons = grid();
      const row = buttons.findIndex((r) =>
        r.includes(event.target as HTMLElement),
      );
      if (row < 0) return;
      const to = boardStep(
        buttons.map((r) => r.length),
        [
          row,
          (buttons[row] as HTMLElement[]).indexOf(event.target as HTMLElement),
        ],
        event.key,
      );
      if (!to) return;
      event.preventDefault();
      // Not the list's keys, which turn the week.
      event.stopPropagation();
      buttons[to[0]]?.[to[1]]?.focus();
    },
  };
}
