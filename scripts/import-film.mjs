// The default format is for Rally. The operator archive also includes
// both video offsets, the shift chart and the goal timeline.
import { downloadFilm } from "../src/team/film-import.ts";
import { downloadScrimmage } from "../src/team/scrimmage-import.ts";

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    const archive = args[0] === "--scrimmage";
    if (archive) args.shift();
    if (args.length !== 1)
      throw new Error(
        "Usage: node scripts/import-film.mjs [--scrimmage] YYYY-MM-DD > film.json",
      );
    const read = archive ? downloadScrimmage : downloadFilm;
    console.log(JSON.stringify(await read(args[0]), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
