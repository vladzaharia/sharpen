import { guideId, rinkGuide } from "../../src/core/rink-guides";
import type { Search } from "../router";

/** The guide of a rink beside a page: `rink/<rink>/<sheet>/<section>/<topic>`. */
export const rinkSide = (
  id: string,
  sheet?: number | string,
  section?: string,
  topic?: string,
) =>
  ["rink", id, sheet, ...(section && section !== "map" ? [section, topic] : [])]
    .filter(Boolean)
    .join("/");

/** What follows `rink/` in that address. */
export function readRinkSide(rest: string) {
  const [rink = "", ...steps] = rest.split("/");
  const pad = /^[1-9]$/.test(steps[0] ?? "") ? steps.shift() : undefined;
  const [section, topic] = steps;
  return { rink, pad, section, topic };
}

/** An address from before: `?venue=<rink>` lay over its page. All rinks are a place now, one
 * rink stands beside the page. Null is the place. */
export function fromVenue({
  venue = "",
  pad,
  venuePage,
  venueTopic,
  ...search
}: Search): Search | null {
  const id = guideId(venue);
  return id && rinkGuide(id)
    ? { ...search, side: rinkSide(id, pad, venuePage, venueTopic) }
    : null;
}
