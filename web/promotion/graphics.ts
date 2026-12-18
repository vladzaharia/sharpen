import { encode } from "uqr";
import {
  APP_DEFAULT_ACCENTS,
  APP_MARK_ACCENTS,
  APP_NAMES,
  APP_SNOW,
  APP_THEME,
} from "../../src/core/app-names";
import assets from "../generated/promotion-assets.json";
import type { Link, Selection } from "./links";

const { marks, archivo } = assets;
export const VIVID = {
  sharpen: APP_MARK_ACCENTS.launcher.snow,
  player: APP_DEFAULT_ACCENTS.player,
  gameday: APP_DEFAULT_ACCENTS.gameday,
  pennant: APP_MARK_ACCENTS.gameday.snow,
  ink: APP_THEME,
  snow: APP_SNOW,
} as const;

export type Data = {
  app: Selection;
  team: string;
  links: readonly Link[];
};

export const products = {
  sharpen: {
    name: "Sharpen",
    audience: "",
    title: "Playing and captaining?",
    tasks: ["Stride for your trip.", "Rally for your team."],
  },
  player: {
    name: APP_NAMES.player,
    audience: "Players",
    title: "When do I leave?",
    tasks: ["Get directions", "Find the locker room", "Check your jersey"],
  },
  gameday: {
    name: APP_NAMES.gameday,
    audience: "Captains & alternates",
    title: "Who’s in?",
    tasks: ["Mark arrivals", "Check the bench", "Confirm attendance"],
  },
};

/** Include the caption in the PDF link, in untransformed sheet coordinates. */
export function target(
  index: number,
  x: number,
  y: number,
  width: number,
  height: number,
  content: string,
) {
  return `<g data-link-index="${index}" data-link-box="${x} ${y} ${width} ${height}">${content}</g>`;
}

export function channelName(label: string) {
  return label === "Android download" ? "Download" : clean(label);
}

export function downloadLabel({ platform, label }: Link) {
  return {
    title: clean(platform ?? label),
    detail: platform ? channelName(label) : "",
  };
}

// Keep the official 16-unit paths. No nested document, styles or repeated IDs.
export function mark(app: Data["app"], dark: boolean) {
  const id = app === "sharpen" ? "launcher" : app;
  const paths = marks[id];
  const colors = APP_MARK_ACCENTS[id];
  return paths
    .map((path, i) => {
      const fill =
        i === paths.length - 1
          ? dark
            ? app === "player"
              ? VIVID.player
              : colors.snow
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
export function clean(value: string) {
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
  fill?: string,
) {
  const face = display
    ? "Archivo, system-ui, Arial, sans-serif"
    : "Helvetica Neue, Arial, sans-serif";
  const em = Array.from(value).reduce(
    (sum, char) =>
      sum +
      (/[^ -~]|[WMw@]/u.test(char)
        ? 1
        : /[ ilI.]/.test(char)
          ? 0.32
          : /[A-Z]/.test(char)
            ? 0.8
            : 0.62),
    0,
  );
  const fit =
    !display && em * size > width
      ? ` textLength="${width}" lengthAdjust="spacingAndGlyphs"`
      : "";
  const color = fill ? ` fill="${xmlText(fill)}"` : "";
  return `<text x="${x}" y="${y}" text-anchor="${align}" font-family="${face}" font-size="${size}" font-weight="${display ? 830 : 650}" letter-spacing="${display ? -0.033 : -0.018}em"${fit}${color}>${xmlText(value)}</text>`;
}

export function teamLines(team: string) {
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

/** Keep the brand and type self-contained through WebKit's SVG-to-canvas export. */
export function sheet(
  title: string,
  width: number,
  height: number,
  color: string,
  body: string,
) {
  const bleed = height === 600 ? 40 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" fill="${VIVID.ink}" font-family="Helvetica Neue,Arial,sans-serif" role="img">
    <title>${xmlText(title)}</title>
    <style>@font-face{font-family:Archivo;src:url("data:font/woff2;base64,${archivo}") format("woff2");font-weight:100 900}</style>
    <rect x="${-bleed}" y="${-bleed}" width="${width + bleed * 2}" height="${height + bleed * 2}" fill="${color}"/>
    ${body}
  </svg>`;
}

export function icon(app: Selection, x: number, y: number, size: number) {
  return `<g transform="translate(${x} ${y})">
   <rect width="${size}" height="${size}" rx="${size * 0.232}" fill="${VIVID.ink}"/>
   <g transform="translate(${size / 6} ${size / 6}) scale(${size / 24})">${mark(app, true)}</g>
  </g>`;
}

export function club(
  team: string,
  x: number,
  y: number,
  size: number,
  width: number,
  align: "middle" | "end" = "end",
) {
  const lines = teamLines(team);
  return lines
    .map((line, i) =>
      text(
        line,
        x,
        y + (i - (lines.length - 1) / 2) * (size + 5),
        size,
        width,
        align,
      ),
    )
    .join("");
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
