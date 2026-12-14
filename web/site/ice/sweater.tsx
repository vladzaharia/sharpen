import { useLayoutEffect, useRef } from "react";

export function Sweater({ number }: { number: string }) {
  return (
    <svg className="game-shirt" viewBox="0 0 88 78" aria-hidden="true">
      <use href="#line-shirt" />
      <text x="44" y="54" textAnchor="middle" fill="#0a1219">
        {number}
      </text>
    </svg>
  );
}

// Track the previous slot by jersey. Measuring both slots at handoff
// accommodates any change in scroll position, window size or text scale.
export function useShifts<T extends HTMLElement>() {
  const box = useRef<T>(null);
  const stops = useRef(new Map<string, HTMLElement>());
  useLayoutEffect(() => {
    if (!box.current) return;
    for (const player of box.current.querySelectorAll<HTMLElement>(
      "[data-shift]",
    )) {
      const id = player.dataset.shift;
      const to = player.parentElement;
      if (!to || !id) continue;
      const from = stops.current.get(id);
      stops.current.set(id, to);
      if (!from || from === to) continue;
      const a = from.getBoundingClientRect();
      const b = to.getBoundingClientRect();
      player.style.setProperty(
        "--travel",
        `${a.top - b.top + (a.height - b.height) / 2}px`,
      );
      player.classList.add("changing-lines");
    }
  });
  return box;
}
