// The goalie ask and follow-up are two different perspectives. Remy replies
// privately in Discord. In Rally, the captain places 30, then updates the lineup.
import { APP_DEFAULT_ACCENTS, APP_NAMES } from "../../src/core/app-names.ts";
import {
  at,
  dot,
  frost,
  group,
  iceLine,
  ink,
  lime,
  line,
  lockup,
  path,
  rect,
  silver,
  snow,
  source,
  steel,
  text,
  token,
} from "./arena.mjs";
import { release } from "./blade.mjs";
import { charcoal, shade } from "./equipment.mjs";
import { ice, net, puck, rig, savePose, stands } from "./goalie.mjs";
import { visor } from "./visor.mjs";

export const fps = 30;
export const frames = 297;
const answer = 57;
const captain = 93;
const place = 123;
const publish = 148;
const eyes = 171;
const stick = 185;
const contact = 208;
const impact = 219;

const progress = (frame, from, to) =>
  Math.max(0, Math.min(1, (frame - from) / (to - from)));
function smooth(frame, from, to) {
  const p = progress(frame, from, to);
  return p * p * (3 - 2 * p);
}
const turn = (angle, x, y, drawing) =>
  group(`rotate(${angle} ${x} ${y})`, drawing);
const label = (x, y, body, size, color = snow, anchor = "start") =>
  text(x, y, body, size, color, "Inter", 650, anchor);
const arena = stands() + rig() + ice();
// The wordmark and the invitation share the same twelve-frame slide.
// Keep its baseline just below the light banks as it moves into the card.
const brand = (slide) => lockup(355 - 308 * slide, 109 - 10 * slide, 66);
const cage = net();
const success = token("completed");
const rose = APP_DEFAULT_ACCENTS.gameday;
const pennant = source("public/app-icons/gameday/snow.svg")
  .toString()
  .match(/<path[^>]+>/g)
  .join("");

// Flat equivalents of Discord's answer_in / answer_out custom emoji.
const check = (x, y, k = 1) =>
  at(
    x,
    y,
    k,
    dot(0, 0, 24, success, snow, 5) +
      `<path d="M-11 0l7 7 15-16" stroke-linejoin="round" stroke-linecap="round" stroke-width="6" fill="none" stroke="${ink}"/>`,
  );
const danger = token("danger");
const decline = (x, y) =>
  dot(x, y, 24, steel, snow, 5) + rect(x - 12, y - 3.5, 24, 7, danger, 3.5);

// Back of a hockey glove. A sewn number gives the player a continuous identity
// across the cut to the tactical board. The captain has a C on the cuff.
function tap(i, beat, x, y, byCaptain = false) {
  if (i <= beat - 13 || i >= beat + 10) return "";
  const lift = smooth(i, beat - 13, beat - 2) - smooth(i, beat + 1, beat + 10);
  const dy = (1 - lift) * (610 - y);
  const touch = 1 - Math.min(1, Math.abs(i - beat) / 3);
  const trim = byCaptain ? rose : lime;
  const glove =
    path(
      "M-21 157L-63 100Q-72 81-55 76Q-44 73-28 87L-21 90V24Q-21 0-2 0Q19 0 19 24V57Q41 51 52 67Q71 62 81 79Q105 76 107 102L101 146L86 175L-6 179Z",
      steel,
      ink,
      7,
    ) +
    path("M-14 27Q-14 7-2 7Q12 7 12 27Z", snow) +
    line(
      "M-17 36H16M-17 63H17M18 55V105M51 66V106M80 78V107M-21 89L-3 117H99M-22 147H94",
      ink,
      7,
    ) +
    path("M-16 123H92L88 139H-11Z", trim) +
    path("M-21 161L100 155 111 214 -6 222Z", snow, ink, 7) +
    path("M-4 224L109 216 137 388H-5Z", steel, ink, 6) +
    text(43, 205, byCaptain ? "C" : "30", 51, ink, "Archivo", 900, "middle");
  return at(
    x + 0.55 * dy,
    y + dy + 5 * touch,
    0.82,
    turn(-21 + 6 * touch, 0, 0, glove),
  );
}

function emptyNet(i) {
  const push = smooth(i, 0, 90);
  const shade = 0.45 * (1 - smooth(i, 2, 19));
  const goal = at(247 - 81 * push, 149 - 47 * push, 0.69 + 0.1 * push, cage);
  return `${goal}<g opacity="${shade}">${rect(0, 0, 1024, 576, ink)}</g>`;
}

function invitation(i) {
  const slide = smooth(i, 6, 18);
  const panel = path("M0 0H574V430Q574 454 550 454H0Z", ink);
  const buttons =
    rect(50, 321, 246, 90, steel, 20) +
    check(103, 366) +
    label(149, 382, "I'm in", 45) +
    rect(315, 321, 222, 90, steel, 20) +
    decline(361, 366) +
    label(402, 382, "Can't", 45);
  const ask =
    text(50, 213, "Goalie for Ice Owls,", 62) +
    text(50, 281, "Thu 9:30 PM?", 62) +
    buttons;
  const inReply = at(
    0,
    4 * (1 - smooth(i, answer, answer + 6)),
    1,
    check(94, 206, 1.56) +
      text(161, 237, "You're in", 89) +
      text(50, 310, "Ice Owls", 62) +
      label(52, 370, "Thu 9:30 PM", 46, frost),
  );
  const card =
    slide === 0
      ? ""
      : at(574 * (slide - 1), 0, 1, panel + (i < answer ? ask : inReply));
  return arena + emptyNet(i) + card + brand(slide) + tap(i, answer, 194, 380);
}

// On the captain's tablet, the jersey magnets sit on a true overhead
// defensive zone. A held slot and an updated lineup are separate beats.
const red = "#f66e73";
const faceoff =
  dot(0, 0, 87, "none", red, 4) +
  dot(0, 0, 9, red) +
  line("M-107-12H-86M-107 12H-86M107-12H86M107 12H86", red, 4) +
  line("M-36-12H-17V-29M36-12H17V-29M-36 12H-17V29M36 12H17V29", red, 3);
const board =
  rect(0, 0, 1024, 576, ink) +
  path(
    "M471 588V167Q471 22 615 22H849Q995 22 995 167V588",
    "#1c2b36",
    "#8298a6",
    7,
  ) +
  line("M477 141H989", red, 5) +
  line("M477 516H989", "#62b6f4", 12) +
  path("M679 138V103Q679 90 692 90H774Q787 90 787 103V138", ink, red, 7) +
  path("M629 145V207Q733 317 837 207V145Z", "#305e7c", red, 4) +
  at(594, 382, 1, faceoff) +
  at(871, 382, 1, faceoff) +
  at(47, 51, 4.18, pennant) +
  text(119, 109, APP_NAMES.gameday, 70);
const jersey = (x, y, k, n, main = false) =>
  at(
    x,
    y,
    k,
    path(
      "M-30-55 -60-43 -83 9 -52 24 -42 6 -42 60H42V6L52 24 83 9 60-43 30-55 16-56Q0-35-16-56Z",
      main ? ink : charcoal,
      main ? snow : silver,
      5,
    ) +
      path(
        "M-56-40 -32-50Q0-34 32-50L56-40 61-28Q0-43-61-28Z",
        main ? lime : shade,
      ) +
      line("M-67-12 -50-4 M67-12 50-4 M-37 45H37", main ? lime : snow, 8) +
      text(0, 27, n, 62, snow, "Archivo", 920, "middle"),
  );
const pair = jersey(594, 282, 0.88, "4") + jersey(871, 282, 0.88, "2");
const openSlot =
  `<circle cx="733" cy="184" r="57" fill="${ink}" stroke="${silver}" stroke-dasharray="15 12" stroke-width="6"/>` +
  text(733, 209, "G", 72, silver, "Archivo", 900, "middle");
function lineup(i) {
  const placed = i >= place,
    updated = i >= publish;
  const t = smooth(i, place, place + 13);
  const status = updated
    ? text(48, 326, "Lineup updated", 54, success)
    : label(50, 324, placed ? "Not published" : "Accepted", 45, shade);
  const command = updated
    ? ""
    : rect(46, 365, 372, 93, rose, 17) +
      label(
        232,
        426,
        placed ? "Update lineup" : "Place in goal",
        44,
        ink,
        "middle",
      );
  const marker = jersey(
    344 + 389 * t,
    205 - 21 * t - 46 * Math.sin(Math.PI * t),
    0.88 + 0.12 * t,
    "30",
    true,
  );
  return (
    board +
    pair +
    (placed ? "" : openSlot) +
    text(46, 235, "Remy", 84) +
    status +
    command +
    marker +
    tap(i, place, 211, 403, true) +
    tap(i, publish, 211, 403, true)
  );
}

export function padSave(i) {
  const ready = smooth(i, 182, 196);
  const push = smooth(i, 194, 218);
  const follow = smooth(i, 221, 246) - smooth(i, 249, 269);
  const drop = smooth(i, 197, 218);
  const recovery = smooth(i, 247, 278);
  const lean = push * (1 - 0.38 * follow - 0.71 * recovery);
  const pose = savePose({
    x: 676 - 128 * push - 9 * smooth(i, 214, 226) - 45 * smooth(i, 259, 278),
    push: lean,
    drop,
    follow,
    recovery,
    load:
      ready * (1 - drop) +
      0.79 * (smooth(i, 216, 222) - smooth(i, 222, 234)) +
      0.74 * recovery,
  });
  const t = i - impact;
  const time = t < 0 ? t : 5 * (1 - Math.exp(-t / 5)) + 0.019 * t * t;
  const shot =
    i < 193
      ? ""
      : puck(
          305 + (t < 0 ? 14.5 * t : -8 * time),
          460 + (t < 0 ? -3.4 * t : 6.6 * time),
          0.88 + (t < 0 ? -0.019 * t : 0.032 * time),
        );
  return pose + shot;
}

const save = (i) => at(54, 57, 0.865, cage + padSave(i));

// The camera passes behind a glass stanchion on the way back to the empty net.
export function draw(i) {
  if (i < captain) return invitation(i);
  if (i < eyes) return lineup(i);
  if (i < stick) return visor(smooth(i, eyes, stick));
  if (i < contact) return release(i - stick, smooth);
  // Punch in on the blocker pad, then cut wide on the rebound. Both
  // cameras see the same net, stance, puck and crease on every frame.
  if (i < 229)
    return at(
      -318 - 82 * smooth(i, contact, impact),
      -696,
      2.28,
      arena + save(i),
    );
  if (i <= 268) return arena + save(i) + brand(1);
  if (i >= 292) return invitation(0);
  const edge = -44 + 1112 * smooth(i, 268, 292);
  const x = Math.max(0, Math.min(edge, 1024));
  return (
    arena +
    `<defs><clipPath id="opening">${rect(0, 0, x, 576, snow)}</clipPath><clipPath id="closing">${rect(x, 0, 1024 - x, 576, snow)}</clipPath></defs>` +
    `<g clip-path="url(#closing)">${save(i)}</g>` +
    `<g clip-path="url(#opening)">${emptyNet(0).replaceAll("mesh", "nextMesh")}</g>` +
    rect(edge - 33, 0, 66, 576, steel) +
    rect(edge + 11, 0, 5, 576, iceLine) +
    brand(1 - smooth(i, 276, 288))
  );
}
