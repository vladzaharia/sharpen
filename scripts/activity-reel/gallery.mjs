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
    "M-124 422L-127 324L-166 307L-140 194Q-135 160 -103 151L-55 138L-42 117H42L55 138L103 151Q135 160 140 194L166 307L127 324L124 422Z",
    steel,
    8,
  ) +
  path(
    "M-121 194L-92 163L-42 151L-5 189L53 153L100 166L126 199L89 178L50 173L32 187L-70 184Z",
    iceLine,
  ) +
  path(
    "M-147 217L-91 234L-105 312L-163 294ZM147 217L91 234L105 312L163 294Z",
    lime,
  ) +
  path(
    "M-145 233L-88 252L-90 271L-155 252ZM145 233L88 252L90 271L155 252Z",
    ink,
  ) +
  path(
    "M-124 391L-95 191L-73 223L-95 337L-82 402ZM124 391L95 191L73 223L95 337L82 402Z",
    raised,
  ) +
  path("M-114 354Q0 364 114 354L115 391Q0 401 -115 391Z", lime) +
  line("M-118 390Q0 400 118 390", ink, 6) +
  path("M-50 109L-59 140Q0 199 59 140L50 109Z", ink) +
  line("M-53 144Q0 187 53 144", lime, 7) +
  rounded(
    "M-56 40Q-52 6 -15 2H15Q52 6 56 40L61 84L56 113L34 131H-34L-56 113L-61 84Z",
    raised,
    8,
  ) +
  path("M-51 51Q-50 14 -14 8H16Q48 12 51 51L33 36L19 31H-19L-33 36Z", steel) +
  path("M-47 111L-55 93H55L47 111L28 126H-28Z", ink) +
  line("M-52 51L-19 44M52 51L19 44M-53 75L-30 71M53 75L30 71", ink, 9) +
  line("M-44 22Q0 -4 44 22M-58 84H58", iceLine, 4) +
  line("M-43 98L-29 114H29L43 98", iceLine, 4) +
  line("M-22 95H22", lime, 5) +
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
