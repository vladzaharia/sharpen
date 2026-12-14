import {
  cut,
  edge,
  fill,
  group,
  ink,
  lime,
  line,
  navy,
  number,
  repeat,
  shade,
  steel,
  white,
} from "./rink-ink.mjs";

// Drawn from the high slot. Cuffs stay with the forearms and the skate
// runner sits seven units below the bearing surface of an upright pad.
const shell =
  cut(
    "M-44 7L-53-26L-64-46L-61-63Q-55-74-44-75L-19-78L-4-74L14-77L42-75Q55-75 61-66L65-49L53-24L44 8L21 14H-19Z",
    navy,
    3,
  ) +
  fill(
    "M-58-52L-54-62Q-52-69-42-70L-23-72L-17-63H-34ZM24-69L45-70L54-65L57-56L37-62L28-62Z",
    steel,
  ) +
  fill(
    "M-61-49L-49-54L-35-43L-30-18L-9-14L-29-11L-42 3L-51-25ZM61-49L49-54L35-43L31-18L11-13L42-12L52-24Z",
  ) +
  fill("M-45-12Q-5 0 46-12L44-3Q0 9-44-3Z", lime) +
  line("M-42 2Q0 14 43 2", white, 3) +
  cut("M-23-74L-9-62L4-57L24-75Z", ink, 2) +
  line("M-18-72L2-59L17-70", lime, 4) +
  fill("M-13-51H20L11-41H-10V-37H9L18-28L5-16H-6L3-26H-12L-21-36V-43Z", white) +
  fill("M-11-25H1L-7-16H-20Z", lime);

const mask =
  cut(
    "M-25 7L-28-11Q-27-33-8-36L8-35Q28-32 29-10L25 7L20 24L8 30L-10 30L-20 23Z",
    white,
    3,
  ) +
  fill("M-11-33L-4-19H9L13-33L6-35H-6Z", lime) +
  fill(
    "M-26-13L-20-19L-17-25L-13-16L-20 0L-11 24H6L19 17L21 6L27-7L24 9L18 23L7 29H-10L-19 22Z",
    shade,
  ) +
  line("M-20-20L-16-24M17-24L21-20M-22 10L-17 16M23 7L19 15", ink, 3) +
  cut("M-21-13L0-17L22-13L20 2L11 20H-10L-21 1Z", ink, 2) +
  fill("M-17-9L2-13L17-10L13-2L10 3H-15Z", "#b46c47") +
  line("M-14-9L-6-7M6-7L14-9", ink, 2.2) +
  line("M-14-5H-8M8-5H14", white, 2.5) +
  line("M-10-6V-4M11-6V-4", ink, 3) +
  line("M-8 11H7", white, 2.7) +
  line(
    "M-22-11L-17 0L-9 18H10L21-11M-18 1H18M-14 7H15M-13 13H12M-3-14L-4 18M4-14L4 18",
    shade,
    1.7,
  ) +
  line("M-18-14L1-17L18-14", edge, 2) +
  line("M-7 24H8", navy, 2.4);

const pad =
  cut("M-18-22Q-4-26 16-22L19 9L18 48L14 63L6 67H-14L-18 62Z", white, 3) +
  fill("M9-22L15-21L18 8L17 46L13 62L7 65L10 50L11 4Z", shade) +
  line("M-16-7H17M-16 2H17M-16 51H16", ink, 2) +
  line("M-13-18V-10M-13 8V44M-14 56H10", edge, 2) +
  fill("M-17 13L13 33V43L-17 24Z", navy) +
  fill("M-17 28L8 45H-3L-17 36Z", lime) +
  fill("M-17 8L-2 16L-17 14Z", edge);

const trapper =
  // Local x is the line through elbow, wrist, palm and the outer bridge.
  cut(
    "M19-13L41-14L51-20Q64-25 81-13Q92-5 89 10Q87 22 77 27L56 28L34 18L19 16Z",
    white,
    3,
  ) +
  fill("M38 11L56 21L73 21Q83 21 87 12L84 21L77 26H55L36 16Z", shade) +
  cut("M43-11Q63-26 80-10Q90-2 83 9L77 13L62 5L50 8L38 2Z", navy, 2) +
  line(
    "M48-11L63 2M55-15L74 6M65-16L81 3M74-12L57 2M80-7L66 3M65-14L52-3",
    shade,
    1.65,
  ) +
  line("M39-4L55 9L71 9", ink, 3) +
  line("M43 6L57 15L73 16", edge, 2) +
  cut("M14-16L33-18L39 20L15 19Z", navy, 2.5) +
  fill("M20-14L26-15L30 17H23Z", lime);

export const keeper = {
  sweater: shell,
  cage: mask,
  seal: pad,
  trapper,
  short:
    cut(
      "M-46-17L-7-14L7-14L46-17L50 10L41 31L16 34L0 25L-14 34L-42 30L-50 14Z",
      ink,
      2,
    ) + fill("M-40 3L-6 9L-12 26H-39ZM39 3L6 9L12 26H39Z", navy),
  thighPad:
    cut("M-20-10L14-14L24 3L17 30L-15 33L-22 7Z", navy, 2.5) +
    line("M15-3L12 20", steel, 5),
  legSkate:
    cut("M-10 65L-8 59H11L23 65L27 70H-9Z", navy, 2.5) +
    cut("M-11 70H22L17 75H-10Z", shade, 2) +
    line("M-10 76H20", ink, 2.4) +
    line("M10 65L15 63M15 67L20 65", white, 1.3),
  upper:
    cut("M-16-5L0-14L16-10L20 6L16 41L6 53L-15 48L-20 14Z", navy, 3) +
    fill("M-18 12L-13-4L-6-8L-10 28L-14 45Z", ink) +
    fill("M-18 24L17 17L16 26L-18 34Z", lime) +
    line("M-15 38L15 31", white, 2.5) +
    group("translate(1 7) rotate(-8) scale(.83)", number(30, white)),
  elbow:
    cut("M-8-10L0-17L29-14V14L3 18L-10 11Z", navy, 3) +
    fill("M-9 0L7 7L22 6L20 12L0 16L-8 10Z"),
  board:
    cut("M-17-31H16L20 14L16 34L-19 36L-21 20Z", white, 3) +
    fill("M-16-28H14L16-7L-18 15Z", navy) +
    fill("M-18 19L16-3V6L-18 27Z", lime) +
    line("M12 13L11 28L-13 30", edge, 2),
  paddle:
    cut("M-3-103H3V4L9 10V91H-10V14L-3 3Z", white, 2.6) +
    fill("M-9 15H7V49L-9 31Z", steel) +
    fill("M-9 40L8 56V67L-9 50Z", lime) +
    line("M-3-80H3M-3-88H3M-4-98H4", ink, 3),
  paddleFoot:
    cut("M-10-9L41-10L68-13Q74-12 71-5L66 0H-6Z", navy, 2.5) +
    repeat(4, (n) => line(`M${34 + 8 * n}-8l-3 6`, steel, 2)),
};
