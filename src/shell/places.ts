import type { Entry } from "./directory";

/** The four places under 768 px. Everything is always last. */
export type Bar = { next: string; main: Entry; training?: Entry };

const trimmed = (path: string) => path.replace(/\/+$/, "") || "/";

/** The place a page belongs to: its own, or the closest one above it. A place that is
 * a view of a page (`/games?view=results`) stands behind the page itself. */
export function placeOf(pathname: string, entries: Entry[]): Entry | undefined {
  const here = trimmed(pathname);
  let found: { entry: Entry; length: number; view: boolean } | undefined;
  for (const entry of entries) {
    const path = trimmed(entry.to.replace(/[?#].*$/, ""));
    if (here !== path && (path === "/" || !here.startsWith(`${path}/`)))
      continue;
    const view = /[?#]/.test(entry.to);
    if (
      !found ||
      path.length > found.length ||
      (path.length === found.length && found.view && !view)
    )
      found = { entry, length: path.length, view };
  }
  return found?.entry;
}
