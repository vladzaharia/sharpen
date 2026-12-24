import { isSamePlace } from "./history";

type Entry = {
  href: string;
  state: {
    appChooser?: unknown;
    headerMenu?: unknown;
    pageDetail?: { field: string; inList?: boolean };
  };
};

/** One page, whatever its entries have opened in its list. */
function isSameList(from: Entry, to: Entry) {
  const fields = [from, to].flatMap(({ state }) =>
    state.pageDetail?.inList ? [state.pageDetail.field] : [],
  );
  const shut = ({ href }: Entry) => {
    const url = new URL(href, "http://page");
    for (const field of fields) url.searchParams.delete(field);
    return url.href;
  };
  return fields.length > 0 && isSamePlace(shut(from), shut(to));
}

/** A step between a page and a chooser, menu or side that stands on it, or a line of its
 * list that opens or shuts. The page is not drawn anew, so the router has no reading place
 * to give back: what it remembers of the window lags one frame behind, and a press within
 * that frame would send the reader to the top. */
export const staysOnPage = (from: Entry | undefined, to: Entry) =>
  !!from &&
  ((from.href !== to.href && isSamePlace(from.href, to.href)) ||
    isSameList(from, to) ||
    (from.href === to.href &&
      [from, to].some(
        ({ state }) => !!(state.appChooser || state.headerMenu),
      )));
