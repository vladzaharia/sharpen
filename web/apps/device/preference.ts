import { useSearch } from "@tanstack/react-router";
import { createContext, useContext } from "react";
import type { Search } from "../../router";
import { useSide } from "../../shell/area";
import { usePageDetail } from "../../use-page-search";

/** A trip and the search for ice are places of the calendar's address, wherever they are named. */
export const isPlace = (value?: string) =>
  /^(trips|ice)(\.|$)/.test(value ?? "");

/** The side that holds the trips' settings. */
export const TRIPS_SIDE = "settings/trips";

/** Whether the trips' settings are drawn in that side, and not on a page of their own. */
export const Beside = createContext(false);

/** The address of one part in the side: `settings/trips/<page>/<its part>/<trip>`. */
export const tripsSide = (value?: string, trip?: string) =>
  [TRIPS_SIDE, ...(value ? [...value.split("."), trip] : [])]
    .filter(Boolean)
    .join("/");

/** The open part of the trips' settings, and its trip. A page has the fields `preference` and
 * `trip` for them. The side writes both in its own path: the page beside it may be using the
 * same fields. */
export function usePreference() {
  const beside = useContext(Beside);
  const page = usePageDetail("preference", ["trip"]);
  const { trip } = useSearch({ strict: false });
  const side = useSide();
  if (!beside) return { ...page, trip, beside };
  const path = side.rest.split("/").slice(1);
  // Every trip's key has a dash, and no part's name has one.
  const at = path.findIndex((step) => step.includes("-"));
  const parts = at < 0 ? path : path.slice(0, at);
  const chosen = at < 0 ? undefined : path.slice(at).join("/");
  const show = (value?: string, own = chosen) =>
    side.replace(tripsSide(value, own));
  return {
    beside,
    value: parts.join(".") || undefined,
    trip: chosen,
    open: (value: string, extra?: Search) => show(value, extra?.trip),
    close: () => show(),
    back: (parent: string) => show(parent),
  };
}
