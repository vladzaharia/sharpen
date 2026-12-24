import { NOT_LINKED } from "../../../src/copy";
import type { PeopleState } from "../../../src/people/index";

/** The one word for a person's state, in the list and beside it. */
export const STATE_WORDS: Record<
  PeopleState,
  { word: string; quiet?: boolean }
> = {
  conflict: { word: "Conflict" },
  review: { word: "Suggested link" },
  waiting: { word: "Waiting" },
  suspended: { word: "Suspended" },
  likely: { word: "Likely suspension" },
  left: { word: "Left Discord" },
  "not-on-league": { word: "Not on league" },
  unlinked: { word: NOT_LINKED, quiet: true },
  unregistered: { word: "Unregistered", quiet: true },
  hidden: { word: "Hidden", quiet: true },
};
