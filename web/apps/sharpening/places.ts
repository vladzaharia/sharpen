import { HOLLOW_REQUESTS, SESSION_POSTS, WALK_IN } from "../../../src/copy";
import type { Entry } from "../../../src/shell/directory";
import type { Bar } from "../../../src/shell/places";
import type { Search } from "../../router";
import { grindPaths, routePaths } from "../../routes";
import { signFor } from "../../shell/meanings";

/** Every place of Grind that exists today. `event` is the open session, which the bench and a
 * walk-in keep. */
export function grindPlaces(
  link: (path: string, values?: Search) => string,
  event?: string,
  /** What the reader has: the server's session posts, and an account beside Home. */
  who: { posts?: boolean; account?: boolean; atBench?: boolean } = {},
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
    signFor("walkIn"),
    WALK_IN,
    link(grindPaths.walkIn, { event }),
  );
  return {
    // Walk-in stands on the page itself; the bar opens the scanner.
    bar: {
      next: bench,
      // A desktop lists the bench already.
      once: true,
      main: entry(
        signFor("scan"),
        "Scan",
        link(routePaths.scan, { event, scan: "1" }),
      ),
    },
    entries: [
      {
        ...entry(signFor("tonight"), "Tonight’s session", bench),
        words: "bench scan pairs queue",
      },
      {
        ...entry(
          signFor("search"),
          "Find player",
          // On the bench it opens beside the page that is there.
          who.atBench
            ? "?side=find"
            : link(routePaths.scan, { event, side: "find" }),
        ),
        words: "name search",
      },
      { ...walkIn, words: "add pair" },
      {
        ...entry(
          signFor("requests"),
          HOLLOW_REQUESTS,
          link(grindPaths.requests),
        ),
        words: "requests approve decline",
      },
      {
        ...entry(signFor("hollows"), "Hollows", link(grindPaths.hollows)),
        words: "rings stock replace life",
      },
      {
        ...entry(signFor("labels"), "Labels", link(grindPaths.labels)),
        words: "print batch revoke editor download",
      },
      {
        ...entry(signFor("calendar"), "Sessions", link(grindPaths.sessions)),
        words: "schedule repeat import upcoming past complete correct",
        also: [grindPaths.history, grindPaths.schedule, grindPaths.import],
      },
      {
        ...entry(signFor("numbers"), "Reports", link(grindPaths.reports)),
        words: "export csv",
      },
      ...(who.posts
        ? [
            {
              ...foot(
                signFor("posts"),
                SESSION_POSTS,
                link("/settings/sharpening", { part: "posts" }),
              ),
              words: "settings",
            },
          ]
        : []),
      ...(who.account
        ? [
            {
              ...foot(
                signFor("account"),
                "Account",
                link("/apps", { from: "app", side: "account" }),
              ),
              words: "settings sign in",
            },
          ]
        : []),
      {
        ...foot(signFor("help"), "Help", "/docs/sharpeners"),
        words: "guide",
      },
    ],
  };
}
