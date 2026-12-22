import { readFileSync } from "node:fs";

// The apps' own drawing, so the public pages cannot drift from their icons.
const drawing = readFileSync(
  new URL("../../assets/interface/slot-cut.svg", import.meta.url),
  "utf8",
);
const path = (id) => {
  const d = drawing.match(new RegExp(`<path id="${id}"[^>]* d="([^"]+)"`))?.[1];
  if (!d) throw new Error(`Slot Cut needs its ${id}.`);
  return d;
};

export const MARK_BOX = drawing.match(/viewBox="([^"]+)"/)[1];

/** The S in the ink around it, and its blade in a color of its own. */
export const markPaths = (blade) =>
  `<path class="mark__body" d="${path("body")}" fill="currentColor"/><path class="mark__blade" d="${path("blade")}" fill="${blade}"/>`;

export const markSvg = (blade) =>
  `<svg class="mark" viewBox="${MARK_BOX}" aria-hidden="true" focusable="false">${markPaths(blade)}</svg>`;
