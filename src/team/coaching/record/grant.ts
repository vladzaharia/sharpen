import { assignedNumbers } from "../identity";
import { printColor, printNumber, validColor } from "../replay-print";
import { replayLocation } from "../replays";
import type { CoachingActor } from "../view";
import type { Carried, NumberRow } from "./carry";
import type { Spot } from "./judge";
import { filmOf, numbersOf } from "./numbers";

type Sql = Pick<SqlStorage, "exec">;
type Viewer = Pick<
  CoachingActor,
  "admin" | "review" | "teamId" | "guildId" | "staff" | "personId" | "now"
>;
/** Null: any. */
type Sweater = { number: number | null; color: number | null };

/** What one viewer gets of one film. */
export type RecordGrant = {
  prefix: string;
  seconds: number;
  /** The numbers the page may show, each on its stretch of a path. */
  numbers: NumberRow[];
  /** The sweaters whose figures they may see. Ask `figureAt`, never this alone: a path is not one person. */
  figures: Sweater[];
  /** The heat map, the skate line and the time by zone, as they are open to everybody today. */
  today: "all";
};

/** What we wear in a game: both teams' colors as staff set them, or the one color read on our side and never on theirs. */
function ownColor(sql: Sql, job: string) {
  const [set] = sql
    .exec<{ own: number | null; other: number | null }>(
      `SELECT CASE j.our_side WHEN 'home' THEN d.home_color WHEN 'away' THEN d.away_color END own,
          CASE j.our_side WHEN 'home' THEN d.away_color WHEN 'away' THEN d.home_color END other
        FROM hone_jobs j JOIN hone_studies d ON d.team_id=j.team_id AND d.source='game-'||j.id WHERE j.id=?`,
      job,
    )
    .toArray();
  if (set && validColor(set.own) && validColor(set.other))
    return set.own === set.other ? undefined : set.own;
  const read = sql
    .exec<{ ours: number; color: number | null }>(
      `SELECT DISTINCT r.side=j.our_side ours,
          CASE WHEN json_valid(r.jersey_points) THEN json_extract(r.jersey_points,'$.color') END color
        FROM hone_jobs j JOIN hone_clips c ON c.job=j.id JOIN hone_reads r ON r.clip=c.id
        WHERE j.id=? AND j.our_side IS NOT NULL AND r.side IN ('home','away')`,
      job,
    )
    .toArray()
    .filter((r) => validColor(r.color));
  const ours = read.filter((r) => r.ours);
  const [one] = ours;
  return one?.color &&
    ours.length === 1 &&
    !read.some((r) => !r.ours && r.color === one.color)
    ? one.color
    : undefined;
}

/** A sweater whose color nobody noted is theirs only while no other color has that number in the film. */
function sweater(number: number, color: number | null, rows: NumberRow[]) {
  if (validColor(color)) return [{ number, color }];
  const colors = new Set(rows.filter((r) => r[1] === number).map((r) => r[2]));
  const [one] = colors;
  return colors.size === 1 && validColor(one) ? [{ number, color: one }] : [];
}

/**
 * Whose figures: staff see the whole team's, a player their own. In a game only sweaters in our color are in here, for
 * staff as well: nothing is counted about one opponent. While our color is not known nobody can tell, and it is empty.
 */
function figures(sql: Sql, a: Viewer, id: string, rows: NumberRow[]) {
  if (!id.startsWith("game-")) {
    if (a.staff) return [{ number: null, color: null }];
    return sql
      .exec<Sweater & { number: number }>(
        `SELECT f.number,c.color FROM confirmed_scrimmage_film f
          LEFT JOIN hone_scrimmage_colors c USING(team_id,local_date,number)
          WHERE f.team_id=? AND f.local_date=? AND f.person_id=?`,
        a.teamId,
        id.slice(10),
        a.personId ?? null,
      )
      .toArray()
      .flatMap((s) => sweater(s.number, s.color, rows));
  }
  const job = id.slice(5);
  const [row] = sql
    .exec<{ kind: string }>("SELECT kind FROM hone_jobs WHERE id=?", job)
    .toArray();
  const both = row?.kind === "scrimmage" || row?.kind === "practice";
  const own = both ? null : ownColor(sql, job);
  if (own === undefined) return [];
  if (a.staff) return [{ number: null, color: own }];
  return sql
    .exec<{ number: number }>(
      `SELECT v.number FROM (${assignedNumbers()}) v WHERE v.job=? AND v.person_id=?`,
      job,
      a.personId ?? null,
    )
    .toArray()
    .flatMap(({ number }) =>
      sweater(printNumber(number), own ?? printColor(number) ?? null, rows),
    );
}

/** The grant of the full replay and nothing else: no window, no clip, no goalie camera alone. */
export function recordGrant(
  sql: Sql,
  viewer: Viewer,
  id: string,
): RecordGrant | undefined {
  const loc = replayLocation(sql, viewer, id, () => undefined);
  if (
    !loc ||
    !(loc.fullGame || loc.history) ||
    loc.master ||
    loc.window ||
    loc.required
  )
    return;
  const numbers = numbersOf(sql, viewer.teamId, filmOf(loc.prefix)) ?? [];
  return {
    prefix: loc.prefix,
    seconds: loc.seconds,
    numbers,
    figures: figures(sql, viewer, id, numbers),
    today: "all",
  };
}

/** The one way to a figure: where this shift counts at this moment, for a viewer who may see whose it is then. */
export function figureAt(
  grant: Pick<RecordGrant, "figures">,
  carried: Carried,
  shift: number,
  at: number,
): Spot | null {
  const { number, color } = carried.of(shift, at);
  return number !== null &&
    grant.figures.some(
      (s) =>
        (s.number === null || s.number === number) &&
        (s.color === null || s.color === color),
    )
    ? carried.himself(shift, at)
    : null;
}
