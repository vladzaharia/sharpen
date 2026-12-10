import { issueWords } from "../copy";
import { people } from "./card";
import type { Issue, IssuesError } from "./eligibility";

/** What a client shows for a refused gate: the issues, the hash to send back with `anyway`, and a line per hard issue. */
export type IssuesDetail = { issues: Issue[]; hash: string; lines: string[] };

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
});
