import { CANONICAL_ORIGIN } from "../../src/origin";
import { type Clock, flat, tall } from "./clock";
import {
  clean,
  climb,
  codes,
  codesHeight,
  codesWidth,
  type Data,
  SLOPE,
  sheet,
  sign,
  VIVID,
  words,
} from "./graphics";
import type { Selection } from "./links";
import scenes from "./scenes.json";
import { CAP, even, fitSize, fitWidth, measure, write } from "./type";

export type Format = "poster" | "game-day" | "square" | "story";

type Look = Clock & { field: string; fact: string };
const { ink, white } = VIVID;
const looks = {
  leave: {
    time: "8:30",
    say: "Leave now.",
    field: VIVID.player,
    figures: ink,
    words: ink,
    fact: "Stride works back from puck drop.",
  },
  goalie: {
    time: "8:52",
    say: "Your goalie just texted.",
    field: ink,
    figures: VIVID.gameday,
    words: white,
    fact: "Captains and alternates: Rally asks every goalie who can play.",
  },
  room: {
    time: "9:14",
    say: "Wrong room. Nice people.",
    field: VIVID.sharpen,
    figures: ink,
    words: ink,
    fact: "Stride for your trip. Rally for your team.",
  },
  count: {
    time: "5:00",
    say: "Nine in. Four maybes.",
    field: VIVID.gameday,
    figures: ink,
    words: ink,
    fact: "Captains and alternates: Rally counts In, Maybe and Out.",
  },
  jersey: {
    time: "9:19",
    say: "Dark. You brought white.",
    field: VIVID.player,
    figures: ink,
    words: ink,
    fact: "Stride tells you which jersey.",
  },
  drop: {
    time: "9:30",
    say: "Puck drop. Bring both gloves.",
    field: VIVID.sharpen,
    figures: ink,
    words: ink,
    fact: "Stride for your trip. Rally for your team.",
  },
} satisfies Record<string, Look>;

// The caption under a post says the same thing as the picture in it.
export const times: Record<
  "poster" | "square" | "story",
  Record<Selection, Look>
> = {
  poster: { player: looks.leave, gameday: looks.goalie, sharpen: looks.room },
  square: { player: looks.jersey, gameday: looks.goalie, sharpen: looks.drop },
  story: { player: looks.leave, gameday: looks.count, sharpen: looks.room },
};

type Sheet = {
  width: number;
  margin: number;
  bottom: number;
  side: number;
};

/** The name and one fact at the left, the codes at the right. */
function foot(
  { team, links }: Data,
  fact: string,
  onInk: boolean,
  { width, margin, bottom, side }: Sheet,
) {
  const color = onInk ? white : ink;
  const size = width / 36;
  const block = codesWidth(links.length, side);
  const top = bottom - codesHeight(links, side, size);
  const left = width - margin - block;
  const text = width / 33;
  const room = left - margin - text * 0.9;
  const cap = width / 19;
  const tile = cap * 1.42;
  const name = sign(margin, bottom - (tile - cap) / 2, cap, onInk);
  const lines = even(fact, room, text, { face: "body" });
  const last = bottom - tile - text * 0.95;
  const first = last - (lines.length - 1) * text * 1.27;
  const club = clean(team);
  const big = club ? fitSize(club, room, text * 1.6, { face: "name" }) : 0;
  const site = new URL(CANONICAL_ORIGIN).host;
  const here = measure(site, text, { face: "body" });
  return {
    svg: `${name.svg}${lines
      .map((line, i) =>
        write(line, margin, first + i * text * 1.27, text, color, {
          face: "body",
        }),
      )
      .join(
        "",
      )}${club ? write(club, margin, first - text * 1.35, big, color, { face: "name" }) : ""}${
      left - text * 0.9 - name.right > here + text
        ? write(
            site,
            left - text * 0.9,
            bottom - (tile - cap) / 2,
            text,
            color,
            { face: "body", align: "end" },
          )
        : ""
    }${codes(links, { right: width - margin, top, side, size, ink: color })}`,
    /** The lowest slope that clears both, where it meets the left edge. */
    clear:
      Math.min(
        top + SLOPE * left,
        first - text * CAP - (club ? text * 1.35 + big * 0.2 : 0),
      ) -
      width * 0.026,
  };
}

const told = ({ team, links }: Data) =>
  [
    clean(team),
    ...links.map((link) => {
      const { title, detail } = words(link);
      return detail ? `${title}, ${detail}` : title;
    }),
  ]
    .filter(Boolean)
    .join(". ");

/* ---------- the hole: what should hang there, and does not ---------- */

const holes = {
  player: {
    field: ink,
    paint: VIVID.player,
    say: "Bring both gloves.",
    fact: "Stride lists your bag, your jersey and your duties.",
  },
  gameday: {
    field: VIVID.gameday,
    paint: VIVID.gameday,
    say: "Nine in. Need ten.",
    fact: "Captains and alternates: Rally shows who’s in, days before the ice does.",
  },
  sharpen: {
    field: VIVID.sharpen,
    paint: VIVID.sharpen,
    say: "Dark. You brought white.",
    fact: "Stride for your trip. Rally for your team.",
  },
};

const paths = (list: string[][], line: string) =>
  list
    .map(
      ([kind, d]) => `<path fill="${kind === "line" ? line : ink}" d="${d}"/>`,
    )
    .join("");

function gloves(line: string) {
  const { art, hole } = scenes.gloves;
  return `${paths(art, line)}<path fill="${white}" d="${hole}"/>`;
}

// Three rows of sweaters on their hooks, the back row first. One is missing.
const COLUMN = 211.1;
const ROW = 185.8;
const FLOOR = 493;
const rail = [
  [
    [-2, 88],
    [2, 71],
    [-1, 8],
    [1, 46],
    [0, 19],
  ],
  [
    [-1.5, 17],
    [1.5, 23],
    [0.5, 9],
  ],
  [
    [-2, 27],
    [2, 14],
    [-1, 31],
    [1, 5],
    [0, 12],
  ],
] as const;

function sweaters(line: string) {
  const { sweater, hole } = scenes.sweaters;
  const one = paths(sweater, line);
  const rows = rail
    .map((row, i) =>
      row
        .map(([column, number]) => {
          const dx = column * COLUMN;
          const dy = -(2 - i) * ROW - dx * SLOPE;
          return `<g transform="translate(${dx.toFixed(1)} ${dy.toFixed(1)})">${one}${climb(
            write(String(number), 306, 474, 104, line, {
              align: "middle",
              width: 80,
            }),
          )}</g>`;
        })
        .join(""),
    )
    .map((row, i) =>
      i === 1 ? `${row}<path fill="${white}" d="${hole}"/>` : row,
    )
    .join("");
  return `${climb(`<path fill="${ink}" d="M-200-900H900V${FLOOR}H-200z"/>`)}${rows}`;
}

function gameDay(data: Data) {
  const { app } = data;
  const { field, paint, say, fact } = holes[app];
  const width = 1020;
  const height = data.paper === "a4" ? 1470 : 1320;
  const margin = 54;
  const onInk = field === ink;
  const under = foot(data, fact, onInk, {
    width,
    margin,
    bottom: height - margin,
    side: data.links.length === 1 ? 232 : 204,
  });
  const room = width - 2 * margin;
  const size = fitSize(say, room, 150);
  const tail = /[gjpqy,]/.test(say) ? size * 0.16 : 0;
  const base = under.clear - tail;
  // The scene stands on the headline. Its own floor is known in its own units.
  const floor = base - size * CAP - width * 0.03;
  const bottom = app === "player" ? 558 : 566;
  const scale = Math.max(width / 612, floor / bottom);
  const x = (width - 612 * scale) / 2;
  const y = floor - scale * bottom - SLOPE * x;
  return sheet(
    `${say} ${fact} ${told(data)}`,
    width,
    height,
    field,
    `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${scale.toFixed(4)})">${app === "player" ? gloves(paint) : sweaters(paint)}</g>${climb(
      write(say, margin, base, size, onInk ? white : ink, {
        width: fitWidth(say, room, size),
        room,
      }),
    )}${under.svg}`,
  );
}

const formats = {
  poster: { width: 1020, height: 1320, margin: 54, top: 54, bottom: 1266 },
  square: { width: 1080, height: 1080, margin: 54, top: 54, bottom: 1026 },
  // A phone's own buttons cover the first and last sixth of a story.
  story: { width: 1080, height: 1920, margin: 60, top: 262, bottom: 1566 },
};

export function poster(kind: Format, data: Data): string {
  if (kind === "game-day") return gameDay(data);
  const look = times[kind][data.app];
  const { width, height, margin, top, bottom } = formats[kind];
  const more = kind === "poster" && data.paper === "a4" ? 150 : 0;
  const under = foot(data, look.fact, look.field === ink, {
    width,
    margin,
    bottom: bottom + more,
    side: (data.links.length === 1 ? 232 : 204) * (kind === "poster" ? 1 : 1.1),
  });
  const draw = kind === "square" ? flat : tall;
  return sheet(
    `${look.time} PM. ${look.say} ${look.fact} ${told(data)}`,
    width,
    height + more,
    look.field,
    draw(look, {
      left: margin,
      right: width - margin,
      top,
      bottom: under.clear,
    }) + under.svg,
  );
}
