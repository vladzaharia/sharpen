// How many of the sweater numbers the program was sure of stand on our official game sheet. Counts alone go to the log.
import { type Mark, marked } from "../forgotten";
import { jerseyRecords } from "../game-jerseys";
import { him, type NumberRow } from "./carry";
import { RATE } from "./form";
import { colorDisputed, isGame, ownColor } from "./grant";

type Sql = Pick<SqlStorage, "exec">;
// A sheet with fewer numbers than this is not whole.
const fewest = 5;

const oneDigitOf = (n: number, of: number) =>
  n < 10 && of >= 10 && `${of}`.includes(`${n}`);
const oneDigitOff = (a: number, b: number) => {
  const [x, y] = [`${a}`, `${b}`];
  return (
    x.length === y.length && [...x].filter((d, i) => d !== y[i]).length === 1
  );
};

/** `rows` are those just stored. `corrected` are the changes by hand that lie on them: those rows are not the program's. */
export function checkSheet(
  sql: Sql,
  team: string,
  film: string,
  job: string,
  rows: readonly NumberRow[],
  corrected: readonly { path: number; first: number }[],
  marks: Mark[],
) {
  try {
    if (!isGame(sql, film)) return;
    const [found] = sql
      .exec<{ game: string | null }>(
        "SELECT game_id game FROM hone_jobs WHERE id=?",
        job,
      )
      .toArray();
    if (!found?.game) return;
    if (colorDisputed(sql, job))
      console.warn(JSON.stringify({ event: "film_color_differs" }));
    const color = ownColor(sql, job);
    const listed = (
      jerseyRecords(sql, team, JSON.stringify([found.game])).get(found.game) ??
      []
    ).filter((r) => r.sheet);
    const sheet = new Set<number>();
    for (const { number } of listed) {
      // One we may not read, also of somebody hidden, left out or forgotten: their sweater would count as off.
      if (number === null || number < 0) return;
      if (marked(marks, number, color ?? null)) return;
      sheet.add(number);
    }
    if (sheet.size < fewest) return;
    const changed = new Set(corrected.map((f) => `${f.path}/${f.first}`));
    const on = { ticks: 0, stretches: 0 };
    const off = { ticks: 0, stretches: 0 };
    const seen = new Set<number>();
    const wrong = new Set<number>();
    let noside = 0;
    for (const [path, number, worn, , sure, first, last] of rows) {
      if (number === null || sure < him || changed.has(`${path}/${first}`))
        continue;
      if (color === undefined || !worn) {
        noside++;
        continue;
      }
      if (worn !== color) continue;
      const right = sheet.has(number);
      const sum = right ? on : off;
      sum.ticks += last - first + 1;
      sum.stretches++;
      (right ? seen : wrong).add(number);
    }
    const near = (test: (n: number, of: number) => boolean) =>
      [...wrong].filter((n) => [...sheet].some((of) => test(n, of))).length;
    console.log(
      JSON.stringify({
        event: "film_sheet_checked",
        film,
        onSeconds: on.ticks / RATE,
        onStretches: on.stretches,
        offSeconds: off.ticks / RATE,
        offStretches: off.stretches,
        sheetNumbers: sheet.size,
        sheetNumbersSeen: seen.size,
        offNumbers: wrong.size,
        offOneDigitOfSheet: near(oneDigitOf),
        offOneDigitDifferent: near(oneDigitOff),
        noside,
      }),
    );
    sql.exec(
      "UPDATE hone_path_films SET checked=1 WHERE team_id=? AND film=?",
      team,
      film,
    );
  } catch {
    console.error(JSON.stringify({ event: "film_sheet_check_failed" }));
  }
}
