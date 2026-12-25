import { cuts } from "../../packages/ui/src/numerals.ts";
import { runOf } from "../../packages/ui/src/poster-shape.ts";
import type { Product } from "../core/app-names.ts";
import paths from "../core/mark-paths.json" with { type: "json" };
import { SIX_STOPS } from "../core/six-stops.ts";
import { SIGN_IN_METHODS } from "./methods.ts";

/** The sign-in pages are one sweater: its cloth fills the stage, and what is sewn
 * on the back says which step this is. Everything is decoration, and none of it
 * needs a script or a style attribute. */
const escapeText = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The signs of public/entry/actions.svg. */
export const sign = (name: string, className = "auth-sign") =>
  `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><use href="/entry/actions.svg#${name}"/></svg>`;

/** The back of a sweater, edge to edge. */
export const CLOTH = `<div class="auth-cloth" aria-hidden="true">
  <svg class="cloth-mesh"><defs><pattern id="mesh" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.25"/><circle cx="6.5" cy="6.5" r="1.25"/></pattern><linearGradient id="th-six" x2="0" y2="1">${SIX_STOPS.map(({ offset, className }) => `<stop class="${className}" offset="${offset}"/>`).join("")}</linearGradient><linearGradient id="th-across" href="#th-six" x2="1" y2="0"/></defs><rect width="100%" height="100%" fill="url(#mesh)"/></svg>
  <svg class="cloth-folds" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M0 52C13 61 21 80 18 100H0ZM100 40C86 54 79 76 84 100H100Z"/></svg>
  <svg class="cloth-yoke" viewBox="0 0 100 100" preserveAspectRatio="none"><path class="yoke" d="M-2 -400H102V71.4L100 72Q50 116 0 72L-2 71.4Z"/><path class="pipe" d="M0 72Q50 116 100 72" vector-effect="non-scaling-stroke"/></svg>
  <svg class="cloth-collar" viewBox="0 0 150 46"><path class="hole" d="M10 0H140L130 21Q75 32 20 21Z"/><path class="tag" d="M63 6H87V22H63Z"/><path class="rib" d="M0 0H13L24 17Q75 28 126 17L137 0H150L136 31Q75 46 14 31Z"/><path class="ribs" d="M9 14 24 9M17 27 29 16M31 33 38 21M47 36 51 23M65 39 66 25M85 39 84 25M103 36 99 23M119 33 112 21M133 27 121 16M141 14 126 9"/></svg>
</div>`;

/** One piece of twill: needle holes in the cloth, then the edge, the colour and its thread. */
const twill = (d: string, at: string, className = "", more = "") =>
  `<g class="twill${className}" transform="${at}"><path class="twill-holes" d="${d}"/><g class="twill-face"><path class="twill-rim" d="${d}"/><path class="twill-num" d="${d}"/><path class="twill-thread" d="${d}" pathLength="100"/>${more}</g></g>`;

const PATCH = "M18 0H146V128L128 146H0V18Z";
const back = (box: string, inner: string) =>
  `<svg class="auth-back" viewBox="${box}">${inner}</svg>`;

/** An app's mark, as tall as a number. */
const markTwill = (app: Product, state?: "loose" | "bare") =>
  twill(
    paths[app].map(({ d }) => d).join(""),
    "translate(10 52) scale(9.125)",
    ` twill-mark${state ? ` is-${state}` : ""}`,
  );
const markBack = (app: Product, state?: "loose" | "bare") =>
  back("0 42 166 166", markTwill(app, state));

/** The signs cut whole from twill, on the grid of the marks. */
const SIGNS = {
  mail: "M1 3H15V4.7L8 9.5L1 4.7ZM1 6.9L8 11.7L15 6.9V13H1Z",
  smartphone:
    "M4.2 .6H11.8L12.9 1.7V14.3L11.8 15.4H4.2L3.1 14.3V1.7ZM5 2.7V11.4H11V2.7ZM6.9 12.7V14H9.1V12.7Z",
  clock:
    "M5 .8H11L15.2 5V11L11 15.2H5L.8 11V5ZM6.9 3.5V8.6L10.7 11L11.8 9.1L9.1 7.4V3.5Z",
  "key-round":
    "M2.9 3.8H6.3L8.6 6.1V6.8H15.6V11.6H13.3V9.4H11.9V11H9.8V9.4H8.6V9.9L6.3 12.2H2.9L.6 9.9V6.1ZM3.7 6.1L2.9 6.9V9.1L3.7 9.9H5.5L6.3 9.1V6.9L5.5 6.1Z",
  logout:
    "M1.4 1.5H8V3.8H3.8V12.2H8V14.5H1.4ZM10 3.7L15 8L10 12.3V9.3H5.6V6.7H10Z",
  flag: "M2 .8H4.3V1.8H14.4L11.8 5.4L14.4 9H4.3V15.4H2Z",
};
const signBack = (name: keyof typeof SIGNS) =>
  back(
    "0 42 166 166",
    twill(SIGNS[name], "translate(10 52) scale(9.125)", " twill-mark"),
  );

/** How far the plate's wide capitals run for each step of `runOf`. */
const PLATE = 27 * 1.62;
function plate(label: string, w: number) {
  const words = Math.min(runOf(label) * PLATE, w - 34);
  const half = (words + 32) / 2;
  return `<g class="plate"><path class="plate-patch" d="M${w / 2 - half} 6H${w / 2 + half}V38H${w / 2 - half}Z"/><path class="plate-thread" d="M${w / 2 - half + 3} 9H${w / 2 + half - 3}V35H${w / 2 - half + 3}Z"/><text x="${w / 2}" y="31.6" text-anchor="middle" textLength="${words.toFixed(1)}" lengthAdjust="spacingAndGlyphs">${escapeText(label)}</text></g>`;
}

/** Somebody no club has given a number: their name over the mark of the app that
 * opens, or over Discord's patch on their own pages. */
function guestBack(label: string, opens?: Product) {
  const w = 166;
  if (opens)
    return back(`0 0 ${w} 208`, `${plate(label, w)}${markTwill(opens)}`);
  const mark = SIGN_IN_METHODS.find(({ id }) => id === "discord")?.button.mark;
  return back(
    `0 0 ${w} 208`,
    `${plate(label, w)}${twill(
      PATCH,
      "translate(10 52)",
      " twill-guest",
      `<g transform="translate(28 28)">${(mark ?? "").replace('width="20" height="20"', 'width="90" height="90"')}</g>`,
    )}`,
  );
}

/** The name over the number. The words are squeezed to the patch, never cut. */
function numberBack(label: string, number: string) {
  const digits = Array.from(number, Number);
  const widths = digits.map((digit) => (digit === 1 ? 80 : 90));
  const wide =
    widths.reduce((sum, width) => sum + width, 0) + 15 * (digits.length - 1);
  const w = Math.max(wide, 128) + 20;
  let x = (w - wide) / 2;
  const numerals = digits.map((digit, index) => {
    const piece = twill(cuts[digit] ?? "", `translate(${x} 52)`);
    x += (widths[index] ?? 90) + 15;
    return piece;
  });
  return back(
    label ? `0 0 ${w} 208` : `0 42 ${w} 166`,
    `${label ? plate(label, w) : ""}${numerals.join("")}`,
  );
}

/** The clock of a link that ran out. */
const CLOCK = `<span class="auth-clock">0:00</span>`;

/** What a seam joins: a way to sign in by its own mark, or one of our signs. */
export type Piece =
  "discord" | "google" | "apple" | "mail" | "auth" | "user-round";
const piece = (what: Piece) => {
  const mark = SIGN_IN_METHODS.find(({ id }) => id === what)?.button.mark;
  const drawing =
    mark ??
    (what === "auth"
      ? `<svg viewBox="0 0 16 16">${paths.auth.map(({ d }) => `<path fill="currentColor" fill-rule="evenodd" d="${d}"/>`).join("")}</svg>`
      : sign(what, ""));
  return `<span class="auth-patch" data-piece="${what}">${drawing}</span>`;
};
const THREAD = `d="M0 10H200" vector-effect="non-scaling-stroke"`;

export type Emblem =
  | { app: Product; state?: "loose" | "bare" }
  | { sign: keyof typeof SIGNS }
  | { guest: string; opens?: Product }
  | { name: string; number: string }
  | { from: Piece; to: Piece; seam: "open" | "torn" | "sewn" }
  | "clock";

/** What is sewn on the back at this step. */
export function emblem(what: Emblem) {
  if (what === "clock") return CLOCK;
  if ("app" in what) return markBack(what.app, what.state);
  if ("sign" in what) return signBack(what.sign);
  if ("guest" in what) return guestBack(what.guest, what.opens);
  if ("number" in what) return numberBack(what.name, what.number);
  return `<div class="auth-seam" data-seam="${what.seam}">${piece(what.from)}<svg viewBox="0 0 200 20" preserveAspectRatio="none"><path class="seam-holes" ${THREAD}/><path class="seam-thread" ${THREAD}/></svg>${piece(what.to)}</div>`;
}

const GAP = "M13 0H77L90 13V133L77 146H13L0 133V13Z";
/** The eight places of a mailed code, four and four. public/entry/sign-in.js shows and fills them;
 * without it the field under them is an ordinary one. */
export const CODE_SLOTS = `<svg class="auth-cuts" aria-hidden="true"><defs>${cuts.map((d, digit) => `<path id="cut-${digit}" d="${d}" pathLength="100"/>`).join("")}</defs></svg><span class="auth-slots" aria-hidden="true">${`<svg viewBox="-9 -9 108 176"><path class="slot-cut" d="${GAP}"/><path class="slot-at" d="M2 172H88"/></svg>`.repeat(8)}</span>`;
