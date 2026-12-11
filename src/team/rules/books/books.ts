import { RULEBOOK_NAMES } from "../../../copy";
import type { BookDescriptor } from "./types";

/**
 * The rulebooks Sharpen knows, as pure data like `core/module-registry.ts`
 * (rulebook design 2.1). Values live in each book's revision files; a book's
 * `ruleFormat` and `links` are entered by its drafting package from the edition.
 */
export const BOOK_IDS = ["usah", "hockey-canada", "bc-hockey", "khl"] as const;
/** Stored, never renamed. */
export type BookId = (typeof BOOK_IDS)[number];

/** Readers a gap can wait for (design 2.6). `SUPPORTED` in the resolver lists the ones the app reads. */
export const FEATURES = [
  "serve-days",
  "penalty-classes",
  "late-game-window",
  "divisions",
] as const;
export type Feature = (typeof FEATURES)[number];

export const BOOKS: readonly BookDescriptor[] = [
  {
    id: "usah",
    kind: "national",
    extends: null,
    name: RULEBOOK_NAMES.usah,
    ruleFormat: "(?:[0-9]{3}|Preface |Appendix )[A-Za-z0-9() .,:/–-]*",
    links: { page: "https://www.usahockey.com/rulesandresources" },
    leagueDecides: [],
  },
  {
    id: "hockey-canada",
    kind: "national",
    extends: null,
    name: RULEBOOK_NAMES["hockey-canada"],
    ruleFormat: null,
    links: null,
    leagueDecides: [],
  },
  {
    id: "bc-hockey",
    kind: "member",
    extends: "hockey-canada",
    name: RULEBOOK_NAMES["bc-hockey"],
    ruleFormat: null,
    links: null,
    leagueDecides: [],
  },
  {
    id: "khl",
    kind: "league",
    extends: "usah",
    name: RULEBOOK_NAMES.khl,
    ruleFormat: "p\\. ?[0-9]+[^\\n]*",
    links: { page: "https://krakenhockeyleague.com/home" },
    // Waiting for the league (team-management design 18.4): no USA Hockey value may reach them.
    // A guard over every edition; each claim's own leagueDecides carries the fact for its date.
    leagueDecides: [
      "served_on_forfeit",
      "served_across_teams",
      "count_game_misconduct_with_major",
      "count_match",
      "reentry_window",
    ],
  },
];
export const BOOK_REGISTRY = Object.fromEntries(
  BOOKS.map((book) => [book.id, book]),
) as Record<BookId, BookDescriptor>;
