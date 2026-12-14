import {
  cut,
  edge,
  fill,
  group,
  ink,
  lime,
  line,
  navy,
  oval,
  rect,
  red,
  repeat,
  steel,
  white,
} from "./rink-ink.mjs";

function portrait(skin, shadow) {
  return (
    cut(
      "M-31 20L-45 0L-36-39L36-35L43-15L45-3L54 11L47 15L43 38L34 44L18 41L9 60H-33Z",
      skin,
      4,
    ) +
    fill("M-41-16L-14-20L-5 6L12 25L25 38L16 43L6 56H-30L-28 19Z", shadow) +
    fill("M9 16L23 26L15 28L-1 21Z", shadow) +
    line("M20-6L36-12", ink, 4) +
    fill("M23-1Q31-9 37-1L35 3L24 3Z", white) +
    oval(33, 0, 3.7, 4, ink) +
    line("M25 14L44 18L39 28L30 26Z", ink, 3) +
    fill("M26 15L45 18L42 22L29 20Z", white) +
    fill("M29 22L42 23L39 27H34Z", ink) +
    cut(
      "M-44 11L-50-16Q-53-48-21-58Q2-65 25-53L38-44L47-24L52-19L50-14L7-11L2 11L-10 19L-34 20Z",
      navy,
      4,
    ) +
    fill(
      "M-44-20Q-42-49-16-54L-4-53L-20-42L-31-36L-31-23L-16-20L-23 10L-39 14Z",
      steel,
    ) +
    fill("M-26-46Q-3-63 30-46L37-35L-1-39Z", steel) +
    line("M-27-28L-13-31H4M14-30L33-29", ink, 5) +
    line("M-25-25L-15-28M18-27L28-26", edge, 2.4) +
    cut("M4-10L48-14L50 5L45 9H17L5 2Z", "none", 3, edge) +
    line("M16-8L21-9M10-3L18-5", white, 3) +
    line("M-15 2L21 44L42 46", ink, 8) +
    line("M-12 4L19 40L41 43", steel, 2) +
    oval(-13, 0, 7, 7, edge) +
    oval(-13, 0, 4, 4, ink) +
    line("M-37-7L-26-8", lime, 4)
  );
}
const sweater =
  cut(
    "M-76 163L-89 63L-77 17L-38-5L-28 9L17 10L38 3L74 27L83 116L61 170Z",
    navy,
    5,
  ) +
  fill("M-80 58L-68 25L-39 9L-39 28L-56 34L-67 52Z", steel) +
  fill("M-80 58L-63 62L-52 84L-18 118L-38 106L-37 159L-76 163Z") +
  line("M-68 86L-83 138M65 52L36 101", ink, 5) +
  fill("M-81 63L-68 44L-51 41L-61 57L-78 73ZM75 50L56 34L54 25L74 37Z", lime) +
  cut("M-33 0L-16-12H17L39 1L18 36L3 33Z", ink, 4) +
  line("M-31 6L8 35L16 36L36 8", lime, 8) +
  line("M-30 17L9 45L18 46L39 19", white, 3) +
  line("M-53 69L-41 82L-26 132M58 101L43 147", steel, 6);
const crowd = repeat(20, (i) =>
  group(
    `translate(${i * 71 - 668} ${148 + (i % 3) * 11})`,
    cut(
      "M-32 27L-39-1L-29-16L-55-61L-44-66L-16-34H14L46-64L53-55L29-13L35 19Z",
      i % 2 ? navy : steel,
      2,
    ) + oval(0, -39, 15, 18, i % 2 ? navy : steel),
  ),
);
export const celebration = {
  glass:
    rect(-1200, -100, 2400, 500, ink) +
    crowd +
    rect(-1200, 177, 2400, 80, white) +
    rect(-1200, 177, 2400, 7, edge) +
    rect(-1200, 257, 2400, 28, navy) +
    repeat(11, (i) =>
      group(
        `translate(${i * 175 - 875})`,
        rect(-87, 0, 7, 177, steel) +
          rect(-84, 0, 3, 177, edge) +
          fill("M-58 241L-16 195H3L-38 241ZM-25 241L16 195H30L-10 241Z", navy) +
          fill("M4 241L44 195H68L27 241Z", lime),
      ),
    ) +
    rect(-1200, 15, 2400, 22, "#813342") +
    repeat(12, (i) => rect(i * 113 - 663, 17, 96, 16, red)),
  goalBox:
    cut("M-33 26V16L-23 10V-9Q-23-31 0-31Q23-31 23-9V10L33 16V26Z", steel, 3) +
    rect(-19, 10, 38, 5, ink) +
    rect(-28, 18, 56, 5, edge),
  goal:
    cut("M-18 8V-8Q-18-26 0-26Q18-26 18-8V8Z", red, 2, "#ff977d") +
    line("M-11 3V-9Q-10-18-3-18", "#ffd5b5", 4),
  flash: repeat(5, (i) =>
    group(`rotate(${18 + i * 36})`, line("M33 0H45", red, 5)),
  ),
  sweaterBack: sweater,
  sam: portrait("#ae603d", "#76392b"),
  moe: portrait("#d79567", "#a65a40"),
  fist:
    cut("M-29-10L-24-22L-7-20L4-27L23-13L27 7L17 21L-10 26L-23 21Z", navy, 3) +
    fill("M-24-14L-7-17L2-24L16-15L-2-9L-23-4Z", steel) +
    line("M-18-11L-12 17M-7-10L-4 20M3-13L8 15M13-11L19 7", ink, 4) +
    line("M-24-7L-20 13", lime, 4),
  raisedStick:
    cut("M-5 277L-5 8L-42-3Q-47-13-36-15L4-5L5 277Z", steel, 3) +
    line("M0 8V103", navy, 3) +
    line("M0 76V106", lime, 3) +
    line("M-37-10L-36-5M-29-9L-28-2M-21-7L-20 0", white, 3),
};
