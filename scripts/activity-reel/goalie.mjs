import {
  at,
  frost,
  iceLine,
  ink,
  line,
  lineStrong,
  oval,
  path,
  raised,
  rect,
  repeat,
  steel,
} from "./arena.mjs";
import { keeper } from "./keeper.mjs";

export { mask } from "./equipment.mjs";
export const rig = (light = frost) =>
  repeat(6, (i) =>
    at(
      -44 + i * 200,
      24,
      1,
      line("M10 0V-30M105 0V-30", steel, 4) +
        rect(0, 0, 116, 26, raised, 3) +
        repeat(3, (j) => rect(5 + j * 37, 5, 32, 14, light, 1)),
    ),
  );
export const stands = (rows = 3) =>
  rect(0, 0, 1024, 576, ink) +
  `<defs><pattern id="stands" patternUnits="userSpaceOnUse" width="37" height="27">${rect(2, 4, 32, 16, raised, 4)}</pattern></defs>` +
  rect(0, 293 - 27 * rows, 1024, 27 * rows, "url(#stands)") +
  repeat(7, (i) =>
    rect(33 + i * 167, 289 - 27 * rows, 5, 4 + 27 * rows, steel),
  ) +
  rect(0, 293, 1024, 8, iceLine) +
  rect(0, 301, 1024, 52, "#dae6ec") +
  rect(0, 351, 1024, 10, "#8a9fac") +
  rect(0, 361, 1024, 215, "#ebf3f6");
export const net = () => {
  const back =
    "M573 427L604 235Q606 221 626 220L952 190Q968 188 974 199L1045 402Z";
  const front =
    "M547 434L573 217Q575 196 597 195L923 171Q940 170 941 188L950 416";
  return (
    `<defs><pattern id="mesh" patternUnits="userSpaceOnUse" width="26" height="22" patternTransform="rotate(-4)">${line("M0 0L26 22M26 0L0 22", "#3d535f", 2.4)}</pattern></defs>` +
    path(back, "#1e2c33", "#4c626e", 6) +
    path(back, "url(#mesh)") +
    line(
      "M940 183L963 198M951 414L1038 399M765 179L769 210L781 414M548 433L949 415",
      lineStrong,
      7,
    ) +
    line(front, ink, 22) +
    line(front, "#ab363d", 16) +
    line(
      "M545 433L571 216Q573 193 595 192L924 168Q941 166 943 189L951 415",
      "#fa7270",
      6,
    )
  );
};
export const ice = () =>
  path("M0 390L1024 366V385L0 418Z", "#ccdde5") +
  path(
    "M337 442L1024 408V460Q904 508 522 510Q134 510 281 449Z",
    "#b4dcec",
    "#ca676b",
    3,
  ) +
  line("M0 460L1024 408", "#ca676b", 5);

export const puck = (x, y, size) =>
  at(
    x,
    y,
    size,
    path("M-24 -5Q0 -22 24 -5V8Q0 24 -24 8Z", ink) +
      oval(0, -5, 24, 9, steel, ink, 3) +
      line("M-14 -7Q0 -11 12 -8", iceLine, 2),
  );

export function savePose({ x = 537, ...pose } = { drop: 1, push: 1 }) {
  return at(x, 478, 1, keeper(pose));
}
export const action = () => net() + savePose() + puck(268, 471, 0.95);
export const save = () =>
  stands() + rig() + ice() + at(27, 43, 0.945, action());
