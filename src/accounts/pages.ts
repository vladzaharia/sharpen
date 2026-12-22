import { posterShape, runOf } from "../../packages/ui/src/poster-shape.ts";
import { CLOTH, type Emblem, emblem } from "./art.ts";

/** "One thing on a page": a sweater that says it in large letters, and a black panel that does it.
 * `shell` in web-routes.ts draws the bar, the panel and the footer around what is made here. */
const escapeText = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export type Stage = {
  /** Which step this is. It sets the size of the stage and what moves between two pages. */
  step: "signin" | "code" | "password" | "say" | "link" | "handoff";
  /** The heading, one entry to a line. Plain text. */
  lines: string[];
  emblem: Emblem;
  /** Markup under the heading. */
  below?: string;
};

/** Longer than this a line no longer reads as a headline on a phone. */
const LONG = 7;
/** Breaks words somebody else chose into lines of about the same length. */
export function breakLines(text: string) {
  const lines: string[] = [];
  for (const word of text.split(/\s+/)) {
    const last = lines.at(-1);
    if (last !== undefined && runOf(`${last} ${word}`) <= LONG)
      lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** How far the longest line runs is told digit by digit, so that the stylesheet
 * can fit the heading to its place without a script or a style attribute. */
export const stageStyles = [
  ...Array.from(
    { length: 24 },
    (_, whole) => `.auth-poster[data-whole="${whole}"]{--whole:${whole}}`,
  ),
  ...Array.from(
    { length: 10 },
    (_, step) =>
      `.auth-poster[data-tenth="${step}"]{--tenth:${step / 10}}.auth-poster[data-hundredth="${step}"]{--hundredth:${step / 100}}`,
  ),
  ...[2, 3, 4, 5].map(
    (lines) => `.auth-poster[data-lines="${lines}"]{--lines:${lines}}`,
  ),
].join("");

/** `server` is the markup of the server that sent somebody here: its name goes on the plate
 * and its own picture on the shoulder. */
export function stageMarkup(
  { step, lines, emblem: art, below = "" }: Stage,
  server = "",
) {
  const shape = posterShape(lines);
  const run = Math.min(Math.ceil(shape.run * 100), 2399);
  const heading = lines.length
    ? `<h1 class="auth-big">${lines.map((line) => `<span>${escapeText(line)}</span>`).join(" ")}</h1>`
    : "";
  return `<div class="auth-stage" data-step="${step}"><div class="auth-plane">${CLOTH}
    <div class="auth-poster" data-lines="${Math.min(lines.length, 5)}" data-whole="${Math.floor(run / 100)}" data-tenth="${Math.floor(run / 10) % 10}" data-hundredth="${run % 10}"${shape.line > 0.85 ? " data-tails" : ""}${shape.tail ? " data-tail" : ""}><div class="auth-emblem" aria-hidden="true">${emblem(art)}</div>${server}${heading}${below}</div>
  </div></div>`;
}
