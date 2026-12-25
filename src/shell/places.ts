import type { Entry } from "./directory";

/** The four places under 768 px. Everything is always last. Without `main` its room is kept: the
 * read that decides it is still on its way, and no place may change under a thumb. */
export type Bar = {
  next: string;
  /** A desktop already lists the next place. */
  once?: boolean;
  /** The page at `next`, where it is one with a name of its own and not Next. */
  first?: Entry;
  main?: Entry;
  training?: Entry;
  /** The main place's work is open on a page whose address does not say so. */
  working?: boolean;
};

const trimmed = (path: string) => path.replace(/\/+$/, "") || "/";

const asks = (entry: Entry) =>
  new URLSearchParams(/\?([^#]*)/.exec(entry.to)?.[1]);
const compare = (a: number[], b: number[]) =>
  a.map((value, index) => value - (b[index] ?? 0)).find(Boolean) ?? 0;

/** The place a page belongs to: its own, or the closest one above it. A place that is
 * a view of a page (`/games?view=results`) stands behind the page itself, unless `search`
 * shows that view. Of several, the one that asks for most is meant. */
export function placeOf(
  pathname: string,
  entries: Entry[],
  search = "",
): Entry | undefined {
  const here = trimmed(pathname);
  const shown = new URLSearchParams(search);
  // `#` in a view's query stands for a number, as in the page of one drill.
  const has = (key: string, value: string) =>
    value === "#"
      ? /^\d{1,3}$/.test(shown.get(key) ?? "")
      : shown.get(key) === value;
  let found: { entry: Entry; rank: number[] } | undefined;
  for (const entry of entries) {
    const own = trimmed(entry.to.replace(/[?#].*$/, ""));
    // A view the entry also names: a path, or a path with the query that shows it.
    const named = entry.also?.find((url) => {
      const [at = "", query] = url.split("?");
      return (
        trimmed(at) === here &&
        [...new URLSearchParams(query)].every(([key, value]) => has(key, value))
      );
    });
    const path = named === undefined ? own : here;
    if (here !== path && (path === "/" || !here.startsWith(`${path}/`)))
      continue;
    const query = named?.split("?")[1];
    const asked = query ? [...new URLSearchParams(query)] : [...asks(entry)];
    const fits =
      here === path && asked.every(([key, value]) => has(key, value));
    const rank = [
      path.length,
      fits ? asked.length : -1,
      /[?#]/.test(entry.to) ? 0 : 1,
    ];
    if (!found || compare(rank, found.rank) > 0) found = { entry, rank };
  }
  return found?.entry;
}

/** A path with the tab it shows: two addresses are one place only when both agree. */
export function address(url: string, search?: string): string {
  const [path = "", query = ""] = url.split("#")[0]?.split("?") ?? [];
  const tab = new URLSearchParams(search ?? query).get("tab");
  return tab ? `${trimmed(path)}?tab=${tab}` : trimmed(path);
}

/** Which of the phone's places holds this page. */
export function barPlace(
  pathname: string,
  search: string | undefined,
  { next, main, training, working }: Bar,
  here: Entry | undefined,
): "next" | "main" | "training" | undefined {
  if (working && main) return "main";
  if (address(pathname, search) === address(next)) return "next";
  // Some places are the main page in a mode, as all events are of the calendar.
  if (main && here && address(here.to) === address(main.to)) return "main";
  if (training && here?.group === "training") return "training";
}
