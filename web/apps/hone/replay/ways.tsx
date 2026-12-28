import { CircleQuestionMark, Film, Flame, Layers, Route } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Way } from "./way";

const ways = [
  { way: "film", name: "Clips", Sign: Film },
  { way: "question", name: "Question", Sign: CircleQuestionMark },
  { way: "line", name: "Skate line", Sign: Route },
  { way: "heat", name: "Heat map", Sign: Flame },
  { way: "events", name: "Events", Sign: Layers },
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
      {ways.map(({ way: id, name, Sign }) => (
        <button
          key={id}
          type="button"
          aria-pressed={way === id}
          disabled={off[id]}
          onClick={() => set(id)}
        >
          <Sign aria-hidden />
          {name}
        </button>
      ))}
    </nav>
  );
}
