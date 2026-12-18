import { equipment } from "./equipment";
import {
  clean,
  club,
  type Data,
  icon,
  mark,
  products,
  qr,
  sheet,
  text,
  VIVID,
} from "./graphics";
import type { Selection } from "./links";

const sizes = {
  poster: [1020, 1320],
  "game-day": [1020, 1320],
  square: [1080, 1080],
  story: [1080, 1920],
} as const;
type Format = keyof typeof sizes;
const { ink, snow } = VIVID;

const headlines = {
  player: ["When do", "I leave?"],
  gameday: ["Who’s", "in?"],
  sharpen: ["Hockey", "apps"],
} as const;
const squareHeads = {
  player: ["Dark or", "light?"],
  gameday: ["Need a", "goalie?"],
  sharpen: ["Game", "day"],
} as const;
const actions = {
  player: ["Plan your drive", "and time to change."],
  gameday: ["Check replies", "and find a sub."],
  sharpen: ["Check your game", "or run the bench."],
} as const;

function header({ app, team }: Data, width: number, y: number, dark: boolean) {
  const { name, audience } = products[app];
  const logo = dark
    ? `<g transform="translate(64 ${y + 7}) scale(4.6)">${mark(app, true)}</g>`
    : icon(app, 64, y, 90);
  return `${logo}
  ${text(name, 174, y + (audience ? 53 : 69), 64, 301, "start", true)}
  ${audience ? text(audience, 176, y + 94, 29, 319) : ""}
  ${club(team, width - 64, y + 57, 31, width - 582)}`;
}

function heading(
  lines: readonly string[],
  y: number,
  size: number,
  color: string,
) {
  return `<g fill="${color}">${lines.map((line, i) => text(line, 61, y + size * i * 0.93, size, 920, "start", true)).join("")}</g>`;
}

function codeLabel({ label, platform, channel }: Data["links"][number]) {
  const role =
    label === products.player.name
      ? "player"
      : label === products.gameday.name
        ? "gameday"
        : null;
  if (role)
    return {
      name: platform ? `${label} · ${platform}` : `${label} guide`,
      details: [products[role].audience, ...(channel ? [channel] : [])],
    };
  return {
    name: platform ?? label,
    details: platform
      ? [label === "Android download" ? "Download" : label]
      : [],
  };
}

function codes({ links }: Data, width: number, y: number, side: number) {
  const spacing = width === 1020 ? 438 : 468;
  const box = spacing - 48;
  return links
    .map((link, i) => {
      const mid = width / 2 + (i - (links.length - 1) / 2) * spacing;
      const { name, details } = codeLabel(link);
      const base = y + side + 52;
      const height = base + details.length * 35 + 14 - y;
      return `<g data-link-index="${i}" data-link-box="${mid - box / 2} ${y} ${box} ${height}">
     ${qr(link.url, mid - side / 2, y, side)}
     ${text(clean(name), mid, base, 41, box, "middle", true)}
     ${details.map((line, i) => text(clean(line), mid, base + 36 + 35 * i, 28, box, "middle")).join("")}
    </g>`;
    })
    .join("");
}

function object(app: Selection, left: number, top: number, size: number) {
  return equipment(app, left, top, size, size);
}

function print(data: Data, alternate: boolean) {
  const { app } = data;
  const dark = alternate;
  const color = VIVID[app];
  const foreground = dark ? snow : ink;
  const lines = alternate ? ["Game", "day"] : headlines[app];
  const description = alternate ? products[app].tasks : actions[app];
  const side = 284;
  return `<g fill="${foreground}">
   ${header(data, 1020, 62, dark)}
   ${heading(lines, 355, 143, dark ? color : ink)}
   ${description.map((line, i) => text(line, 67, 618 + i * 59, 40, 422)).join("")}
   ${
     !dark && app === "player"
       ? object(app, 574, 437, 396)
       : dark && app === "sharpen"
         ? object("gameday", 565, 211, 445) + object("player", 433, 509, 330)
         : object(app, 482, 349, 490)
   }
   ${codes(data, 1020, 852, side)}
 </g>`;
}

function square(data: Data) {
  const { app } = data;
  return `${header(data, 1080, 60, false)}
   ${heading(squareHeads[app], 350, 124, ink)}
   ${object(app, 574, 174, 455)}
   ${codes(data, 1080, 645, 254)}`;
}

function story(data: Data) {
  const { app } = data;
  return `${header(data, 1080, 239, false)}
  ${heading(app === "sharpen" ? squareHeads.sharpen : headlines[app], 547, 160, ink)}
  ${app === "player" ? object(app, 298, 715, 475) : object(app, 450, 615, 576)}
  ${codes(data, 1080, 1210, 274)}`;
}

export function poster(kind: Format, data: Data): string {
  const [w, h] = sizes[kind];
  const dark = kind === "game-day";
  const body =
    kind === "story"
      ? story(data)
      : kind === "square"
        ? square(data)
        : print(data, dark);
  const title =
    kind === "square" || (kind === "story" && data.app === "sharpen")
      ? squareHeads[data.app].join(" ")
      : dark
        ? "Game day"
        : products[data.app].title;
  return sheet(
    `${products[data.app].name} · ${title}`,
    w,
    h,
    dark ? ink : VIVID[data.app],
    body,
  );
}
