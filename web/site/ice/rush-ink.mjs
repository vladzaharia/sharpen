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

// Camera on the kickplate. The runner, holder and laces need their own
// silhouettes at this distance; only the lower calf enters the picture.
const skate =
  cut("M-33-199H33L24-70L-21-73Z", navy, 3) +
  fill("M-32-176H31L28-148H-29Z", lime) +
  line("M-29-138H27", lime, 6) +
  cut(
    "M-58-116L-34-93H-7L19-98Q19-69 42-58L76-48Q90-44 86-24L33-16L-58-21Q-57-67-58-116Z",
    navy,
    3.5,
  ) +
  fill("M-54-102L-34-79L3-84L16-65L9-70L-30-67L-47-78L-50-46L-55-41Z", steel) +
  fill("M-49-40L-33-59L13-49L44-34H60L53-20L-54-22Z", ink) +
  line("M-44-38L-27-51H-8L17-39", edge, 4) +
  cut("M55-50L75-47Q90-43 86-24H39Z", ink, 2) +
  repeat(5, (i) =>
    group(
      `translate(${i * 6} ${i * 8})`,
      line("M-2-80L16-91", white, 4) + oval(-3, -80, 2, 2, edge),
    ),
  ) +
  cut("M-57-25L35-21L86-27L81-16L53-8H-50L-57-12Z", white, 3.5) +
  fill("M-30-14L-27-20L19-17L24-12Z", steel) +
  cut("M-62-9H57L78-14L75-7L56-1H-53L-64-4Z", edge, 2.5) +
  line("M-51-6H30", white, 2.5);
const tape =
  cut("M-151-258L-135-263L9-31L93-45Q105-42 101-20L89-7L6-1L-6-4Z", navy, 3.5) +
  fill("M-134-251L-5-35L-10-32L-141-248Z", edge) +
  fill("M-76-119L-65-126L-41-87L-52-78Z", lime) +
  fill("M5-24L90-39L96-34L88-11L10-6Z") +
  repeat(5, (i) => line(`M${44 + i * 9} ${i * -1 - 27}l-7 18`, steel, 3));

export const rushInk = {
  skateEdge: skate,
  iceBlade: tape,
  checkBlade:
    cut("M134-212L155-210L9-9L-76-5Q-91-9-87-22L-78-34L-8-32Z", ink, 4) +
    line("M109-168L59-95", white, 5) +
    fill("M-77-30L-19-27L-28-12L-81-12Z", white) +
    repeat(5, (i) => line(`M${-71 + i * 10}-28l-6 13`, shade, 3)),
  closeIce:
    rect(-2200, 0, 4400, 180, navy) +
    repeat(23, (i) =>
      group(
        `translate(${i * 180 - 1850} 0)`,
        rect(0, 0, 6, 42, steel) +
          rect(16, 10, 111, 5, edge) +
          line("M31 9L41-1L51 9L61-1L71 9L81-1L91 9", steel, 3),
      ),
    ) +
    rect(-2100, 42, 4200, 43, white) +
    repeat(21, (i) =>
      group(
        `translate(${i * 185 - 1850} 47)`,
        fill("M0 30L24 0H37L13 30ZM20 30L44 0H51L27 30Z", navy) +
          fill("M32 30L56 0H73L49 30Z", lime),
      ),
    ) +
    rect(-2100, 85, 4200, 95, ice) +
    rect(-2100, 78, 4200, 11, shade),
  raceLine:
    fill("M-12 87H2L147 180H82Z", blue) +
    repeat(16, (i) =>
      group(
        `translate(${-1620 + i * 211} 0)`,
        line("M0 125L94 144M-3 130L91 149M131 101L219 96", shade, 1.8),
      ),
    ),
  lane:
    rect(-2200, -390, 4400, 840, ice) +
    fill("M-44-212H-1L-283 400H-348Z", "#d16c70") +
    line(
      "M-76-108L-113-30M-118-20L-153 52M-161 71L-207 164M-214 177L-253 258",
      white,
      5,
    ) +
    oval(-157, 56, 27, 17, blue) +
    line("M-405 56a248 130 0 1 1 496 0a248 130 0 1 1 -496 0", blue, 6) +
    fill("M-676-215H-637L-979 405H-1031ZM537-215H575L313 405H257Z", blue) +
    group(
      "translate(827 157)",
      line(
        "M-153 0a153 77 0 1 1 306 0a153 77 0 1 1-306 0M-49-9H-24V-22M49-9H24V-22M49 9H24V22M-49 9H-24V22",
        "#d16c70",
        3,
      ) + oval(0, 0, 14, 9, "#d16c70"),
    ),
  rail: rect(-2200, 0, 4400, 4, edge) + rect(-2200, 4, 4400, 12, navy),
  saucer:
    cut("M-6-3Q0-6 6-3V2Q0 5-6 2Z", ink, 1.35) +
    oval(0, -2.4, 5.6, 1.95, steel),
};
