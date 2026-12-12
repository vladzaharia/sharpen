import type { Revision } from "../books/types";

export const RULE_TOPICS = [
  "captains",
  "eligibility",
  "roster",
  "subs",
  "game",
  "penalties",
  "suspensions",
  "forfeits",
  "appeals",
  "equipment",
  "conduct",
  "rink",
  "officials",
  "faceoffs",
  "goaltending",
  "checking",
  "stick-fouls",
  "adaptive",
  "reference",
] as const;
export type RuleTopic = (typeof RULE_TOPICS)[number];

export type SeedEntry = {
  key: string;
  topic: RuleTopic;
  title: string;
  /** A short paraphrase, never the document's own text at length. */
  body: string;
  /** The document's own reference, without the document name. */
  citation: string;
  /** The printed page the entry starts on. */
  page: number;
  source?: { url: string; pageOffset: number };
  leagueDecides?: boolean;
  /** The USA Hockey key this league entry replaces. */
  overrides?: string;
  /** National rules with a narrower local variation. Both sources remain visible. */
  varies?: string[];
};

export type SeedValue = { key: string; value: unknown; entryKey: string };

export type SeedSet = {
  revision: Revision;
  id: string;
  /** Earlier built-in catalogues for the same edition, oldest first. An explicit season pin remains on its original version. */
  previousIds: readonly [string, ...string[]];
  authority: "league" | "usah";
  provider: string | null;
  leagueRef: string | null;
  title: string;
  revisionLabel: string;
  sourceUrl: string;
  sourceSha256: string;
  pageOffset: number;
  entries: SeedEntry[];
  values: SeedValue[];
};
