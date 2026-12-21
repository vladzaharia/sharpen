import type { ReactNode } from "react";
import {
  gameSheet,
  rinkGuideFor,
  scheduleRinkGuide,
} from "../../src/core/rink-guides";
import { useRinkBrowser } from "./browse";

export type Place = {
  rink: string;
  surface?: string | null;
  rinkId?: string;
};

export function eventVenue({ rink, surface, rinkId }: Place) {
  return (
    rinkGuideFor(rink, surface) ??
    (rinkId ? scheduleRinkGuide(rinkId, surface) : undefined)
  );
}

export function RinkPlace({
  children,
  ...place
}: Place & { children: ReactNode }) {
  const browser = useRinkBrowser();
  const guide = eventVenue(place);
  if (!guide) return children;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className="rink-place-link"
      onClick={() =>
        browser.show(guide.id, gameSheet(guide, place.rink, place.surface))
      }
    >
      {children}
      <span className="sr-only"> · Rink guide</span>
    </button>
  );
}
