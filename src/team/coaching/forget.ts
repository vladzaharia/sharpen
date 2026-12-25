import { refreshHone } from "../hone";
import { withdrawSkates } from "./people";
import { printKey } from "./replay-print";
import type { ControlSample } from "./video-api";

type Sql = Pick<SqlStorage, "exec">;
type Link = {
  job: string;
  team_id: string;
  number: number;
  color: number;
};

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

/**
 * Takes a person out of the team's film. Call it inside a transaction, before their accounts or merges go, and
 * together with the mark in `lineup_excluded`, which keeps a running or later review from matching them again.
 * A clip belongs to the team and stays without them, unless it was cut only for them. The links go last, because
 * everything else is found through them. The files leave in the alarm, which asks again until they are gone.
 */
export function forgetFilm(sql: Sql, personId: string, now: number) {
  const ids = samePerson(sql, personId);
  const people = JSON.stringify(ids);
  const theirs = "IN (SELECT value FROM json_each(?1))";
  const tables = new Set(
    sql
      .exec<{ name: string }>(
        "SELECT name FROM sqlite_schema WHERE type='table'",
      )
      .toArray()
      .map((row) => row.name),
  );
  // One id at a time, so that a second run finds nothing left to do.
  const teams = new Set<string>();
  if (tables.has("hone_skates"))
    for (const id of ids)
      for (const team of withdrawSkates(sql, id, id, "")) teams.add(team);

  if (tables.has("hone_numbers"))
    for (const link of sql
      .exec<Link>(
        `SELECT n.job,n.number,n.color,j.team_id FROM hone_numbers n
          JOIN hone_jobs j ON j.id=n.job WHERE n.person_id ${theirs}`,
        people,
      )
      .toArray()) {
      teams.add(link.team_id);
      forgetClips(sql, link);
    }

  for (const table of ["hone_film_sides", "game_film"])
    if (tables.has(table))
      sql.exec(`DELETE FROM ${table} WHERE person_id ${theirs}`, people);
  for (const table of ["hone_practice", "hone_focus", "hone_skates"])
    if (tables.has(table))
      sql.exec(
        `DELETE FROM ${table} WHERE owner IN (SELECT discord_id FROM profiles WHERE person_id ${theirs})`,
        people,
      );
  if (tables.has("hone_uploads"))
    sql.exec(
      `UPDATE hone_uploads SET goalie_camera=json_remove(goalie_camera,'$.personId','$.number')
        WHERE goalie_camera->>'$.personId' ${theirs}`,
      people,
    );
  if (tables.has("hone_scrimmage_roster"))
    sql.exec(
      `DELETE FROM hone_scrimmage_roster AS s WHERE EXISTS (
        SELECT 1 FROM player_league_links k WHERE k.person_id ${theirs}
          AND s.slot->>0=k.provider AND s.slot->>1=k.league_ref AND s.slot->>4=k.player_ref)`,
      people,
    );
  sql.exec(
    `DELETE FROM team_audit WHERE person_id ${theirs} AND subject IN ('film-correction','scrimmage-link')`,
    people,
  );
  // An undone merge would put the links back from its saved rows.
  sql.exec(
    `DELETE FROM player_merges WHERE from_person ${theirs} OR to_person ${theirs}`,
    people,
  );
  if (tables.has("hone_numbers"))
    sql.exec(`DELETE FROM hone_numbers WHERE person_id ${theirs}`, people);
  for (const team of teams) refreshHone(sql, now, team);
}

/** Takes one sweater out of the clips of one review. */
function forgetClips(sql: Sql, { job, team_id, number, color }: Link) {
  const key = printKey(number, color);
  const clips = sql
    .exec<{ id: string; source: string; samples: string | null }>(
      `SELECT c.id,c.source,c.samples FROM hone_clips c WHERE c.job=?1 AND (
        EXISTS (SELECT 1 FROM hone_reads r WHERE r.clip=c.id AND (r.jersey=?2
          OR EXISTS (SELECT 1 FROM json_each(r.unit) WHERE value=?2)))
        OR EXISTS (SELECT 1 FROM json_each(c.samples) s WHERE s.value->>'$.number'=?2
          OR EXISTS (SELECT 1 FROM json_each(s.value,'$.visible') WHERE value=?2)))`,
      job,
      key,
    )
    .toArray();
  for (const clip of clips) {
    sql.exec("DELETE FROM hone_reads WHERE clip=? AND jersey=?", clip.id, key);
    sql.exec(
      `UPDATE hone_reads SET unit=NULL WHERE clip=?1
        AND EXISTS (SELECT 1 FROM json_each(unit) WHERE value=?2)`,
      clip.id,
      key,
    );
    const samples = (JSON.parse(clip.samples ?? "[]") as ControlSample[]).map(
      ({ number: carrier, visible, ...sample }): ControlSample => {
        const others = visible?.filter((n) => n !== key);
        return {
          ...sample,
          ...(carrier !== undefined && carrier !== key && { number: carrier }),
          ...(others?.length && { visible: others }),
        };
      },
    );
    const shared =
      samples.some((s) => s.number !== undefined || s.visible) ||
      sql
        .exec("SELECT 1 FROM hone_reads WHERE clip=? LIMIT 1", clip.id)
        .toArray().length > 0;
    if (shared) {
      if (clip.samples !== null)
        sql.exec(
          "UPDATE hone_clips SET samples=? WHERE id=?",
          JSON.stringify(samples),
          clip.id,
        );
      continue;
    }
    sql.exec("DELETE FROM hone_clips WHERE id=?", clip.id);
    sql.exec(
      `INSERT INTO hone_replay_cleanup(team_id,kind,target) VALUES (?,'own',?)
        ON CONFLICT(team_id,kind,target) DO UPDATE SET leased=0,next_attempt=0`,
      team_id,
      `${job}/${clip.source}`,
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
