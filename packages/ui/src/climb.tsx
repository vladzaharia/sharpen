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
      const { lineHeight, fontSize } = getComputedStyle(words);
      const one = Number.parseFloat(lineHeight) || Number.parseFloat(fontSize);
      const tops = [...words.children].map(
        (part) => (part as HTMLElement).offsetTop,
      );
      const wraps =
        words.offsetHeight > one * 1.9 &&
        // Something tall in the line is no second line.
        (tops.length < 2 || Math.max(...tops) - Math.min(...tops) > one * 0.7);
      line.toggleAttribute("data-wraps", wraps);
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
