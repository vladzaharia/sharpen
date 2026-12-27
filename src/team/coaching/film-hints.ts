// What naming a film after its sheet keeps. The triggers note every way a sheet can come.
import { sheetRowOf } from "../league/sheet-key";

type Sql = Pick<SqlStorage, "exec">;

const news = (game: string) =>
  `INSERT OR IGNORE INTO hone_sheet_news(game_id)
   SELECT ${game} WHERE EXISTS(SELECT 1 FROM hone_jobs WHERE game_id=${game});`;

export function initFilmNames(sql: Sql) {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS hone_film_hints(job TEXT NOT NULL,number INTEGER NOT NULL,goalie INTEGER NOT NULL,PRIMARY KEY(job,number));
     CREATE TABLE IF NOT EXISTS hone_sheet_names(job TEXT NOT NULL,person_id TEXT NOT NULL,number INTEGER NOT NULL,PRIMARY KEY(job,person_id));
     CREATE TABLE IF NOT EXISTS hone_sheet_news(game_id TEXT PRIMARY KEY)`,
  ); // Run again when the migration records are lost.
  for (const [table, column, type] of [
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

  for (const on of ["INSERT", "UPDATE"])
    sql.exec(
      `CREATE TRIGGER IF NOT EXISTS hone_sheet_stat_${on} AFTER ${on} ON game_player_stats BEGIN
       INSERT OR IGNORE INTO hone_sheet_news(game_id)
       SELECT j.game_id FROM hone_jobs j JOIN games g ON g.id=j.game_id
       WHERE ${sheetRowOf("new", "g")};
       END`,
    );
  sql.exec(
    `CREATE TRIGGER IF NOT EXISTS hone_sheet_review AFTER UPDATE ON league_review WHEN new.kind='sheet'
     BEGIN ${news("new.subject")} END`,
  );
  for (const on of ["INSERT", "UPDATE"])
    sql.exec(
      `CREATE TRIGGER IF NOT EXISTS hone_sheet_link_${on} AFTER ${on} ON player_league_links BEGIN
       INSERT OR IGNORE INTO hone_sheet_news(game_id)
       SELECT DISTINCT game_id FROM hone_jobs WHERE game_id IS NOT NULL AND owner='auto';
       END`,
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
