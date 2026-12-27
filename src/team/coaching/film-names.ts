// A film is searched before the official sheet. The sheet names its players when it comes, once.

import type { GameRow } from "../games";
import { refreshHone } from "../hone";
import { agrees, cameraLinks } from "./admission";
import { playPlaces } from "./evidence";
import { sheetJerseys } from "./film-facts";
import { hint } from "./film-hints";
import { jerseyRecords } from "./game-jerseys";
import { checkLate } from "./record/numbers";
import { withdrawnFilm } from "./storage";

type Sql = Pick<SqlStorage, "exec">;

/** Whether a sheet has come or changed since the films of its game were named. */
export const sheetNews = (sql: Sql) =>
  !!sql.exec("SELECT 1 FROM hone_sheet_news LIMIT 1").toArray().length;

/** Makes a job's links what the sheet says, and its reads what the links say. */
function nameJob(sql: Sql, game: GameRow, job: string, now: number) {
  // No line counts while the sheet is in review; the decision writes the news.
  if (
    sql
      .exec(
        "SELECT 1 FROM league_review WHERE kind='sheet' AND subject=? AND decision IS NULL",
        game.id,
      )
      .toArray().length
  )
    return;
  // A goalie camera review may disagree with the sheet: leave that player out.
  const cameras = cameraLinks(sql, game.team_id, game.id);
  const agreed = (n: Parameters<typeof agrees>[1]) =>
    cameras.every((p) => agrees(p, n));
  const numbers = sheetJerseys(sql, game).numbers.filter(agreed);
  // A name stays while the sheet's own lines give it, whatever the roster says since.
  const lines = (
    jerseyRecords(sql, game.team_id, JSON.stringify([game.id])).get(game.id) ??
    []
  ).filter((r) => r.sheet);
  const supported = (personId: string, number: number, goalie: boolean) =>
    lines.some((r) => r.person === personId) &&
    lines.every((r) =>
      r.person === personId
        ? r.number === number && r.role === (goalie ? "goalie" : "skater")
        : r.number !== number && r.other !== personId,
    ) &&
    agreed({ personId, number, goalie });
  const records = sql
    .exec<{ person_id: string; number: number; goalie: number }>(
      "SELECT person_id,number,goalie FROM hone_numbers WHERE job=? AND sheet=1",
      job,
    )
    .toArray();
  const gone: number[] = [];
  let changed = false;
  // Only what a sheet gave is taken back; a link made by hand stays.
  for (const { person_id, number, goalie } of records) {
    if (supported(person_id, number, !!goalie)) continue;
    const [link] = sql
      .exec<{ goalie: number }>(
        "DELETE FROM hone_numbers WHERE job=? AND person_id=? AND number=? AND sheet=1 AND color=0 AND disputed=0 RETURNING goalie",
        job,
        person_id,
        number,
      )
      .toArray();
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
      "INSERT INTO hone_numbers(job,person_id,number,goalie,sheet) VALUES(?,?,?,?,1)",
      job,
      personId,
      number,
      Number(!!goalie),
    );
    changed = true;
  }
  if (!changed) return;
  moveReads(sql, job, gone);
  refreshHone(sql, now, game.team_id);
}

function moveReads(sql: Sql, job: string, gone: number[]) {
  const clips = "clip IN (SELECT id FROM hone_clips WHERE job=?1)";
  const linked = "hone_numbers WHERE job=?1 AND color=0 AND disputed=0";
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
    // A goalie's read names only a goalie, a skater's only a skater.
    `UPDATE hone_reads SET jersey=unnamed,unnamed=NULL WHERE ${clips}
       AND EXISTS(SELECT 1 FROM ${linked} AND number=hone_reads.unnamed AND goalie=(hone_reads.role='goalie'))`,
    job,
  );
  sql.exec(
    `UPDATE hone_reads SET unit=unnamed_unit,unnamed_unit=NULL
     WHERE ${clips} AND unnamed_unit IS NOT NULL
       AND NOT EXISTS(SELECT 1 FROM json_each(unnamed_unit) WHERE value NOT IN (SELECT number FROM ${linked} AND goalie=0))`,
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
            `SELECT id,team_id FROM hone_jobs j WHERE game_id=? AND owner='auto' AND level='own'
             AND state<>'cancelled' AND NOT ${withdrawnFilm("j")}`,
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
