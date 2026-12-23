/**
 * The styles of code that comes later. React hides a page that already stands, down to its nearest
 * waiting state, when an answer brings a part whose stylesheet has not come. So the styles of every
 * part are fetched with the part's code, and code that is asked for counts as there once they are too.
 * The calls are written by the build, see `scripts/sheets.ts`.
 */
const coming = new Map<string, Promise<void>>();
/** A sheet that does not answer, on a weak signal, holds the page no longer than this. */
const LIMIT_MS = 5000;

/** Fetches a stylesheet that a part of this code draws with. React puts it in the page itself. */
export function sheet(href: string) {
  if (coming.has(href)) return;
  const link = document.createElement("link");
  link.rel = "preload";
  link.as = "style";
  link.href = href;
  coming.set(
    href,
    new Promise((come) => {
      // React takes a sheet that stands in the page for one it need not wait for. The part is
      // drawn, and dressed when its styles come after all.
      const late = setTimeout(() => {
        link.rel = "stylesheet";
        come();
      }, LIMIT_MS);
      link.onload = link.onerror = () => {
        clearTimeout(late);
        come();
      };
    }),
  );
  document.head.appendChild(link);
}

/** The code, once the styles it draws with have come. */
export async function withSheets<T>(code: Promise<T>): Promise<T> {
  const module = await code;
  await Promise.all(coming.values());
  return module;
}
