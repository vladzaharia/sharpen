import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { PageKey } from "./data";

export function useMedia(query: string) {
  return useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export type Zone = {
  key: PageKey;
  name: string;
  fact?: string;
  done: boolean;
};

/** The lines painted between the zones, by how many there are. */
const LINES: Record<number, string[]> = {
  2: ["red"],
  3: ["blue", "blue"],
  4: ["blue", "red", "blue"],
  5: ["goal", "blue", "blue", "goal"],
  6: ["goal", "blue", "red", "blue", "goal"],
};

/** The way through setup as a sheet of ice: where the menu stands on a wide
 * screen, lying under the header on a phone. */
export function Way({
  zones,
  at,
  onGo,
}: {
  zones: Zone[];
  at: PageKey;
  onGo: (key: PageKey) => void;
}) {
  const wide = useMedia("(min-width: 48em)");
  const anchor = useRef<HTMLSpanElement>(null);
  const [host, setHost] = useState<Element | null>(null);
  useLayoutEffect(() => {
    setHost(
      anchor.current
        ?.closest(".shell-shell")
        ?.querySelector(".shell-shell__places") ?? null,
    );
  }, []);
  const lines = LINES[zones.length] ?? [];
  const rail = (
    <nav
      className="office-setup__way"
      aria-label="Setup"
      data-stands={wide && host ? "up" : "flat"}
      // Where the menu stands it is always night, whatever the page beside it wears.
      data-night={wide && host ? "" : undefined}
    >
      <ol>
        {zones.map((zone, index) => {
          const now = zone.key === at;
          const reach = !now && (zone.done || !!zones[index - 1]?.done);
          return (
            <li
              key={zone.key}
              data-now={now || undefined}
              data-done={zone.done || undefined}
              data-line={lines[index]}
            >
              <button
                type="button"
                disabled={!reach}
                aria-current={now ? "step" : undefined}
                onClick={() => onGo(zone.key)}
              >
                <b>{zone.name}</b>
                {zone.fact && <span>{zone.fact}</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
  return (
    <>
      <span ref={anchor} hidden />
      {wide && host ? createPortal(rail, host) : rail}
    </>
  );
}
