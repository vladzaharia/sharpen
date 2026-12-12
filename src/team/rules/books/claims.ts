import type { RuleKey } from "../values";
import { BOOK_REGISTRY, type BookId } from "./books";
import khl from "./khl/2026-09-15-r2.json" with { type: "json" };
import type { Revision } from "./types";
import usah from "./usah/2025-29-r2.json" with { type: "json" };

// r2 corrects the same publisher editions as r1, including assumptions the text did not establish.
const editions: Partial<Record<BookId, Revision>> = {
  khl: khl as unknown as Revision,
  usah: usah as unknown as Revision,
};

export function bookClaim(
  book: BookId,
  key: RuleKey,
): {
  value: unknown;
  source: string;
  origin: BookId;
  edition: string;
  revision: number;
} | null {
  const revision = editions[book];
  if (!revision) return null;
  const claim = revision.claims[key];
  if (!claim) return null;
  if ("value" in claim)
    return {
      value: claim.value,
      origin: book,
      edition: revision.edition,
      revision: revision.revision,
      source:
        BOOK_REGISTRY[book].kind === "national"
          ? `${book.toUpperCase()} ${claim.rule}`
          : `${book.toUpperCase()} rules p.${claim.page}`,
    };
  const parent = BOOK_REGISTRY[book].extends;
  return "inherit" in claim && parent ? bookClaim(parent, key) : null;
}
