import { refreshHone } from "../hone";
import { clearMarked, markForgotten, sweatersOf } from "./forgotten";
import { assignedNumbers } from "./identity";
import {
  assignedBy,
  releasedBy,
  replaceAssigned,
  replaceReleased,
} from "./people";
import { leaveSkates } from "./practice";
import { dropSweaterRatings } from "./rating-store";
import { outdateBodies } from "./record/numbers";
import { printKey } from "./replay-print";
import { forgetRuns } from "./run-evidence";
import type { ControlSample } from "./video-api";

type Sql = Pick<SqlStorage, "exec">;
type Link = {
  job: string;
  team_id: string;
  number: number;
  color: number;
};

/** What stands in place of the account of somebody who was forgotten: the same for everybody, and never an account. */
export const LEFT = "gone";

/** Every id of one person: theirs, whoever they were merged into, and everybody merged into them. */
export const samePerson = (sql: Sql, personId: string) =>
  sql
    .exec<{ id: string }>(
      `WITH RECURSIVE up(id) AS (
        SELECT ?1 UNION SELECT p.merged_into FROM people p JOIN up ON p.id=up.id
        WHERE p.merged_into IS NOT NULL
      ), every(id) AS (
        SELECT id FROM up UNION SELECT p.id FROM people p JOIN every e ON p.merged_into=e.id
      ) SELECT id FROM every`,
      personId,
    )
    .toArray()
    .map((row) => row.id);

const THEIRS = "IN (SELECT value FROM json_each(?1))";
const ACCOUNTS = `IN (SELECT discord_id FROM profiles WHERE person_id ${THEIRS})`;
const FILM_SUBJECTS =
  "('film','film-auto','film-correction','film-withdrawal','scrimmage-link','smartmatch-inputs')";
/** Rows that are only about them, and go as they are. */
const OWN: [table: string, where: string][] = [
  ["hone_film_sides", `person_id ${THEIRS}`],
  ["game_film", `person_id ${THEIRS}`],
  ["review_told", `person_id ${THEIRS}`],
  ["hone_taps", `person_id ${THEIRS}`],
  ["hone_ratings", `person_id ${THEIRS}`],
  ["hone_sweaters", `person_id ${THEIRS}`],
  ["hone_practice", `owner ${ACCOUNTS}`],
  ["hone_focus", `owner ${ACCOUNTS}`],
  ["hone_skates", `owner ${ACCOUNTS}`],
  [
    "hone_scrimmage_roster",
    `EXISTS (SELECT 1 FROM player_league_links k WHERE k.person_id ${THEIRS}
      AND hone_scrimmage_roster.slot->>0=k.provider AND hone_scrimmage_roster.slot->>1=k.league_ref
      AND hone_scrimmage_roster.slot->>4=k.player_ref)`,
  ],
  [
    "team_audit",
    `person_id ${THEIRS} AND subject IN ('film-correction','scrimmage-link')`,
  ],
];
/** Who ordered a review, sent film or changed a choice. The row stays without them. */
const ACTED: [table: string, column: string, where: string][] = [
  ["hone_jobs", "owner", `owner ${ACCOUNTS}`],
  ["hone_uploads", "owner", `owner ${ACCOUNTS}`],
  ["hone_options", "actor", `actor ${ACCOUNTS}`],
  [
    "team_audit",
    "actor_id",
    `actor_id ${ACCOUNTS} AND subject IN ${FILM_SUBJECTS}`,
  ],
  ["hone_number_fixes", "by", `by ${ACCOUNTS}`],
];
const LINKED = {
  hone_numbers: `person_id ${THEIRS}`,
  hone_scrimmage_links: `person_id ${THEIRS}`,
  clip_sends: `person_id ${THEIRS} OR sender_person ${THEIRS}`,
  hone_uploads: `goalie_camera->>'$.personId' ${THEIRS}`,
};
/** Everything `forgetFilm` clears that names them. What it learns to clear belongs in one of these lists. */
const NAMED: [table: string, where: string][] = [
  ...OWN,
  ...ACTED.map(([table, , where]): [string, string] => [table, where]),
  ...Object.entries(LINKED),
  ["hone_jobs", releasedBy(THEIRS)],
  ["hone_jobs", assignedBy(ACCOUNTS)],
  // Cleared by `leaveSkates`.
  ["hone_skaters", `person_id ${THEIRS}`],
  [
    "hone_skates",
    `owner_person ${THEIRS} OR EXISTS (SELECT 1 FROM json_each(plan,'$.participants') WHERE value ${THEIRS})`,
  ],
  [
    "hone_practice",
    `EXISTS (SELECT 1 FROM json_each(data,'$.plan.participants') WHERE value ${THEIRS})
      OR EXISTS (SELECT 1 FROM json_each(data,'$.otherPlan.participants') WHERE value ${THEIRS})`,
  ],
  // A merge without film in its saved rows brings none back.
  [
    "player_merges",
    `(from_person ${THEIRS} OR to_person ${THEIRS}) AND EXISTS (
      SELECT 1 FROM (SELECT value FROM json_each(moved) UNION ALL SELECT value FROM json_each(dropped))
      WHERE value->>'$.table' LIKE 'hone%' OR value->>'$.table' IN ('game_film','clip_sends'))`,
  ],
];

/** What an operator reads for each of those tables. A table with no word here counts as history. */
export type FilmKind = "clips" | "sent" | "links" | "practice" | "history";
const KINDS: Record<string, FilmKind> = {
  hone_numbers: "links",
  hone_film_sides: "links",
  game_film: "links",
  hone_scrimmage_links: "links",
  hone_scrimmage_roster: "links",
  hone_uploads: "links",
  clip_sends: "sent",
  hone_practice: "practice",
  hone_focus: "practice",
  hone_skates: "practice",
  hone_skaters: "practice",
};
const ORDER: FilmKind[] = ["clips", "sent", "links", "practice", "history"];

const tablesOf = (sql: Sql) =>
  new Set(
    sql
      .exec<{ name: string }>(
        "SELECT name FROM sqlite_schema WHERE type='table'",
      )
      .toArray()
      .map((row) => row.name),
  );

/** Whether `forgetFilm` would find anything of this person. */
export function inFilm(sql: Sql, personId: string) {
  const people = JSON.stringify(samePerson(sql, personId));
  const tables = tablesOf(sql);
  return NAMED.some(
    ([table, where]) =>
      tables.has(table) &&
      sql
        .exec(`SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`, people)
        .toArray().length > 0,
  );
}

/** How much `forgetFilm` would clear, by kind, from the list `inFilm` asks and the clips that go with them. */
export function filmCounts(sql: Sql, personId: string) {
  const people = JSON.stringify(samePerson(sql, personId));
  const tables = tablesOf(sql);
  const wheres = new Map<string, string[]>();
  for (const [table, where] of NAMED)
    if (tables.has(table))
      wheres.set(table, [...(wheres.get(table) ?? []), `(${where})`]);
  const found = new Map<FilmKind, number>();
  const add = (kind: FilmKind, count: number) =>
    found.set(kind, (found.get(kind) ?? 0) + count);
  // One row once, however many ways it names them.
  for (const [table, any] of wheres)
    add(
      KINDS[table] ?? "history",
      sql
        .exec<{ n: number }>(
          `SELECT count(*) n FROM ${table} WHERE ${any.join(" OR ")}`,
          people,
        )
        .one().n,
    );
  if (tables.has("hone_numbers")) add("clips", onlyTheirs(sql, people).length);
  return ORDER.flatMap((kind) => {
    const count = found.get(kind);
    return count ? [{ kind, count }] : [];
  });
}

/**
 * Takes a person out of the team's film. Call it inside a transaction, before their accounts or merges go, and
 * together with the mark in `lineup_excluded`, which keeps a running or later review from matching them again.
 * A clip belongs to the team and stays without them, unless only they kept it from everybody else: nothing that was
 * hidden before may be seen after. The links go last, because everything else is found through them. The files leave
 * in the alarm, which asks again until they are gone.
 */
export function forgetFilm(sql: Sql, personId: string, now: number) {
  const ids = samePerson(sql, personId);
  const people = JSON.stringify(ids);
  const tables = tablesOf(sql);
  const teams = new Set<string>();
  const film = tables.has("hone_numbers");
  const unclear = film ? unclearLinks(sql) : [];
  if (film) for (const id of ids) forgetRuns(sql, id);
  if (tables.has("hone_skates")) leaveSkates(sql, ids);
  if (tables.has("hone_forgotten"))
    for (const team of markFilms(sql, people, now, tables)) teams.add(team);
  if (tables.has("hone_scrimmage_links"))
    for (const { team_id, local_date } of sql
      .exec<{ team_id: string; local_date: string }>(
        `DELETE FROM hone_scrimmage_links WHERE ${LINKED.hone_scrimmage_links} RETURNING team_id,local_date`,
        people,
      )
      .toArray()) {
      teams.add(team_id);
      sql.exec(
        "UPDATE hone_scrimmages SET revision=revision+1 WHERE team_id=? AND local_date=?",
        team_id,
        local_date,
      );
    }

  // Before the clips, which take the row that leads to a waiting message with them.
  if (tables.has("clip_sends"))
    for (const { id } of sql
      .exec<{ id: string }>(
        `DELETE FROM clip_sends WHERE ${LINKED.clip_sends} RETURNING id`,
        people,
      )
      .toArray())
      sql.exec("DELETE FROM notices WHERE id=?", `clip:${id}`);
  if (film) {
    deleteClips(sql, onlyTheirs(sql, people));
    for (const link of sql
      .exec<Link>(
        `SELECT n.job,n.number,n.color,j.team_id FROM hone_numbers n
          JOIN hone_jobs j ON j.id=n.job WHERE n.person_id ${THEIRS}`,
        people,
      )
      .toArray()) {
      teams.add(link.team_id);
      forgetNumber(sql, link);
    }
  }
  if (tables.has("hone_uploads")) {
    // A clip that waits for a Captain is theirs alone: its file goes.
    for (const { id, team_id } of sql
      .exec<{ id: string; team_id: string }>(
        `SELECT id,team_id FROM hone_uploads WHERE held IN ('waiting','no') AND ${LINKED.hone_uploads}`,
        people,
      )
      .toArray())
      deleteFile(sql, team_id, `${id}:held`);
    sql.exec(
      `UPDATE hone_uploads SET goalie_camera=json_remove(goalie_camera,'$.personId','$.number'),
        held=iif(held='waiting','no',held)
        WHERE ${LINKED.hone_uploads}`,
      people,
    );
  }
  // Kept answers name sweaters, and are worked out again from who is left.
  if (tables.has("hone_advice")) sql.exec("UPDATE hone_advice SET told=NULL");
  // Made of several people's comments, so all of it goes.
  if (tables.has("hone_ratings_ideas"))
    sql.exec("DELETE FROM hone_ratings_ideas");
  for (const [table, where] of OWN)
    if (tables.has(table))
      sql.exec(`DELETE FROM ${table} WHERE ${where}`, people);
  for (const [table, column, where] of ACTED)
    if (tables.has(table))
      sql.exec(`UPDATE ${table} SET ${column}=?2 WHERE ${where}`, people, LEFT);
  // An undone merge would put the links back from its saved rows.
  sql.exec(
    `DELETE FROM player_merges WHERE from_person ${THEIRS} OR to_person ${THEIRS}`,
    people,
  );
  if (film) {
    sql.exec(replaceReleased(THEIRS), people);
    sql.exec(replaceAssigned(ACCOUNTS, "?2"), people, LEFT);
    sql.exec(`DELETE FROM hone_numbers WHERE ${LINKED.hone_numbers}`, people);
    // Without their records a teammate's unclear link can look settled. It stays hidden until staff settle it.
    const still = new Set(unclearLinks(sql).map((n) => `${n.job}/${n.key}`));
    for (const { job, key } of unclear)
      if (!still.has(`${job}/${key}`))
        sql.exec(
          "UPDATE hone_numbers SET disputed=1 WHERE job=? AND number+100*color=?",
          job,
          key,
        );
  }
  for (const team of teams) refreshHone(sql, now, team);
  // The removal waits until their files are gone.
  outdateBodies(sql, now);
}

/** Links nobody disputed that still count for nothing, because another record disagrees. */
const unclearLinks = (sql: Sql) =>
  sql
    .exec<{ job: string; key: number }>(
      `WITH valid AS MATERIALIZED (${assignedNumbers()})
      SELECT n.job,n.number+100*n.color key FROM hone_numbers n WHERE n.disputed=0
        AND NOT EXISTS (SELECT 1 FROM valid v WHERE v.job=n.job AND v.number=n.number+100*n.color)`,
    )
    .toArray();

/**
 * Leaves a mark in every film they had a number in, without saying whose it was, and clears that sweater from what was
 * read there, in every review of the same game. Everything read from the film later asks for the marks. Returns the
 * teams. It runs before the links go.
 */
function markFilms(sql: Sql, people: string, now: number, tables: Set<string>) {
  const sweaters = sweatersOf(sql, people);
  for (const sweater of sweaters) markForgotten(sql, sweater, now);
  if (tables.has("hone_ratings")) dropSweaterRatings(sql, sweaters);
  const teams = new Set(sweaters.map((s) => s.team_id));
  for (const team of teams) clearMarked(sql, team, now);
  return teams;
}

export type Clip = {
  id: string;
  job: string;
  source: string;
  team_id: string;
};

/**
 * The clips that must go with them, over every review of a game. `facts` in evidence.ts hides a player's own cut, and
 * every cut that overlaps it, from other players. So their own cuts go, and with them the overlapping cuts that hold
 * no other player's read; a cut with one stays as closed as it was. A cut that names them in a line which is
 * hidden from everybody would open without them, and goes as well.
 */
const onlyTheirs = (sql: Sql, people: string) =>
  sql
    .exec<Clip>(
      `WITH RECURSIVE mine AS MATERIALIZED (
        SELECT n.job,n.number+100*n.color key FROM hone_numbers n
          WHERE n.person_id IN (SELECT value FROM json_each(?1))
      ), jobs AS MATERIALIZED (
        SELECT id,team_id,coalesce(game_id,id) scope,our_side,(game_id IS NULL AND level='own') open_ice FROM hone_jobs
      ), valid AS MATERIALIZED (${assignedNumbers()}), film AS MATERIALIZED (
        SELECT c.id,c.job,c.source,c.start,c.end,j.team_id,j.scope,j.open_ice,
          EXISTS (SELECT 1 FROM hone_reads r WHERE r.clip=c.id AND r.jersey IS NOT NULL AND r.side=j.our_side) private,
          EXISTS (SELECT 1 FROM hone_reads r WHERE r.clip=c.id AND r.jersey IS NOT NULL AND r.observed IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM mine m WHERE m.job=c.job AND m.key=r.jersey)) other
        FROM jobs j JOIN hone_clips c ON c.job=j.id WHERE EXISTS (
          SELECT 1 FROM mine m JOIN jobs k ON k.id=m.job WHERE k.team_id=j.team_id AND k.scope=j.scope)
      ), gone(id) AS (
        SELECT f.id FROM film f JOIN mine m ON m.job=f.job JOIN hone_reads r ON r.clip=f.id
          WHERE r.jersey=m.key OR (EXISTS (SELECT 1 FROM json_each(r.unit) WHERE value=m.key)
            AND (f.open_ice OR EXISTS (SELECT 1 FROM json_each(r.unit) u WHERE NOT EXISTS (
              SELECT 1 FROM valid v WHERE v.job=f.job AND v.number=u.value AND v.goalie=0))))
        UNION SELECT f.id FROM gone g JOIN film p ON p.id=g.id AND p.private
          JOIN film f ON f.team_id=p.team_id AND f.scope=p.scope AND f.start<p.end AND p.start<f.end AND NOT f.other
      ) SELECT f.id,f.job,f.source,f.team_id FROM film f JOIN gone USING(id)`,
      people,
    )
    .toArray();

/** And their files. */
export function deleteClips(sql: Sql, clips: Clip[]) {
  for (const { id, job, source, team_id } of clips) {
    sql.exec("DELETE FROM hone_clips WHERE id=?", id);
    deleteFile(sql, team_id, `${job}/${source}`);
  }
}

function deleteFile(sql: Sql, team: string, target: string) {
  sql.exec(
    `INSERT INTO hone_replay_cleanup(team_id,kind,target) VALUES (?,'own',?)
      ON CONFLICT(team_id,kind,target) DO UPDATE SET leased=0,next_attempt=0`,
    team,
    target,
  );
}

/** What was only read or hinted under their number, in every review of the same game. */
function forgetUnnamed(sql: Sql, job: string, key: number) {
  const jobs = `SELECT id FROM hone_jobs WHERE coalesce(game_id,id)=
    (SELECT coalesce(game_id,id) FROM hone_jobs WHERE id=?1)`;
  const clips = `clip IN (SELECT id FROM hone_clips WHERE job IN (${jobs}))`;
  sql.exec(
    `UPDATE hone_reads SET unnamed=NULL WHERE ${clips} AND unnamed=?2`,
    job,
    key,
  );
  sql.exec(
    `UPDATE hone_reads SET unnamed_unit=NULL WHERE ${clips}
       AND EXISTS(SELECT 1 FROM json_each(unnamed_unit) WHERE value=?2)`,
    job,
    key,
  );
  sql.exec(
    `DELETE FROM hone_film_hints WHERE job IN (${jobs}) AND number=?2`,
    job,
    key,
  );
}

/** Takes one sweater out of the clips that stay in one review. */
function forgetNumber(sql: Sql, { job, team_id, number, color }: Link) {
  const key = printKey(number, color);
  forgetUnnamed(sql, job, key);
  const clips = sql
    .exec<{
      id: string;
      source: string;
      samples: string | null;
      reads: number;
    }>(
      `SELECT c.id,c.source,c.samples,(SELECT count(*) FROM hone_reads r WHERE r.clip=c.id) reads
        FROM hone_clips c WHERE c.job=?1 AND (
        EXISTS (SELECT 1 FROM hone_reads r JOIN json_each(r.unit) u WHERE r.clip=c.id AND u.value=?2)
        OR EXISTS (SELECT 1 FROM json_each(c.samples) s WHERE s.value->>'$.number'=?2
          OR EXISTS (SELECT 1 FROM json_each(s.value,'$.visible') WHERE value=?2)))`,
      job,
      key,
    )
    .toArray();
  // A clip without a read is never shown.
  deleteClips(
    sql,
    clips.filter((c) => !c.reads).map((c) => ({ ...c, job, team_id })),
  );
  for (const { id, samples } of clips.filter((c) => c.reads)) {
    sql.exec(
      `UPDATE hone_reads SET unit=NULL WHERE clip=?1
        AND EXISTS (SELECT 1 FROM json_each(unit) WHERE value=?2)`,
      id,
      key,
    );
    if (samples === null) continue;
    const kept = (JSON.parse(samples) as ControlSample[]).map(
      ({ number: carrier, visible, ...sample }): ControlSample => {
        const others = visible?.filter((n) => n !== key);
        return {
          ...sample,
          ...(carrier !== undefined && carrier !== key && { number: carrier }),
          ...(others?.length && { visible: others }),
        };
      },
    );
    sql.exec(
      "UPDATE hone_clips SET samples=? WHERE id=?",
      JSON.stringify(kept),
      id,
    );
  }
  // The list of sweaters in a session stays; it no longer says this one was matched.
  sql.exec(
    `UPDATE hone_jobs SET revision=revision+1,request=json_set(request,'$.assignment.numbers',(
        SELECT json_group_array(json(CASE WHEN value->>'$.number'=?2 AND value->>'$.color'=?3
          THEN json_remove(value,'$.automatic') ELSE value END))
        FROM json_each(request,'$.assignment.numbers')))
      WHERE id=?1 AND EXISTS (SELECT 1 FROM json_each(request,'$.assignment.numbers')
        WHERE value->>'$.number'=?2 AND value->>'$.color'=?3 AND value->>'$.automatic')`,
    job,
    number,
    color,
  );
}
