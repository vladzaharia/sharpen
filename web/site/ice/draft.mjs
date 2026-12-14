import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const mark = read("../../../public/app-icons/gameday/hone-mono.svg");
const blades = [...mark.matchAll(/ d="([^"]+)"/g)]
  .map(([, d]) => `<path d="${d}"/>`)
  .join("");
const jerseys = { Sam: 7, Kim: 19, Tay: 44, Bo: 12, Rae: 9, Moe: 88, Lu: 27 };

// The captain takes the spare off the bench. Draw the strokes and move
// the felt tip along the very same path, lifting between the letters.
function correction() {
  const strokes = [
    ["np-h-strike np-h-redo", 1890, 180, "419 262 558 249"],
    [
      "np-letter",
      2240,
      180,
      "426 295 431 289 439 287 445 288 448 292 445 299 421 316 447 314",
    ],
    ["np-letter", 2450, 130, "456 287 480 286 460 316"],
    ["np-letter", 2620, 130, "505 285 497 316 519 314"],
    [
      "np-letter",
      2780,
      190,
      "532 294 529 308 530 314 536 314 545 307 552 293 548 311 551 314 556 311",
    ],
    ["np-h-crossout", 3270, 210, "189 368 349 357"],
  ];
  const route = [[695, 153]];
  const start = 1590;
  const end = 3870;
  let distance = 0;
  const stops = [];
  function move(points, at) {
    for (const pair of points.matchAll(/(\d+) (\d+)/g)) {
      const [x, y] = route.at(-1);
      const next = [Number(pair[1]), Number(pair[2])];
      distance += Math.hypot(next[0] - x, next[1] - y);
      route.push(next);
    }
    stops.push(
      `${(((at - start) * 100) / (end - start)).toFixed(2)}%{offset-distance:${distance.toFixed(1)}px}`,
    );
  }
  const ink = strokes
    .map(([name, at, ms, points]) => {
      const tip = points.indexOf(" ", points.indexOf(" ") + 1);
      move(points.slice(0, tip), at);
      move(points.slice(tip), at + ms);
      return `<path class="${name}" d="M${points}" style="--at:${at}ms;--span:${ms}ms" pathLength="1"/>`;
    })
    .join("");
  move("699 354", end);
  const pose = `offset-path:path('M${route.join(" ")}');--at:${start}ms;--span:${end - start}ms`;
  const keyframes = `@keyframes marker-hand{from{offset-distance:0}${stops.join("")}}`;
  return { ink, pose, keyframes };
}

function sheet(spare, pen) {
  const name = (key) => `${jerseys[key]} ${key}`;
  return `<g class="np-h-paper">
    <path fill="#141c22" d="M-100-16H740V500H-100Z"/>
    <path fill="#eef0e8" d="M25 19H616V354L562 409H25Z"/>
    <path fill="#fffcf0" d="M25 19H616V183H25Z"/>
    <path fill="none" stroke="#a3b0ae" stroke-width="3" stroke-dasharray="4 7" d="M39 31V394H560L602 352V31Z"/>
    <path fill="#dce0d6" d="M39 189 602 177V186L39 193ZM382 31H388V393H382Z"/>
    <path fill="#a9bab7" d="M549 344 616 354 562 409Z"/>
    <path fill="#fffdf7" d="M549 344 608 353 561 399Z"/>
    <g fill="#425461" font-size="34"><text x="61" y="103">Line 1</text><text x="61" y="222">Line 2</text><text x="61" y="378">Spare</text></g>
    <g fill="#18242b" font-size="39" text-anchor="middle">
      <g transform="translate(0 102) skewX(-8)"><text x="223">${name("Sam")}</text><text x="351">${name("Kim")}</text><text x="490">${name("Tay")}</text></g>
      <g transform="translate(0 221) skewX(-8)"><text x="223">${name("Bo")}</text><text x="351">${name("Rae")}</text><text x="490">${name("Moe")}</text></g>
      <g transform="translate(265 377) skewX(-8)"><text>${name(spare)}</text></g>
      <g transform="translate(490 145) rotate(-3) skewX(-8)"><text class="new-wing">${name("Moe")}</text></g>
      <g transform="translate(490 266) rotate(-3) skewX(-8)"><text class="new-wing">${name("Tay")}</text></g>
    </g>
    <g fill="none" stroke="#1d558a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">
      <path class="np-h-strike" d="M420 96 560 76" pathLength="1"/>
      <path class="np-h-strike" d="M420 217 560 196" pathLength="1" style="--at:1.04s"/>
      <g class="np-h-red-writing" stroke="#be2d36">${pen.ink}</g>
    </g>
    <g class="marker-hand" style="${pen.pose}" stroke="#11191d" stroke-width="5" stroke-linejoin="round">
      <g class="marker-grip">
        <path fill="#b65d3c" d="M90-15 124-52Q166-48 202-5L247 25 201 103 129 85Q88 80 65 39L57 11Z"/>
        <path fill="#e69560" d="M143-29 155-66 246-36 258 35 238 92 155 54Z"/>
        <path fill="#be2d36" d="M0 0 5-6H21V6H4Z"/>
        <path fill="#f0f4f4" d="M14-9 32-17H235L245-10V11L236 17H33L14 9Z"/>
        <path fill="#9baab1" stroke="none" d="M34 4H234V14H34L17 7V4Z"/>
        <path fill="#d03d40" d="M26-15H53V15H26ZM195-19H234Q246-19 246-11V11Q246 19 234 19H195Z"/>
        <path fill="#e99f67" d="M60-17 69-51 113-80 164-72 191-25 185 18 152 12 144-32 116-43 92-31 83-15Q68 1 60-17Z"/>
        <path fill="#e99f67" d="M155 57Q144 45 122 47L85 32Q61 23 66 6L72-3H105L146 6 185 30"/>
        <path fill="#ffcc98" stroke="none" d="M72 6 91 3 101 9 96 25 74 17ZM75-49 114-75 154-69 112-63Z"/>
        <path fill="#283843" d="M179 101 235-22 682 126 595 296Z"/>
        <path fill="#c9fa3d" d="M198 108 254-14 274-8 217 116Z"/>
      </g>
    </g>
  </g>`;
}

const ice = `<rect x="98" y="15" width="526" height="292" rx="79" fill="#1d2e3a" stroke="#92aab6" stroke-width="6"/>
  <g fill="none">
    <path d="M280 18V304M442 18V304" stroke="#4582bd" stroke-width="10"/>
    <path d="M361 18V304" stroke="#bd4551" stroke-width="6"/>
    <circle cx="361" cy="161" r="46" stroke="#4582bd" stroke-width="5"/>
    <path d="M101 139H119A22 22 0 0 1 119 183H101M621 139H603A22 22 0 0 0 603 183H621" fill="#385d79" stroke="#c4535a" stroke-width="4"/>
    <g stroke="#b84b55" stroke-width="4">
      ${[93, 229].map((y) => `<circle cx="198" cy="${y}" r="58"/><circle cx="519" cy="${y}" r="58"/>`).join("")}
    </g>
  </g>
  <g fill="#c0cdd5" font-size="30"><text x="12" y="104">Line 1</text><text x="12" y="240">Line 2</text><text x="336" y="377">Spare</text></g>
  <g class="board-brand" transform="translate(18 326) scale(5)">${blades}</g>
  <text class="np-h-heading" x="109" y="381" font-size="45">Hone draft</text>`;

const clip = `<g class="spring-clip" stroke="#0f171d" stroke-width="4">
  <path fill="#96aab4" d="M233-8H407V38L400 46H240L233 38Z"/>
  <path fill="#4b5c67" d="M226 12H414V36H226Z"/>
  <path stroke="#eef7fa" d="M232 17H408"/>
  <path fill="#657d8b" d="M274-12H366L382 29H258Z"/>
</g>`;

function magnet(name, x, y, action) {
  const selected = action === "call";
  const token = `<circle r="49" cy="4" fill="${selected ? "#85aa2e" : "#758c98"}" stroke="#0d151a" stroke-width="4"/>
    <circle r="48" fill="${selected ? "var(--clock)" : "#f3f7f8"}"/>
    <text class="s-jn" y="-1" font-size="45" fill="#101315">${jerseys[name]}</text>
    <text y="29" font-size="31" fill="#101315">${name}</text>
    ${name === "Kim" ? '<g class="kim-lock"><circle cx="46" cy="-28" r="21" fill="var(--clock)" stroke="#101315" stroke-width="4"/><use href="#i-lock" x="31" y="-43" width="30" height="30" color="#101315"/></g>' : ""}`;
  const part = selected
    ? `<g class="wing-up right"><g class="call-up">${token}</g></g>`
    : `<g class="${action}">${token}</g>`;
  return `<g data-hone-player="${name}" transform="translate(${x} ${y})">${part}</g>`;
}

export function featuredNapkin(spare = "Lu") {
  const caption = `The captain corrects the wings on last week’s napkin and puts ${spare} in Tay’s spot on Line 2. Hone swaps the wings while Kim stays locked at center. Line 1 is Bo, Kim and ${spare}. Line 2 is Sam, Rae and Moe. Tay is the spare.`;
  const pen = correction();
  const drawing =
    `<figure class="np-figure fig np-hone" data-once role="img" aria-label="${caption}"><svg viewBox="0 0 640 438" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <g class="np-h-board">${ice}<g text-anchor="middle">
      ${magnet("Bo", 198, 93, "wing-up")}${magnet("Kim", 361, 93, "center")}${magnet(spare, 519, 93, "call")}
      ${magnet("Sam", 198, 229, "wing-down")}${magnet("Rae", 361, 229, "center")}${magnet("Moe", 519, 229, "wing-down right")}
      ${magnet("Tay", 519, 365, "bench-spare")}
    </g></g>
    ${sheet(spare, pen)}${clip}
  </svg></figure>`.replaceAll(/>\s+</g, "><");
  return {
    drawing,
    definitions: "",
    styles: read("draft.css") + pen.keyframes,
  };
}
