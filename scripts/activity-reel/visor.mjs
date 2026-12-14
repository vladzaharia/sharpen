import { at, dot, group, ink, lime, line, path, snow } from "./arena.mjs";
import { charcoal, dark, shade } from "./equipment.mjs";

// Close camera on Remy before the shot. The opening is wider to camera
// right, with the chin slightly left of centre, like the three-quarter rig.
const shell =
  path("M-50-80H1080V660H-50Z", snow) +
  path("M854-60H1070V633H764L828 403 976 269Z", shade) +
  path(
    "M-21 93 122-19H269L149 83 63 147 38 355-10 403ZM604-20H783L844 45 762 39Z",
    charcoal,
  ) +
  path(
    "M-30 78 104-19H189L102 65 23 156ZM196 78 312-34H521L403 51 332 72Z",
    lime,
  ) +
  path(
    "M433 63 475 10 574 21 535 60ZM601 61 610 25 707 48 726 74ZM25 211 97 151 89 261 40 302Z",
    ink,
  ) +
  path("M903 132 1024 66 1009 222 894 296Z", charcoal) +
  path("M927 191 1015 123 1000 183 917 238Z", lime) +
  path(
    "M85 217 185 101 674 87 782 104 889 168 855 375 713 617H149L67 365Z",
    ink,
  ) +
  line("M913 318 995 289M913 344 995 315M886 421 981 385", dark, 18) +
  dot(852, 80, 18, charcoal, ink, 8) +
  dot(852, 80, 9, snow) +
  dot(58, 379, 19, charcoal, ink, 8) +
  dot(58, 379, 9, snow);

const skin =
  path("M152 179 801 139 805 384 665 598H253L132 364Z", "#bc7650") +
  path(
    "M172 246 310 211 434 244 466 400 406 439 467 482 603 442 697 387 760 281 728 494 632 594H241L157 337Z",
    "#f4b584",
  ) +
  path(
    "M150 174 798 123 783 219 688 207 528 257 539 329 499 331 481 277 449 266 319 211 190 259Z",
    charcoal,
  ) +
  path("M451 334 483 310 480 405 510 445 466 469 404 442Z", "#bc7650") +
  line("M454 351 418 425 459 443M367 543 424 527 557 524 604 538", ink, 11);
const grille =
  "M132 208 192 124 661 104 782 119 868 179 836 368 704 607M132 208 93 364 192 607M137 181 16 161M868 179 1050 137M93 364 435 395 836 368 1039 313M151 490 419 529 761 498M213 122 223 375 282 602M403 117 433 395 407 607M575 110 531 386 567 607M749 115 788 370 679 609";
const wires =
  line(grille, ink, 34) +
  line(grille, "#a8bac5", 18) +
  group("translate(-2 -4)", line(grille, snow, 10));

function eye(side, focus) {
  const iris = at(
    3 - 16 * focus,
    2 + 6 * focus,
    1,
    dot(0, 0, 27, dark, ink, 7) + dot(-3, 1, 16, ink) + dot(-9, -9, 7, snow),
  );
  return group(
    `scale(${side} 1)`,
    path("M-81 22 -58-24 -5-30 80-6 55 24 -7 35Z", snow, ink, 8) +
      group(`scale(${side} 1)`, iris) +
      path("M-122-80-35-73 99-34 111-12 79-14-10-38-75-30Z", ink) +
      line("M-65-28-13-38 77-9", ink, 13) +
      line("M-47 51 19 45", "#bc7650", 9),
  );
}
export function visor(t) {
  const gaze = at(311, 280, 0.82, eye(1, t)) + at(652, 267, 1, eye(-1, t));
  return at(
    -10 - 56 * t,
    -19 + 11 * t,
    1.04 + 0.06 * t,
    group(`rotate(${-3 + 2 * t} 493 277)`, shell + skin + gaze + wires),
  );
}
