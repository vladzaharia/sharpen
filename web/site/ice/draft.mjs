import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const mark = read("../../../public/app-icons/gameday/hone-mono.svg");
const blades = [...mark.matchAll(/ d="([^"]+)"/g)]
  .map(([, d]) => `<path d="${d}"/>`)
  .join("");
const jerseys = { Sam: 7, Kim: 19, Tay: 44, Bo: 12, Rae: 9, Moe: 88, Lu: 27 };

// Every mark and every pen lift uses the same timeline. Points during a lift
// move the nib without laying down any ink.
function correction() {
  const blue = [
    [310, 0, "480 80"],
    [460, 190, "417 96 444 92 534 81 564 75", "np-h-strike"],
    [726, 0, "533 106"],
    [
      830,
      156,
      "434 132 426 128 427 121 434 117 442 118 444 123 441 129 432 134 423 140 423 146 430 148 438 146 442 140 440 135 434 132",
    ],
    [
      1020,
      151,
      "462 131 454 126 455 119 463 116 471 117 473 122 470 127 460 134 452 140 453 145 460 147 467 145 470 139 468 134 462 131",
    ],
    [1210, 130, "486 145 492 116 498 135 512 114 510 144"],
    [
      1380,
      95,
      "528 125 522 128 519 138 522 143 529 143 536 137 537 129 534 125 528 125",
    ],
    [
      1515,
      115,
      "545 135 554 135 561 132 563 127 559 124 551 125 545 131 544 138 548 143 555 143 564 138",
    ],
    [1755, 0, "493 174"],
    [1865, 167, "416 217 490 206 543 201 566 195", "np-h-strike"],
    [2120, 0, "506 225"],
    [2200, 117, "439 239 421 256 444 254 437 254 441 237 436 266"],
    [2353, 116, "468 237 450 255 474 254 466 254 470 236 465 265"],
    [2504, 60, "487 237 513 235"],
    [2603, 61, "501 236 495 264"],
    [
      2704,
      103,
      "534 246 526 245 519 250 516 260 519 264 525 262 533 248 532 260 536 263",
    ],
    [
      2845,
      132,
      "545 245 544 258 547 262 554 258 564 243 555 269 548 277 540 275",
    ],
    [3165, 0, "702 202"],
  ];
  const red = [
    [3230, 0, "695 301"],
    [
      3370,
      310,
      "417 252 563 242 542 250 421 270 461 254 560 236 534 252 445 267",
      "np-h-strike np-h-redo",
    ],
    [3755, 0, "344 304"],
    [3870, 122, "189 368 349 357", "np-h-spare-strike"],
    [
      4100,
      158,
      "426 295 431 289 439 287 445 288 448 292 445 299 421 316 447 314",
    ],
    [4292, 114, "456 287 480 286 460 316"],
    [4440, 113, "505 285 497 316 519 314"],
    [
      4590,
      150,
      "532 294 529 308 530 314 536 314 545 307 552 293 548 311 551 314 556 311",
    ],
    [4840, 0, "605 319"],
    [4925, 0, "605 319"],
    [4985, 0, "539 278"],
    [5120, 0, "107 109"],
    [
      5160,
      1040,
      "64 94 174 65 339 52 557 40 534 65 350 110 69 171 189 134 396 103 570 85 535 110 276 188 50 266 158 238 365 207 580 187 539 213 336 266 64 347 209 312 457 286 554 283 522 309 316 380 301 380 201 249 86 97 133 129 546 343",
      "np-h-crossout",
    ],
  ];
  const route = [[706, 180]];
  const start = 120;
  const end = 6370;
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
      `${(((at - start) * 100) / (end - start)).toFixed(3)}%{offset-distance:${distance.toFixed(1)}px}`,
    );
  }
  function ink([at, ms, points, name = "np-letter"]) {
    if (!ms) {
      move(points, at);
      return "";
    }
    const tip = points.indexOf(" ", points.indexOf(" ") + 1);
    move(points.slice(0, tip), at);
    move(points.slice(tip), at + ms);
    return `<path class="${name}" d="M${points}" style="--at:${at}ms;--span:${ms}ms" pathLength="1"/>`;
  }
  const writing = `<g class="np-h-blue-writing" stroke="#1d558a">${blue.map(ink).join("")}</g><g class="np-h-red-writing" stroke="#be2d36">${red.map(ink).join("")}</g>`;
  move("724 410", end);
  const pose = `offset-path:path('M${route.join(" ")}');--at:${start}ms;--span:${end - start}ms`;
  const keyframes = `@keyframes marker-hand{from{offset-distance:0}${stops.join("")}}`;
  return { writing, pose, keyframes };
}

function marker(pose) {
  return `<g class="marker-hand" style="${pose}" stroke="#11191d" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
    <g class="marker-grip">
      <path fill="#bb673f" d="M59 6 85-43Q112-80 171-56L247 2 217 102 149 91Q111 100 86 63L69 51Q59 43 59 6Z"/>
      <path fill="#e99f67" d="M120-32 146-67Q196-52 218-22L248-4 218 90 151 64Z"/>
      <path fill="none" stroke-width="4" d="M85 63Q91 67 110 61M112 85Q124 83 139 71"/>
      <path fill="currentColor" d="M0 0 8-6H24V6H6Z"/>
      <path fill="#f0f4f4" d="M18-8 33-16H227L238-9V9L228 16H33L18 8Z"/>
      <path fill="#9baab1" stroke="none" d="M34 4H231V14H34L20 7V4Z"/>
      <path fill="currentColor" d="M31-15H52V15H31ZM193-18H228Q239-18 239-10V10Q239 18 228 18H193Z"/>
      <path fill="#e99f67" d="M188-19 164-54Q154-70 135-68L109-65Q100-64 91-56L72-39Q62-30 60-16L59-9Q59-1 69 0 84 2 92-22L111-34 134-32 146-13Q155 3 176 0"/>
      <path fill="#e99f67" d="M187 55Q166 44 148 34L127 10Q117 1 105 1L76 2Q61 4 63 15 65 35 96 36L118 38 139 58"/>
      <path fill="#ffcc98" stroke="none" d="M69 10Q78 5 92 7L95 22Q80 26 71 21ZM68-22Q88-54 105-58L137-62 106-51 86-36Z"/>
      <path fill="none" stroke="#a25435" stroke-width="3" d="M126 17Q121 20 119 27M141-34 151-37"/>
      <path fill="#283843" d="M165 101 212-28 942 164 934 430Z"/>
      <path fill="#c9fa3d" d="M197 115 244-20 266-14 219 124Z"/>
    </g>
  </g>`;
}

function sheet(spare, pen) {
  const name = (key) => `${jerseys[key]} ${key}`;
  return `<g class="np-h-paper">
    <g class="np-toss"><g class="np-crush">
    <path fill="#eef0e8" d="M25 19H616V354L562 409H25Z"/>
    <path fill="#fffcf0" d="M25 19H616V183H25Z"/>
    <path fill="none" stroke="#a3b0ae" stroke-width="3" stroke-dasharray="4 7" d="M39 31V394H560L602 352V31Z"/>
    <path fill="#dce0d6" d="M39 189 602 177V186L39 193ZM409 31H414V393H409Z"/>
    <path fill="#a9bab7" d="M549 344 616 354 562 409Z"/>
    <path fill="#fffdf7" d="M549 344 608 353 561 399Z"/>
    <g fill="#425461" font-size="34"><text x="61" y="103">Line 1</text><text x="61" y="222">Line 2</text><text x="61" y="378">Spare</text></g>
    <g fill="#18242b" font-size="39" text-anchor="middle">
      <g transform="translate(0 102) skewX(-8)"><text x="223">${name("Sam")}</text><text x="351">${name("Kim")}</text><text class="np-h-prior" x="490">${name("Tay")}</text></g>
      <g transform="translate(0 221) skewX(-8)"><text x="223">${name("Bo")}</text><text x="351">${name("Rae")}</text><text class="np-h-prior" x="490" style="--at:1930ms">${name("Moe")}</text></g>
      <g transform="translate(265 377) skewX(-8)"><text>${name(spare)}</text></g>
    </g>
    <g fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${pen.writing}</g>
    <g class="np-facets">
      <path d="M30 27 260 55 215 133 69 230ZM216 134 384 19 300 204ZM304 209 479 153 420 310ZM92 302 158 384 195 243ZM283 393 333 271 433 355Z" fill="#6e7e82" fill-opacity=".55"/>
      <path d="M33 22 248 42 215 134ZM214 132 301 205 193 244ZM364 21 477 152 399 162ZM302 205 429 306 332 274ZM194 240 330 271 281 394ZM514 228 587 190 542 338Z" fill="#fffcf0" fill-opacity=".8"/>
      <path d="M52 252 215 134 301 205 479 153 420 310 333 271 194 243 216 132 374 19M39 31 215 134M480 153 532 63M420 308 448 386M333 271 302 205M194 243 131 353" fill="none" stroke="#7c898a" stroke-width="4"/>
      <g class="np-turn">
        <path d="M34 199 213 34 234 165Z" fill="#a7b4b4"/>
        <path d="M34 199 213 34 204 146Z" fill="#f6f7ee"/>
        <path d="M245 394 119 350 59 229 216 309Z" fill="#fcfcf3"/>
        <path d="M119 350 59 229 216 309Z" fill="#b2bfbf"/>
        <path d="M42 195 190 142 209 49M62 235 198 327 232 388" fill="none" stroke="#84949b" stroke-width="4" stroke-dasharray="8 7"/>
      </g>
      <g class="np-turn np-turn-right">
        <path fill="#a7b4b4" d="M401 28 577 111 401 171Z"/>
        <path fill="#fffef8" d="M401 28 577 111 440 151ZM400 287 557 254 524 378Z"/>
        <path fill="#91a4a9" d="M400 287 524 378 423 389Z"/>
        <path d="M411 44 446 140 552 114M548 265 428 293 511 360" fill="none" stroke="#84949b" stroke-width="4" stroke-dasharray="8 7"/>
      </g>
    </g>
    </g></g>
    ${marker(pen.pose)}
  </g>`;
}

const card = `<path fill="#2b343b" d="M0 0H640V58H0ZM0 338H640V438H0Z"/>
  <path fill="none" stroke="#3e484f" stroke-width="2" d="M20 198H620"/>
  <g font-size="31">
    <text x="20" y="40" class="np-h-heading">Forwards</text>
    <g text-anchor="middle" fill="#c0cdd5">
      <text x="210" y="40">LW</text><text x="369" y="40">C</text><text x="528" y="40">RW</text>
    </g>
  </g>
  <g fill="#c0cdd5" font-size="33">
    <text x="20" y="140">Line 1</text><text x="20" y="280">Line 2</text><text x="20" y="400">Spare</text>
  </g>
  <g class="np-h-suggest">
    <path d="M350 361V415" stroke="#485860" stroke-width="2"/>
    <g class="board-brand" transform="translate(379 360) scale(3.5)">${blades}</g>
    <text class="np-h-heading" x="446" y="400" font-size="35">Hone draft</text>
  </g>`;

const clip = `<g class="spring-clip" stroke="#0f171d" stroke-width="4">
  <path fill="#96aab4" d="M233-8H407V38L400 46H240L233 38Z"/>
  <path fill="#4b5c67" d="M226 12H414V36H226Z"/>
  <path stroke="#eef7fa" d="M232 17H408"/>
  <path fill="#657d8b" d="M274-12H366L382 29H258Z"/>
</g>`;

function sweater(name, x, y, move) {
  const color = move === "call-up" ? "var(--clock)" : "var(--ice)";
  const player = `<g class="np-h-sweater" transform="translate(-44 -53)">
      <use href="#line-shirt" color="${color}"/>
      <text x="44" y="54" font-size="38" font-weight="850" font-stretch="69%" fill="#0a1219">${jerseys[name]}</text>
    </g>
    <text class="np-h-name" y="53" font-size="33">${name}</text>
    ${name === "Kim" ? '<g class="kim-lock"><circle cx="45" cy="-32" r="21" fill="var(--clock)" stroke="#101315" stroke-width="4"/><use href="#i-lock" x="30" y="-47" width="30" height="30" color="#101315"/></g>' : ""}`;
  const contents = move ? `<g class="${move}">${player}</g>` : player;
  return `<g data-hone-player="${name}" transform="translate(${x} ${y})">${contents}</g>`;
}

export function featuredNapkin(spare = "Lu") {
  const caption = `The captain crosses out both right wings, writes ${spare} in for Tay, then scribbles over the napkin, scrunches it up and tosses it. With Kim locked at center, Hone swaps the left wings. Line 1 is Bo, Kim and Moe. Line 2 is Sam, Rae and ${spare}. Tay is the spare.`;
  const pen = correction();
  const drawing =
    `<figure class="np-figure fig np-hone" data-once role="img" aria-label="${caption}"><svg viewBox="0 0 640 438" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <g class="np-h-board">${card}<g text-anchor="middle">
      ${sweater("Bo", 210, 128, "wing-up")}${sweater("Kim", 369, 128)}${sweater("Moe", 528, 128)}
      ${sweater("Sam", 210, 268, "wing-down")}${sweater("Rae", 369, 268)}${sweater(spare, 528, 268, "call-up")}
      ${sweater("Tay", 210, 402, "bench-spare")}
    </g></g>
    ${sheet(spare, pen)}${clip}
  </svg></figure>`.replaceAll(/>\s+</g, "><");
  return {
    drawing,
    definitions: "",
    styles: read("draft.css") + pen.keyframes,
  };
}
