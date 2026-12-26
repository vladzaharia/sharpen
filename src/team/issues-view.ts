import { issueWords } from "../copy";
import { textEmoji } from "../emojis";
import { people } from "./card";
import { type Issue, type IssuesError, publishIssues } from "./eligibility";

/** The emoji beside each hard issue in a Discord message. */
export const ISSUE_EMOJI: Partial<
  Record<Issue["kind"], Parameters<typeof textEmoji>[0]>
> = {
  suspended: "susp_active",
  "below-start": "roster_short",
  "not-on-roster": "elig_roster",
};

/** What a count of one kind of hard issue says: "2 suspended". */
const COUNT_WORDS: Partial<Record<Issue["kind"], (count: number) => string>> = {
  suspended: (count) => `${count} suspended`,
  "below-start": () => "Below the minimum",
  "not-on-roster": (count) => `${count} not on roster`,
};

/** The game's hard issues as one line, each kind in words with its count; empty when there are none. */
export function issuesLine(sql: SqlStorage, gameId: string): string {
  const counts = new Map<Issue["kind"], number>();
  for (const issue of publishIssues(sql, gameId))
    if (issue.hard) counts.set(issue.kind, (counts.get(issue.kind) ?? 0) + 1);
  const parts = [...counts].flatMap(([kind, count]) => {
    const words = COUNT_WORDS[kind]?.(count);
    const emoji = ISSUE_EMOJI[kind];
    return words ? [emoji ? `${textEmoji(emoji)} ${words}` : words] : [];
  });
  return parts.length
    ? `${textEmoji("warning")} **To check:** ${parts.join(", ")}`
    : "";
}

/** What a client shows for a refused gate: the issues, the hash to send back with `anyway`, and a line per hard issue. */
export type IssuesDetail = {
  issues: Issue[];
  hash: string;
  lines: string[];
  /** A player the rulebook makes ineligible is among them, so playing on means a forfeit. */
  ineligible: boolean;
};

/** One line per hard issue, with the player's name, and the kind of issue it words. */
export function issueLines(
  sql: SqlStorage,
  issues: Issue[],
): { kind: Issue["kind"]; text: string }[] {
  const named = people(sql);
  return issues.flatMap((issue) => {
    const text = issueWords(
      issue,
      (issue.personId && named.get(issue.personId)?.name) || "Player",
    );
    return issue.hard && text ? [{ kind: issue.kind, text }] : [];
  });
}

export const issuesDetail = (
  sql: SqlStorage,
  error: IssuesError,
): IssuesDetail => ({
  issues: error.issues,
  hash: error.hash,
  lines: issueLines(sql, error.issues).map((line) => line.text),
  ineligible: error.issues.some((issue) => issue.hard && issue.personId),
});
