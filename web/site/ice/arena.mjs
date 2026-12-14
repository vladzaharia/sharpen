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
  rect,
  red,
  repeat,
  shade,
  steel,
  white,
} from "./rink-ink.mjs";

// Behind the posts the two layers of cord have different pitches. Draw
// them once on this plate so masks and pucks always pass in front.
const mesh =
  repeat(12, (i) =>
    line(`M${156 + 27 * i} 118L${189 + 21 * i} 277`, "#a0bfce", 1.6),
  ) +
  repeat(8, (i) =>
    line(`M${159 + 4 * i} ${129 + 19 * i}H${481 - 4 * i}`, "#a0bfce", 1.6),
  ) +
  repeat(2, (side) =>
    group(
      side ? "translate(640) scale(-1 1)" : "translate(0)",
      repeat(6, (i) =>
        line(`M136 ${146 + i * 32}L184 ${139 + i * 28}`, shade, 2),
      ),
    ),
  );

export const posts =
  rect(0, 0, 640, 426, ink) +
  fill("M0 47L640 6V122H0Z", navy) +
  line("M0 73L640 31M0 88L640 46M0 54L640 13", steel, 3) +
  repeat(8, (i) =>
    group(
      `translate(${i * 96} ${66 - 6 * i})`,
      line("M-44-11L-17 17L7-10L29 14L50-13", steel, 3) +
        rect(-21, 27, 67, 9, white) +
        rect(-18, 36, 61, 4, edge),
    ),
  ) +
  rect(0, 124, 640, 115, steel) +
  repeat(7, (i) => rect(i * 103 + 16, 124, 5, 100, edge)) +
  rect(0, 177, 640, 12, navy) +
  rect(0, 188, 640, 56, white) +
  repeat(5, (i) =>
    group(
      `translate(${42 + 127 * i} 197)`,
      fill("M0 34L26 1H45L19 34ZM26 34L52 1H61L35 34Z", navy) +
        fill("M45 34L71 1H87L61 34Z", lime),
    ),
  ) +
  rect(0, 239, 640, 11, shade) +
  rect(0, 250, 640, 176, ice) +
  fill("M104 316H536L608 369Q597 425 320 425Q43 425 32 369Z", "#95cde4") +
  line(
    "M104 316L32 369Q43 425 320 425Q597 425 608 369L536 316M0 316H640",
    "#bd626e",
    4,
  ) +
  fill(
    "M136 316V135Q136 115 154 115H486Q504 115 504 135V316L456 280H184Z",
    "#d9e8ef",
  ) +
  fill("M136 316L184 280H456L504 316Z", ice) +
  line("M136 316L184 280H456L504 316M184 280V149H456V280", edge, 8) +
  mesh +
  line("M136 313V134Q136 116 154 116H486Q504 116 504 134V313", "#802e38", 18) +
  line("M134 310V134Q134 113 154 113H486Q502 113 502 134V310", red, 10) +
  line("M133 221V135Q133 110 154 110H313M500 124L501 161", "#ffc7ad", 3);

export const shooter =
  cut("M-326 147L-65 1L-43-11L-13-12L-7-1L-57 14L-306 168Z", navy, 4) +
  line("M-273 134L-65 12", edge, 4) +
  fill("M-193 83L-162 67L-151 87L-182 104Z", lime) +
  cut("M-69 0L-26-8L3-23L22-21Q27-14 23-4L14 3L-51 17L-69 13Z", ink, 3) +
  line("M-58 4L-9-6", steel, 5) +
  repeat(4, (i) => line(`M${-26 + i * 10} -7l4 11`, shade, 2));
