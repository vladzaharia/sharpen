import { InputError } from "../../errors";
import { sha256Hex } from "../../sha256";
import { refreshHone } from "../hone";
import { lineupSettings } from "../smartmatch/method";
import { assignedNumbers, linkedFixture } from "./identity";
import type { StudyKits } from "./learning-types";
import { outsideOpponent, ownColorNamed } from "./record/grant";
import { outdateBodies } from "./record/numbers";
import { publishedReplay } from "./replay-parent";
import { validColor } from "./replay-print";
import { type Scrimmage, scrimmageKey } from "./scrimmage-types";
import type { StudyLessons } from "./study-index";
import { newMotion, type StudyMotion } from "./study-motion";
import type { CoachingActor, HoneData } from "./view";

type Sql = Pick<SqlStorage, "exec">;
export type Book = StudyLessons & {
  source: string;
  edition: number;
  game: string;
  title: string;
  startsAt: number;
  session?: Scrimmage;
  scrimmage?: true;
};
export function digest(value: unknown) {
  return sha256Hex(new TextEncoder().encode(JSON.stringify(value))).slice(
    0,
    24,
  );
}

// Project only recordings currently visible on this actor's own schedule or
// archive. An id in a saved focus can never expand the allowed set.
export function studyBooks(
  sql: Sql,
  data: HoneData,
  keep: ReadonlySet<string> = new Set(),
): Book[] {
  if (!data.hone || !data.plus) return [];
  type Source = Omit<Book, "edition" | keyof StudyLessons>;
  const sources = new Map<string, Source>();
  for (const session of data.scrimmages?.sessions ?? []) {
    const source = scrimmageKey(session.date);
    sources.set(source, {
      source,
      game: source,
      title: "Scrimmage",
      startsAt: session.startsAt,
      session,
    });
  }
  for (const game of data.replays ?? [])
    sources.set(game.id, {
      source: game.id,
      game: game.game,
      title: game.kind === "scrimmage" ? "Scrimmage" : game.opponent || "Game",
      ...(game.kind === "scrimmage" && { scrimmage: true as const }),
      startsAt: game.startsAt,
    });
  if (!sources.size) return [];
  const ids = [...sources.values()]
    .sort((a, b) => b.startsAt - a.startsAt)
    .filter((s, i) => i < 16 || keep.has(s.source))
    .map((s) => s.source);
  const books: Book[] = [];
  for (const row of sql.exec<{
    source: string;
    edition: number;
    lessons: string;
  }>(
    `SELECT s.id edition,s.source,s.lessons FROM hone_studies s
    JOIN json_each(?2) permitted ON s.source=permitted.value
    WHERE s.team_id=?1 AND s.status='ready' AND s.lessons IS NOT NULL ORDER BY permitted.key`,
    data.team,
    JSON.stringify(ids),
  )) {
    const source = sources.get(row.source);
    if (!source) continue;
    const { plays, highlights } = JSON.parse(row.lessons) as StudyLessons;
    if (plays.length || highlights.length)
      books.push({ ...source, edition: row.edition, plays, highlights });
  }
  return books;
}

// A competitive assignment confirms the owner of each number on one side.
// Only the captain can connect those two known sides to the observed shirts.
// Neither a hex preference nor a player's most common shirt makes the choice.
export function kitChoices(sql: Sql, a: CoachingActor): StudyKits[] {
  if (
    !a.staff ||
    a.admin ||
    a.review ||
    !lineupSettings(sql, a.teamId).honePlusEnabled
  )
    return [];
  const rows = sql
    .exec<{
      id: string;
      side: "home" | "away";
      starts: number;
      title: string;
      rev: number;
      edition: number;
      home: number | null;
      away: number | null;
      scrimmage: number;
      options: string;
      assignments: string;
    }>(
      `WITH valid AS MATERIALIZED (${assignedNumbers()} AND j.team_id=?1 AND j.active=1 AND n.goalie=0)
    SELECT d.source id,j.our_side side,j.starts_at starts,g.opponent title,d.revision rev,d.id edition,
      d.home_color home,d.away_color away,j.kind='scrimmage' scrimmage,
      coalesce(d.motion->'$.colors',(SELECT json_group_array(DISTINCT p.value->>'$.color')
        FROM json_each(d.motion,'$.jerseys') p WHERE p.value->>'$.seconds'>=1)) options,
      (SELECT json_group_array(json_array(n.number,n.person_id) ORDER BY n.number)
        FROM valid n WHERE n.job=j.id) assignments
    FROM hone_studies d JOIN hone_jobs j ON d.source='game-'||j.id AND d.team_id=j.team_id
      JOIN games g ON g.id=j.game_id
    WHERE d.team_id=?1 AND d.status='ready' AND d.motion IS NOT NULL
      AND (j.kind IN ('game','playoff')
        OR (j.kind='scrimmage' AND j.our_side IN ('home','away') AND ${outsideOpponent}))
      AND j.level='own' AND j.state='complete' AND j.active=1
      AND ${publishedReplay("?2")} AND ${linkedFixture}
      AND json_type(j.coverage,'$.replay.mapped')='true'
      AND coalesce(json_type(j.coverage,'$.replay.master'),'false')='false'
      AND (d.home_color IS NOT NULL OR (SELECT count(*) FROM valid n WHERE n.job=j.id)>=2)
    ORDER BY j.starts_at DESC,j.id LIMIT 24`,
      a.teamId,
      a.now,
    )
    .toArray();
  return rows.flatMap(({ scrimmage, ...row }) => {
    const choices = (JSON.parse(row.options) as unknown[])
      .filter(validColor)
      .sort((a, b) => a - b);
    // A scrimmage can be answered without colors: both sides are ours.
    if (choices.length < 2 && row.home === null && !scrimmage) return [];
    return [
      {
        id: row.id,
        ourSide: row.side,
        startsAt: row.starts,
        title: row.title,
        choices,
        ...(validColor(row.home) &&
          validColor(row.away) && { home: row.home, away: row.away }),
        ...(scrimmage && { mayBeBoth: true as const }),
        ...(row.home === 0 && { both: true as const }),
        version: digest([a.guildId, a.teamId, a.userId, a.personId, row]),
      },
    ];
  });
}

/**
 * A game's study holds our own rows alone. When they are not of the color chosen now, they go at once and its map is
 * read once more. A study from before that holds both sides and stays as it is.
 */
function readOwn(sql: Sql, team: string, source: string) {
  const { motion } = sql
    .exec<{ motion: string }>(
      "SELECT motion FROM hone_studies WHERE team_id=? AND source=?",
      team,
      source,
    )
    .one();
  const { colors, jerseys } = JSON.parse(motion) as StudyMotion;
  if (!colors) return;
  const own = ownColorNamed(sql, source.slice(5));
  if (jerseys.length && jerseys.every((j) => j.color === own)) return;
  const known = own !== undefined;
  sql.exec(
    `UPDATE hone_studies SET motion=?,progress=?,check_at=?,cursor=0,attempts=0,lease=lease+1
      WHERE team_id=? AND source=?`,
    JSON.stringify({ colors, jerseys: [], pairs: [] } satisfies StudyMotion),
    known ? JSON.stringify(newMotion()) : null,
    known ? 1 : null,
    team,
    source,
  );
}

export function updateKits(
  sql: Sql,
  a: CoachingActor,
  body: Record<string, unknown>,
) {
  if (!a.staff || a.admin || a.review || a.readOnly)
    throw new InputError("Game unavailable.");
  const choices = kitChoices(sql, a);
  const row = choices.find((r) => r.id === body.id);
  if (!row || row.version !== body.version)
    throw new InputError("Game changed. Check the sweaters again.");
  const { home, away } = body;
  // Zero for both: both sides are ours.
  const both = home === 0 && away === 0 && row.mayBeBoth;
  if (!both && (home !== null || away !== null)) {
    if (
      !validColor(home) ||
      !validColor(away) ||
      home === away ||
      !row.choices.includes(home) ||
      !row.choices.includes(away)
    )
      throw new InputError("Choose two different sweater colors.");
  }
  const was = row.both ? [0, 0] : [row.home ?? null, row.away ?? null];
  if (was[0] === home && was[1] === away) return;
  sql.exec(
    "UPDATE hone_studies SET home_color=?,away_color=?,revision=revision+1 WHERE team_id=? AND source=? AND status='ready'",
    home,
    away,
    a.teamId,
    row.id,
  );
  readOwn(sql, a.teamId, row.id);
  outdateBodies(sql, a.now);
  sql.exec(
    "INSERT INTO team_audit(team_id,subject,before,after,actor_id,at) VALUES (?,?,?,?,?,?)",
    a.teamId,
    "film",
    JSON.stringify([row.id, ...was]),
    JSON.stringify([row.id, home, away]),
    a.userId,
    a.now * 1000,
  );
  refreshHone(sql, a.now, a.teamId);
}
