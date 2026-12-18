import { encode } from "uqr";
import sharpen from "../../assets/interface/slot-cut.svg?raw";
import gameday from "../../public/app-icons/gameday/snow.svg?raw";
import player from "../../public/app-icons/player/snow.svg?raw";
import {
  APP_MARK_ACCENTS,
  APP_NAMES,
  APP_SNOW,
  APP_THEME,
} from "../../src/core/app-names";
import { type Kit, puck, skate, sweater } from "./artwork-illustrations";

const sheets = {
  poster: [1020, 1320],
  "game-day": [1020, 1320],
  card: [1050, 600],
  square: [1080, 1080],
  story: [1080, 1920],
} as const;
export type Artwork = keyof typeof sheets;
type Data = {
  app: "sharpen" | "player" | "gameday";
  team: string;
  links: readonly {
    label: string;
    url: string;
    platform?: "iPhone" | "Android";
    channel?: string;
  }[];
};

const products = {
  sharpen: {
    source: sharpen,
    name: "Sharpen",
    audience: "",
    title: "Hockey apps",
    tasks: ["Team schedule", "Rink directions", "Game reports"],
  },
  player: {
    source: player,
    name: APP_NAMES.player,
    audience: "Players",
    title: "Plan your trip",
    tasks: ["Pack your bag", "Find the rink", "Log a skate"],
  },
  gameday: {
    source: gameday,
    name: APP_NAMES.gameday,
    audience: "Captains & alternates",
    title: "Set the lineup",
    tasks: ["Set the lineup", "Take roll call", "Save the score"],
  },
};

// Keep the official 16-unit paths. No nested document, styles or repeated IDs.
export function mark(app: Data["app"], dark: boolean) {
  const paths = [...products[app].source.matchAll(/\bd="([a-z\d., -]+)"/gi)];
  const colors = APP_MARK_ACCENTS[app === "sharpen" ? "launcher" : app];
  return paths
    .map(([, path], i) => {
      const fill =
        i === paths.length - 1
          ? dark
            ? colors.snow
            : colors.ink
          : dark
            ? APP_SNOW
            : APP_THEME;
      return `<path fill="${fill}" fill-rule="evenodd" d="${path}"/>`;
    })
    .join("");
}

// XML 1.0 excludes lone surrogates and control characters. User text only
// appears in text nodes, including when the SVG is downloaded and reopened.
function clean(value: string) {
  return value
    .replace(/\s+/gu, " ")
    .replace(/[^\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replace(/[\u202a-\u202e\u2066-\u2069]/gu, "")
    .trim();
}
function xmlText(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function text(
  value: string,
  x: number,
  y: number,
  size: number,
  width: number,
  align: "middle" | "start" | "end" = "start",
  display = false,
) {
  const face = display
    ? "system-ui, Arial, sans-serif"
    : "Helvetica Neue, Arial, sans-serif";
  const em = Array.from(value).reduce(
    (sum, char) =>
      sum +
      (/[^ -~]|[WMw@]/u.test(char) ? 1 : /[ ilI.]/.test(char) ? 0.32 : 0.62),
    0,
  );
  const fit =
    display || em * size > width
      ? ` textLength="${width}" lengthAdjust="spacingAndGlyphs"`
      : "";
  return `<text x="${x}" y="${y}" text-anchor="${align}" font-family="${face}" font-size="${size}" font-weight="${display ? 810 : 700}" letter-spacing="${display ? -0.023 : -0.014}em"${fit}>${xmlText(value)}</text>`;
}

function teamLines(team: string) {
  const value = clean(team);
  if (!value) return [];
  // Prefer the word break nearest the middle. A single long word can
  // break between graphemes without splitting an accent or joined character.
  const glyphs = Array.from(
    new Intl.Segmenter().segment(value),
    ({ segment }) => segment,
  );
  if (glyphs.length <= 26) return [value];
  const middle = Math.floor(glyphs.length / 2);
  const spaces = glyphs.flatMap((glyph, i) => (glyph === " " ? [i] : []));
  const near = spaces.sort(
    (a, b) => Math.abs(a - middle) - Math.abs(b - middle),
  )[0];
  const split = near && Math.abs(near - middle) <= 7 ? near : middle;
  return [
    glyphs.slice(0, split).join("").trim(),
    glyphs.slice(split).join("").trim(),
  ];
}

export function header(
  data: Data,
  dark: boolean,
  x: number,
  y: number,
  width: number,
) {
  const { name, audience } = products[data.app];
  const lines = teamLines(data.team);
  if (audience && lines.length < 2 && !lines.includes(audience))
    lines.push(audience);
  const labels = lines.map((value, i) =>
    text(
      value,
      width - x,
      lines.length === 2 ? y - 35 + i * 40 : y - 6,
      lines.length === 2 ? 30 : 34,
      width - 2 * x - 405,
      "end",
    ),
  );
  return `<g transform="translate(${x} ${y - 60}) scale(4.25)">${mark(data.app, dark)}</g>
    ${text(name, x + 80, y, 64, name.length * 34, "start", true)}
    ${labels.join("")}`;
}

// Four white modules of quiet space survive a dark background and a crop.
// Join adjacent modules to avoid white seams when rasterized between pixels.
export function qr(url: string, x: number, y: number, side: number) {
  const { data, size } = encode(url, { border: 4, ecc: "M" });
  let path = "";
  data.forEach((row, j) => {
    for (let i = 0; i < size; i++) {
      if (!row[i]) continue;
      const start = i;
      while (row[i + 1]) i++;
      const length = i - start + 1;
      path += `M${start} ${j}h${length}v1h-${length}z`;
    }
  });
  // Prefer whole modules at full and half size. If that would shrink
  // the code too far, try full size alone before fractional spacing.
  const pitch = side / size;
  const whole = Math.floor(pitch);
  const even = whole - (whole % 2);
  const unit = [even, whole].find((step) => step >= pitch * 0.9) ?? pitch;
  const inset = (side - unit * size) / 2;
  return `<rect x="${x}" y="${y}" width="${side}" height="${side}" fill="#fff"/>
    <path transform="translate(${x + inset} ${y + inset}) scale(${unit})"
      shape-rendering="crispEdges" d="${path}" fill="#000"/>`;
}

function destinations(
  links: Data["links"],
  center: number,
  y: number,
  side: number,
  spacing: number,
  size: number,
) {
  return links
    .map(({ label, url, platform, channel }, i) => {
      const mid = center + (i - (links.length - 1) / 2) * spacing;
      const x = mid - side / 2;
      const role =
        label === APP_NAMES.player
          ? products.player.audience
          : label === APP_NAMES.gameday
            ? products.gameday.audience
            : "";
      const name = role && platform ? `${label} · ${platform}` : label;
      const font = role ? Math.min(size, Math.round(side * 0.118)) : size;
      const sub = Math.round(side * 0.1);
      const baseline = y + side + Math.round(font * 1.32);
      const second = baseline + Math.round(sub * 1.25);
      const height = (role ? second : baseline) - y + Math.ceil(font * 0.32);
      return `<g data-link-index="${i}" data-link-box="${x} ${y} ${side} ${height}">
      ${qr(url, x, y, side)}
      ${text(clean(name), mid, baseline, font, side, "middle")}
      ${role ? `<g fill-opacity=".8">${text(clean(channel ?? role), mid, second, sub, side, "middle")}</g>` : ""}
    </g>`;
    })
    .join("");
}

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
