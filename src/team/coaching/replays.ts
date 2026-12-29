import { sha256Hex } from "../../sha256";
import { lineupSettings } from "../smartmatch/method";
import { clipLocation, jobKey } from "./evidence";
import { iceReviewSql } from "./ice-sql";
import { assignedNumbers, linkedFixture } from "./identity";
import { madeOf } from "./record/making";
import { contextSeconds, type ReplayListing } from "./replay-format";
import type { ReplayGoal } from "./replay-goals";
import { publishedReplay } from "./replay-parent";
import { keyOf } from "./resources";
import type { ScrimmageReport } from "./scrimmage-types";
import type { CoachingActor } from "./view";

type Sql = Pick<SqlStorage, "exec">;
export type ReplayLocation = {
  prefix: string;
  /** A later reading of the film stands: its maps and its record lie in this folder. Without it they lie in `prefix`. */
  made?: string;
  seconds: number;
  history?: true;
  fullGame?: true;
  replayOnly?: true;
  expected?: { parts: number; mapped: boolean };
  master?: true;
  window?: { start: number; end: number };
  required?: { start: number; end: number };
  /** The goals of a league game that are found on its film. */
  goals?: ReplayGoal[];
};

/** The full replay and nothing else: no window, no clip, no goalie camera alone. The one rule for who gets its record. */
export const wholeReplay = (loc: ReplayLocation) =>
  !!(loc.history || loc.fullGame) &&
  !loc.master &&
  !loc.window &&
  !loc.required;

/** Highlights belong to a whole reviewed recording, never to a cut of it. */
export const showsHighlights = (loc: ReplayLocation) =>
  wholeReplay(loc) && !loc.replayOnly;

type Viewer = Pick<
  CoachingActor,
  "admin" | "review" | "teamId" | "guildId" | "staff" | "personId" | "now"
>;
const enabled = (sql: Sql, a: Viewer) =>
  !a.admin && !a.review && lineupSettings(sql, a.teamId).honePlusEnabled;

export function archivePrefix(
  guild: string,
  team: string,
  id: string,
  own: boolean,
) {
  return own
    ? `replays/${keyOf(guild, team)}/game-${id}/`
    : `clips/${keyOf(guild, team)}/${id}/replay/`;
}

// The same local date can be re-imported. A replaced recording must never
// inherit old media or annotations, even if its title and duration match.
export function historyPrefix(guild: string, team: string, s: ScrimmageReport) {
  const { follow, rink } = s.video;
  const hash = sha256Hex(
    new TextEncoder().encode(
      JSON.stringify([
        s.date,
        s.startsAt,
        s.endsAt,
        follow.id,
        follow.start,
        rink.id,
        rink.start,
      ]),
    ),
  );
  return `replays/${keyOf(guild, team)}/scrimmage-${hash}/`;
}

const published = `j.team_id=?1 AND ( (j.state='complete' AND j.active=1) OR
    (j.level='own' AND j.state IN ('failed','uncertain') AND j.active=0
      AND CASE WHEN json_valid(j.coverage) THEN json_type(j.coverage,'$.replayOnly')='true' ELSE 0 END))
 AND ${publishedReplay("?2")} AND ${linkedFixture}`;

export type GoingSessions = () => ReadonlySet<string>;

export function gameReplays(
  sql: Sql,
  a: CoachingActor,
  going?: GoingSessions,
): ReplayListing[] {
  if (!enabled(sql, a)) return [];
  const rows = sql
    .exec<Omit<ReplayListing, "going"> & { active: number }>(
      `SELECT 'game-'||j.id id,coalesce(g.id,${iceReviewSql}) game,j.kind kind,j.starts_at startsAt,j.active,
        CASE WHEN g.id IS NULL THEN j.away_name||', '||json_extract(j.request,'$.recording.venue') ELSE g.opponent END opponent,
        j.ends_at-j.starts_at seconds,CASE WHEN j.game_id IS NULL THEN json_extract(j.request,'$.sessionId') END sessionId,
        own.number%100 myNumber,cast(own.number/100 AS INTEGER) myColor
 FROM hone_jobs j LEFT JOIN games g ON g.id=j.game_id
 LEFT JOIN (${assignedNumbers()} AND n.person_id=?3 AND j.game_id IS NULL AND j.level='own' AND j.active=1 AND j.team_id=?1) own ON own.job=j.id
 WHERE ${published} AND j.level='own'
 ORDER BY j.starts_at DESC,j.id`,
      a.teamId,
      a.now,
      a.personId ?? null,
    )
    .toArray();
  // Link a finished review to every attendee's personal view, even when
  // no sweater was readable. A replay-only failure is never a review.
  const picks =
    !a.staff &&
    !a.admin &&
    !a.review &&
    a.personId &&
    rows.some((r) => r.active && r.sessionId && r.myNumber == null)
      ? going?.()
      : undefined;
  return rows.map(({ sessionId, myNumber, myColor, active, ...game }) => ({
    ...game,
    ...(sessionId && { sessionId }),
    ...(sessionId &&
      active &&
      myNumber == null &&
      picks?.has(sessionId) && { going: true as const }),
    ...(sessionId && myNumber != null && myColor && { myNumber, myColor }),
  }));
}

export function replayLocation(
  sql: Sql,
  a: Viewer,
  id: string,
  opponent: () => string | undefined,
): ReplayLocation | undefined {
  if (!enabled(sql, a) || typeof id !== "string") return;
  const { teamId, guildId, now } = a;
  if (/^scrimmage-\d{4}-\d\d-\d\d$/.test(id)) {
    const row = sql
      .exec<{ report: string }>(
        "SELECT report FROM hone_scrimmages WHERE team_id=? AND local_date=?",
        teamId,
        id.slice(10),
      )
      .toArray()[0];
    if (!row) return;
    const s = JSON.parse(row.report) as ScrimmageReport;
    if (
      s.date !== id.slice(10) ||
      typeof s.startsAt !== "number" ||
      !(s.startsAt < s.endsAt && s.endsAt <= now) ||
      !s.video?.follow ||
      !s.video.rink
    )
      return;
    return {
      prefix: historyPrefix(guildId, teamId, s),
      seconds: s.endsAt - s.startsAt,
      history: true,
    };
  }
  const full = id.startsWith("game-");
  if (!jobKey(full ? id.slice(5) : id)) return;
  const clip = full
    ? null
    : clipLocation(sql, teamId, now, a.personId, a.staff, opponent(), id, true);
  if (!full && !clip) return;
  if (clip?.parent) {
    const { job, ...grant } = clip.parent;
    return { prefix: archivePrefix(guildId, teamId, job, false), ...grant };
  }
  const job = clip?.job ?? id.slice(5);
  const row = sql
    .exec<{
      level: string;
      seconds: number;
      start: number | null;
      end: number | null;
      parts: number;
      mapped: number;
      master: number | null;
      active: number;
    }>(
      `SELECT j.level,j.active,j.ends_at-j.starts_at seconds,c.start,c.end,json_extract(j.coverage,'$.replay.parts') parts,json_extract(j.coverage,'$.replay.mapped') mapped,json_type(j.coverage,'$.replay.master')='true' master
   FROM hone_jobs j LEFT JOIN games g ON g.id=j.game_id LEFT JOIN hone_clips c ON c.job=j.id AND c.id=?4 AND c.angle='rink' AND c.expires>?2
   WHERE ${published} AND j.id=?3`,
      teamId,
      now,
      job,
      full ? null : id,
    )
    .toArray()[0];
  if (!row || (!full && (row.start === null || row.end === null))) return;
  const own = row.level === "own";
  const prefix = archivePrefix(guildId, teamId, job, own);
  const expected = { parts: row.parts, mapped: !!row.mapped };
  const made = own && madeOf(sql, teamId, `game-${job}`);
  if (own)
    return {
      prefix,
      ...(made && { made }),
      seconds: row.seconds,
      expected,
      ...(full && { fullGame: true as const }),
      ...(row.active !== 1 && { replayOnly: true as const }),
      ...(row.master === 1 && { master: true as const }),
    };
  if (
    full ||
    row.start === null ||
    row.end === null ||
    !["medium", "deep"].includes(row.level)
  )
    return;
  return {
    prefix,
    seconds: row.seconds,
    expected,
    required: { start: row.start, end: row.end },
    window: {
      start: Math.max(0, row.start - contextSeconds),
      end: Math.min(row.seconds, row.end + contextSeconds),
    },
  };
}
