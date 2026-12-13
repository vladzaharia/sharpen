import { type RefObject, useLayoutEffect, useRef, useState } from "react";

type WindowState = {
  start: number;
  end: number;
  width: number;
  sizes: ReadonlyMap<string, number>;
};
const estimate = 52;
const buffer = 3;

type Slice = { index: number; before: number };

/** A window of measured rows plus the active row, even when a reader
 * scrolls it far out of view. Its DOM node, draft and caret all survive. */
export function useGridWindow(
  viewport: RefObject<HTMLElement | null>,
  keys: readonly string[],
  active: number,
  virtual: boolean,
) {
  const [state, update] = useState<WindowState>(() => ({
    start: 0,
    end: 6,
    width: 0,
    sizes: new Map(),
  }));
  const anchor = useRef<{
    row: HTMLTableRowElement;
    offset: number;
    scroll: number;
  } | null>(null);
  const size = (key: string) => state.sizes.get(key) ?? estimate;
  const lines: Slice[] = [];
  let space = 0;
  for (const [index, key] of keys.entries()) {
    if (
      !virtual ||
      index === active ||
      (index >= state.start && index < state.end)
    ) {
      lines.push({ index, before: space });
      space = 0;
    } else space += size(key);
  }

  useLayoutEffect(() => {
    const root = viewport.current;
    const table = root?.querySelector("table");
    if (!root || !table || !virtual) return;
    const rows = Array.from(
      table.querySelectorAll<HTMLTableRowElement>("tr[data-grid-row]"),
    );
    // When a jump exposes rows of previously unknown height, a wrapped
    // line above the destination must not push it under a sticky edge.
    const previous = anchor.current;
    anchor.current = null;
    if (
      previous?.row.isConnected &&
      Math.abs(root.scrollTop - previous.scroll) < 1
    ) {
      const position =
        previous.row.getBoundingClientRect().top -
        root.getBoundingClientRect().top;
      const change = position - previous.offset;
      if (Math.abs(change) >= 1) root.scrollTop += change;
    }
    const measure = () => {
      const width = table.offsetWidth;
      let edits = state.width !== width ? new Map<string, number>() : undefined;
      const top = root.scrollTop;
      const bottom = top + root.clientHeight;
      const header = table.tHead?.offsetHeight ?? 0;
      for (const row of rows) {
        const key = keys[Number(row.dataset.gridRow)];
        if (key === undefined) continue;
        const height = row.getBoundingClientRect().height;
        if (!height || height === (edits ?? state.sizes).get(key)) continue;
        edits ??= new Map(state.sizes);
        edits.set(key, height);
      }
      const sizes = edits ?? state.sizes;
      let y = header;
      let start = 0;
      let end = 0;
      for (const [i, key] of keys.entries()) {
        y += sizes.get(key) ?? estimate;
        if (y <= top) start = i + 1;
        end = i + 1;
        if (y >= bottom) break;
      }
      start = Math.max(0, start - buffer);
      end = Math.min(keys.length, end + buffer);
      if (edits || start !== state.start || end !== state.end) {
        const bounds = root.getBoundingClientRect();
        const row = rows.find((item) => {
          const line = item.getBoundingClientRect();
          return (
            line.top >= bounds.top + header - 1 && line.top < bounds.bottom
          );
        });
        anchor.current = row
          ? {
              row,
              offset: row.getBoundingClientRect().top - bounds.top,
              scroll: top,
            }
          : null;
        update({ start, end, width, sizes });
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(table);
    for (const row of rows) observer.observe(row);
    root.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      root.removeEventListener("scroll", measure);
    };
  });
  return { lines, after: space };
}

export function GridSpace({
  height,
  columns,
}: {
  height: number;
  columns: number;
}) {
  return height > 0 ? (
    <tr aria-hidden className="ui-grid-space">
      <td colSpan={columns} style={{ height }} />
    </tr>
  ) : null;
}
