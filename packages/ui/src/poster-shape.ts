/** How far each letter of the poster face runs, in hundredths of its size:
 * Archivo at weight 900 and width 62. Letters only ever stand closer together
 * than this, so a line that is added up from it never runs over. */
const RUNS: Record<number, string> = {
  11: " ",
  18: "′",
  20: "`|'’",
  22: ",.:;·",
  23: "ijl",
  25: "-",
  27: "!I",
  28: "/\\",
  29: "f",
  30: "rt",
  31: "–",
  38: '_z″“”"*',
  39: "()[]{}",
  40: "$Fs",
  41: "vy",
  42: "cg?",
  43: "eo",
  44: "0123456789bdhnpqua",
  45: "xJ",
  46: "Ek",
  47: "LSTZ",
  49: "PY",
  50: "BXV#U",
  52: "CDHKNRQG",
  53: "A+<=>^~×",
  56: "OQ&",
  62: "—",
  65: "wm",
  69: "@",
  71: "M",
  73: "W",
  75: "%",
};
const runs = new Map(
  Object.entries(RUNS).flatMap(([run, letters]) =>
    [...letters].map((letter) => [letter, Number(run) / 100] as const),
  ),
);
/** The tracking and the wider space of the style, as shares of the size. */
const TRACKING = -0.014;
const SPACE = 0.055;

/** How far a line runs for each pixel of its size. */
export function runOf(line: string): number {
  return [...line.normalize("NFD").replace(/\p{M}/gu, "")].reduce(
    (sum, letter) =>
      sum +
      (runs.get(letter) ?? 0.6) +
      TRACKING +
      (/\s/.test(letter) ? SPACE : 0),
    0,
  );
}
/** The step of a waiting name's size, for `data-run`: the page that is not running yet has no style of its own. */
export const runStep = (name: string) =>
  Math.min(9, Math.max(2, Math.ceil(runOf(name))));
const widest = (words: string[]) => Math.max(0.2, ...words.map(runOf));
const hasTail = (line: string) => /[gjpqyQ,;]/.test(line);

/** So long that it takes a second line on a phone. */
const WRAPS = 8;

/** Everything the style needs to know of the words. */
export function posterShape(lines: string[]) {
  const run = widest(lines);
  return {
    lines: lines.length,
    run,
    word: widest(lines.flatMap((line) => line.split(/\s+/))),
    /** The height of a line: a tail needs room above the next one. */
    line: lines.slice(0, -1).some(hasTail)
      ? 0.98
      : run > WRAPS
        ? 0.9
        : lines.length > 1
          ? 0.84
          : 0.8,
    tail: hasTail(lines.at(-1) ?? "") ? 0.17 : 0,
  };
}
