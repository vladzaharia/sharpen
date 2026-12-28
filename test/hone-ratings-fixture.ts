import { runInDurableObject } from "cloudflare:test";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import { saveEvidence } from "../src/team/coaching/evidence";
import {
  type RatingChange,
  reviewKey,
} from "../src/team/coaching/rating-types";
import { rate } from "../src/team/coaching/ratings";
import { groupFindings } from "../src/team/coaching/reads";
import { overallReview } from "../src/team/coaching/review-coach";
import { reviewHistory } from "../src/team/coaching/review-summary";
import type { Metric } from "../src/team/coaching/topics";
import type { ReviewedClip } from "../src/team/coaching/video-api";
import {
  type CoachingActor,
  type HoneData,
  honeView,
} from "../src/team/coaching/view";
import { guildId, userId, workshop } from "./helpers";
import { seedGame, seedTeam } from "./smartmatch-golden";

export const now = Date.UTC(2030, 0, 15, 20) / 1000;
export const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, ctx) =>
    ctx.storage.transactionSync(() => fn(ctx.storage.sql, ctx)),
  );

/** A second of film, what is looked at, how it went, and who: a sweater of ours, 0 for one that nobody read, or null for
 * the other side. */
export type Seen = [
  at: number,
  metric: Metric,
  went: boolean,
  who: number | null,
];
export const wolves = JSON.stringify(["name", "wolves"]);

export function deliver(sql: SqlStorage, job: string, seen: Seen[]) {
  const clips = seen.map(
    ([at, metric, observed, number], i): ReviewedClip => ({
      id: `${job}-${i}`,
      ...{ at, start: Math.max(0, at - 4), end: at + 5 },
      ...{ score: 86, angle: "rink" },
      reads: [
        {
          ...{ metric, at, observed, confidence: 0.97, sideConfidence: 0.95 },
          side: number === null ? "away" : "home",
          number: number || null,
          ...(number && { numberConfidence: 0.99, unit: [85, 71] }),
        },
      ],
    }),
  );
  saveEvidence(
    sql,
    {
      ...{ job, maxClips: 40, side: "home", seconds: 3600 },
      skatersOnly: false,
    },
    {
      coverage: {
        ...{ complete: false, mode: "full", seconds: 3600 },
        sampledFrames: 18000,
        intervals: [{ start: 0, end: 3600 }],
      },
      reviewed: clips.length,
      ...{ clips, usage: emptyUsage() },
    },
    now,
  );
}

/** A finished game of ours, "85" is t-a and "71" is t-b. */
export function film(sql: SqlStorage, id: string, seen: Seen[], ago = 2) {
  seedGame(sql, "t", id, ago, {});
  reading(sql, id, id, ago);
  deliver(sql, id, seen);
}
export function reading(sql: SqlStorage, job: string, game: string, ago = 2) {
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
      VALUES(?1,'t',?2,'film-'||?2,'own','game','captain','complete',?3,?3,?4,'t',?5,'Our team','Wolves','home','{}','{}',1)`,
    ...[job, game, now, now - ago * 86400, wolves],
  );
  sql.exec(
    "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?1,85,'t-a',0),(?1,71,'t-b',0)",
    job,
  );
}
/** The same film read again: every clip has a new id. */
export function again(sql: SqlStorage, job: string, seen: Seen[]) {
  sql.exec("DELETE FROM hone_clips WHERE job=?", job);
  deliver(sql, job, seen);
}

export function seed(sql: SqlStorage, seen: Seen[]) {
  seedTeam(sql, "t");
  seedGame(sql, "t", "upcoming", 0, {});
  sql.exec("UPDATE games SET status='scheduled'");
  sql.exec(
    "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
  );
  film(sql, "game", seen);
}

export const player: CoachingActor = {
  ...{ guildId, userId, teamId: "t", personId: "t-a", now },
  ...{ staff: false, admin: false, review: false },
};
export const mate = { ...player, personId: "t-b" };
export const captain = { ...player, personId: "t-c", staff: true };

export const press = (
  sql: SqlStorage,
  who: CoachingActor,
  key: string,
  change: RatingChange,
) => rate(sql, who, honeView(sql, who), key, change);
/** The keys of this viewer's own plays, in the order of the film. */
export const plays = (sql: SqlStorage, who: CoachingActor = player) => {
  const { personal = [], team = [] } = honeView(sql, who).evidence ?? {};
  return [
    ...new Map(
      (who.staff ? team : personal)
        .flatMap((f) => f.games.flatMap((g) => g.clips))
        .map((c) => [c.rate ?? "", c.at]),
    ),
  ]
    .sort((a, b) => a[1] - b[1])
    .map(([key]) => key);
};

/** The written review as a page draws it, and the key the page gives it. */
export const written = (data: HoneData, staff = false) => {
  const { advice } = overallReview(
    staff ? groupFindings(data.evidence) : (data.evidence?.personal ?? []),
    staff ? [] : (reviewHistory(data, false) ?? []),
    { data, staff },
  );
  if (!advice) throw new Error("No review");
  return { advice, key: reviewKey("all", staff ? "team" : "me", advice) };
};
