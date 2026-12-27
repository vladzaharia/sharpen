// A film is searched before the official sheet. The sheet names its players when it comes, once.

import type { GameRow } from "../games";
import { refreshHone } from "../hone";
import { playPlaces } from "./evidence";
import { sheetJerseys } from "./film-facts";
import { hint } from "./film-hints";
import { checkLate } from "./record/numbers";

type Sql = Pick<SqlStorage, "exec">;

/** Whether a sheet has come or changed since the films of its game were named. */
export const sheetNews = (sql: Sql) =>
  !!sql.exec("SELECT 1 FROM hone_sheet_news LIMIT 1").toArray().length;

/** Makes a job's links what the sheet says, and its reads what the links say. */
function nameJob(sql: Sql, game: GameRow, job: string, now: number) {
  const { listed, numbers } = sheetJerseys(sql, game);
  if (!listed) return;
  const records = sql
    .exec<{ person_id: string; number: number }>(
      "SELECT person_id,number FROM hone_sheet_names WHERE job=?",
      job,
    )
    .toArray();
  const gone: number[] = [];
  let changed = false;
  // Only what a sheet gave is taken back; a link made by hand stays.
  for (const { person_id, number } of records) {
    if (numbers.some((n) => n.personId === person_id && n.number === number))
      continue;
    const [link] = sql
      .exec<{ goalie: number }>(
        "DELETE FROM hone_numbers WHERE job=? AND person_id=? AND number=? AND color=0 AND disputed=0 RETURNING goalie",
        job,
        person_id,
        number,
      )
      .toArray();
    sql.exec(
      "DELETE FROM hone_sheet_names WHERE job=? AND person_id=?",
      job,
      person_id,
    );
    if (!link) continue;
    // A read of this number is still a read, of nobody.
    hint(sql, job, number, !!link.goalie);
    gone.push(number);
    changed = true;
  }
  for (const { personId, number, goalie } of numbers) {
    if (
      sql
        .exec(
          "SELECT 1 FROM hone_numbers WHERE job=? AND (person_id=? OR (number=? AND color=0))",
          job,
          personId,
          number,
        )
        .toArray().length
    )
      continue;
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,goalie) VALUES(?,?,?,?)",
      job,
      personId,
      number,
      Number(!!goalie),
    );
    sql.exec(
      "INSERT OR REPLACE INTO hone_sheet_names(job,person_id,number) VALUES(?,?,?)",
      job,
      personId,
      number,
    );
    changed = true;
  }
  if (!changed) return;
  moveReads(sql, job, gone);
  refreshHone(sql, now, game.team_id);
}

function moveReads(sql: Sql, job: string, gone: number[]) {
  const clips = "clip IN (SELECT id FROM hone_clips WHERE job=?1)";
  const linked =
    "(SELECT number FROM hone_numbers WHERE job=?1 AND color=0 AND disputed=0)";
  const taken = "(SELECT value FROM json_each(?2))";
  const list = JSON.stringify(gone);
  sql.exec(
    `UPDATE hone_reads SET unnamed=jersey,jersey=NULL,role=CASE role WHEN 'goalie' THEN 'goalie' ELSE 'unknown' END
     WHERE ${clips} AND jersey IN ${taken}`,
    job,
    list,
  );
  sql.exec(
    `UPDATE hone_reads SET unnamed_unit=unit,unit=NULL
     WHERE ${clips} AND EXISTS(SELECT 1 FROM json_each(unit) WHERE value IN ${taken})`,
    job,
    list,
  );
  sql.exec(
    `UPDATE hone_reads SET jersey=unnamed,unnamed=NULL WHERE ${clips} AND unnamed IN ${linked}`,
    job,
  );
  sql.exec(
    `UPDATE hone_reads SET unit=unnamed_unit,unnamed_unit=NULL
     WHERE ${clips} AND unnamed_unit IS NOT NULL
       AND NOT EXISTS(SELECT 1 FROM json_each(unnamed_unit) WHERE value NOT IN ${linked})`,
    job,
  );
  for (const [number, role] of playPlaces(sql, job).roles)
    sql.exec(
      `UPDATE hone_reads SET role=?3 WHERE ${clips} AND jersey=?2`,
      job,
      number,
      role,
    );
}

/** Each game whose sheet came or changed, once. One that fails waits for the next pass. */
export function nameFilms(storage: DurableObjectStorage, now: number) {
  const sql = storage.sql;
  for (const { game_id } of sql
    .exec<{ game_id: string }>("SELECT game_id FROM hone_sheet_news")
    .toArray()) {
    try {
      storage.transactionSync(() => {
        sql.exec("DELETE FROM hone_sheet_news WHERE game_id=?", game_id);
        const [game] = sql
          .exec<GameRow & Record<string, SqlStorageValue>>(
            "SELECT * FROM games WHERE id=?",
            game_id,
          )
          .toArray();
        if (!game || game.kind === "scrimmage") return;
        for (const { id, team_id } of sql
          .exec<{ id: string; team_id: string }>(
            "SELECT id,team_id FROM hone_jobs WHERE game_id=? AND owner='auto' AND level='own'",
            game_id,
          )
          .toArray()) {
          nameJob(sql, game, id, now);
          checkLate(sql, team_id, id);
        }
      });
    } catch {
      console.error(JSON.stringify({ event: "film_names_failed" }));
    }
  }
}
