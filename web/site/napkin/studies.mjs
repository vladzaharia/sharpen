import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

const source = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const css = (sheet) =>
  transformSync(sheet, { loader: "css", minify: true }).code;
const playback = transformSync(source("review.js"), { minify: true }).code;

// The graphite names and the pencil edits use the same set of pen strokes.
const pen = {
  S: [11, "M9-12C6-15 1-12 1-9c0 3 8 3 8 6 0 4-6 5-9 2"],
  K: [12, "M2-13 1 0m9-13L2-5m3-3 6 8"],
  L: [10, "m3-13-2 13 8-1"],
  M: [14, "M1 0 2-13l4 9 6-9-1 13"],
  B: [11, "M2-13 1 0M2-13c11-3 11 6 0 6 12-2 9 9-1 7"],
  R: [12, "M2-13 1 0m1-13c12-2 10 8 1 7m2 0 6 7"],
  T: [11, "M0-12c4-1 9-1 12-1M7-13 5 0"],
  a: [9, "M7-8C3-11-1-5 1-2c2 4 6-3 6-6-1 4-2 8 1 8"],
  e: [9, "M1-4c7 1 8-6 4-5C0-8-1-3 2-1c2 2 5 0 7-1"],
  u: [11, "M1-9L0-3Q-1 4 9-3M10-9L8 0"],
  i: [4, "m2-8-1 8m2-13-.1.4"],
  m: [14, "M1-8 0 0c3-9 7-11 6-4L5 0c4-10 8-11 7-4v4"],
  o: [9, "M6-9C0-10-2-1 3 0c5 2 8-9 3-9"],
  y: [10, "m1-9 2 9 6-9c-2 6-4 16-9 15"],
  C: [11, "M10-11C7-15 2-11 1-6-1 1 4 2 9-2"],
  D: [12, "M2-13 1 0m1-13c13 1 11 13-2 13"],
  G: [12, "M11-11C8-15 2-11 1-6-1 2 7 2 9-5l-5 0"],
  H: [12, "m2-13-1 13m10-13-1 13M2-7l8 0"],
  J: [10, "m3-13 9 0m-4 0L6-4C5 2 0 1 0-3"],
  d: [10, "M7-7C3-11-1-5 1-1c2 3 6-2 6-5m2-8L7-2q0 3 3 1"],
  h: [10, "m3-14-2 14m0-4c2-7 7-6 6-2L6 0q0 2 3-1"],
  l: [5, "m3-14-2 11c0 3 1 4 3 2"],
  n: [10, "m2-9-1 9m0-4c2-7 8-7 7-2L7 0q0 2 2-1"],
  p: [10, "m2-9-2 14m2-10c3-6 8-4 6 1S2 1 1-2"],
  r: [8, "m2-9-1 9m0-4c1-4 3-6 6-5"],
  s: [8, "M7-8C3-11-1-6 3-4s5 5-3 3"],
  w: [13, "M1-9 1-1q3 3 5-6-1 8 3 6 3-2 3-8"],
  0: [10, "M6-12C1-12-1-1 3 0s8-12 3-12z"],
  6: [10, "M8-13C3-10 0-4 2-1c2 3 7-1 6-4s-5-2-6 1"],
  1: [7, "m0-10 5-3-2 13"],
  2: [10, "M1-9c2-6 10-5 7 0C6-5 1-3 0 0l9-1"],
  4: [10, "m7-14-8 10 10-1M7-11 5 1"],
  7: [10, "M0-12 10-13 3 0m0-6 6-1"],
  8: [10, "M6-7c-11-6 2-10 3-5 1 4-12 7-8 11 4 5 13-2 5-6z"],
  9: [10, "M8-11C3-16-2-8 2-6c4 2 8-6 6-6L5 0"],
};
const skaters = {
  Dunlop: "7",
  Hollander: "24",
  Shoresy: "69",
  Moreau: "18",
  Germaine: "00",
  Jonesy: "74",
  Conway: "96",
};
const top = ["Dunlop", "Hollander", "Shoresy"];
const bottom = ["Moreau", "Germaine", "Jonesy"];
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
  // A long name is written smaller so it keeps to its own column.
  const fit = Math.min(1, Math.max(0.5, 58 / x)).toFixed(2);
  return `<g id="np-name-${name}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" transform="skewX(-6) scale(${fit} ${((1 + Number(fit)) / 2).toFixed(2)})">${glyphs.join("")}</g>`;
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
      <path d="M1 0 15-4h78q3 0 3 3v3q0 2-3 2H15z" fill="var(--pencil-body,var(--clock-deep))" stroke="var(--rafters)" stroke-width="1.1" stroke-linejoin="round"/>
      <path d="M14-2h69v2H14z" fill="var(--pencil-stripe,var(--clock-light))"/><path d="M1 0 15-4l3 2-3 2 2 3-2 1z" fill="var(--frost)"/>
      <path d="m0 0 6-1.7L7 1.5z" fill="var(--pencil-tip,var(--rafters))"/><path d="M84-4h6v8h-6z" fill="var(--steel)"/><path d="M90-3h4q2 0 2 3t-2 3h-4z" fill="var(--ice)"/></g>
    <clipPath id="np-top-half"><path d="M-4-2h321v139H-4z"/></clipPath>
    <clipPath id="np-bottom-half"><path d="M-4 137h321v144H-4z"/></clipPath>
    </defs></svg>`;
}
const svg = (desc, art, featured = false) =>
  `<figure class="np-figure${featured ? " fig np-hone" : ""}"${featured ? " data-once" : ""} role="img" aria-label="${desc}"><svg viewBox="0 0 480 326" aria-hidden="true" focusable="false"><rect width="480" height="326" rx="16" fill="var(--boards)"/>${art}</svg></figure>`;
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

const faces =
  '<path d="m0 0 112 15-43 82zM313 0l-79 109 66-24zM14 272l61-114 16 98zM156 137l76-50 64 163z" fill="var(--steel)"/><path d="m5 3 102 15 49 119-85-39zM302 265l-62-60 5-94zM61 252l101-113 5 111z" fill="var(--frost)"/><path d="m80 90 75 47 84-34m-83 34-72 99" fill="none" stroke="var(--slate)" stroke-width="2"/>';
function crumple() {
  const roster = `<path d="M24 126h432" stroke="var(--glass)"/>${printRoster()}`;
  const messy = `${use("paper")}${use("stain")}${paperRow("Line 1", ["Dunlop", "Hollander", "Jonesy"], 61)}${paperRow("Line 2", ["Moreau", "Germaine", "Shoresy"], 152)}<g class="np-grease"><path d="M211 96q32-10 78-6m-75 11 71-7m-76 92q38-11 81-9"/><path d="M277 114q24 28-1 46m0-9-2 11 11-3"/></g>`;
  return svg(
    "A handwritten two-line lineup crumples from the corners and flicks away. The clean draft seats Dunlop, Hollander and Shoresy on Line 1 and Moreau, Germaine and Jonesy on Line 2. Hollander’s center spot stays locked.",
    `<g transform="translate(0 34)">${roster}</g><g transform="translate(84 25) rotate(-5 155 136)">${animated("np-toss", animated("np-crush", messy + animated("np-facets", faces)))}</g>`,
  );
}

function correction(name, x, y, start, step = 0.24, rough = false) {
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
      const placement = rough
        ? `translate(${offset} ${[-1, 1, 0, -2, 1][letter % 5]}) rotate(${[-5, 4, -4, 5, -2][letter % 5]})`
        : `translate(${offset})`;
      const path = `<path class="np-letter" style="--start:${(start + step * letter).toFixed(2)}s" transform="${placement}" d="${d}" pathLength="1"/>`;
      offset += width + 0.8;
      letter++;
      return path;
    })
    .join("")}</g>`;
}

function pencil() {
  const start = `${use("paper")}${use("stain")}${label("Line 1", 26, 55)}${label("Line 2", 26, 146)}${line(["Dunlop", "Hollander"], 91)}${line(["Moreau", "Germaine"], 182)}`;
  const edits = `
    ${animated("np-old-ink", note("Jonesy", 214, 91, -2) + note("Shoresy", 214, 182, 1))}
    <g class="np-grease"><path class="np-anim np-strike-one" d="m214 84 67-3" pathLength="1"/><path class="np-anim np-strike-two" d="m214 176 74-4" pathLength="1"/></g>
    ${correction("Shoresy", 215, 119, 2.76)}${correction("Jonesy", 215, 209, 4.2)}
    ${animated("np-pencil-tip", use("pencil"))}`;
  return svg(
    "A teal pencil crosses out Jonesy and Shoresy on a napkin and writes each wing onto the other line. The earlier handwriting remains visible beneath the edits.",
    `<g transform="translate(73 28) rotate(-3 155 136)">${start}${edits}</g>`,
  );
}

// The drawn stroke and the pencil tip use the same points at the same speed.
const redo = {
  start: 3.38,
  duration: 0.55,
  points: [
    [212, 188],
    [229, 183],
    [257, 182],
    [288, 177],
    [278, 184],
    [250, 190],
    [214, 195],
    [237, 188],
    [269, 184],
    [287, 183],
    [272, 190],
    [247, 195],
  ],
};
const crossout = {
  start: 5.36,
  duration: 1.1,
  points: [
    [31, 66],
    [94, 49],
    [192, 40],
    [280, 33],
    [264, 47],
    [142, 85],
    [29, 122],
    [91, 101],
    [206, 83],
    [288, 74],
    [271, 89],
    [141, 143],
    [24, 184],
    [113, 158],
    [215, 141],
    [282, 131],
    [264, 149],
    [138, 200],
    [35, 234],
    [85, 218],
    [207, 196],
    [283, 186],
    [265, 202],
    [185, 233],
    [144, 247],
    [137, 246],
    [110, 203],
    [67, 115],
    [50, 75],
    [49, 67],
    [61, 76],
    [142, 144],
    [222, 200],
    [262, 229],
  ],
};
const redPencilEnd = 6.72;

function scratch({ start, duration, points }, cls) {
  return `<path class="np-anim np-h-red-line ${cls}" style="--np-delay:${start}s;--np-time:${duration}s" d="M${points.map(([x, y]) => `${x} ${y}`).join(" L")}" pathLength="1"/>`;
}

function trace({ start, duration, points }) {
  let length = 0;
  const distances = points.map(([x, y], i) => {
    if (i) length += Math.hypot(x - points[i - 1][0], y - points[i - 1][1]);
    return length;
  });
  return points.map(([x, y], i) => [
    start + (duration * distances[i]) / length,
    x,
    y,
  ]);
}

function redPencilMotion() {
  const poses = [
    [0, 329, 145, 0],
    [3.2, 329, 145, 0],
    [3.33, 218, 178, 1],
    ...trace(redo),
    [4.04, 213, 203],
    [4.19, 226, 218],
    [4.32, 238, 203],
    [4.47, 251, 220],
    [4.62, 265, 208],
    [4.78, 277, 218],
    [4.98, 283, 207],
    [5.19, 92, 63],
    ...trace(crossout),
    [6.55, 271, 213, 1],
    [redPencilEnd, 334, 127, 0],
  ];
  return `@keyframes np-h-red-pencil{${poses
    .map(
      ([t, x, y, alpha]) =>
        `${((100 * t) / redPencilEnd).toFixed(3)}%{transform:translate(${x}px,${y}px)${alpha === undefined ? "" : `;opacity:${alpha}`}}`,
    )
    .join("")}}`;
}

function captainEdits(spare) {
  const strike = (path, start) =>
    `<path class="np-anim np-h-strike" style="--np-delay:${start}s" d="${path}" pathLength="1"/>`;
  return `${use("paper")}${use("stain", 'opacity=".5"')}
    ${label("Line 1", 24, 42)}${line(["Dunlop", "Hollander"], 75)}${animated("np-h-prior", note("Jonesy", 214, 75))}
    ${label("Line 2", 24, 139)}${line(["Moreau", "Germaine"], 167)}${animated("np-h-prior np-h-later", note("Shoresy", 214, 167))}
    ${label("Spare", 26, 246)}${animated("np-h-prior np-h-call", note(spare, 111, 247))}
    <g class="np-grease">${strike("m212 68 76-3", 0.5)}${strike("m212 160 78-3", 1.94)}</g>
    ${correction("Shoresy", 213, 102, 0.9, 0.15)}
    ${animated("np-h-prior np-h-revised", correction("Jonesy", 213, 194, 2.35, 0.15))}
    ${scratch(redo, "np-h-strike np-h-redo")}
    <g class="np-h-red-writing" transform="rotate(-3 213 219)">${correction(spare, 213, 219, 4.04, 0.14, true)}</g>
    ${scratch(crossout, "np-h-crossout")}
    ${animated("np-h-pencil", use("pencil"))}
    ${animated("np-h-red-pencil", use("pencil"))}`;
}

const lineOne = 109;
const lineTwo = 209;

function draftPlayer(name, x, y, move = "") {
  const locked = name === "Hollander";
  const callup = name === "Conway";
  const token = `<circle class="np-h-disc${callup ? " np-h-spare-disc" : ""}" cx="19" r="17.5"/>
    <text class="np-h-number" x="19" y="1">${skaters[name]}</text><text class="np-h-name" x="43" y="1">${name}</text>
    ${locked ? '<g transform="translate(25 7)"><circle cx="7" cy="7" r="8" fill="var(--clock-light)"/><use href="#i-lock" x="1.5" y="1.5" width="11" height="11" color="var(--rafters)"/></g>' : ""}`;
  // Only the call-up begins in the spare row. The captain's call-up finishes before the wing exchanges.
  let player = callup ? animated("np-h-call-up", token) : token;
  if (move) player = animated(move, player);
  return `<g data-hone-player="${name}" transform="translate(${x} ${y})">${player}</g>`;
}

function honeDraft(spare) {
  const title = `<g fill="var(--ice)" transform="translate(27 20) scale(1.7)"><path d="M6 2h9l-3 3H3zM4.5 6h9l-3 3h-9z"/><path d="M3 10h9l-3 3H0z" fill="var(--clock)"/></g>${label("Hone draft", 62, 43, "np-h-heading")}`;
  const labels = `<path d="M24 65h432M24 159h432M24 250h432" stroke="var(--glass)"/>${label("Line 1", 21, lineOne + 6, "np-h-label")}${label("Line 2", 21, lineTwo + 6, "np-h-label")}${label("Spare", 21, 290, "np-h-label")}`;
  return animated(
    "np-h-board",
    `${title}${labels}
    ${draftPlayer("Moreau", 94, lineOne, "np-h-left-up")}${draftPlayer("Hollander", 223, lineOne)}${draftPlayer(spare, 352, lineOne, "np-h-right-up")}
    ${draftPlayer("Dunlop", 94, lineTwo, "np-h-left-down")}${draftPlayer("Germaine", 223, lineTwo)}${draftPlayer("Shoresy", 352, lineTwo, "np-h-right-down")}
    ${draftPlayer("Jonesy", 94, 284, "np-h-to-spare")}`,
  );
}

function handoff(spare) {
  const paper = animated(
    "np-h-paper",
    animated(
      "np-toss",
      animated("np-crush", captainEdits(spare) + animated("np-facets", faces)),
    ),
  );
  return svg(
    `The captain pencils in two wing changes, scrubs out the new Jonesy entry and scrawls ${spare} in red. One long red scribble crosses out the whole napkin before it crumples. ${spare} and Jonesy exchange places between Spare and Line 2, then Hone swaps both pairs of wings. Line 1 settles on Moreau, Hollander and ${spare}. Line 2 is Dunlop, Germaine and Shoresy. Hollander stays locked at center.`,
    `${honeDraft(spare)}<g transform="translate(79 28) rotate(-4 155 136)">${paper}</g>`,
    true,
  );
}

function fold() {
  const topHalf = `<g clip-path="url(#np-top-half)">${use("paper")}</g>${label("Last game’s linemates", 25, 46)}${note("Hollander", 35, 91, -2)}${note("Shoresy", 191, 91, 2)}<path d="M124 79q23 4 48-1" class="np-grease"/>`;
  const lower = `<g clip-path="url(#np-bottom-half)">${use("paper")}</g>${label("Next draft · Line 1", 26, 178)}${line(top, 222)}`;
  return svg(
    "A half-folded napkin shows Hollander and Shoresy from last game. Its lower panel opens to reveal Dunlop, Hollander and Shoresy together in the next draft.",
    `<g transform="translate(83 22) rotate(-4 155 136)">${animated("np-fold-center", `${topHalf + animated("np-leaf", lower + animated("np-fold-shade", '<path d="M2 137h307v129H3z" fill="var(--steel)"/>'))}<path d="M3 137q99-2 155 0t150-1" stroke="var(--steel)" stroke-width="1.5" fill="none"/>`)}</g>`,
  );
}

function stackSheet(heading, who, fresh) {
  return `${use("paper")}${fresh ? "" : use("stain")}${label(heading, 26, 50)}${label("Line 1", 28, 102, "np-small-print")}${line(who, 143)}
    ${fresh ? paperRow("Line 2", bottom, 192) : `<path class="np-anim np-circle ${heading === "Last game" ? "np-circle-last" : "np-circle-first"}" d="M130 117c38-15 116-18 151-3 37 17 8 44-47 45-57 4-132-1-127-23 1-6 9-13 18-16" pathLength="1"/>`}`;
}
function stack() {
  return svg(
    "Two past lineup napkins land on the counter. Hollander and Shoresy appear on both. A fresh two-line draft lands on the stack with Dunlop beside them.",
    `<g transform="translate(84 28)"><g class="np-anim np-stack-first">${stackSheet("Two games ago", ["Moreau", "Hollander", "Shoresy"], false)}</g><g class="np-anim np-stack-last">${stackSheet("Last game", top, false)}</g><g class="np-anim np-stack-draft">${stackSheet("Next draft", top, true)}</g></g>`,
  );
}

const versions = [
  ["hone", "Hone", "Pencil to Hone", () => "<!-- featured napkin -->"],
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
    <div class="np-stage">${panels}</div>
    <div class="np-controls"><span class="np-title">${names}</span><button type="button" class="np-replay" hidden>Replay</button></div>
  </div>`;
}

export function featuredNapkin(spare = "Conway") {
  return {
    definitions: paperDefs(),
    drawing: handoff(spare),
    styles: css(
      source("paper.css") + source("handoff.css") + redPencilMotion(),
    ),
  };
}

export function prepareNapkins(template) {
  const { definitions, drawing, styles } = featuredNapkin();
  const slot = /<!-- hone:napkin -->([\s\S]*?)<!-- \/hone:napkin -->/;
  const original = template.match(slot)?.[1];
  if (!original) throw new Error("Missing original Hone napkin in page.html");
  const html = template
    .replace(
      slot,
      () => `${definitions}<!-- hone:napkin -->${drawing}<!-- /hone:napkin -->`,
    )
    .replace("</style>", () => `${styles}</style>`);
  return {
    html,
    parts: {
      art: reviewArt(original),
      styles: css(source("studies.css")),
      playback,
    },
  };
}
