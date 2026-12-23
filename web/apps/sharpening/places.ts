import { WALK_IN } from "../../../src/copy";
import type { Entry } from "../../../src/shell/directory";
import type { Bar } from "../../../src/shell/places";
import type { Search } from "../../router";
import { grindPaths, routePaths } from "../../routes";

/** Every place of Grind that exists today. `event` is the open session, which the bench and a
 * walk-in keep. */
export function grindPlaces(
  link: (path: string, values?: Search) => string,
  event?: string,
  /** What the reader has: the server's session posts, and the path of their account. */
  who: { posts?: boolean; account?: string } = {},
): { entries: Entry[]; bar: Bar } {
  const entry = (sign: Entry["sign"], name: string, to: string): Entry => ({
    id: `sharpening ${name}`,
    group: "sharpening",
    sign,
    name,
    to,
  });
  const foot = (sign: Entry["sign"], name: string, to: string): Entry => ({
    ...entry(sign, name, to),
    id: `settings ${name}`,
    group: "settings",
  });
  const bench = link(routePaths.scan, { event });
  const walkIn = entry(
    "icon:user-plus",
    WALK_IN,
    link(grindPaths.walkIn, { event }),
  );
  return {
    // Walk-in stands on the page itself; the bar opens the scanner.
    bar: {
      next: bench,
      main: entry(
        "icon:scan-line",
        "Scan",
        link(routePaths.scan, { event, scan: "1" }),
      ),
    },
    entries: [
      {
        ...entry("icon:calendar-clock", "Tonight’s session", bench),
        words: "bench scan pairs queue",
      },
      {
        ...entry(
          "icon:search",
          "Find player",
          link(routePaths.scan, { event, scan: "find" }),
        ),
        words: "name search",
      },
      { ...walkIn, words: "add pair" },
      {
        ...entry("icon:inbox", "Hollow requests", link(grindPaths.requests)),
        words: "requests approve decline",
      },
      {
        ...entry("icon:circle-dot", "Rings", link(grindPaths.hollows)),
        words: "hollows stock replace life",
      },
      {
        ...entry("icon:qr-code", "Labels", link(grindPaths.labels)),
        words: "print batch revoke editor download",
      },
      {
        ...entry("icon:calendar-days", "Sessions", link(grindPaths.sessions)),
        words: "schedule repeat import upcoming",
        also: [grindPaths.schedule, grindPaths.import],
      },
      {
        ...entry("icon:history", "Past sessions", link(grindPaths.history)),
        words: "complete correct",
      },
      {
        ...entry("icon:chart-column", "Reports", link(grindPaths.reports)),
        words: "export csv",
      },
      ...(who.posts
        ? [
            {
              ...foot(
                "icon:message-square",
                "Session posts",
                link("/settings/sharpening", { part: "posts" }),
              ),
              words: "settings",
            },
          ]
        : []),
      ...(who.account
        ? [
            {
              ...foot("icon:key-round", "Account", link(who.account)),
              words: "settings sign in",
            },
          ]
        : []),
      {
        ...foot("icon:circle-help", "Help", "/docs/player/sharpeners"),
        words: "guide",
      },
    ],
  };
}
