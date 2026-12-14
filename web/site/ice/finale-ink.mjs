import { posts } from "./arena.mjs";
import { keeper } from "./keeper-ink.mjs";
import {
  cut,
  edge,
  fill,
  group,
  ice,
  ink,
  lime,
  line,
  navy,
  number,
  oval,
  rect,
  red,
  repeat,
  shade,
  steel,
  white,
} from "./rink-ink.mjs";

const blackLamp =
  cut("M-30 9V-6L-25-12H25L30-6V9Z", ink, 2) +
  rect(-24, -9, 48, 14, navy) +
  repeat(4, (i) => rect(i * 11 - 21, -6, 9, 9, steel));
const seats = repeat(32, (i) =>
  group(
    `translate(${i * 52 - 740})`,
    fill("M-18 0L-16-22Q0-33 16-22L18 0Z", i % 3 ? steel : navy) +
      oval(0, -28, 10, 10, i % 3 ? steel : navy) +
      (i % 4 ? "" : line("M-9-24L-16-31L-20-45M10-26L16-33L18-44", steel, 8)),
  ),
);
const truss =
  rect(-1200, -450, 2400, 1100, ink) +
  repeat(19, (i) =>
    line(`M${(i - 9) * 19} 340L${(i - 9) * 132} -220`, navy, 9),
  ) +
  repeat(4, (i) =>
    group(
      `translate(0 ${i * 96 - 118})`,
      line("M-850-26H850M-850 0H850", steel, 4) +
        repeat(26, (j) => line(`M${j * 66 - 870} -26l30 26l36-26`, steel, 4)),
    ),
  ) +
  rect(-1200, 200, 2400, 250, navy) +
  repeat(5, (i) => group(`translate(${i * 7} ${246 + 40 * i})`, seats)) +
  repeat(5, (i) =>
    group(
      `translate(${(i - 2) * 154} 196)`,
      line("M-39 0V-35M39 0V-35", edge, 3) +
        cut("M-42 0H42V78L0 101L-42 78Z", steel, 3) +
        fill("M-38 57L0 76L39 57V68L0 88L-38 68Z", lime) +
        group(
          "translate(0 35) scale(2.5)",
          number([4, 12, 19, 7, 88][i], white),
        ),
    ),
  );
const sideline =
  rect(-1300, -240, 2600, 506, navy) +
  repeat(4, (i) => group(`translate(${12 * i} ${12 + i * 28})`, seats)) +
  repeat(20, (i) => rect(i * 123 - 1150, 28, 5, 104, edge)) +
  rect(-1200, 107, 2400, 10, ink) +
  rect(-1200, 117, 2400, 50, white) +
  repeat(11, (i) =>
    group(
      `translate(${i * 243 - 1190} 121)`,
      fill("M0 36L29 0H47L18 36ZM27 36L56 0H66L37 36Z", navy) +
        fill("M48 36L77 0H98L69 36Z", lime),
    ),
  ) +
  rect(-1200, 162, 2400, 7, shade) +
  rect(-1200, 169, 2400, 262, ice) +
  line(
    "M-156 282a220 53 0 1 1 440 0a220 53 0 1 1 -440 0M-75 251V236M78 229V218",
    red,
    4,
  ) +
  oval(64, 282, 19, 10, red);

// Looking straight down the goal line. The crease is one fixed datum for
// the cross-slot pass, the goalie's stick and the uncovered corner.
const roof =
  rect(-1100, 0, 2200, 320, "#1c2b36") +
  line("M-1000 87H1000M-264 87L-317 0M264 87L317 0", "#f66e73", 4) +
  cut("M-129 89H129V131C117 204-117 204-129 131Z", "#305e7c", 2.5, "#f66e73") +
  fill("M-117 84L-108 49L-91 32L-65 24H65L91 32L108 49L117 84Z", navy) +
  repeat(2, (i) =>
    group(
      `translate(${i ? 407 : -407} 250)`,
      line(
        "M-171 0a171 171 0 1 1 342 0a171 171 0 1 1-342 0M-28 12H-15V26M28 12H15V26M-28-12H-15V-26M28-12H15V-26",
        "#f66e73",
        3,
      ) + oval(0, 0, 11, 11, red),
    ),
  );
const roofNet =
  repeat(13, (i) => line(`M${i * 14 - 84} 81L${i * 10 - 60} 26`, edge, 1.3)) +
  repeat(6, (i) =>
    line(`M${-70 - i * 4} ${i * 10 + 31}H${70 + i * 4}`, edge, 1.5),
  ) +
  line("M-95 86L-90 51Q-87 28-61 24H61Q87 28 90 51L95 86", "#7c2a32", 10) +
  line("M-96 86L-91 51Q-88 27-61 23H61Q87 27 91 51L96 86", red, 5) +
  line("M-96 87H96", "#69212e", 9) +
  line("M-96 85H96", red, 5) +
  line("M-89 84H85", white, 1.3);

const visit = Object.fromEntries(
  Object.entries(keeper).map(([key, part]) => [
    `v${key}`,
    key === "sweater" || key === "upper" || key === "elbow"
      ? part
          .replaceAll(white, "LIGHT")
          .replaceAll(navy, white)
          .replaceAll(steel, shade)
          .replaceAll("LIGHT", navy)
          .replaceAll(lime, steel)
      : part.replaceAll(lime, navy),
  ]),
);

export const finaleInk = {
  ...visit,
  truss,
  sideline,
  roof,
  roofNet,
  lamps: blackLamp,
  glow: repeat(4, (i) => rect(i * 11 - 21, -6, 9, 9, white)),
  posts:
    rect(-420, 0, 1470, 200, navy) +
    rect(-420, 124, 1470, 53, steel) +
    repeat(12, (i) => rect(103 * i - 310, 124, 5, 52, edge)) +
    rect(-420, 188, 1470, 52, white) +
    rect(-420, 239, 1470, 11, shade) +
    rect(-420, 250, 1470, 240, ice) +
    line("M-420 316H1050", "#bd626e", 4) +
    posts,
  redLight: rect(-45, 0, 90, 13, red) + rect(-36, 3, 72, 5, "#fff2dd"),
  creasePad:
    cut("M-9-9L10-9L13 32L8 46H-11Z", white, 2) +
    line("M-9 0H10M-8 26L10 15M-10 36H10", navy, 3) +
    fill("M-9 3H3L-9 11Z", shade) +
    cut("M-9 46H7L11 51H-9Z", steel, 1.5),
  creaseMask:
    cut("M-35 7L-31-14L-14-20H14L33-14L36 7L27 19L0 26L-27 20Z", white, 2.5) +
    line("M-32-2L-28-10L-17-13M17-13L28-10L32-2", navy, 5) +
    cut("M-11 14L-14-1Q0-20 14-1L12 15L8 23H-9Z", white, 2.5) +
    line("M-9 13H10L7 23H-7ZM0 14V22", steel, 2) +
    fill("M-6-5H6L4 6H-4Z", navy),
  creaseStick:
    line("M-43-6L-12 32H22", ink, 6) + line("M-33 5L-12 32", white, 3),
  creaseCuff:
    cut("M-12-13H8L12 10L-11 14Z", white, 2) + line("M-9 2L9-5", navy, 5),
  overhead:
    cut("M-23-10L-15-27L19-24L30-8L20 24L-14 26L-26 16Z", steel, 2.5, white) +
    fill("M-22-8L-17-17L-11-17L-14 21L-19 19Z", lime) +
    fill("M13-21L20-20L26-15L23-6L16-9ZM11 22L18 14H24L18 23Z", steel),
  lid:
    cut("M-14-10L0-15L11-10L15 0L9 12L-5 15L-15 7Z", navy, 2, white) +
    line("M-7-8H5L9-2M-7 7H6M-3-1H2", steel, 3) +
    line("M12-4L14 3", white, 2),
  topDisc:
    oval(0, 0, 8, 8, white) + oval(0, 0, 6, 6, ink) + oval(0, -1, 4, 4, navy),
  upperStick:
    line("M-22 28L48 36L62 22", white, 7) +
    line("M-22 28L48 36L62 22", ink, 5) +
    line("M-9 30L33 34", edge, 2),
};
