const KEY = "grind-history";

/** Whose history is open, for a reload to bring it back. The pair's own layer
 * would be closed by an address for the history. */
export function keptHistory() {
  try {
    return sessionStorage.getItem(KEY) ?? undefined;
  } catch {
    // A restricted browser keeps the history open as long as the page.
  }
}

export function keepHistory(player?: string) {
  try {
    if (player) sessionStorage.setItem(KEY, player);
    else sessionStorage.removeItem(KEY);
  } catch {
    // As above.
  }
}

/** Signing out leaves nobody's id in the tab. */
export function forgetHistory(storage: Storage) {
  storage.removeItem(KEY);
}
