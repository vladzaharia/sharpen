/** What's new: the few things a person can do now and could not before, per app. */
import type { TourRank } from "./tours";

export type NewsApp = "stride" | "rally" | "grind" | "office";

export type NewsItem = {
  name: string;
  say: string;
  /** Only a team with Hone+ hears of it. */
  level?: "plus";
  /** Only these roles can use it. Absent means everyone in the app. */
  ranks?: readonly TourRank[];
  /** The row offers this tour, where the reader has it. */
  tour?: string;
  /** The row opens this page of the same app. */
  page?: string;
  /** The words on the button that opens the page. */
  open?: string;
};

/** A release that brings something raises the number and replaces the rows. */
export const NEWS: Record<
  NewsApp,
  { version: number; items: readonly NewsItem[] }
> = {
  stride: {
    version: 1,
    items: [
      {
        name: "Works without a signal",
        say: "Your games and plans still open.",
      },
      {
        name: "Message a teammate",
        say: "Open a teammate and press Message.",
      },
      {
        name: "Answer on Next",
        say: "In or out, right on the first page.",
        tour: "strideAnswer",
      },
    ],
  },
  rally: {
    version: 1,
    items: [
      {
        name: "Name an alternate",
        say: "They can stand in for you.",
        ranks: ["captain"],
        page: "/apps/gameday/team/players",
        open: "Open players",
      },
      {
        name: "Send a clip",
        say: "One player gets it, with what to do.",
        level: "plus",
        ranks: ["captain", "alternate"],
      },
    ],
  },
  grind: {
    version: 1,
    items: [
      {
        name: "Finished pairs stay",
        say: "Open one to check its receipt.",
        ranks: ["sharpener"],
        tour: "grindReceipt",
      },
    ],
  },
  office: {
    version: 1,
    items: [
      {
        name: "People in one list",
        say: "Find anyone and see what they do.",
        ranks: ["manager"],
        page: "/people",
        open: "Open people",
      },
    ],
  },
};

export const newsId = (app: NewsApp) => `news-${app}`;

export const newsApp = (id: unknown): NewsApp | undefined =>
  (Object.keys(NEWS) as NewsApp[]).find((app) => newsId(app) === id);

/** Whether this reader has yet to put the app's newest number away. */
export const newsDue = (app: NewsApp, seen?: { version: number }) =>
  !seen || seen.version < NEWS[app].version;

/** The rows one reader gets: what their role and their team's level can use, at most three. */
export const newsFor = (
  app: NewsApp,
  plus: boolean,
  ranks: readonly TourRank[],
): NewsItem[] =>
  NEWS[app].items
    .filter((item) => plus || item.level !== "plus")
    .filter((item) => !item.ranks || item.ranks.some((r) => ranks.includes(r)))
    .slice(0, 3);
