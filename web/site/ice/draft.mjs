import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const mark = read("../../../public/app-icons/gameday/hone-mono.svg");
const blades = [...mark.matchAll(/ d="([^"]+)"/g)]
  .map(([, d]) => `<path d="${d}"/>`)
  .join("");
const jerseys = { Sam: 7, Kim: 19, Tay: 44, Bo: 12, Rae: 9, Moe: 88, Lu: 27 };

// Hand-lettered as single strokes so the physical pencil can follow each one.
const strokes = {
  1: [13, "0 6 9 1 5 25"],
  2: [20, "0 7 3 3 7 1 13 1 16 4 14 9 0 25 16 23"],
  4: [20, "11 0 0 16 18 15 13 15 15 3 10 26"],
  7: [19, "1 2 17 1 3 25"],
  8: [
    20,
    "9 12 4 8 4 4 8 1 14 1 17 4 16 8 9 12 2 16 0 21 3 25 11 24 15 21 15 17 9 12",
  ],
  9: [20, "16 7 14 2 9 1 3 5 1 10 4 14 8 14 16 7 12 19 5 25"],
  S: [21, "18 4 14 1 8 1 3 5 3 9 14 15 15 20 11 24 5 25 0 22"],
  B: [21, "2 0 0 25 3 3 9 1 17 3 17 8 12 12 3 13 13 13 17 16 16 21 9 25 1 25"],
  K: [23, "4 0 0 25 2 14 19 0 6 11 17 25"],
  M: [27, "0 25 4 1 11 17 24 0 21 25"],
  R: [22, "0 25 4 2 13 1 19 4 17 10 12 13 4 14 16 25"],
  T: [21, "0 3 20 1 11 2 7 25"],
  L: [18, "5 1 0 25 15 23"],
  a: [18, "14 11 10 8 5 10 0 17 0 23 5 25 14 11 12 22 14 25"],
  m: [27, "1 10 0 25 5 13 11 9 13 11 10 25 16 14 21 10 24 11 23 25"],
  i: [10, "4 10 1 25"],
  o: [18, "9 9 3 12 0 20 3 25 10 24 14 19 14 13 11 10 8 9"],
  e: [18, "1 18 13 15 14 11 10 9 5 11 1 16 0 21 5 25 10 24 14 21"],
  u: [20, "3 9 0 22 4 25 10 21 16 9 13 24 17 23"],
  y: [18, "0 9 3 25 15 9 10 27 4 35 0 34"],
};

function lettering(name, x, y) {
  const paths = [];
  for (const c of `${jerseys[name]} ${name}`) {
    if (c === " ") {
      x += 7;
      continue;
    }
    const [width, points] = strokes[c];
    const coords = points.split(" ").map(Number);
    const line = [];
    for (let i = 0; i < coords.length; i += 2)
      line.push([x + coords[i], y + coords[i + 1]]);
    if (c === "i")
      paths.push([
        [x + 5, y],
        [x + 5, y + 1],
      ]);
    paths.push(line);
    x += width + 3;
  }
  return paths;
}

function note(name, x, y, change) {
  const state = change
    ? `class="draft-former" style="--edit:${change}ms" `
    : "";
  return `<path ${state}d="${lettering(name, x, y)
    .map((line) => `M${line.join(" ")}`)
    .join("")}"/>`;
}

// The pen and the drawn line share a path and speed, including lifts
// between strokes. Generate the distance stops only once, at build time.
function pencil(tone, marks, entry, exit) {
  let distance = 0;
  const route = [entry];
  const stops = [];
  const first = marks[0].at - 150;
  const last = marks.at(-1).at + marks.at(-1).span + 130;
  function travel(points, at) {
    for (const point of points) {
      const [x, y] = route.at(-1);
      distance += Math.hypot(point[0] - x, point[1] - y);
      route.push(point);
    }
    stops.push(
      `${(((at - first) * 100) / (last - first)).toFixed(3)}%{offset-distance:${distance.toFixed(2)}px}`,
    );
  }
  const ink = marks
    .map(({ at, span, lines, cls, word }) => {
      // The pencil lifts for a short beat between letters, never drawing a connector.
      const lift = 20;
      const duration = (span - (lines.length - 1) * lift) / lines.length;
      const paths = lines
        .map(([tip, ...rest], i) => {
          const start = at + i * (duration + lift);
          travel([tip], start);
          travel(rest, start + duration);
          return `<path class="${word ? "np-letter" : cls}" style="--at:${start}ms;--span:${duration}ms" d="M${[tip, ...rest].join(" ")}" pathLength="1"/>`;
        })
        .join("");
      return word ? `<g class="${cls}">${paths}</g>` : paths;
    })
    .join("");
  travel([exit], last);
  const travelName = `draft-${tone}`;
  return {
    ink: `<g class="draft-${tone}">${ink}</g>`,
    tip: `<g class="draft-pencil draft-${tone}" style="--travel:${travelName};--at:${first}ms;--span:${last - first}ms;offset-path:path('M${route.join(" ")}')"><use href="#draft-pencil"/></g>`,
    css: `@keyframes ${travelName}{from{offset-distance:0}${stops.join("")}}`,
  };
}

const definitions = `<svg class="sprite" aria-hidden="true"><defs>
  <g id="draft-pencil" transform="rotate(-48)" stroke-linejoin="round" stroke="#101315" stroke-width="3">
    <path fill="#ead8b2" d="M0 0 30-12H169Q176-12 176-5V5Q176 12 169 12H30Z"/>
    <path fill="currentColor" stroke="none" d="M0 0 12-5V5ZM28-10H148V10H28L34 0Z"/>
    <path fill="var(--lacquer)" stroke="none" d="M28-10H148V-3H33Z"/>
    <path fill="#a2b1b8" d="M147-12H162V12H147Z"/>
    <path stroke="#f3f7f8" d="M149-7H160"/>
  </g>
</defs></svg>`;

function paper(green, red, spare) {
  return `<g class="np-h-paper">
    <g class="draft-page">
      <g class="draft-leaf">
        <path fill="#bfcccd" d="M54 197H586V374L546 414H54Z"/>
        <path fill="#e5e9e3" d="M54 197H586V369L546 406H54Z"/>
        <path class="draft-hem" d="M68 192V392H540L572 360V192"/>
        <path fill="#b8c5c7" d="M541 406V362H586Z"/>
        <path fill="#fffdf4" d="M541 404V362H579Z"/>
        <path fill="#cfdbda" d="M301 197H306V406H301Z"/>
        <text x="83" y="236">Line 2</text>
        <text x="83" y="373">Spare</text>
        <g class="draft-notes">${note("Bo", 85, 251)}${note("Rae", 248, 249)}${note("Moe", 416, 249, 1780)}${note(spare, 209, 347, 3170)}</g>
      </g>
      <path fill="#b7c4c7" d="M54 32H586V203H54Z"/>
      <path fill="#faf8ed" d="M54 24H586V194H54Z"/>
      <path class="draft-hem" d="M68 192V38H572V192"/>
      <path fill="#dce2d9" d="M301 24H306V194H301Z"/>
      <text x="83" y="78">Line 1</text>
      <g class="draft-notes">${note("Sam", 85, 97)}${note("Kim", 247, 95)}${note("Tay", 416, 93, 810)}</g>
      ${green.ink}${red.ink}
      <g class="draft-turn">
        <path d="M54 197H586V24H54Z" fill="#faf8ed"/>
        <path d="M54 197H586V374L546 414H54Z" fill="#bfcccd"/>
      </g>
    </g>
    ${green.tip}${red.tip}
  </g>`;
}

function player(name, x, y, move = "") {
  const token = `<circle r="29" class="np-h-disc"/>
 <text class="draft-jersey" y="12" text-anchor="middle">${jerseys[name]}</text>
 <text class="draft-name" x="42" y="12">${name}</text>
 ${name === "Kim" ? '<circle cx="24" cy="30" r="17" fill="var(--clock)"/><use href="#i-lock" x="12" y="18" width="24" height="24" color="#101315"/>' : ""}`;
  const call =
    move === "right-up" ? `<g class="draft-call">${token}</g>` : token;
  return `<g data-hone-player="${name}" transform="translate(${x} ${y})">${move ? `<g class="draft-${move}">${call}</g>` : call}</g>`;
}

function lineup(spare) {
  return `<g class="np-h-board">
   <text class="np-h-heading" x="97" y="59" font-size="47">Hone draft</text>
   <path stroke="#414a50" stroke-width="2" d="M24 86H616M24 206H616M24 326H616"/>
   <g fill="var(--frost)" font-size="32"><text x="22" y="157">Line 1</text><text x="22" y="277">Line 2</text><text x="22" y="393">Spare</text></g>
   ${player("Bo", 158, 146, "left-up")}${player("Kim", 323, 146)}${player(spare, 488, 146, "right-up")}
   ${player("Sam", 158, 266, "left-down")}${player("Rae", 323, 266)}${player("Moe", 488, 266, "right-down")}
   ${player("Tay", 158, 382, "to-spare")}
 </g>
 <g class="draft-blades"><g transform="translate(20 10) scale(4)">${blades}</g></g>`;
}

export function featuredNapkin(spare = "Lu") {
  const green = pencil(
    "green",
    [
      {
        at: 750,
        span: 180,
        cls: "np-h-strike",
        lines: [
          [
            [405, 112],
            [549, 100],
          ],
        ],
      },
      {
        at: 1020,
        span: 500,
        cls: "draft-green-writing",
        lines: lettering("Moe", 413, 141),
        word: true,
      },
      {
        at: 1720,
        span: 180,
        cls: "np-h-strike",
        lines: [
          [
            [405, 268],
            [554, 256],
          ],
        ],
      },
      {
        at: 1990,
        span: 500,
        cls: "draft-rewrite",
        lines: lettering("Tay", 413, 284),
        word: true,
      },
    ],
    [605, -36],
    [695, 134],
  );
  const red = pencil(
    "red",
    [
      {
        at: 2770,
        span: 270,
        cls: "np-h-strike np-h-redo",
        lines: [
          [
            [409, 293],
            [543, 284],
            [419, 311],
            [550, 297],
          ],
        ],
      },
      {
        at: 3110,
        span: 440,
        cls: "np-h-red-writing",
        lines: lettering(spare, 417, 330),
        word: true,
      },
      {
        at: 3860,
        span: 570,
        cls: "np-h-crossout",
        lines: [
          [
            [88, 123],
            [545, 69],
            [109, 246],
            [523, 190],
            [85, 373],
            [478, 338],
          ],
        ],
      },
    ],
    [680, 153],
    [695, 178],
  );
  const caption = `The captain crosses out two wings on a napkin and pencils in ${spare} for Tay. ${spare} takes Tay’s spot on Line 2. Hone swaps both pairs of wings, keeping Kim locked at center. Line 1 is Bo, Kim and ${spare}. Line 2 is Sam, Rae and Moe. Tay is the spare.`;
  const drawing =
    `<figure class="np-figure fig np-hone" data-once role="img" aria-label="${caption}"><svg viewBox="0 0 640 438" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
  ${lineup(spare)}
  <g transform="rotate(-2 320 219)">${paper(green, red, spare)}</g>
 </svg></figure>`.replaceAll(/>\s+</g, "><");
  return {
    drawing,
    definitions,
    styles: read("draft.css") + green.css + red.css,
  };
}
