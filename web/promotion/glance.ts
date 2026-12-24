import { band, climb, VIVID } from "./graphics";
import type { Product } from "./links";
import { CAP, fitSize, write } from "./type";

/* What the phone shows: one field, one thing on it, the cut, what is next. */

// Lucide, 24 units, stroked.
const icons = {
  pin: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  room: '<path d="M10 21H2"/><path d="M10 3H7a2 2 0 0 0-2 2v16"/><path d="M14 12h.01"/><path d="M19 21V5a2 2 0 0 0-1.675-1.974l-6.163-1.013A1 1 0 0 0 10 3v18a1 1 0 0 0 1.124.992z"/><path d="M22 21h-3"/>',
  jersey:
    '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  beer: '<path d="M17 11h1a3 3 0 0 1 0 6h-1"/><path d="M9 12v6"/><path d="M13 12v6"/><path d="M14 7.5c-1 0-1.44.5-3 .5s-2-.5-3-.5-1.72.5-2.5.5a2.5 2.5 0 0 1 0-5c.78 0 1.57.5 2.5.5S9.44 2 11 2s2 1.5 3 1.5 1.72-.5 2.5-.5a2.5 2.5 0 0 1 0 5c-.78 0-1.5-.5-2.5-.5"/><path d="M5 8v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/>',
  pucks:
    '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><polyline points="3.29 7 12 12 20.71 7"/><path d="m7.5 4.27 9 5.15"/>',
  parking:
    '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
};

export type Glance = {
  paint: string;
  lede: string;
  word: string;
  facts?: readonly (readonly [keyof typeof icons, string])[];
  next?: string;
  /** Something is missing: the word is lit on black, over a line of paint. */
  lit?: boolean;
};

export function glance(
  x: number,
  y: number,
  width: number,
  height: number,
  { paint, lede, word, facts = [], next = "", lit = false }: Glance,
) {
  const id = `glance-${Math.round(x)}-${Math.round(y)}`;
  const k = width / 440;
  const cut = height - (next ? 52 : 8) * k;
  const room = facts.length ? width - 214 * k : width - 44 * k;
  const tall = /^[\d:]+$/.test(word) ? 104 : 88;
  const size = fitSize(word, room, Math.min(tall * k, (cut - 58 * k) / CAP));
  const ink = lit ? VIVID.white : VIVID.ink;
  const base = cut - 17 * k;
  return `<g transform="translate(${x} ${y})"><clipPath id="${id}"><rect width="${width}" height="${height}" rx="${24 * k}"/></clipPath><g clip-path="url(#${id})">
    ${band(lit ? -height : cut - 2, height * 2, VIVID.ink, width)}
    ${band(lit ? cut - 7 * k : -height, cut, paint, width)}
    ${climb(
      write(
        lede,
        22 * k,
        base - size * CAP - 14 * k,
        25 * k,
        lit ? paint : ink,
        { face: "name" },
      ) +
        write(word, 21 * k, base, size, ink) +
        (next
          ? write(next, 22 * k, cut + 33 * k, 20.5 * k, VIVID.white, {
              face: "body",
            })
          : ""),
    )}
    ${facts
      .map(
        ([icon, fact], i) =>
          `<g transform="translate(${width - 186 * k} ${(18 + i * 32) * k}) scale(${((23 * k) / 24).toFixed(3)})" fill="none" stroke="${ink}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${icons[icon]}</g>${write(fact, width - 156 * k, (37 + i * 32) * k, 20.5 * k, ink, { face: "body" })}`,
      )
      .join("")}</g></g>`;
}

/** The same game in both apps, at three moments. */
export const moments: readonly {
  at: string;
  where: string;
  player: Glance;
  gameday: Glance;
}[] = [
  {
    at: "7:30",
    where: "At home",
    player: {
      paint: VIVID.player,
      lede: "Leave",
      word: "8:30",
      facts: [
        ["jersey", "Dark"],
        ["pucks", "Pucks"],
      ],
      next: "Arrive 9:00, dressed 9:20",
    },
    gameday: {
      paint: VIVID.gameday,
      lede: "To reply",
      word: "1 player",
      facts: [["clock", "9:30 PM"]],
      next: "11 in, 1 goalie",
    },
  },
  {
    at: "8:50",
    where: "On the way",
    player: {
      paint: VIVID.player,
      lede: "Arrive",
      word: "9:00",
      facts: [
        ["pin", "Rink 2"],
        ["room", "Room 3"],
      ],
      next: "Dressed 9:20, puck drop 9:30",
    },
    gameday: {
      paint: VIVID.gameday,
      lede: "Here",
      word: "4 of 12",
      facts: [
        ["clock", "9:30 PM"],
        ["pin", "Rink 2"],
      ],
      next: "Goalie not marked",
    },
  },
  {
    at: "9:18",
    where: "At the rink",
    player: {
      paint: VIVID.player,
      lede: "Dressed",
      word: "9:20",
      facts: [
        ["room", "Room 3"],
        ["jersey", "Dark"],
      ],
      next: "Puck drop 9:30, home 11:15",
    },
    gameday: {
      paint: VIVID.gameday,
      lede: "To start",
      word: "1 short",
      facts: [["clock", "9:30 PM"]],
      next: "Goalie not marked",
      lit: true,
    },
  },
];

export const now: Record<Product, Glance> = {
  player: {
    paint: VIVID.player,
    lede: "Leave",
    word: "8:30",
    facts: [
      ["pin", "Rink 2"],
      ["room", "Room 3"],
      ["jersey", "Dark"],
    ],
    next: "Arrive 9:00, dressed 9:20",
  },
  gameday: {
    paint: VIVID.gameday,
    lede: "Here",
    word: "4 of 12",
    facts: [
      ["clock", "9:30 PM"],
      ["pin", "Rink 2"],
    ],
    next: "Goalie not marked",
  },
};
