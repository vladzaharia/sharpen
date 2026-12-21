import type { ReactNode } from "react";
import {
  gameSheet,
  type RinkGuideId,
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
}: Place & { children?: ReactNode }) {
  const guide = eventVenue(place);
  if (!guide) return children ?? place.rink;
  const sheet = gameSheet(guide, place.rink, place.surface);
  const surface =
    sheet && guide.sheets.length > 1 ? guide.sheets[sheet - 1] : place.surface;
  return (
    <PlaceButton id={guide.id} sheet={sheet}>
      {children ?? [guide.name, surface].filter(Boolean).join(" · ")}
    </PlaceButton>
  );
}

function PlaceButton({
  id,
  sheet,
  children,
}: {
  id: RinkGuideId;
  sheet?: number;
  children: ReactNode;
}) {
  const browser = useRinkBrowser();
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className="rink-place-link"
      onClick={() => browser.show(id, sheet)}
    >
      {children}
      <span className="sr-only"> · Rink guide</span>
    </button>
  );
}
