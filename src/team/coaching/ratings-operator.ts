import { type ServerIdea, serverIdeas } from "./feedback-ideas";
import { type Theme, unreadSince } from "./feedback-read";
import type { RateKind, Reason, Verdict } from "./rating-types";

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
  /** What the night's reading made of the words. */
  topic: Theme | null;
  /** The thumb and the words say opposite things. */
  contradicts: number;
};

export type ServerRatings = {
  comments: ServerComment[];
  /** When each version of a kind was first rated here. */
  versions: { kind: RateKind; made: string; first: number }[];
  ideas: ServerIdea[];
  /** All comments here by what they are about; null where no reading stands. */
  topics: { topic: Theme | null; count: number }[];
  /** Since when comments have waited unread, in seconds; null while the night's reading works. */
  unreadSince: number | null;
};

/**
 * What one server shows the platform's operator: the next comments, one more than a page so that the caller knows of
 * more, and the first rating of each version. Somebody left out of film is not read, as nothing of theirs is sent.
 */
export function ratingsForOperator(
  storage: Pick<DurableObjectStorage, "sql" | "kv">,
  after: RatingsAfter | null,
  now: number,
): ServerRatings {
  const { sql } = storage;
  // The comments the list and its topics are both of.
  const from = `FROM hone_ratings r
    LEFT JOIN hone_ratings_read q ON q.rating_id=r.id AND q.at=r.at AND q.state='read'
    WHERE r.comment IS NOT NULL AND r.person_id NOT IN (SELECT person_id FROM lineup_excluded)`;
  return {
    comments: sql
      .exec<ServerComment>(
        `SELECT r.id,r.at,r.kind,r.role,r.made,r.verdict,r.reason,r.comment words,q.theme topic,
            coalesce(q.thumb='contradicts',0) contradicts
          ${from}
            AND (?1 IS NULL OR r.at<?1 OR (r.at=?1 AND r.id<?2))
          ORDER BY r.at DESC, r.id DESC LIMIT ?3`,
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
    ideas: serverIdeas(sql),
    topics: sql
      .exec<ServerRatings["topics"][number]>(
        `SELECT q.theme topic,count(*) count ${from} GROUP BY q.theme`,
      )
      .toArray(),
    unreadSince: unreadSince(storage, now),
  };
}
