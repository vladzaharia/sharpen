import {
  blue,
  cut,
  edge,
  fill,
  group,
  ice,
  ink,
  lime,
  line,
  navy,
  oval,
  rect,
  repeat,
  shade,
  steel,
  white,
} from "./rink-ink.mjs";

const driver =
  cut("M-113 94V53H-104L-99 82H-70L-66 94Z", steel, 3) +
  cut("M-104 92L-102 60L-94 44L-81 43L-70 63L-74 85L-62 91Z", navy, 3) +
  fill("M-100 58L-94 48L-82 47L-85 52Z", shade) +
  line("M-51 65L-32 78M-64 78L-46 57", ink, 5) +
  line("M-63 77L-58 71M-50 61L-47 58", shade, 2) +
  cut("M-93 56Q-84 50-80 60L-74 72L-56 65L-53 75L-78 86L-95 69Z", steel, 3) +
  fill("M-92 70L-83 63L-80 68L-89 75Z", lime) +
  cut("M-58 67L-54 61L-47 62L-45 71L-54 76Z", ink, 2) +
  line("M-52 63L-48 65", edge, 2);
const tank =
  cut("M-108 93H-37V46L-29 36H111L144 63L149 91V116L138 124H-108Z", white, 3) +
  fill("M-35 48L-27 38H110L120 47Z", ice) +
  fill("M-106 108H113L133 90V56L143 65L147 93V114L136 122H-106Z", shade) +
  fill("M-28 93V51H103L131 76L108 98H-28Z", navy) +
  fill("M-28 51H103L112 59H-28Z", steel) +
  fill("M-17 88L6 61H26L3 88ZM13 88L36 61H47L24 88Z", white) +
  fill("M34 88L57 61H80L57 88Z", lime) +
  line("M87 85H105M92 79H110M97 73H115", edge, 3) +
  fill("M-106 94H-37V100H107L128 81V93L111 109H-106Z", lime) +
  cut("M131 66L145 79L147 90H133Z", ink, 2) +
  line("M135 77L142 82", white, 3) +
  rect(-106, 108, 11, 6, "#ed534c") +
  cut("M-112 118H151V129H-112Z", navy, 3) +
  line("M-98 128A31 31 0 0 1-36 128M72 128A31 31 0 0 1 134 128", ink, 3) +
  cut("M-28 35V20Q-20 13-12 20V35Z", "#f58c32", 3) +
  rect(-32, 31, 24, 6, ink);
const rim =
  oval(0, 0, 26, 26, ink) +
  oval(0, 0, 17, 17, edge) +
  oval(0, 0, 13, 13, steel) +
  repeat(3, (i) =>
    group(`rotate(${i * 120})`, fill("M-3-5L-5-14H5L3-5Z", shade)),
  ) +
  oval(0, 0, 6, 6, ink) +
  oval(0, 0, 3, 3, white);

const hood =
  cut("M20-29H113L132-18V18L113 29H20Z", white, 2.2) +
  fill("M21 18H118L130 9V18L113 28H21Z", shade) +
  fill("M37-26H118L123-22H37Z", lime) +
  cut("M45-18H100L113-12V12L100 18H45L41 12V-12Z", shade, 1.1) +
  fill("M50-15H99L109-10V10L99 13H50Z", white) +
  fill("M60 9L74-9H86L72 9ZM76 9L90-9H96L82 9Z", navy) +
  fill("M86 9L100-9H108L94 9Z", lime) +
  line("M117-13V13M121-11V11", steel, 2) +
  fill(
    "M115-24L129-16V-7H125L120-14L112-17ZM115 24L129 16V7H125L120 14L112 17Z",
    ink,
  );
const cabin =
  cut("M15-24H47V24H15Z", navy, 2) +
  rect(18, -21, 6, 42, steel) +
  line("M35-18L41-11V11L35 18", ink, 3) +
  oval(41, 0, 4, 11, ink) +
  oval(41, 0, 2, 8, edge) +
  cut("M20-13L33-14L42-8L39-4H31V5H40L42 9L31 15L20 13Z", steel, 1.5) +
  line("M34-11L40-8M34 10L40 7", shade, 3) +
  oval(29, 0, 9, 9, ink) +
  oval(30, 0, 7, 7, lime) +
  rect(36, -5, 2, 10, lime) +
  line("M25-3L25 3", white, 1.5);
const conditioner =
  cut("M-9-35H4L8-29V29L4 35H-9Z", steel, 2) +
  rect(-6, -33, 3, 66, white) +
  line("M6-24L17-14M6 24L17 14", ink, 6) +
  line("M6-24L17-14M6 24L17 14", shade, 2.5) +
  rect(4, -7, 15, 14, ink);

export const resurfacer = {
  boards:
    rect(-1500, 0, 3000, 180, steel) +
    repeat(16, (i) => rect(i * 165 - 1290, 0, 5, 70, navy)) +
    rect(-1500, 54, 3000, 5, ink) +
    rect(-1500, 59, 3000, 46, ice) +
    rect(-1500, 105, 3000, 11, edge) +
    rect(-1500, 116, 3000, 64, "#accbdc") +
    repeat(16, (i) => rect(i * 165 - 1290, 59, 2, 46, shade)) +
    group(
      "translate(594 66)",
      fill("M0 31L26 0H45L19 31ZM29 31L55 0H64L38 31Z", navy) +
        fill("M47 31L73 0H95L69 31Z", lime),
    ),
  zone: fill("M-14 116H1L43 180H14Z", blue),
  scars: repeat(7, (i) =>
    group(
      `translate(${i * 428 - 1270})`,
      line(
        "M0 155Q110 141 268 151M3 161Q156 143 269 156M57 121L143 155M63 121L149 155M200 178Q288 156 399 159",
        edge,
        2.2,
      ) + line("M63 144L178 171M210 119L253 151M331 127L402 142", ice, 2),
    ),
  ),
  polish: rect(-1, 135, 1, 20, ice),
  floodBar:
    cut("M-21 0L-16-16L-7-21H15L22-8V0Z", steel, 2) +
    line("M10-10H15", edge, 3) +
    fill("M-15-15L-7-20H14L16-15Z", white) +
    line("M-21-2H19", ink, 4),
  hitch: cut("M-3-5H52V5H-3Z", ink, 2) + line("M-1-2H46", shade, 3),
  tank: driver + tank,
  operator:
    cut("M-10-9H12L13-1L18 4L14 6L13 13L5 14L-3 19L-11 11Z", "#cc8659", 2.6) +
    fill("M-12-4H-5L-3 6H1L4 11H14L13 15L3 16L-10 11Z", ink) +
    oval(-4, 3, 3, 3, "#edb486") +
    fill("M6 0H13V2L9 4Z", white) +
    rect(9, 0, 3, 3, ink) +
    cut("M-15-4Q-13-20 1-20Q15-20 15-8L24-6L23-3L-12-1Z", lime, 2.7) +
    line("M-13-4L14-7", ink, 2) +
    line("M-8-12L-2-16H5", white, 2),
  glint: rect(-2, -4, 4, 8, "#ffefab"),
  rim,
  scraped:
    rect(-2100, 0, 4200, 180, "#abc9d9") +
    repeat(11, (i) =>
      group(
        `translate(${i * 380 - 1900})`,
        line(
          "M0 96Q124 64 227 130M1 101Q126 70 221 133M49 1L194 159M45 2L187 157M211 144Q290 125 396 7M211 149Q289 131 397 13M313 12L386 79",
          edge,
          1.7,
        ) +
          line(
            "M111 0L137 65M136 54Q181 82 285 83M71 175L146 113M208 156L171 109M333 123L401 169",
            shade,
            2,
          ),
      ),
    ),
  wet: `<path fill="none" stroke="${ice}" stroke-width="68" d="M-1800 132H-165C-60 132 45 48 150 48H1800"/>`,
  stripe:
    rect(-11, 0, 22, 180, "#c65761") +
    repeat(7, (i) => rect(-3, i * 26, 6, 15, white)) +
    repeat(2, (i) => rect(i * 864 - 440, 0, 16, 180, blue)) +
    oval(0, 90, 24, 24, blue) +
    line("M-133 90A133 133 0 1 1 133 90A133 133 0 1 1-133 90", blue, 3),
  body: conditioner + rect(14, -24, 111, 48, ink) + hood + cabin,
  tire:
    cut("M-10-5H10L12-2V4L9 5H-10L-12 2V-3Z", ink, 1) +
    repeat(4, (i) => line(`M${i * 5 - 9}-4l4 8`, steel, 1.7)),
  beacon:
    oval(0, 0, 5.2, 5.2, ink) +
    oval(0, 0, 4, 4, "#f58c32") +
    oval(-1, -1, 1.8, 1.8, "#ffefab"),
};
