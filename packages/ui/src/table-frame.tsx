import { type ReactNode, type RefObject, useLayoutEffect } from "react";

export type Cell<Row> = {
  key: string;
  label: string;
  value: (row: Row) => string | number;
  numeric?: boolean;
  render?: (row: Row) => ReactNode;
};
export type Collection<Row> = {
  label: string;
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  empty?: ReactNode;
  pin?: "start" | "end" | "both";
};

type Frame = {
  label: string;
  pin?: Collection<unknown>["pin"];
  stickyHeader?: boolean;
  grid?: boolean;
  viewport: RefObject<HTMLElement | null>;
  children: ReactNode;
};

/** Let the edges scroll normally if pinning them would obscure the middle
 * columns. Recheck the actual header after a font, column or zoom change. */
export function TableFrame({
  viewport,
  label,
  pin,
  stickyHeader,
  grid,
  children,
}: Frame) {
  useLayoutEffect(() => {
    const el = viewport.current;
    const head = el?.querySelector("thead");
    if (!el || !head) return;
    const first = head.querySelector("th:first-child");
    const last = head.querySelector("th:last-child");
    function measure() {
      if (!el || !head) return;
      const height = Math.ceil(head.getBoundingClientRect().height);
      const header = stickyHeader && el.clientHeight - height >= 56;

      const start = Math.ceil(first?.getBoundingClientRect().width ?? 0);
      const end = Math.ceil(last?.getBoundingClientRect().width ?? 0);
      let free =
        el.clientWidth - Math.max(96, el.clientWidth * 0.36, grid ? end : 0);
      const left = pin && pin !== "end" && start <= free;
      if (left) free -= start;
      const right = pin && pin !== "start" && end <= free && first !== last;
      el.toggleAttribute("data-sticky", !!header);
      el.toggleAttribute("data-start", !!left);
      el.toggleAttribute("data-end", !!right);
      el.style.scrollPaddingBlockStart = `${header ? height : 0}px`;
      el.style.scrollPaddingInlineStart = `${left ? start : 0}px`;
      el.style.scrollPaddingInlineEnd = `${right ? end : 0}px`;
    }
    measure();
    const observer = new ResizeObserver(measure);
    for (const target of [el, head, first, last])
      if (target) observer.observe(target);
    return () => observer.disconnect();
  });
  return (
    <section
      className="ui-data-scroll"
      aria-label={label}
      ref={viewport}
      data-bound={stickyHeader || undefined}
      tabIndex={grid ? undefined : 0}
      onFocus={(event) => {
        const target = event.target;
        // A keyboard move after a pointer interaction can still be in
        // pointer modality. Reveal partially visible cells in either case.
        // WebKit focuses a surrounding negative-tabindex cell on a
        // button press. Moving the cell then would move the click target.
        if (target !== event.currentTarget && target.tabIndex >= 0)
          target.scrollIntoView({
            block: "nearest",
            inline: "nearest",
            behavior: "instant",
          });
      }}
    >
      {children}
    </section>
  );
}
