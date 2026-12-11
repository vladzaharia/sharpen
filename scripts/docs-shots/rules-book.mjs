import khl from "../../src/team/rules/books/khl/2026-09-15-r2.json" with {
  type: "json",
};
import usah from "../../src/team/rules/books/usah/2025-29-r2.json" with {
  type: "json",
};

export const rulebooks = {
  league: {
    id: "set1",
    title: "Kraken Hockey League guidelines",
    federation: "USA Hockey",
    url: khl.documents[0].url,
  },
  usah: {
    id: "set2",
    title: "USA Hockey rules",
    federation: "USA Hockey",
    url: usah.documents[0].url,
  },
};

export const entries = [
  ["league", khl],
  ["usah", usah],
].flatMap(([group, revision]) =>
  revision.entries.map(
    ({ key, topic, title, summary, rule, page, leagueDecides, overrides }) => [
      group,
      key,
      topic,
      title,
      summary,
      group === "usah" ? `${rule}, p.${page}` : rule,
      page,
      !!leagueDecides,
      overrides ?? null,
    ],
  ),
);
export const topics = [...new Set(entries.map((entry) => entry[2]))];

export const pageLink = (group, page) =>
  `${rulebooks[group].url}#page=${page + (group === "usah" ? usah : khl).documents[0].pageOffset}`;

/** The entry in the shape of the rules view, from a helper that builds one. */
export const viewEntries = (build) =>
  entries.map(
    ([group, key, topic, title, body, citation, page, decides, overrides]) =>
      build(group, key, topic, title, body, {
        citation,
        page,
        league_decides: decides ? 1 : 0,
        overrides,
        url: pageLink(group, page),
        replaces: overrides ? `USAH ${overrides}` : null,
      }),
  );
