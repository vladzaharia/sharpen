import {
  CircleHelp,
  Film as FilmSign,
  Flame,
  Layers,
  Route as RouteSign,
} from "lucide-react";
import type { Way } from "./way";

const ways = [
  { way: "film", name: "Film", Sign: FilmSign },
  { way: "question", name: "Question", Sign: CircleHelp },
  { way: "line", name: "Skate line", Sign: RouteSign },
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
  return (
    <nav className="hone-room__modes" aria-label="Ways to watch">
      {ways.map(({ way: id, name, Sign }) => (
        <button
          key={id}
          type="button"
          aria-pressed={way === id}
          disabled={off[id]}
          onClick={() => set(id)}
        >
          <i aria-hidden />
          <Sign aria-hidden />
          <span>{name}</span>
        </button>
      ))}
    </nav>
  );
}
