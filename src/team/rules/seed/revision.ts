import type { Revision } from "../books/types";
import type { SeedEntry, SeedSet, SeedValue } from "./types";

/** Project the validated publisher revision into the editable Workshop catalogue. */
export function seedRevision(
  revision: Revision,
  authority: SeedSet["authority"],
) {
  const document = revision.documents[0];
  if (!document) throw new Error("The rulebook has no document.");
  const entries: SeedEntry[] = revision.entries.map((entry) => {
    const source = entry.doc
      ? revision.documents.find((doc) => doc.id === entry.doc)
      : document;
    if (!source) throw new Error(`Unknown rulebook document ${entry.doc}`);
    return {
      key: entry.key,
      topic: entry.topic,
      title: entry.title,
      body: entry.summary,
      citation:
        authority === "usah" && source === document
          ? `${entry.rule}, p.${entry.page}`
          : entry.rule,
      page: entry.page,
      ...(source === document
        ? {}
        : { source: { url: source.url, pageOffset: source.pageOffset } }),
      leagueDecides: entry.leagueDecides,
      overrides: entry.overrides,
      varies: entry.varies,
    };
  });
  return {
    revision,
    sourceUrl: document.url,
    sourceSha256: document.sha256,
    pageOffset: document.pageOffset,
    entries,
  };
}

export function leagueValues(
  revision: Revision,
  parent: Revision,
  entryKeys: Record<string, string>,
): SeedValue[] {
  return Object.entries(entryKeys).flatMap(([key, entryKey]) => {
    const claim = revision.claims[key as keyof Revision["claims"]];
    const resolved =
      claim && "inherit" in claim
        ? parent.claims[key as keyof Revision["claims"]]
        : claim;
    return resolved && "value" in resolved
      ? [{ key, entryKey, value: resolved.value }]
      : [];
  });
}
