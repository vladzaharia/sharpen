import khl from "../../src/team/rules/books/khl/2026-09-15-r2.json" with {
  type: "json",
};
import usah from "../../src/team/rules/books/usah/2025-29-r2.json" with {
  type: "json",
};

import { seedRevision } from "../../src/team/rules/seed/revision.ts";

const books = {
  league: seedRevision(khl, "league"),
  usah: seedRevision(usah, "usah"),
};

export const rulebooks = {
  league: {
    id: "set1",
    title: "Kraken Hockey League guidelines",
    federation: "USA Hockey",
    url: books.league.sourceUrl,
  },
  usah: {
    id: "set2",
    title: "USA Hockey rules",
    federation: "USA Hockey",
    url: books.usah.sourceUrl,
  },
};

export const entries = Object.entries(books).flatMap(([group, book]) =>
  book.entries.map(
    ({
      key,
      topic,
      title,
      body,
      citation,
      page,
      leagueDecides,
      overrides,
      source,
    }) => [
      group,
      key,
      topic,
      title,
      body,
      citation,
      page,
      !!leagueDecides,
      overrides ?? null,
      source,
    ],
  ),
);
export const topics = [...new Set(entries.map((entry) => entry[2]))];

export const pageLink = (group, page, source) =>
  `${source?.url ?? books[group].sourceUrl}#page=${page + (source?.pageOffset ?? books[group].pageOffset)}`;

/** The entry in the shape of the rules view, from a helper that builds one. */
export const viewEntries = (build) =>
  entries.map(
    ([
      group,
      key,
      topic,
      title,
      body,
      citation,
      page,
      decides,
      overrides,
      source,
    ]) =>
      build(group, key, topic, title, body, {
        citation,
        page,
        league_decides: decides ? 1 : 0,
        overrides,
        url: pageLink(group, page, source),
        replaces: overrides ? `USAH ${overrides}` : null,
      }),
  );
