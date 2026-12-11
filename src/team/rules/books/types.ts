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
  /** The publisher's landing page for the rulebook. Each file read is in its revision's `documents`. */
  page: string;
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
  /** The document id the rule is in; absent means the revision's first document. */
  doc?: string;
  floor?: true;
};
/** The book defers to its parent: the walk continues in the parent's revision in force on the same date. Never in a national book. */
export type InheritClaim = {
  inherit: true;
  rule?: string;
  page?: number;
  doc?: string;
};
/**
 * The book is silent or ambiguous and does not defer: the walk stops. Never
 * under a floor an ancestor has in force: there the book claims `inherit` or a
 * value at or above the floor, so no book can make a minimum vanish.
 */
export type UnsetClaim = {
  unset: true;
  leagueDecides?: true;
  rule?: string;
  page?: number;
  doc?: string;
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
  doc?: string;
  /** Shown as League decides. */
  leagueDecides?: true;
  /** The key of an ancestor's entry, in force on every date of this revision, that this entry replaces in `/rules`. */
  overrides?: string;
  /** National rules with a narrower local variation. Both sources remain visible. */
  varies?: string[];
};

/** A rule the app cannot read yet, and the feature that would read it (design 2.6). */
export type Gap = {
  label: string;
  rule: string;
  page: number;
  doc?: string;
  feature: Feature;
  /** Keys the rule decides; each is claimed `unset` until the feature exists. */
  keys?: RuleKey[];
};

/** One file read for a revision; a revision may cite several. */
export type RevisionDocument = {
  /** Lowercase, unique in the revision; citations name it in `doc`. */
  id: string;
  url: string;
  sha256: string;
  /** PDF page = printed page + pageOffset; every cited page lands on PDF page 1 or later. */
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
  documents: RevisionDocument[];
  /** Exactly the keys of `schemaVersion`, each claimed once. */
  claims: Partial<Record<RuleKey, Claim>>;
  entries: Entry[];
  gaps: Gap[];
  /** Our words: amendments, corrections, keys changed, why a key is unset. */
  notes: string[];
};

/** A revision file as read, before validation; `path` is `<book>/<edition>-r<revision>.json`. */
export type RevisionFile = { path: string; data: unknown };
