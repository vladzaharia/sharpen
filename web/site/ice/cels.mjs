import { celebration } from "./celebration.mjs";
import { finaleInk } from "./finale-ink.mjs";
import { resurfacer } from "./resurfacer.mjs";
import {
  cut,
  fill,
  ink,
  lime,
  line,
  navy,
  number,
  oval,
  shade,
  steel,
  white,
} from "./rink-ink.mjs";
import { rushInk } from "./rush-ink.mjs";

// Each piece is drawn about the pin where it meets the preceding one.
// Two full kits, with the weight-bearing edges and white tape picked out
// for the low cameras. No text nodes or inherited fonts in the sprite.
function kit(id, jersey, plane, rib, lid, cap, skin) {
  return {
    [`${id}sock`]:
      cut("M-7-3 Q0-7 7-3L8 7L5 25L-5 25L-8 6Z", jersey) +
      fill("M-7-2L-2-4L1 3L-2 20L-5 24L-7 6Z", plane) +
      fill("M-7 6Q0 9 7 6L6 11Q0 14-6 11Z", rib) +
      line("M-6 14Q0 17 6 14", rib, 1.6) +
      line("M-4-1L1-2L5 0", lid, 1.3),
    [`${id}shirt`]:
      cut(
        "M-15 4L-18-16L-24-27Q-23-37-9-39L11-40L21-34Q23-25 18-15L16 4L8 7H-9Z",
        jersey,
        2,
      ) +
      fill("M-21-27L-10-24L-7-7L7-5L-8 5L-14 3L-15-16Z", plane) +
      fill("M-18-30Q-15-36-7-36L-2-30L-13-29Z", rib) +
      fill("M8-36L14-36L19-32L18-28L11-31Z", rib) +
      fill("M-15-6L-4-3L15-5V0L-4 2L-15 0Z", rib) +
      cut("M-7-39L0-31L5-29L12-40Z", ink, 1.2) +
      line("M-5-37L4-30L10-38", lid, 1.6),
    [`${id}arm`]:
      cut("M-7 1Q-5-9 5-5L8 1L7 16L3 21L-7 18L-8 8Z", jersey) +
      fill("M-6 0L-3-3L-1 12L6 14L2 19L-6 17Z", plane) +
      fill("M-7 7L7 5V10L-7 12Z", rib) +
      line("M-6 14L6 12", rib, 1.2),
    [`${id}sleeve`]:
      cut("M-7-1L1-5L7-2L6 14L4 20L-5 20Z", jersey) +
      fill("M-6 2L0 6L-2 18L-4 17Z", plane) +
      fill("M-6 6L6 4V9L-5 11Z", rib),
    [`${id}head`]:
      cut("M-7-3L10-7L13 1L16 4L13 5L12 11L7 13L-2 10L-9 5Z", skin) +
      fill("M-8 4L0 3L3 8L10 11L8 13L-6 11Z", ink) +
      cut(
        "M-13 2Q-16-11-5-15L6-15Q14-14 15-6L17-4L16-2L4-2L2 5L-6 8L-11 6Z",
        lid,
      ) +
      fill("M-12 1L-11-7L-5-3L4-4L2 3L-6 7Z", cap) +
      line("M-9-9L-5-12L6-12L10-10", cap, 2) +
      line("M-9-6L-3-7M1-8H6", ink, 1.7) +
      cut("M3-1L15-2L15 3L8 4L4 2Z", "#a7dcf3", 1.1) +
      fill("M5 0L9-1L7 3H5Z", white) +
      fill("M10 0H13L12 2H10Z", ink) +
      line("M-4 4L4 13L12 12", ink, 2.4) +
      line("M-5 2L-2 2M6 10L11 9", white, 1.2),
  };
}
export const gear = {
  braid:
    cut(
      "M-6 2Q-11 9-22 9L-28 16L-23 19L-34 22Q-30 29-21 24L-17 18L-18 15L-10 13L-3 7Z",
      "#aa6039",
      1.4,
    ) + line("M-25 19L-21 21", lime, 2),
  ...kit("dark", navy, ink, lime, navy, steel, "#c17d53"),
  ...kit("light", white, shade, navy, white, shade, "#935338"),
  thigh:
    cut("M-9-2Q0-10 10-4L10 15L7 22L-8 21L-11 9Z", navy) +
    fill("M-9-2L1 2L-4 11L8 18L7 21H-7L-10 9Z") +
    line("M4 2L6 14L5 17", steel, 1.5),
  boot:
    cut("M-10-5L-8-16L-3-17L0-14L5-16L8-10L15-8L16-5L12-3H-8Z", navy, 1.5) +
    fill("M-8-6L-5-14L-3-10L9-6L13-6L13-4H-7Z", ink) +
    line("M2-13L6-14M3-10L8-11M6-8L9-9", white, 1.1) +
    cut("M-9-4H14L10-1H-10Z", white, 1) +
    line("M-12-1L-10 0H10L13-1", ink, 1.6),
  glove:
    cut("M-11-5L-9-9L4-9L9-5L9 4L5 8L-4 7L-9 4Z", navy) +
    fill("M-8-7L4-7L7-4L-7-3Z", steel) +
    line("M-5-4V3M-1-5L0 3M4-5L5 2", ink, 1.5) +
    line("M-8-5L-8 1", lime, 1.6) +
    fill("M-6 3L2 0L7 3L5 6H-3Z"),
  shaft:
    cut("M-2-8H2L1.7 70H-1.7Z", steel, 1.4) +
    line("M0 3L0 17", lime, 1.2) +
    line("M0-8L0-5", white, 3.2),
  blade:
    cut("M-2-7L4-6L17-8Q20-6 18-3L15 0H3L-2-2Z", navy, 1.45) +
    fill("M4-5L15-7L14-1H3Z", ink) +
    line("M8-5L7-2M12-5L11-2", steel, 1),
  disc:
    cut("M-5-2Q0-5 5-2V1Q0 4-5 1Z", ink, 1.1) + oval(0, -1.8, 4.7, 1.75, steel),
  cutIce:
    fill("M0 0L-38-3L-17-4L-28-13L-11-9L-10-15Z", white) +
    fill("M0 0L-22-6L-9-5L-13-10Z", shade),
};
export const digits = Object.fromEntries(
  [4, 7, 8, 12, 19, 27, 30, 88].map((n) => [
    `n${n}`,
    number(n, n === 8 ? ink : lime),
  ]),
);
export const cels = {
  ...gear,
  ...digits,
  ...resurfacer,
  ...rushInk,
  ...finaleInk,
  ...celebration,
};
