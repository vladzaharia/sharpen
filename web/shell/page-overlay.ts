type Entry = {
  href: string;
  pathname?: string;
  search?: Record<string, unknown>;
  state: { appChooser?: unknown; headerMenu?: unknown };
};

/** The address without what stands beside the page. */
const page = ({ pathname, search = {} }: Entry) => {
  const { side: _side, ...own } = search;
  return `${pathname} ${JSON.stringify(Object.entries(own).sort())}`;
};

/** A step between a page and a chooser, menu or side that stands on it. The page is not drawn
 * anew, so the router has no reading place to give back: what it remembers of the window lags one
 * frame behind, and a press within that frame would send the reader to the top. */
export const staysOnPage = (from: Entry | undefined, to: Entry) =>
  !!from &&
  ((from.href !== to.href && !!to.pathname && page(from) === page(to)) ||
    (from.href === to.href &&
      [from, to].some(
        ({ state }) => !!(state.appChooser || state.headerMenu),
      )));
