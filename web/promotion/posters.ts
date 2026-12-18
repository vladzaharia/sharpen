import { equipment } from "./equipment";
import {
  channelName,
  club,
  type Data,
  downloadLabel,
  icon,
  mark,
  products,
  qr,
  sheet,
  target,
  text,
  VIVID,
} from "./graphics";
import type { Link, Selection } from "./links";

const sizes = {
  poster: [1020, 1320],
  "game-day": [1020, 1320],
  square: [1080, 1080],
  story: [1080, 1920],
} as const;
type Format = keyof typeof sizes;
const { ink, snow } = VIVID;

// Keep the final word of each card question on a line of its own.
const question = (app: Selection) => products[app].title.split(/ (?=\S+$)/);
const squareHeads = {
  player: ["Dark or", "light?"],
  gameday: ["Need a", "goalie?"],
  sharpen: ["When’s", "puck drop?"],
} as const;
const gameDay = {
  player: "Which room?",
  gameday: "Who’s here?",
  sharpen: squareHeads.sharpen.join(" "),
} as const;
const actions = {
  player: ["Allow time to drive,", "park and change."],
  gameday: ["Check replies.", "Ask a sub."],
  sharpen: products.sharpen.tasks,
};

function header({ app, team }: Data, width: number, y: number, dark = false) {
  const { name, audience } = products[app];
  const logo = dark
    ? `<g transform="translate(53 ${y + 2}) scale(5.2)">${mark(app, true)}</g>`
    : icon(app, 56, y, 94);
  return `${logo}
  ${text(name, 168, y + (audience ? 52 : 72), 68, 308, "start", true)}
  ${audience ? text(audience, 170, y + 96, 34, 366) : ""}
  ${club(team, width - 56, y + 58, 33, width - 624)}`;
}

function lines(
  copy: readonly string[],
  y: number,
  size: number,
  leading: number,
  x = 51,
) {
  return copy
    .map((line, i) => text(line, x, y + leading * i, size, 952, "start", true))
    .join("");
}

function destination(link: Link) {
  const { label, platform, channel } = link;
  const role =
    label === products.player.name
      ? "player"
      : label === products.gameday.name
        ? "gameday"
        : null;
  if (role) {
    return {
      title: platform ? `${label} · ${platform}` : `${label} guide`,
      detail: products[role].audience,
      channel: channelName(channel ?? ""),
      role,
    } as const;
  }
  return { ...downloadLabel(link), channel: "", role };
}

// A single destination runs across the sheet. Two codes share equal columns,
// with the same touch area for each role regardless of its store availability.
function codes(
  data: Data,
  width: number,
  y: number,
  side: number,
  dark = true,
) {
  const spacing = width === 1020 ? 468 : 496;
  const box = spacing - 22;
  return data.links
    .map((link, index) => {
      const { title, detail, channel, role } = destination(link);
      const color = dark ? VIVID[role ?? data.app] : ink;
      const body = dark ? snow : ink;
      if (data.links.length === 1) {
        const single = side + 42;
        const left = (width - 788) / 2;
        const x = left + single + 56;
        const top = y + 16;
        const base = top + single / 2 + (detail ? 0 : 25) - (channel ? 31 : 0);
        return target(
          index,
          left,
          top,
          width - left - 50,
          single,
          qr(link.url, left, top, single) +
            text(title, x, base, role ? 52 : 76, 400, "start", true, color) +
            (detail
              ? text(
                  detail,
                  x,
                  base + 65,
                  role ? 37 : 45,
                  408,
                  "start",
                  false,
                  body,
                )
              : "") +
            (channel
              ? text(channel, x, base + 117, 35, 408, "start", false, body)
              : ""),
        );
      }
      const mid = (width - spacing) / 2 + spacing * index;
      const base = y + side + 59;
      const bottom = base + (detail ? 43 : 0) + (channel ? 38 : 0) + 15;
      return `<g fill="${body}">${target(
        index,
        mid - box / 2,
        y,
        box,
        bottom - y,
        qr(link.url, mid - side / 2, y, side) +
          text(title, mid, base, role ? 47 : 54, box, "middle", true, color) +
          (detail ? text(detail, mid, base + 43, 35, box, "middle") : "") +
          (channel ? text(channel, mid, base + 81, 31, box, "middle") : ""),
      )}</g>`;
    })
    .join("");
}

function object(app: Selection, left: number, top: number, size: number) {
  return equipment(app, left, top, size, size);
}

function band(kind: Format, top: number, color: string) {
  const [width, height] = sizes[kind];
  return `<rect y="${top}" width="${width}" height="${height - top}" fill="${color}"/>`;
}

// The equipment overlaps the boundary, keeping the QR quiet zones clear.
function hero(data: Data) {
  const { app } = data;
  const paired = app === "sharpen";
  const captain = app === "gameday";
  const heading = paired
    ? lines(question(app), 302, 152, 143)
    : captain
      ? lines(question(app), 338, 206, 188)
      : lines(question(app), 316, 162, 156);
  const picture = captain
    ? object(app, 468, 352, 506)
    : paired
      ? object(app, 555, 471, 387)
      : object(app, 583, 446, 404);
  return `${band("poster", paired ? 806 : 762, ink)}
   ${header(data, 1020, 49)}
   ${heading}
   ${lines(actions[app], captain ? 633 : 612, captain ? 56 : 47, 62, 57)}
   ${picture}
   ${codes(data, 1020, 856, 282)}`;
}

function rink(data: Data) {
  const { app } = data;
  const paired = app === "sharpen";
  const { tasks } = products[app];
  const color = VIVID[app];
  const inside = paired
    ? `${object("player", 66, 318, 417)}${object("gameday", 543, 318, 417)}
       ${tasks.map((line, i) => text(line, 276 + 468 * i, 775, 44, 435, "middle", true)).join("")}`
    : `${object(app, 23, 344, 497)}
       ${tasks
         .map((task, i) => {
           const y = 474 + i * 102;
           return `${i ? `<path d="M537 ${y - 66}h425" stroke="${color}" stroke-width="2"/>` : ""}
           ${text(task, 536, y, 42, 431, "start", true)}`;
         })
         .join("")}`;
  return `${band("game-day", paired ? 806 : 753, color)}
   <g fill="${snow}">${header(data, 1020, 49, true)}
   <g fill="${color}">${text(gameDay[app], 50, paired ? 286 : 328, paired ? 98 : 143, 930, "start", true)}</g>
   ${inside}</g>
   ${codes(data, 1020, 856, 282, false)}`;
}

function square(data: Data) {
  const { app } = data;
  const paired = app === "sharpen";
  const action = paired
    ? lines(actions.sharpen, 491, 39, 48, 57)
    : text(
        app === "player" ? "Check your jersey." : "Ask a sub.",
        58,
        550,
        45,
        460,
        "start",
        true,
      );
  return `${band("square", 583, ink)}
   ${header(data, 1080, 46)}
   ${lines(squareHeads[app], paired ? 288 : 324, paired ? 108 : 142, paired ? 102 : 132)}
   ${action}
   ${paired ? object(app, 660, 180, 370) : object(app, 558, 154, 475)}
   ${codes(data, 1080, 638, 254)}`;
}

function story(data: Data) {
  const { app } = data;
  const paired = app === "sharpen";
  const captain = app === "gameday";
  return `${band("story", 1080, ink)}
  ${header(data, 1080, 235)}
  ${lines(question(app), paired ? 526 : 550, paired ? 162 : 188, paired ? 154 : 175)}
  ${lines(actions[app], 883, paired ? 49 : 51, 66, 58)}
  ${captain ? object(app, 486, 612, 568) : object(app, 563, 750, 443)}
  ${codes(data, 1080, 1200, 282)}`;
}

const layouts = { poster: hero, "game-day": rink, square, story };

export function poster(kind: Format, data: Data): string {
  const [w, h] = sizes[kind];
  const { app } = data;
  const title =
    kind === "square"
      ? squareHeads[app].join(" ")
      : kind === "game-day"
        ? gameDay[app]
        : products[app].title;
  return sheet(
    `${products[app].name} · ${title}`,
    w,
    h,
    kind === "game-day" ? ink : VIVID[app],
    layouts[kind](data),
  );
}
