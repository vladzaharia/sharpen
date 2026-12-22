type Entry = {
  href: string;
  state: { appChooser?: unknown; headerMenu?: unknown };
};

/** A step between a page and a chooser or menu that stands on it. The page is not drawn anew, so
 * the router has no reading place to give back: what it remembers of the window lags one frame
 * behind, and a press within that frame would send the reader to the top. */
export const staysOnPage = (from: Entry | undefined, to: Entry) =>
  from?.href === to.href &&
  [from, to].some(({ state }) => !!(state.appChooser || state.headerMenu));
