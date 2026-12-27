// What naming a film after its sheet keeps. The triggers note every way a sheet can come.
import { sheetRowOf } from "../league/sheet-key";
import { withdrawnFilm } from "./storage";

type Sql = Pick<SqlStorage, "exec">;

// Never OR IGNORE: the statement that fires a trigger, an upsert too, overrides it.
const news = (game: string) =>
  `INSERT INTO hone_sheet_news(game_id)
   SELECT ${game} WHERE EXISTS(SELECT 1 FROM hone_jobs WHERE game_id=${game})
   ON CONFLICT DO NOTHING;`;

/** A game whose films may need their names again, as after a merge. */
export const noteSheet = (sql: Sql, gameId: string) =>
  sql.exec(news("?1"), gameId);

const gamesOfRow = (row: "old" | "new") =>
  `FROM hone_jobs j JOIN games g ON g.id=j.game_id WHERE ${sheetRowOf(row, "g")}`;

/** The games a player's link can change: those their sheet lines or film names are in. */
const gamesOfLink = (row: "old" | "new") =>
  `INSERT INTO hone_sheet_news(game_id)
   SELECT j.game_id FROM hone_jobs j JOIN games g ON g.id=j.game_id
   JOIN game_player_stats s ON ${sheetRowOf("s", "g")}
   WHERE j.owner='auto' AND g.provider=${row}.provider AND g.league_ref=${row}.league_ref
     AND s.player_ref=${row}.player_ref
   ON CONFLICT DO NOTHING;
   INSERT INTO hone_sheet_news(game_id)
   SELECT j.game_id FROM hone_numbers n JOIN hone_jobs j ON j.id=n.job
   WHERE n.person_id=${row}.person_id AND j.owner='auto' AND j.game_id IS NOT NULL
   ON CONFLICT DO NOTHING;`;

export function initFilmNames(sql: Sql) {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS hone_film_hints(job TEXT NOT NULL,number INTEGER NOT NULL,goalie INTEGER NOT NULL,PRIMARY KEY(job,number));
     CREATE TABLE IF NOT EXISTS hone_sheet_news(game_id TEXT PRIMARY KEY)`,
  ); // Run again when the migration records are lost.
  for (const [table, column, type] of [
    ["hone_numbers", "sheet", "INTEGER NOT NULL DEFAULT 0"],
    ["hone_reads", "unnamed", "INTEGER"],
    ["hone_reads", "unnamed_unit", "TEXT"],
    ["hone_path_films", "checked", "INTEGER NOT NULL DEFAULT 0"],
  ])
    if (
      !sql
        .exec("SELECT 1 FROM pragma_table_info(?) WHERE name=?", table, column)
        .toArray().length
    )
      sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);

  const trigger = (name: string, on: string, table: string, body: string) =>
    sql.exec(
      `CREATE TRIGGER IF NOT EXISTS ${name} AFTER ${on} ON ${table} BEGIN ${body} END`,
    );
  for (const [on, row] of [
    ["INSERT", "new"],
    ["UPDATE", "new"],
    ["DELETE", "old"],
  ] as const)
    trigger(
      `hone_sheet_stat_${on}`,
      on,
      "game_player_stats",
      `INSERT INTO hone_sheet_news(game_id) SELECT j.game_id ${gamesOfRow(row)} ON CONFLICT DO NOTHING;`,
    );
  // A sheet that was corrected is counted against its film again.
  for (const [name, on, row] of [
    ["INSERT", "INSERT", "new"],
    ["UPDATE", "UPDATE OF sheet_number", "new"],
    ["DELETE", "DELETE", "old"],
  ] as const)
    trigger(
      `hone_sheet_recount_${name}`,
      on,
      "game_player_stats",
      `UPDATE hone_path_films SET checked=0 WHERE job IN (SELECT j.id ${gamesOfRow(row)});`,
    );
  sql.exec(
    `CREATE TRIGGER IF NOT EXISTS hone_sheet_review AFTER UPDATE ON league_review WHEN new.kind='sheet'
     BEGIN ${news("new.subject")} END`,
  );
  for (const [on, body] of [
    ["INSERT", gamesOfLink("new")],
    ["UPDATE", gamesOfLink("old") + gamesOfLink("new")],
    ["DELETE", gamesOfLink("old")],
  ] as const)
    trigger(`hone_sheet_link_${on}`, on, "player_league_links", body);
  // Hints go with their film.
  const drop = "DELETE FROM hone_film_hints WHERE job=OLD.id;";
  trigger("hone_hints_deleted", "DELETE", "hone_jobs", drop);
  sql.exec(
    `CREATE TRIGGER IF NOT EXISTS hone_hints_withdrawn AFTER UPDATE OF state,coverage,request ON hone_jobs
     WHEN ${withdrawnFilm("NEW")} BEGIN ${drop} END`,
  );
}

export const filmHints = (sql: Sql, job: string) =>
  sql
    .exec<{ number: number; goalie: number }>(
      "SELECT number,goalie FROM hone_film_hints WHERE job=? ORDER BY number",
      job,
    )
    .toArray()
    .map((h) => ({ number: h.number, goalie: !!h.goalie }));

export const hint = (sql: Sql, job: string, number: number, goalie: boolean) =>
  sql.exec(
    "INSERT OR IGNORE INTO hone_film_hints(job,number,goalie) VALUES(?,?,?)",
    job,
    number,
    Number(goalie),
  );
