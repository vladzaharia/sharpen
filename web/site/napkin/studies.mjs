import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

const source = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const styles = transformSync(source("studies.css"), {
  loader: "css",
  minify: true,
}).code;
const playback = transformSync(source("review.js"), { minify: true }).code;

// Pen strokes are shared by all four takes, including the two names the pencil writes.
const pen = {
  S: [11, "M9-12C6-15 1-12 1-9c0 3 8 3 8 6 0 4-6 5-9 2"],
  K: [12, "M2-13 1 0m9-13L2-5m3-3 6 8"],
  M: [14, "M1 0 2-13l4 9 6-9-1 13"],
  B: [11, "M2-13 1 0M2-13c11-3 11 6 0 6 12-2 9 9-1 7"],
  R: [12, "M2-13 1 0m1-13c12-2 10 8 1 7m2 0 6 7"],
  T: [11, "M0-12c4-1 9-1 12-1M7-13 5 0"],
  a: [9, "M7-8C3-11-1-5 1-2c2 4 6-3 6-6-1 4-2 8 1 8"],
  e: [9, "M1-4c7 1 8-6 4-5C0-8-1-3 2-1c2 2 5 0 7-1"],
  i: [4, "m2-8-1 8m2-13-.1.4"],
  m: [14, "M1-8 0 0c3-9 7-11 6-4L5 0c4-10 8-11 7-4v4"],
  o: [9, "M6-9C0-10-2-1 3 0c5 2 8-9 3-9"],
  y: [10, "m1-9 2 9 6-9c-2 6-4 16-9 15"],
  1: [7, "m0-10 5-3-2 13"],
  2: [10, "M1-9c2-6 10-5 7 0C6-5 1-3 0 0l9-1"],
  4: [10, "m7-14-8 10 10-1M7-11 5 1"],
  7: [10, "M0-12 10-13 3 0m0-6 6-1"],
  8: [10, "M6-7c-11-6 2-10 3-5 1 4-12 7-8 11 4 5 13-2 5-6z"],
  9: [10, "M8-11C3-16-2-8 2-6c4 2 8-6 6-6L5 0"],
};
const skaters = {
  Sam: "7",
  Kim: "19",
  Moe: "88",
  Bo: "12",
  Rae: "9",
  Tay: "44",
};
const top = ["Sam", "Kim", "Moe"];
const bottom = ["Bo", "Rae", "Tay"];
const xs = [25, 121, 214];
const use = (id, attrs = "") => `<use href="#np-${id}" ${attrs}/>`;
const label = (str, x, y, cls = "np-print") =>
  `<text class="${cls}" x="${x}" y="${y}">${str}</text>`;

function word(name, number) {
  let x = 0;
  const glyphs = [...`${number} ${name}`].map((c) => {
    if (c === " ") {
      x += 5;
      return "";
    }
    const glyph = use(`g-${c}`, `x="${x}"`);
    x += pen[c][0] + 0.8;
    return glyph;
  });
  return `<g id="np-name-${name}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" transform="skewX(-6)">${glyphs.join("")}</g>`;
}

function note(name, x, y, angle = 0) {
  return `<g transform="translate(${x} ${y}) rotate(${angle}) scale(1.48)">${use(`name-${name}`)}</g>`;
}
function line(names, y) {
  return names
    .map((name, i) => note(name, xs[i], y + [1, -1, 2][i], [-2, 2, -2][i]))
    .join("");
}
function paperRow(title, names, y) {
  return label(title, 26, y) + line(names, y + 34);
}
const foldLines =
  '<path d="M156 3q-5 63-1 133t1 130M3 136q76-4 150 0t155 1" fill="none" stroke="var(--steel)" stroke-width="1.2" opacity=".35"/><path d="m5 138 146 1 155 .2" fill="none" stroke="var(--ice)" stroke-width="2"/>';
const coffee =
  '<path d="M39 205c-22 0-35 22-26 43 8 18 35 23 51 10m6-6c11-16 5-36-9-43" stroke="var(--slate)" stroke-width="3" opacity=".29" fill="none" stroke-linecap="round"/><path d="M17 239c2 10 13 22 27 24 10 1 19-1 25-6m-50-32c3-9 11-16 18-18" stroke="var(--slate)" stroke-width="1.3" opacity=".29" fill="none"/>';

// A pressed cocktail napkin, with a scalloped edge and a double row of embossed dots.
function paperDefs() {
  let edge = "M5 3";
  for (let i = 0; i < 30; i++) edge += "q5 -2 10 0";
  edge += "q4 0 4 4";
  for (let i = 0; i < 26; i++) edge += "q2 5 0 10";
  edge += "q0 4-4 4";
  for (let i = 0; i < 30; i++) edge += "q-5 2-10 0";
  edge += "q-4 0-4-4";
  for (let i = 0; i < 26; i++) edge += "q-2-5 0-10";
  edge += "q0-4 4-4z";
  return `<svg class="sprite" aria-hidden="true" focusable="false"><defs>
    ${Object.entries(pen)
      .map(([c, v]) => `<path id="np-g-${c}" d="${v[1]}"/>`)
      .join("")}
    ${Object.entries(skaters)
      .map(([name, n]) => word(name, n))
      .join("")}
    <g id="np-paper"><path d="${edge}" transform="translate(1.8 2.8)" fill="var(--frost)"/><path d="${edge}" fill="var(--ice)"/>
      <g fill="none" stroke="var(--steel)" opacity=".65" stroke-linecap="round"><rect x="10" y="11" width="290" height="249" rx="5" stroke-dasharray=".7 4" stroke-width="1.4"/><rect x="14" y="15" width="282" height="241" rx="4" stroke-dasharray=".6 5" stroke-width="1.2"/></g>${foldLines}</g>
    <g id="np-stain">${coffee}</g>
    <g id="np-pencil" transform="rotate(-46)">
      <path d="M1 0 15-4h78q3 0 3 3v3q0 2-3 2H15z" fill="var(--clock-deep)" stroke="var(--rafters)" stroke-width="1.1" stroke-linejoin="round"/>
      <path d="M14-2h69v2H14z" fill="var(--clock-light)"/><path d="M1 0 15-4l3 2-3 2 2 3-2 1z" fill="var(--frost)"/>
      <path d="m0 0 6-1.7L7 1.5z" fill="var(--rafters)"/><path d="M84-4h6v8h-6z" fill="var(--steel)"/><path d="M90-3h4q2 0 2 3t-2 3h-4z" fill="var(--ice)"/></g>
    <clipPath id="np-top-half"><path d="M-4-2h321v139H-4z"/></clipPath>
    <clipPath id="np-bottom-half"><path d="M-4 137h321v144H-4z"/></clipPath>
    </defs></svg>`;
}
const svg = (desc, art) =>
  `<figure class="np-figure" role="img" aria-label="${desc}"><svg viewBox="0 0 480 326" aria-hidden="true" focusable="false"><rect width="480" height="326" rx="16" fill="var(--boards)"/>${art}</svg></figure>`;
const animated = (cls, inner) => `<g class="np-anim ${cls}">${inner}</g>`;
const printRoster = () =>
  [top, bottom]
    .map((names, i) => {
      const y = 99 + i * 95;
      const lock =
        i === 0
          ? '<use href="#i-lock" x="275" y="87" width="19" height="19" color="var(--clock-light)"/>'
          : "";
      return `<g class="np-anim np-roster-line" style="--lag:${i}">${label(`Line ${i + 1}`, 25, y - 30, "np-clean-label")}${names.map((name, n) => `<text class="np-clean-name" x="${[25, 179, 324][n]}" y="${y + 6}"><tspan class="np-jersey">${skaters[name]}</tspan><tspan dx="8">${name}</tspan></text>`).join("")}${lock}</g>`;
    })
    .join("");

function crumple() {
  const faces =
    '<path d="m0 0 112 15-43 82zM313 0l-79 109 66-24zM14 272l61-114 16 98zM156 137l76-50 64 163z" fill="var(--steel)"/><path d="m5 3 102 15 49 119-85-39zM302 265l-62-60 5-94zM61 252l101-113 5 111z" fill="var(--frost)"/><path d="m80 90 75 47 84-34m-83 34-72 99" fill="none" stroke="var(--slate)" stroke-width="2"/>';
  const roster = `<path d="M24 126h432" stroke="var(--glass)"/>${printRoster()}`;
  const messy = `${use("paper")}${use("stain")}${paperRow("Line 1", ["Sam", "Kim", "Tay"], 61)}${paperRow("Line 2", ["Bo", "Rae", "Moe"], 152)}<g class="np-grease"><path d="M211 96q32-10 78-6m-75 11 71-7m-76 92q38-11 81-9"/><path d="M277 114q24 28-1 46m0-9-2 11 11-3"/></g>`;
  return svg(
    "A handwritten two-line lineup crumples from the corners and flicks away. The clean draft seats Sam, Kim and Moe on Line 1 and Bo, Rae and Tay on Line 2. Kim’s center spot stays locked.",
    `<g transform="translate(0 34)">${roster}</g><g transform="translate(84 25) rotate(-5 155 136)">${animated("np-toss", animated("np-crush", messy + animated("np-facets", faces)))}</g>`,
  );
}

function correction(name, x, y, start) {
  let offset = 0,
    letter = 0;
  return `<g transform="translate(${x} ${y}) scale(1.48) skewX(-6)">${[
    ...`${skaters[name]} ${name}`,
  ]
    .map((c) => {
      if (c === " ") {
        offset += 5;
        return "";
      }
      const [width, d] = pen[c];
      const path = `<path class="np-letter" style="--start:${(start + 0.24 * letter).toFixed(2)}s" transform="translate(${offset})" d="${d}" pathLength="1"/>`;
      offset += width + 0.8;
      letter++;
      return path;
    })
    .join("")}</g>`;
}

function pencil() {
  const start = `${use("paper")}${use("stain")}${label("Line 1", 26, 55)}${label("Line 2", 26, 146)}${line(["Sam", "Kim"], 91)}${line(["Bo", "Rae"], 182)}`;
  const edits = `
    ${animated("np-old-ink", note("Tay", 214, 91, -2) + note("Moe", 214, 182, 1))}
    <g class="np-grease"><path class="np-anim np-strike-one" d="m214 84 67-3" pathLength="1"/><path class="np-anim np-strike-two" d="m214 176 74-4" pathLength="1"/></g>
    ${correction("Moe", 215, 119, 2.76)}${correction("Tay", 215, 209, 4.2)}
    ${animated("np-pencil-tip", use("pencil"))}`;
  return svg(
    "A teal pencil crosses out Tay and Moe on a napkin and writes each wing onto the other line. The earlier handwriting remains visible beneath the edits.",
    `<g transform="translate(73 28) rotate(-3 155 136)">${start}${edits}</g>`,
  );
}

function fold() {
  const topHalf = `<g clip-path="url(#np-top-half)">${use("paper")}</g>${label("Last game’s linemates", 25, 46)}${note("Kim", 35, 91, -2)}${note("Moe", 191, 91, 2)}<path d="M124 79q23 4 48-1" class="np-grease"/>`;
  const lower = `<g clip-path="url(#np-bottom-half)">${use("paper")}</g>${label("Next draft · Line 1", 26, 178)}${line(top, 222)}`;
  return svg(
    "A half-folded napkin shows Kim and Moe from last game. Its lower panel opens to reveal Sam, Kim and Moe together in the next draft.",
    `<g transform="translate(83 22) rotate(-4 155 136)">${animated("np-fold-center", `${topHalf + animated("np-leaf", lower + animated("np-fold-shade", '<path d="M2 137h307v129H3z" fill="var(--steel)"/>'))}<path d="M3 137q99-2 155 0t150-1" stroke="var(--steel)" stroke-width="1.5" fill="none"/>`)}</g>`,
  );
}

function stackSheet(heading, who, fresh) {
  return `${use("paper")}${fresh ? "" : use("stain")}${label(heading, 26, 50)}${label("Line 1", 28, 102, "np-small-print")}${line(who, 143)}
    ${fresh ? paperRow("Line 2", bottom, 192) : `<path class="np-anim np-circle ${heading === "Last game" ? "np-circle-last" : "np-circle-first"}" d="M130 117c38-15 116-18 151-3 37 17 8 44-47 45-57 4-132-1-127-23 1-6 9-13 18-16" pathLength="1"/>`}`;
}
function stack() {
  return svg(
    "Two past lineup napkins land on the counter. Kim and Moe appear on both. A fresh two-line draft lands on the stack with Sam beside them.",
    `<g transform="translate(84 28)"><g class="np-anim np-stack-first">${stackSheet("Two games ago", ["Bo", "Kim", "Moe"], false)}</g><g class="np-anim np-stack-last">${stackSheet("Last game", top, false)}</g><g class="np-anim np-stack-draft">${stackSheet("Next draft", top, true)}</g></g>`,
  );
}

const versions = [
  ["revamp", "Revamp", "Crumple and toss", crumple],
  ["pencil", "Pencil", "Pencil edit", pencil],
  ["fold", "Fold", "Unfold the draft", fold],
  ["stack", "Stack", "A stack of game notes", stack],
  ["original", "Original", "Original napkin", null],
];

function reviewArt(original) {
  const options = versions
    .map(
      ([id, label], i) =>
        `<label><input type="radio" name="napkin" value="${id}"${i === 0 ? " checked" : ""}><span>${label}</span></label>`,
    )
    .join("");
  const panels = versions
    .map(
      ([id, , , draw]) =>
        `<div class="np-panel" data-cut="${id}">${draw ? draw() : original}</div>`,
    )
    .join("");
  const names = versions
    .map(([id, , title]) => `<span data-cut="${id}">${title}</span>`)
    .join("");
  return `<div class="fig np-review">
    <fieldset class="np-picker"><legend class="sr">Choose a napkin animation</legend>${options}</fieldset>
    ${paperDefs()}<div class="np-stage">${panels}</div>
    <div class="np-controls"><span class="np-title">${names}</span><button type="button" class="np-replay" hidden>Replay</button></div>
  </div>`;
}

export const napkinParts = {
  art: reviewArt("<!-- original napkin -->"),
  styles,
  playback,
};
