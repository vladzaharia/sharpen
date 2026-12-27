import { useEffect, useRef } from "react";
import type { Way } from "./way";

const ways = [
  { way: "film", name: "Clips" },
  { way: "question", name: "Question" },
  { way: "line", name: "Skate line" },
  { way: "heat", name: "Heat map" },
  { way: "events", name: "Events" },
] as const;

export function Ways({
  way,
  set,
  off,
}: {
  way: Way;
  set(way: Way): void;
  off: Partial<Record<Way, boolean>>;
}) {
  const row = useRef<HTMLElement>(null);
  // The row scrolls inside itself: the open one never stands outside of it.
  useEffect(() => {
    const line = row.current;
    const open = line?.children[ways.findIndex((one) => one.way === way)];
    if (!line || !open) return;
    const edge = line.getBoundingClientRect();
    const box = open.getBoundingClientRect();
    if (box.left < edge.left) line.scrollLeft -= edge.left - box.left;
    else if (box.right > edge.right) line.scrollLeft += box.right - edge.right;
  }, [way]);
  return (
    <nav ref={row} className="hone-room__modes" aria-label="Ways to watch">
      {ways.map(({ way: id, name }) => (
        <button
          key={id}
          type="button"
          aria-pressed={way === id}
          disabled={off[id]}
          onClick={() => set(id)}
        >
          {name}
        </button>
      ))}
    </nav>
  );
}
