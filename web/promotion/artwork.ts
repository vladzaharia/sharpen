import {
  APP_MARK_ACCENTS,
  APP_SNOW,
  APP_THEME,
} from "../../src/core/app-names";
import { type Kit, puck, skate, sweater } from "./artwork-illustrations";
import {
  type Data,
  destinations,
  header,
  mark,
  products,
  text,
} from "./graphics";

const sheets = {
  poster: [1020, 1320],
  "game-day": [1020, 1320],
  card: [1050, 600],
  square: [1080, 1080],
  story: [1080, 1920],
} as const;
export type Artwork = keyof typeof sheets;
function onIce(kit: Kit, x: number, y: number, scale: number) {
  return `<g transform="translate(${x} ${y}) scale(${scale})">
    <circle cx="35" cy="-14" r="203" stroke="${kit.accent}" stroke-width="37" fill="none"/>
    <g transform="rotate(-12)">
      <path d="M-905 -12H-118M-900 29H-186M-900 161H-60M166 197H780" stroke="${kit.accent}" stroke-width="12"/>
      <path d="M-610 185H-225M-302 211H-163M193 222H704M310 236H610" stroke="#95a5ad" stroke-width="4"/>
      <g transform="translate(-412 -258)">${skate(kit)}</g>
    </g>
  </g>`;
}

function gameDay(data: Data, kit: Kit) {
  const steps = products[data.app].tasks
    .map((task, i) => {
      const y = 481 + i * 117;
      return `<circle cx="81" cy="${y - 15}" r="14" fill="${kit.accent}" stroke="${APP_THEME}" stroke-width="7"/>
    ${text(task, 119, y, 43, 321)}`;
    })
    .join("");
  return `${text("Game day", 56, 298, 147, 785, "start", true)}
    <path d="M81 466V700" stroke="${kit.accent}" stroke-width="4"/>${steps}
    <g transform="translate(744 581) rotate(8) scale(.848) translate(-300 -310)">${sweater(kit)}</g>`;
}

export function artwork(kind: Artwork, data: Data): string {
  const [width, height] = sheets[kind];
  const { app, links } = data;
  const { name, title } = products[app];
  const dark = kind === "game-day" || kind === "square" || kind === "card";
  const kit = {
    accent: APP_MARK_ACCENTS[app === "sharpen" ? "launcher" : app].snow,
    crest: mark(app, true),
  };
  const single = links.length === 1;
  let scene: string;
  switch (kind) {
    case "card":
      scene =
        `<g transform="translate(${single ? 312 : 231} 310) scale(${single ? 0.946 : 0.64})">${puck(kit)}</g>` +
        destinations(
          links,
          single ? 790 : 723,
          single ? 164 : 188,
          single ? 316 : 270,
          292,
          36,
        );
      break;
    case "poster":
      scene =
        text(title, 56, 271, 119, 892, "start", true) +
        onIce(kit, 514, 566, 1.06) +
        destinations(links, 510, 878, single ? 318 : 310, 420, 43);
      break;
    case "game-day":
      scene =
        gameDay(data, kit) +
        destinations(links, 510, 894, single ? 300 : 294, 420, 43);
      break;
    case "square":
      scene =
        text(title, 62, 271, 126, 942, "start", true) +
        `<g transform="translate(545 436)">${puck(kit)}</g>` +
        destinations(links, 540, 694, 270, 370, 41);
      break;
    case "story":
      scene =
        text(title, 67, 469, 134, 941, "start", true) +
        onIce(kit, 540, 845, 1.27) +
        destinations(links, 540, 1250, single ? 344 : 332, 440, 48);
      break;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" fill="${dark ? APP_SNOW : APP_THEME}">
    <title>${name} · ${kind === "game-day" ? "Game day" : title}</title>
    <rect width="${width}" height="${height}" fill="${dark ? APP_THEME : "#fff"}"/>
    ${header(data, dark, kind === "card" ? 42 : 61, kind === "story" ? 279 : 112, width)}
    ${scene}
  </svg>`;
}
