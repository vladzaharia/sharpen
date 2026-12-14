// Synthetic Ice Owls examples from the public game, backup goalie and sharpening scenes.
import { cycles, PASSES_PER_BLADE } from "../../src/copy.ts";
import { APP_DEFAULT_ACCENTS, APP_NAMES } from "../../src/core/app-names.ts";
import { ringCycles } from "../../src/sharpening/work.ts";
import { answers, result } from "../../web/site/ice/game.ts";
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
  raised,
  rect,
  repeat,
  rounded,
  silver,
  snow,
  source,
  steel,
  surface,
  text,
  token,
} from "./arena.mjs";
import { charcoal, dark, shade } from "./equipment.mjs";
import { action, ice, rig, stands } from "./goalie.mjs";
import { boot } from "./stills.mjs";

const caption = (
  x,
  y,
  label,
  size,
  fill = frost,
  weight = 550,
  anchor = "start",
) => text(x, y, label, size, fill, "Inter", weight, anchor);
const rule = (y) => line(`M50 ${y}H515`, steel, 2);
const badge = (x, y, label, fill) =>
  rect(x, y, 66, 66, fill, 11) +
  text(x + 33, y + 50, label, 48, ink, "Archivo", 820, "middle");
function header(app, context) {
  const logo = source(`public/app-icons/${app}/snow.svg`)
    .toString()
    .match(/<path [^>]+\/>/g)
    .join("");
  return (
    at(48, 41, 3.2, logo) +
    text(110, 84, APP_NAMES[app], 48) +
    caption(515, 79, context, 27, silver, 600, "end") +
    rule(122)
  );
}
const beside = (example, body) => body + rect(0, 0, 562, 576, ink) + example;

// A teammate seen from behind the bench. Keep the same jersey numbers in the
// scoreboard view and the view over Lu’s shoulder.
const teammate = (n) =>
  rounded(
    "M-124 422L-116 335L-165 309L-141 190Q-136 159-105 151L-55 138L-42 117H42L55 138L105 151Q136 159 141 190L165 309L116 335L124 422Z",
    charcoal,
    8,
  ) +
  path(
    "M-137 194Q-131 163-101 155L-45 140H45L101 155Q131 163 137 194L80 185Q0 169-80 185Z",
    snow,
  ) +
  line("M-100 198Q0 177 100 198M-113 393Q0 407 113 393", snow, 6) +
  path(
    "M-142 224L-95 238-109 299-156 278ZM142 224L95 238 109 299 156 278Z",
    lime,
  ) +
  line("M-158 291-116 311M158 291 116 311", snow, 8) +
  path(
    "M-100 205-96 299-114 364-117 313ZM100 195 120 313 107 362 80 349 97 307Z",
    dark,
  ) +
  path("M-113 354Q0 367 113 354L115 380Q0 393-115 380Z", lime) +
  path("M-44 107-47 139Q0 172 47 139L44 107Z", ink) +
  rounded(
    "M-65 64Q-65 3-6 2H6Q65 3 65 64V102L41 115 35 132H-35L-41 115-65 102Z",
    charcoal,
    8,
  ) +
  path("M24 11Q60 19 60 64V99L34 111H-15L29 95 45 80V49Z", dark) +
  path("M-55 53Q-49 12-5 10L-27 26Z", shade) +
  line("M-13 18-19 37M13 18 19 37M-49 61-35 54M49 61 35 54", ink, 10) +
  line("M-60 100-42 107H42L60 100", ink, 6) +
  line("M-18 86H18", shade, 8) +
  (n ? text(0, 333, n, 177, snow, "Archivo", 900, "middle") : "");
const stick = (x, y, angle) =>
  group(
    `translate(${x} ${y}) rotate(${angle})`,
    rect(-7, 0, 14, 425, steel, 3, ink, 2) +
      rect(-6, 0, 12, 53, iceLine, 3) +
      rect(-8, 0, 16, 10, lime, 2) +
      line("M-5 22L5 18M-5 31L5 27M-5 40L5 36", ink, 3),
  );
const rail = () =>
  rect(0, 521, 1024, 55, surface) +
  rect(0, 514, 1024, 13, steel) +
  line("M0 515H1024", iceLine, 3);
export const discovery = () =>
  stands() +
  rig() +
  ice() +
  at(181, 192, 0.565, action()) +
  lockup(289, 137, 94) +
  stick(249, 216, 7) +
  stick(764, 191, -7) +
  at(114, 197, 1.02, teammate(19)) +
  at(897, 187, 1.045, teammate(27));

// This is the reply excerpt of the game card. A reply updates the skater count,
// separately from the goalie who has already answered. It never marks arrival.
export function reply() {
  const answer = "In";
  const joined = result(answer),
    prior = result("Maybe"),
    capacity = 15;
  const game =
    lockup(46, 67, 40) +
    caption(515, 78, "# ice-owls", 27, silver, 580, "end") +
    rule(122) +
    text(48, 198, "Ice Owls vs Northshore", 48) +
    caption(50, 246, "Thursday, Dec 17 · 9:30 PM", 29) +
    caption(50, 283, "Kirkland, Rink 2 · Locker room 3", 24, silver) +
    text(
      48,
      352,
      `Skaters ${joined.skating} of ${capacity} · ${joined.goalies} goalie`,
      41,
    ) +
    repeat(capacity, (i) =>
      rect(
        50 + i * 31.4,
        374,
        25.5,
        11,
        i < prior.skating ? snow : i < joined.skating ? lime : steel,
        3,
      ),
    ) +
    caption(50, 442, "Lu’s reply", 26, silver, 640) +
    answers
      .map(
        ({ label, value }, i) =>
          rect(
            50 + 158 * i,
            461,
            149,
            64,
            value === answer ? lime : steel,
            10,
          ) +
          caption(
            124 + 158 * i,
            503,
            label,
            29,
            value === answer ? ink : snow,
            700,
            "middle",
          ),
      )
      .join("");
  return beside(
    game,
    stands() +
      rig() +
      ice() +
      stick(649, 97, -8) +
      stick(961, 88, 6) +
      at(476, 145, 1.05, teammate()) +
      at(1102, 135, 1.06, teammate()) +
      at(790, 100, 1.19, teammate(27)) +
      rail(),
  );
}
export function lineup() {
  const times = [
    ["8:52 PM", "Goalie out · Dee"],
    ["8:54 PM", "Remy accepted"],
    ["8:57 PM", "Kim updated the lineup"],
  ];
  const team =
    header("gameday", "Ice Owls") +
    times
      .map(
        ([when, what], i) =>
          caption(50, 184 + 67 * i, when, 25, silver, 570) +
          text(183, 185 + 67 * i, what, 34),
      )
      .join("") +
    rule(364) +
    caption(50, 419, "Published lineup", 29, silver, 640) +
    badge(50, 453, 30, snow) +
    text(136, 505, "Remy", 56) +
    caption(515, 499, "Goalie", 32, snow, 650, "end");
  return beside(team, stands() + rig() + ice() + at(470, 145, 0.6, action()));
}
export function sharpening() {
  const finish = APP_DEFAULT_ACCENTS.sharpening;
  const passes = 4;
  const rows = [
    ["Actual hollow", '1/2"'],
    [PASSES_PER_BLADE, passes],
    ["Ring usage", cycles(ringCycles(passes))],
  ];
  const slip =
    header("sharpening", "Ice Owls") +
    badge(50, 170, 14, finish) +
    text(136, 223, "Jo", 62) +
    rect(294, 177, 221, 52, token("tone-success"), 26) +
    line("M315 204L322 211L337 194", token("completed"), 4) +
    caption(350, 213, "Sharpened", 27, token("completed"), 680) +
    rule(273) +
    rows
      .map(
        ([label, value], i) =>
          caption(50, 336 + 82 * i, label, 28, silver, 560) +
          text(515, 340 + 82 * i, value, 43, snow, "Archivo", 820, "end"),
      )
      .join("");
  const blades =
    rect(0, 0, 1024, 576, raised) +
    rect(0, 457, 1024, 119, ink) +
    rect(0, 378, 1024, 70, steel) +
    rect(0, 443, 1024, 18, iceLine) +
    rect(0, 461, 1024, 13, steel) +
    line("M590 523H1024M590 550H1024", raised, 5) +
    repeat(13, (i) =>
      repeat(6, (j) => dot(583 + i * 36, 29 + j * 36, 4, ink)),
    ) +
    at(676, 45, 0.992, boot()) +
    line("M682 432H947", ink, 8) +
    at(564, 83, 0.989, boot()) +
    group(
      "translate(718 232) rotate(10)",
      line("M35 7L34 -33", ink, 8) +
        rect(0, 0, 70, 80, snow, 7, ink, 4) +
        dot(35, 12, 5, ink) +
        text(35, 64, 14, 48, ink, "Archivo", 820, "middle"),
    );
  return beside(slip, blades);
}
