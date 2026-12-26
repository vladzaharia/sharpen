import { type ReactNode, useLayoutEffect, useRef } from "react";

type Watch = { change(): void; size: string };
const watched = new Map<Element, Watch>();
const due = new Set<Watch>();
let watcher: ResizeObserver | undefined;
const sizeOf = (element: Element) => {
  const { width, height } = element.getBoundingClientRect();
  return `${width} ${height}`;
};
/** One observer for every part that has to know its width. Calls back at once
 * and in the frame after each change of size. */
export function onResize(element: Element, change: () => void): () => void {
  watcher ??= new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const watch = watched.get(target);
      const size = sizeOf(target);
      if (!watch || watch.size === size) continue;
      watch.size = size;
      if (!due.size)
        requestAnimationFrame(() => {
          const now = [...due];
          due.clear();
          for (const { change } of now) change();
        });
      due.add(watch);
    }
  });
  change();
  const watch = { change, size: sizeOf(element) };
  watched.set(element, watch);
  watcher.observe(element);
  return () => {
    watched.delete(element);
    due.delete(watch);
    watcher?.unobserve(element);
  };
}
/** For whoever has just put `inside` on the page: its parts were made off it and
 * have no size yet. Asks them again before the first paint. */
export function placed(inside: Element) {
  for (const [element, watch] of watched) {
    if (watch.size !== "0 0" || !inside.contains(element)) continue;
    watch.change();
    watch.size = sizeOf(element);
  }
}

const lineOf = (element: Element) => {
  const { lineHeight, fontSize } = getComputedStyle(element);
  return Number.parseFloat(lineHeight) || Number.parseFloat(fontSize);
};
/** Whether the words take a second line. Each part is measured by its own type:
 * a title is no second line because the words beside it are small. */
function wrapped(words: HTMLElement) {
  const parts = [...words.children].filter(
    (part): part is HTMLElement =>
      // What is only spoken takes no room.
      part instanceof HTMLElement && part.offsetHeight > 1,
  );
  const tallest = Math.max(
    lineOf(words),
    ...parts.map((part) => part.offsetHeight),
  );
  return (
    words.offsetHeight > tallest * 1.9 ||
    parts.some(
      (part) =>
        (part.textContent && part.offsetHeight > lineOf(part) * 1.9) ||
        parts.some(
          (above) => part.offsetTop >= above.offsetTop + above.offsetHeight - 2,
        ),
    )
  );
}

/** A line that stands alone and climbs with the slope. It makes its own room
 * above. When it wraps it is running text, and stands level. */
export function Climb({
  children,
  as: Text = "p",
  wide = false,
  level = false,
}: {
  children: ReactNode;
  as?: "p" | "h2" | "h3" | "div" | "span";
  /** Two ends on one line, the second one at the far end. */
  wide?: boolean;
  level?: boolean;
}) {
  // A block may hold headings, so its words are a block too.
  const Words = Text === "div" ? "div" : "span";
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const line = root.current;
    if (!line || level) return;
    return onResize(line, () => {
      const { firstElementChild: words } = line;
      if (!(words instanceof HTMLElement)) return;
      line.toggleAttribute("data-wraps", wrapped(words));
    });
  }, [level]);
  return (
    <Text
      className="ui-climb"
      data-wide={wide ? "" : undefined}
      data-level={level ? "" : undefined}
      // One element of three kinds. React's types cannot follow the choice.
      ref={root as never}
    >
      <Words className="ui-climb__words">{children}</Words>
    </Text>
  );
}
