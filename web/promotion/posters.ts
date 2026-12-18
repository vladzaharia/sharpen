import { faceoff, handle, mask, skater, spray } from "./artwork-illustrations";
import {
  clean,
  type Data,
  mark,
  products,
  qr,
  teamLines,
  text,
  VIVID,
} from "./graphics";
import { lettering } from "./poster-lettering";

type Format = "poster" | "game-day" | "square" | "story";
const sizes = {
  poster: [1020, 1320],
  "game-day": [1020, 1320],
  square: [1080, 1080],
  story: [1080, 1920],
} as const;
const { ink, snow } = VIVID;
const storyHeads = {
  sharpen: ["Game", "day"],
  player: ["Pack", "your bag"],
  gameday: ["Take", "roll call"],
} as const;

// The paired sheet assigns each scan target its app colour.
function pair(app: Data["app"], width: number, y: number, bottom: number) {
  if (app !== "sharpen") return "";
  const middle = width / 2;
  return `<path d="M0 ${y}L${middle + 27} ${y - 37} ${middle - 30} ${bottom}H0Z" fill="${VIVID.player}"/>
    <path d="M${width} ${y - 66}L${middle + 43} ${y - 31} ${middle - 14} ${bottom}H${width}Z" fill="${VIVID.gameday}"/>`;
}

// The team name can wrap without displacing the permanent role label.
function masthead({ app, team }: Data, width: number, top: number) {
  const { name, audience } = products[app];
  const lines = teamLines(team);
  const line = top + (audience ? 52 : 69);
  return `<path fill="${ink}" d="M0 0H527L462 ${top + 114}H0Z"/>
    <g fill="${snow}"><g transform="translate(61 ${line - 56}) scale(4.12)">${mark(app, true)}</g>
    ${text(name, 144, line, 62, name.length * 34, "start", true)}
    ${audience ? text(audience, 146, line + 40, 28, 286) : ""}</g>
    <g fill="${ink}">${lines.map((label, i) => text(label, width - 65, top + (lines.length === 1 ? 62 : 39) + i * 42, 34, width - 604, "end")).join("")}</g>`;
}

// Positions and annotations share the outer, untransformed sheet coordinates.
function codes(data: Data, width: number, y: number, side: number) {
  const spread = width === 1080 ? 468 : 440;
  if (!data.links.some((link) => link.channel)) y += 20;
  const box = side + 48;
  return data.links
    .map(({ label, url, channel, platform }, i) => {
      const mid = width / 2 + (i - (data.links.length - 1) / 2) * spread;
      const role =
        label === products.player.name
          ? products.player.audience
          : label === products.gameday.name
            ? products.gameday.audience
            : "";
      const title =
        role && platform ? `${label} · ${platform}` : (platform ?? label);
      const lines = [role, channel ?? (platform && !role ? label : "")].filter(
        Boolean,
      );
      const base = y + side + 44;
      const h = side + 58 + (lines.length ? 8 + lines.length * 34 : 0);
      return `<g data-link-index="${i}" data-link-box="${mid - box / 2} ${y} ${box} ${h}">
      ${qr(url, mid - side / 2, y, side)}
      ${text(clean(title), mid, base, role ? 37 : 43, box, "middle")}
      ${lines.map((line, j) => text(clean(line), mid, base + 42 + j * 34, 27, box, "middle")).join("")}
    </g>`;
    })
    .join("");
}

function skating(data: Data) {
  const { app } = data;
  const c = VIVID[app];
  const [first, second] = products[app].title.split(/ (?=[^ ]+$)/);
  return `<path fill="${c}" d="M0 0H1020V1320H0Z"/>
    <path d="M-20 729L1075 378V609L-20 843Z" fill="${ink}" fill-opacity=".48"/>
    <path d="M0 687L1020 363M0 662L1020 338" stroke="${ink}" stroke-width="6"/>
    <path fill="${snow}" d="M0 810L1020 580V1320H0Z"/>
    <g fill="${ink}">${lettering(first ?? "", 66, 310, 459, 105)}
    ${lettering(second ?? "", 66, 492, 362, 131)}</g>
    ${spray(592, 806, 1.7, snow, 13)}
    ${spray(806, 829, 1, c, -8)}
    <path d="M0 898L697 840 0 919ZM205 878L882 849 340 891Z" fill="${c}"/>
    ${spray(248, 825, 0.72, c, 16)}
    <g transform="translate(46 175) scale(.93 .85)">${skater(app)}</g>
    <path d="M0 924L223 887 0 948ZM1020 765L860 806 1020 785Z" fill="${ink}"/>
    ${masthead(data, 1020, 66)}
    ${pair(app, 1020, 983, 1320)}
    ${codes(data, 1020, 858, 270)}`;
}

function gameDay(data: Data) {
  const { app } = data;
  const c = VIVID[app];
  const list = products[app].tasks
    .map((action, i) => {
      const y = 613 + i * 72;
      return `<path d="M74 ${y - 21}h25l-12 15H62Z" fill="${c}"/>
      ${text(action, 115, y, 40, 326)}`;
    })
    .join("");
  return `<path d="M0 0H1020V1320H0Z" fill="${ink}"/>
    <path d="M0 858L1020 664V1320H0ZM527 0H1020V618L461 789 527 198Z" fill="${c}"/>
    <path d="M1020 232L531 792M1020 300L583 814" fill="none" stroke="${snow}" stroke-width="22"/>
    <g transform="translate(477 206) rotate(9 300 376) scale(.86)">${mask(app)}</g>
    <g fill="${snow}">${lettering("Game", 67, 317, 429, 122)}
      <g fill="${c}">${lettering("day", 67, 503, 330, 147)}</g>
      ${list}</g>
    ${masthead(data, 1020, 66)}
    ${codes(data, 1020, 858, 270)}`;
}

function square(data: Data) {
  const { app } = data;
  const c = VIVID[app];
  return `<path d="M0 0H1080V1080H0Z" fill="${c}"/>
    <g transform="translate(540 477) scale(.95 .524)">${faceoff(app)}</g>
    <path d="M0 0H1080V313L0 335Z" fill="${c}"/>
    <g transform="rotate(-1 540 257)">${lettering(products[app].title, 533, 291, 915, 105, true)}</g>
    <path d="M0 639L1080 631V1080H0Z" fill="${ink}"/>
    ${masthead(data, 1080, 55)}
    ${pair(app, 1080, 740, 1080)}
    <g fill="${app === "sharpen" ? ink : snow}">${codes(data, 1080, 646, 270)}</g>`;
}

function story(data: Data) {
  const { app } = data;
  const c = VIVID[app];
  const [first, second] = storyHeads[app];
  return `<path fill="${c}" d="M0 0H1080V1920H0Z"/>
    <path d="M0 0H1080V98L0 207ZM0 975L1080 651V1134L0 1337Z" fill="${ink}"/>
    <path d="M0 1155L1080 941V1401L0 1476Z" fill="${snow}"/>
    <path d="M0 950L1080 624M0 112L995 0" fill="none" stroke="${ink}" stroke-width="14"/>
    ${lettering(first, 79, 544, 482, 129)}${lettering(second, 79, 712, 443, 143)}
    ${spray(600, 1179, 1.6, snow, 15)}
    ${spray(628, 1235, 1, c, 7)}
    <g transform="translate(149 174) scale(.9)">${handle(app)}</g>
    <path d="M0 1265L1080 1238V1920H0Z" fill="${c}"/>
    ${masthead(data, 1080, 262)}
    ${codes(data, 1080, 1258, 270)}
    <path d="M0 1850L1080 1714V1920H0Z" fill="${ink}"/>
    <path d="M0 1822L1080 1686" stroke="${ink}" stroke-width="12"/>`;
}

const scenes = { poster: skating, "game-day": gameDay, square, story };

export function poster(kind: Format, data: Data): string {
  const [width, height] = sizes[kind];
  const { name, title } = products[data.app];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" fill="${ink}" role="img">
    <title>${name} · ${kind === "story" ? storyHeads[data.app].join(" ") : kind === "game-day" ? "Game day" : title}</title>
    ${scenes[kind](data)}
  </svg>`;
}
