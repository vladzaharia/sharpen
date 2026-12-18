// node scripts/import-film.mjs 2026-12-13 > /tmp/film.json
// One scrimmage per Rally upload. Only numeric observations leave the parser.
import { downloadFilm } from "../src/team/film-import.ts";

if (import.meta.main) {
  try {
    if (process.argv.length !== 3)
      throw new Error(
        "Usage: node scripts/import-film.mjs YYYY-MM-DD > film.json",
      );
    console.log(JSON.stringify(await downloadFilm(process.argv[2]), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
