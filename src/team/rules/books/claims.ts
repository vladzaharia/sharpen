import { seedForBook } from "../store";
import type { RuleKey } from "../values";
import { BOOK_REGISTRY, type BookId } from "./books";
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
  const revision = seedForBook(book)?.revision;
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
