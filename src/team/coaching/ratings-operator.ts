import type { RateKind, Reason, Verdict } from "./rating-types";

type Sql = Pick<SqlStorage, "exec">;

export const COMMENTS_PAGE = 50;

/** Where the page before ended: newest first, then by id. */
export type RatingsAfter = { at: number; id: string };

/** A comment with words as one server has it. No person, team or what was shown. */
export type ServerComment = {
  id: string;
  at: number;
  kind: RateKind;
  role: "player" | "captain" | "coach";
  made: string;
  verdict: Verdict;
  reason: Reason | null;
  words: string;
};

export type ServerRatings = {
  comments: ServerComment[];
  /** When each version of a kind was first rated here. */
  versions: { kind: RateKind; made: string; first: number }[];
};

/**
 * What one server shows the platform's operator: the next comments, one more than a page so that the caller knows of
 * more, and the first rating of each version. Somebody left out of film is not read, as nothing of theirs is sent.
 */
export function ratingsForOperator(
  sql: Sql,
  after: RatingsAfter | null,
): ServerRatings {
  return {
    comments: sql
      .exec<ServerComment>(
        `SELECT id,at,kind,role,made,verdict,reason,comment words FROM hone_ratings
          WHERE comment IS NOT NULL AND person_id NOT IN (SELECT person_id FROM lineup_excluded)
            AND (?1 IS NULL OR at<?1 OR (at=?1 AND id<?2))
          ORDER BY at DESC, id DESC LIMIT ?3`,
        after?.at ?? null,
        after?.id ?? null,
        COMMENTS_PAGE + 1,
      )
      .toArray(),
    versions: sql
      .exec<ServerRatings["versions"][number]>(
        "SELECT kind,made,min(first) first FROM hone_ratings GROUP BY kind,made",
      )
      .toArray(),
  };
}
