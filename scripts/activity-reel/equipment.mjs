import {
  dot,
  group,
  ink,
  lime,
  line,
  mark,
  path,
  rounded,
  snow,
} from "./arena.mjs";

// Ink the lit and shaded sides of a panel separately. All parts share one
// light source, high on the puck side of the rink.
export const shade = "#bed0db";
export const charcoal = "#34434c";
export const dark = "#1c2832";
const grille = "#dce7ee";
const seam = (d, w = 3) => line(d, ink, w);
const wire = (d) => seam(d, 4.8) + line(d, grille, 2.25);

// Three-quarter mask. The bars sit forward of the chin cup and cheek guard.
// The face is omitted on the game-day icon, where the mask is empty.
export function mask(worn = false) {
  const face = worn
    ? path("M9 42 63 38 53 67 30 86 15 77Z", "#bc7650") +
      path("M10 52 24 56 17 67 24 69 18 75 10 66Z", "#f4b584") +
      path("M14 57 16 52 24 54 23 57ZM31 56 35 52 52 50 45 56Z", snow) +
      dot(19, 55, 2.6, ink) +
      dot(38, 54, 3.6, ink) +
      path("M27 55 12 50 12 46 25 50ZM30 54 35 48 54 45 54 48Z", ink) +
      seam("M28 58 23 66 28 67M25 74 35 73", 2.1)
    : "";
  const cage = "M8 39 57 34 67 39 57 70 38 93 19 92 5 70 3 53Z";
  return (
    rounded(
      "M9 72 8 37Q8 12 33 6L40 3H61L72 8Q93 15 96 46L97 67 78 87 63 93 50 111 24 115 15 104 12 83Z",
      snow,
      5,
    ) +
    path(
      "M61 6Q94 15 94 46V66L76 86 61 91 49 108 28 110 45 98 55 82 75 70 80 34Z",
      shade,
    ) +
    path("M65 67 77 60 85 33 93 30 88 58 75 75 65 75 51 92Z", charcoal) +
    path("M70 67 86 46 84 58 75 72 65 73Z", lime) +
    path("M21 26 32 10 56 9 41 15 36 25Z", lime) +
    path("M12 33 49 29 61 31 70 39 59 73 39 97 18 97 5 74 1 50 5 39Z", ink) +
    face +
    seam("M67 39 90 28M65 64 94 58", 5) +
    line("M69 39 90 29M64 64 94 59", snow, 2.5) +
    wire(cage) +
    wire(
      "M4 61 23 63 60 58M9 74 23 77 50 76M14 84 39 86M24 39 27 54 22 63 24 78 27 91M48 36 53 59 40 77 35 92",
    ) +
    path("M60 17 69 22 69 28 59 25ZM45 22 52 18 55 25 46 25Z", ink) +
    dot(80, 40, 3.2, ink) +
    dot(78, 50, 3, ink) +
    dot(89, 68, 2.5, ink) +
    seam("M25 103 39 101M56 90 61 84M59 96 65 88", 3.5)
  );
}

// The mask, shoulders and hem share the same local coordinates. The center
// of the hem is the pivot for the lean.
export function chest() {
  return (
    rounded(
      "M-101-112Q-100-139-76-146L-34-157-4-154 31-156 75-147Q98-142 99-112L83-65 74-38 81-10Q23 14-71-3L-70-26-81-60Z",
      charcoal,
      6,
    ) +
    path(
      "M-96-118Q-95-139-72-145L-52-150-31-136-49-132-79-128ZM24-151 71-144Q89-139 91-128L54-132 22-137Z",
      "#647e8b",
    ) +
    path(
      "M-74-102-71-62-53-29-38-15-69-20-70-37-84-70ZM89-109 80-69 72-36 78-11Q32 8-42 1L6-18 41-54 47-42 65-65Z",
      dark,
    ) +
    path("M-70-30Q0-18 74-38L75-26Q22-8-70-18Z", lime) +
    line("M-68-12Q0-1 76-20", snow, 3.5) +
    path("M-57-151-32-172 13-171 33-153-19-116Z", ink) +
    path("M-42-151-29-172 10-167 12-152-19-127Z", dark) +
    line("M-56-149-19-119 31-151", lime, 6) +
    seam("M-84-101-75-84M80-103 74-86 63-72M-69-38-58-34", 4) +
    group("translate(-47 -113) skewX(-9) rotate(-3)", mark(0, 0, 82))
  );
}

// The boot, shin and top roll form one rigid leg pad. The skate is visible
// only until the inside edge rolls over onto the ice.
export const skate = () =>
  rounded("M-29-40Q-29-61 14-44L24-29 39-25Q52-19 46-12H-29L-36-20Z", dark, 5) +
  path("M-26-12H-13V-7H21L25-12H36L43-3Q39 0 29 0H-30Z", shade, ink, 3) +
  line("M5-26 13-22M16-25 24-21", snow, 3);

export function legPad() {
  return (
    rounded(
      "M-33-51Q-19-55 30-53L41-46V-5L37 9 38 83 44 103 41 121Q8 126-36 122L-43 107-40 86-43 30-39 10-42-42Z",
      snow,
      6,
    ) +
    path(
      "M-40-39-29-49-26-4-30 14-28 80-21 95-20 121-34 120-40 106-37 84-40 31-36 9Z",
      shade,
    ) +
    path("M-25 69 25 17 37 17 37 46 13 65-10 77-25 91Z", dark) +
    path("M-25 77 36 25 36 40-25 96Z", lime) +
    path("M-35 107-21 111H40V119Q11 124-32 120Z", shade) +
    path("M21-49 38-44 36-6 22-6ZM-26-13H21V-6H-26Z", shade) +
    seam(
      "M-40-4H38M-39 12H36M-38 88-20 95H39M-25-49V-5L-28 11-24 83M23-49V-4",
      3.1,
    ) +
    line("M-23 105H36M-23 3H28", shade, 4)
  );
}

export const blocker = () =>
  rounded("M-35-52-28-58H29Q37-58 37-44V45L29 56H-30L-39 45V-46Z", snow, 5) +
  path("M-36-45-26-54V34L-15 44H34L27 53H-29L-36 44Z", shade) +
  path("M-22-48H28V-29L-22 18Z", dark) +
  path("M-22 4 29-39V-24L-22 20Z", lime) +
  seam("M-24-49V36H28M-16 45H13", 3);

// Origin is the cuff, with the pocket on the forearm's positive x axis.
// The thumb board runs all the way from the wrist into the T web.
export const catcher = () =>
  rounded(
    "M-2-38Q-2-44 5-44L34-49 45-44Q75-61 103-42Q126-24 116 13Q110 41 76 53Q54 60 27 45L1 39Q-5 38-5 32Z",
    snow,
    6,
  ) +
  path("M24 27Q46 43 70 39Q99 33 114 5Q109 37 77 49Q54 57 27 42Z", shade) +
  path("M42-30Q80-51 97-36Q116-18 104 7L69 13Q61 7 42-30Z", dark, ink, 3.5) +
  line(
    "M53-29 85 7M66-33 98 3M81-35 106-9M63-7 91-36M71 5 101-26M90 7 105-9",
    "#9fbbc9",
    3.5,
  ) +
  line("M70 12 99-38", snow, 4.3) +
  seam("M36-34Q49-1 69 13L101 10M35 27Q58 27 68 14", 3.6) +
  path("M-1-37 27-39 49 0 28 36 0 33Z", dark, ink, 3) +
  path("M8-33 20-35 20 31 8 30Z", lime) +
  path("M26-25 45 0 31 27Z", shade);
