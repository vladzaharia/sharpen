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

const tread = repeat(8, (i) =>
  group(`translate(0 ${i * 8})`, fill("M-31 0L-9 3H28L30 7H-29Z", steel)),
);
const plow =
  cut("M-176-10L-153-45H111L163-22L175-5L163 0H-171Z", shade, 3) +
  fill("M-161-37H113L152-21H-169Z", white) +
  fill("M-173-16H168L171-8H-175Z", steel) +
  rect(-172, -7, 342, 7, ink) +
  cut("M-108-51H87L105-27H-121Z", navy, 3) +
  repeat(5, (i) => line(`M${-85 + 32 * i}-44l-4 11`, edge, 4)) +
  line("M-166-10H164", lime, 3) +
  repeat(2, (i) =>
    group(
      `translate(${i * 231 - 126} -26)`,
      cut("M-11-16H12V8H-11Z", navy, 3) +
        oval(0, -5, 6, 6, white) +
        oval(0, -5, 3, 3, steel),
    ),
  );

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
  lowIce:
    rect(-1300, 0, 2600, 180, steel) +
    rect(-1300, 79, 2600, 29, shade) +
    rect(-1300, 108, 2600, 72, "#a8c5d6") +
    repeat(21, (i) => rect(i * 120 - 1200, 0, 5, 86, navy)),
  scars: repeat(6, (i) =>
    group(
      `translate(${i * 428 - 1270})`,
      line(
        "M0 155Q110 141 268 151M3 161Q156 143 269 156M57 111L143 155M63 111L149 155M200 178Q288 156 399 159",
        edge,
        2.2,
      ) + line("M63 144L178 171M210 118L253 151M331 127L402 142", ice, 2),
    ),
  ),
  wheels: repeat(2, (i) =>
    group(
      `translate(${i * 255 - 126} 31)`,
      cut("M-34-46H32L35 76L23 90H-24L-35 79Z", ink, 4),
    ),
  ),
  treads: tread,
  undercarriage:
    cut("M-217-16H222L191 35H-183Z", white, 4) +
    rect(-187, 23, 376, 13, steel) +
    rect(-192, 5, 387, 12, lime) +
    cut("M-95 30H90L79 65H-85Z", navy, 4) +
    line("M-60 47H56", steel, 8) +
    repeat(
      2,
      (i) =>
        rect(i * 293 - 161, 2, 27, 14, ink) +
        rect(i * 293 - 158, 4, 20, 8, "#ed534c"),
    ),
  ram: cut("M-10 0H10V62H-10Z", steel, 3) + rect(-6, 4, 9, 49, white),
  plow,
  polish:
    fill("M-164 0H165L428 101H-413Z", "#ebf9fc") +
    line("M-115 8L-162 38M110 8L130 20", white, 3),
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
