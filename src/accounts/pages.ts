/** "One thing on a page": a coloured stage that says it in large letters, and a black panel that does it.
 * `shell` in web-routes.ts draws the bar, the panel and the footer around what is made here. */
const escapeText = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export type Stage = {
  /** The heading, one entry to a line. Plain text. */
  lines: string[];
  /** Markup above the heading in place of the app's mark. */
  art?: string;
  /** Markup under the heading. */
  below?: string;
  /** A script of this origin the page is better with, never one it needs. */
  script?: `/entry/${string}.js`;
};

export function stageMarkup({ lines, art, below = "" }: Stage, mark: string) {
  const heading = lines.length
    ? `<h1 class="auth-big${lines.some((line) => line.split(" ").some((word) => word.length > 14)) ? " is-long" : ""}">${lines.map((line) => `<span>${escapeText(line)}</span>`).join(" ")}</h1>`
    : "";
  return `${art ?? `<img class="auth-emblem" src="${mark}" alt="" width="128" height="128">`}${heading}${below}`;
}

/** Two patches with a seam between them that is not sewn: the accounts are not linked. */
export const seam = (from: string, to: string) =>
  `<div class="auth-seam" aria-hidden="true"><span class="auth-patch">${from}</span><i></i><span class="auth-patch">${to}</span></div>`;

/** The clock of a link that ran out. */
export const BUZZER = `<p class="auth-buzzer" aria-hidden="true">0:00</p>`;
