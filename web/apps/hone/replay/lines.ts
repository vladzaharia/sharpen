import { runOf } from "../../../../packages/ui/src/poster-shape";

/** Breaks words into so many lines that the longest is as short as can be. */
export function balance(words: readonly string[], count: number): string[] {
  if (count <= 1 || words.length <= 1) return [words.join(" ")];
  let best: string[] | undefined;
  let least = Number.POSITIVE_INFINITY;
  for (let i = 1; i <= words.length - 1; i++) {
    const first = words.slice(0, i).join(" ");
    const run = runOf(first);
    if (run >= least) break;
    const rest = balance(words.slice(i), count - 1);
    const most = Math.max(run, ...rest.map(runOf));
    if (most < least) {
      least = most;
      best = [first, ...rest];
    }
  }
  return best ?? [words.join(" ")];
}

/** One sentence as a headline ends without its period. */
export const headline = (text: string) =>
  /[.!?] /.test(text) ? text : text.replace(/\.$/, "");

/** The lines in which a sentence stands largest in a box this wide and tall. */
export function stack(text: string, width: number, height: number): string[] {
  const words = text.split(" ");
  const size = (lines: string[]) =>
    Math.min(
      width / Math.max(...lines.map(runOf)),
      height / (lines.length * 0.9),
    );
  return [2, 3, 4, 5]
    .map((count) => balance(words, count))
    .reduce((best, next) => (size(next) > size(best) ? next : best));
}
