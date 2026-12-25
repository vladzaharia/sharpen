import {
  contrastingInk,
  mix,
  readable,
} from "../../packages/ui/src/palette.ts";
import { posterShape, runOf } from "../../packages/ui/src/poster-shape.ts";
import type { JerseyPair } from "../core/jerseys.ts";
import { CLOTH, type Emblem, emblem, sign } from "./art.ts";

/** "One thing on a page": a sweater that says it in large letters, and a black panel that does it.
 * `shell` in web-routes.ts draws the bar, the panel and the footer around what is made here. */
const escapeText = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export type Stage = {
  /** Which step this is. It sets the size of the stage and what moves between two pages. */
  step:
    | "signin"
    | "code"
    | "password"
    | "say"
    | "link"
    | "handoff"
    // Somebody's own account: their back, and a page about it.
    | "account"
    | "add"
    | "report"
    | "sent"
    | "delete"
    | "received"
    | "complete"
    | "demo";
  /** The heading, one entry to a line. Plain text. */
  lines: string[];
  emblem: Emblem;
  /** Where the arrow at the heading leads: the account this page belongs to. */
  back?: string;
  /** Markup under the heading. */
  below?: string;
  /** Not a club's sweater and not Sharpen's: a sweater without a team. */
  plain?: boolean;
  /** Another step on the same page. public/entry/account.js turns to it. */
  next?: Stage;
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

/** The sweater in a server's own colours. The page around it is black, so a black sweater is lifted off it. */
export function clubCloth({ primary, secondary }: JerseyPair) {
  const cloth = readable(primary, "#000000", "#ffffff", 1.25);
  const dark = contrastingInk(cloth) === "#fff";
  const yoke = dark ? mix(cloth, "#000000", 0.48) : secondary;
  const bar = contrastingInk(yoke);
  const words = dark ? "#fff" : readable(secondary, cloth, "#000000", 7);
  const pipe = dark
    ? readable(secondary, yoke, "#ffffff", 3)
    : mix(secondary, bar === "#fff" ? "#ffffff" : "#000000", 0.55);
  return Object.entries({
    cloth,
    yoke,
    pipe,
    rib: pipe,
    num: words,
    rim: dark ? yoke : "#fff",
    ink: words,
    mesh: dark ? 0.16 : 0.075,
    "bar-ink": bar,
    "plate-ink": bar,
  })
    .map(([key, value]) => `--${key}:${value}`)
    .join(";");
}

/** `server` is the markup of the server that sent somebody here: its name goes on the plate
 * and its own picture on the shoulder. */
export function stageMarkup(
  { step, plain, next, ...first }: Stage,
  server = "",
) {
  return `<div class="auth-stage" data-step="${step}"${plain ? " data-plain" : ""}><div class="auth-plane">${CLOTH}
    ${poster(first, server)}${next ? poster(next, "", next.step) : ""}
  </div></div>`;
}

function poster(
  {
    lines,
    emblem: art,
    back,
    below = "",
  }: Pick<Stage, "lines" | "emblem" | "back" | "below">,
  server: string,
  later?: Stage["step"],
) {
  const shape = posterShape(lines);
  const run = Math.min(Math.ceil(shape.run * 100), 2399);
  const heading = lines.length
    ? `${back ? `<a class="auth-way" href="${escapeText(back)}" aria-label="Back to account">${sign("arrow-left")}</a>` : ""}<h1 class="auth-big">${lines.map((line) => `<span>${escapeText(line)}</span>`).join(" ")}</h1>`
    : "";
  return `<div class="auth-poster"${later ? ` data-for="${later}" hidden` : ""} data-lines="${Math.min(lines.length, 5)}" data-whole="${Math.floor(run / 100)}" data-tenth="${Math.floor(run / 10) % 10}" data-hundredth="${run % 10}"${shape.line > 0.85 ? " data-tails" : ""}${shape.tail ? " data-tail" : ""}><div class="auth-emblem" aria-hidden="true">${emblem(art)}</div>${server}${heading}${below}</div>`;
}
