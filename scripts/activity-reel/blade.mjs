import {
  at,
  group,
  iceLine,
  ink,
  lime,
  line,
  oval,
  path,
  rect,
  repeat,
  silver,
  snow,
  steel,
} from "./arena.mjs";
import { charcoal, dark, shade } from "./equipment.mjs";

// Three-quarter ice-level view. A single key on the tape shows the face
// rolling closed. The puck runs off the toe, towards the upper right.
const stick =
  path(
    "M-236-662H-187L57-113Q64-103 78-103L369-133Q413-137 414-92L410-76Q397-38 301-26L75-3Q32 3 17-46Z",
    dark,
    ink,
    8,
  ) +
  path("M-236-662H-218L31-66Q43-18 88-20L59-9Q34-6 19-48Z", iceLine) +
  path("M-107-407L-69-369 23-171-20-201Z", lime) +
  path("M-64-414L-40-360-78-397-101-451Z", snow) +
  path("M80-107L365-137Q416-143 416-96Q414-46 302-28L99-4Z", snow, ink, 7) +
  path("M99-22L290-43Q395-54 411-102Q429-56 304-28L101-7Z", shade) +
  repeat(6, (i) =>
    at(120 + 45 * i, -110 - i * 4.6, 1, line("M0 0l19 94", silver, 3)),
  ) +
  line("M102-8 288-30Q362-37 397-66", ink, 7);
const rubber =
  path("M-92-12V22C-89 66 89 66 92 22V-12Z", ink) +
  oval(0, -12, 92, 37, charcoal, ink, 7) +
  oval(0, -13, 74, 27, steel) +
  line("M-76-22Q-55-45 22-40", silver, 4) +
  repeat(7, (i) => line(`M${-73 + i * 8} ${15 + i * 2}l6 10`, charcoal, 3));
const zone =
  rect(0, 0, 1024, 576, "#e5f0f5") +
  path("M0 0H1024V41L0 115Z", shade) +
  path("M276 576 724 0H773L465 576Z", "#7ab5d5") +
  path("M-10 215C150 91 550 41 1038 64", "none", "#cc6766", 14) +
  line("M74 213L171 245M194 178L280 208", "#cc6766", 14);

export function release(frame, smooth) {
  const load = smooth(frame, -3, 11);
  const strike = smooth(frame, 11, 24);
  const flight = Math.max(0, frame - 17);
  const x = 180 - 60 * load + 294 * strike;
  const y = 496 + 30 * load - 161 * strike;
  const roll = 6 * load - 14 * strike;
  return (
    zone +
    at(584 + 39 * flight, 307 - 24 * flight, 1 - 0.052 * flight, rubber) +
    at(x, y, 1, group(`rotate(${roll})`, stick))
  );
}
