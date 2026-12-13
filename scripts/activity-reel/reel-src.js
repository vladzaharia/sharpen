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
  lineStrong,
  lockup,
  oval,
  path,
  raised,
  rect,
  silver,
  snow,
  source,
  steel,
  text,
  token,
} from "./arena.mjs";
import {
  contact,
  ice,
  keeperParts,
  net,
  puck,
  rig,
  stands,
} from "./goalie.mjs";

export const fps = 30;
export const frames = 297;
const answer = 57;
const captain = 93;
const place = 126;
const publish = 153;
const match = 178;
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
const brand = lockup(47, 99, 66);
const cage = net();
const success = token("completed");
const rose = APP_DEFAULT_ACCENTS.gameday;
const pennant = source("public/app-icons/gameday/snow.svg")
  .toString()
  .match(/<path[^>]+>/g)
  .join("");
const rally = at(47, 66, 4.3, pennant) + text(119, 125, APP_NAMES.gameday, 71);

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

function question(i) {
  const push = smooth(i, 0, 90);
  const goal = at(247 - 81 * push, 149 - 47 * push, 0.69 + 0.1 * push, cage);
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
  return goal + panel + (i < answer ? ask : inReply) + tap(i, answer, 194, 380);
}

// A coaching diagram of the defensive zone. Two defenders flank the only open
// spot. The shirt drops onto the goal line only after a Place in goal action.
const zone =
  rect(0, 0, 1024, 576, ink) +
  path(
    "M549 577V221Q549 52 729 52H834Q1014 52 1014 221V577",
    raised,
    iceLine,
    5,
  ) +
  line("M560 147H1004 M550 534H1013", iceLine, 5) +
  path("M712 147V169A69 69 0 0 0 850 169V147Z", steel, iceLine, 5) +
  path("M735 146V120Q735 111 744 111H820Q829 111 829 120V146", ink, silver, 5) +
  [667, 895]
    .map((x) => dot(x, 378, 79, "none", iceLine, 4) + dot(x, 378, 8, iceLine))
    .join("");
const sweater = (x, y, k, n, main) =>
  at(
    x,
    y,
    k,
    path(
      "M-29-50L-59-37 -77 6 -52 18 -41 2 -41 55H41V2L52 18 77 6 59-37 29-50 16-52Q0-32-16-52Z",
      main ? ink : steel,
      main ? snow : silver,
      5,
    ) +
      line("M-68-9L-45 1 M68-9L45 1 M-39 42H39", main ? lime : silver, 8) +
      text(0, 22, n, 62, main ? snow : frost, "Archivo", 900, "middle"),
  );
const board =
  zone + sweater(667, 387, 0.95, "4") + sweater(895, 387, 0.95, "2");
const forward = line("M367 370H402M387 354L403 370L387 386", ink, 5);
function tactics(i) {
  const placed = i >= place;
  const updated = i >= publish;
  const button =
    rect(51, 323, 386, 94, rose, 21) +
    (placed
      ? label(244, 386, "Update lineup", 46, ink, "middle")
      : label(74, 386, "Place in goal", 45, ink) + forward);
  const state = updated
    ? text(51, 204, "Remy", 67) + text(51, 286, "Lineup updated", 61, success)
    : text(51, 204, placed ? "Remy" : "Remy accepted", 67) +
      label(53, 282, placed ? "Not published" : "Not placed", 46, silver) +
      button;
  const t = smooth(i, place, place + 10);
  const jersey = sweater(
    465 + 316 * t,
    268 - 73 * t - 66 * Math.sin(Math.PI * t),
    0.8 + 0.4 * t,
    "30",
    true,
  );
  const slot = placed
    ? ""
    : `<circle cx="781" cy="194" r="55" fill="none" stroke="${silver}" stroke-dasharray="13 9" stroke-width="5"/>` +
      text(781, 214, "G", 57, silver, "Archivo", 820, "middle");
  return (
    board +
    rally +
    slot +
    state +
    jersey +
    tap(i, place, 247, 382, true) +
    tap(i, publish, 247, 382, true)
  );
}

// The ice plane stays fixed as the pads pivot down. Derive the lift at each
// knee from the toe's arc, and couple the blocker to the stick's grip.
const parts = keeperParts();
function lift(angle, x, y) {
  const a = (angle * Math.PI) / 180;
  return x * Math.sin(a) - y * (1 - Math.cos(a));
}
function keeper(i) {
  const ready = 1 - smooth(i, 195, impact - 1);
  const lean = 1 - smooth(i, 179, impact);
  const rebound = smooth(i, impact + 9, 272);
  const reach = 1 - smooth(i, 181, impact - 8);
  const left = 30 * ready + 5 * rebound;
  const right = 29 * ready + 10 * rebound;
  const leftLift = lift(left, 235, 75);
  const rightLift = lift(right, 246, 53);
  const rise = (leftLift + rightLift) * 0.54;
  const blade = 22 * ready + 4 * rebound;
  const move = 138 * lean - 23 * rebound;
  const body = at(
    0,
    -rise,
    1,
    turn(
      5 * lean - 7 * rebound,
      560,
      400,
      parts.sweater +
        parts.pants +
        turn(9 * reach - 10 * rebound, 554, 248, parts.head) +
        turn(-17 * reach + 14 * rebound, 736, 314, parts.catcher),
    ),
  );
  const pads =
    at(0, -leftLift, 1, turn(-left, 516, 411, parts.leftPad)) +
    at(0, -rightLift, 1, turn(right, 613, 417, parts.rightPad));
  const grip = at(
    24 * reach - 19 * rebound,
    -lift(blade, 235, 136),
    1,
    turn(blade, 422, 339, parts.stick) +
      turn(blade * 0.65, 422, 339, parts.blocker),
  );
  return at(move, 0, 1, contact() + body + pads + grip);
}

// The inbound puck reaches the outside of the near pad at (230,466). Film
// more tightly spaced instants just after contact so the rebound is readable.
function shot(i) {
  if (i < 193) return "";
  const d = i - impact;

  const time = d < 0 ? 0 : 3 * (1 - Math.exp(-d / 3)) + 0.004 * d * d;
  const x = 230 + (d < 0 ? 14 * d : -6.8 * time);
  const y = 466 + (d < 0 ? -3 * d : 9.1 * time);
  const size = 1.1 + (d < 0 ? -0.024 * d : 0.042 * time);
  const spray = [
    [81, 84],
    [49, 53],
    [36, 103],
    [113, 23],
    [71, 12],
    [34, 4],
    [85, -12],
    [49, 74],
    [109, 44],
  ]
    .map(([vx, vy], n) => {
      const age = time / (4.3 + n * 0.23);
      if (age <= 0 || age >= 1) return "";
      return at(
        258 - vx * age,
        464 - vy * age + 68 * age * age,
        Math.sin(Math.PI * age),
        turn(
          -17 + n * 13,
          0,
          0,
          path("M-10-3L9 0 4 4Z", n % 3 ? lineStrong : silver),
        ),
      );
    })
    .join("");
  return (
    spray +
    oval(x, y + 16 * size, 25 * size, 4 * size, silver) +
    puck(x, y, size)
  );
}

function save(i) {
  return at(54, 57, 0.865, cage + keeper(i) + shot(i));
}

// The camera passes behind a glass stanchion on the way back to the empty net.
export function draw(i) {
  if (i < captain) return arena + question(i) + brand;
  if (i < match) return tactics(i);
  if (i <= 268) return arena + save(i) + brand;
  if (i >= 292) return arena + question(0) + brand;
  const edge = -44 + 1112 * smooth(i, 268, 292);
  const x = Math.max(0, Math.min(edge, 1024));
  return (
    arena +
    `<defs><clipPath id="opening">${rect(0, 0, x, 576, snow)}</clipPath><clipPath id="closing">${rect(x, 0, 1024 - x, 576, snow)}</clipPath></defs>` +
    `<g clip-path="url(#closing)">${save(i)}</g>` +
    `<g clip-path="url(#opening)">${question(0).replaceAll("mesh", "nextMesh")}</g>` +
    brand +
    rect(edge - 33, 0, 66, 576, steel) +
    rect(edge + 11, 0, 5, 576, iceLine)
  );
}
