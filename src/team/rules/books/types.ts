import type { RuleTopic } from "../seed/types";
import type { RuleKey } from "../values";
import type { BookId, Feature } from "./books";

/**
 * The rulebook data contract (rulebook design 2.1). Files hold only parameters,
 * rule numbers, pages, our own short labels and summaries, and links: never a
 * publisher's wording. `validateBooks` enforces every rule stated here.
 */

/** `national` has no parent; `member` extends a national book; `league` extends a national or member book. */
export type BookKind = "national" | "member" | "league";

export type BookLinks = {
  /** The publisher's landing page for the rulebook. */
  page: string;
  /** The file read for the book's latest revision, on whatever host the publisher uses. */
  document: string;
};

export type BookDescriptor = {
  /** Stored, never renamed. */
  id: BookId;
  kind: BookKind;
  extends: BookId | null;
  name: string;
  /** A pattern every `rule` in the book's files matches in full; set by its drafting package from the edition. */
  ruleFormat: string | null;
  /** Set by the drafting package; required once the book has a revision file. */
  links: BookLinks | null;
  /** Keys the book leaves to the league: each claim is a value or `unset` with `leagueDecides`, never `inherit`. */
  leagueDecides: readonly RuleKey[];
};

/** The book states this value. `floor` (single-number shapes only) means a child book or an override may not go below it. */
export type ValueClaim = {
  value: unknown;
  rule: string;
  page: number;
  floor?: true;
};
/** The book defers to its parent: the walk continues in the parent's revision in force on the same date. Never in a national book. */
export type InheritClaim = { inherit: true; rule?: string; page?: number };
/** The book is silent or ambiguous and does not defer: the walk stops. */
export type UnsetClaim = {
  unset: true;
  leagueDecides?: true;
  rule?: string;
  page?: number;
};
export type Claim = ValueClaim | InheritClaim | UnsetClaim;

export type Entry = {
  key: string;
  topic: RuleTopic;
  /** Our own short label. */
  title: string;
  /** Our own words, never the publisher's. */
  summary: string;
  rule: string;
  page: number;
};

/** A rule the app cannot read yet, and the feature that would read it (design 2.6). */
export type Gap = {
  label: string;
  rule: string;
  page: number;
  feature: Feature;
};

export type RevisionDocument = {
  url: string;
  sha256: string;
  /** PDF page = printed page + pageOffset. */
  pageOffset: number;
};

/** One file, `<book>/<edition>-r<revision>.json`. */
export type Revision = {
  schemaVersion: number;
  /** The publisher's label. */
  edition: string;
  /** Ours: 1 up within the edition. */
  revision: number;
  /** Null on the book's earliest revision only, which then applies to every earlier date. */
  effectiveFrom: string | null;
  reviewBy: string;
  document: RevisionDocument;
  /** Exactly the keys of `schemaVersion`, each claimed once. */
  claims: Partial<Record<RuleKey, Claim>>;
  entries: Entry[];
  gaps: Gap[];
  /** Our words: amendments, corrections, keys changed, why a key is unset. */
  notes: string[];
};

/** A revision file as read, before validation; `path` is `<book>/<edition>-r<revision>.json`. */
export type RevisionFile = { path: string; data: unknown };
