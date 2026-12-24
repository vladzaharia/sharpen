import { encode } from "uqr";
import {
  APP_DEFAULT_ACCENTS,
  APP_INK,
  APP_MARK_ACCENTS,
  APP_NAMES,
  APP_SNOW,
} from "../../src/core/app-names";
import assets from "../generated/promotion-assets.json";
import type { Link, Selection } from "./links";
import { CAP, fitSize, measure, write, xml } from "./type";

const { marks } = assets;
export const VIVID = {
  sharpen: APP_MARK_ACCENTS.launcher.snow,
  player: APP_DEFAULT_ACCENTS.player,
  gameday: APP_DEFAULT_ACCENTS.gameday,
  ink: APP_INK,
  snow: APP_SNOW,
  white: "#ffffff",
} as const;

export type Paper = "letter" | "a4";
export type Data = {
  app: Selection;
  team: string;
  links: readonly Link[];
  paper?: Paper;
};

export const products = {
  sharpen: { name: "Sharpen", audience: "" },
  player: { name: APP_NAMES.player, audience: "Players" },
  gameday: { name: APP_NAMES.gameday, audience: "Captains and alternates" },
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
  const box = [x, y, width, height].map((n) => +n.toFixed(2)).join(" ");
  return `<g data-link-index="${index}" data-link-box="${box}">${content}</g>`;
}

// XML 1.0 excludes lone surrogates and control characters. User text only
// appears in labels and text nodes, also when the SVG is reopened.
export function clean(value: string) {
  return value
    .replace(/\s+/gu, " ")
    .replace(/[^\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replace(/[\u202a-\u202e\u2066-\u2069]/gu, "")
    .trim();
}

/* ---------- the cut ---------- */

/** Everything loud climbs five degrees to the right. */
export const SLOPE = 0.0875;
export const climb = (body: string) =>
  `<g transform="matrix(1 ${-SLOPE} 0 1 0 0)">${body}</g>`;
export const band = (from: number, to: number, fill: string, width = 1020) =>
  climb(`<path fill="${fill}" d="M-60 ${from}H${width + 60}V${to}H-60Z"/>`);

/* ---------- the mark ---------- */

/** White on black with the blade in its colour. Off black it brings its own tile. */
export function mark(
  app: Selection,
  x: number,
  y: number,
  side: number,
  onInk: boolean,
) {
  const id = app === "sharpen" ? "launcher" : app;
  const inner = onInk ? side / 14 : (side / 16) * (6 / 7);
  const dx = onInk ? x - inner : x + side / 2 - 8 * inner;
  const dy = onInk ? y - inner : y + side / 2 - 8 * inner;
  const paths = marks[id];
  const blade = app === "sharpen" ? VIVID.sharpen : VIVID[app];
  return `${
    onInk
      ? ""
      : `<rect x="${x}" y="${y}" width="${side}" height="${side}" rx="${((side * 3.5) / 16).toFixed(1)}" fill="${VIVID.ink}"/>`
  }<g transform="translate(${dx.toFixed(2)} ${dy.toFixed(2)}) scale(${inner.toFixed(4)})">${paths
    .map(
      (path, i) =>
        `<path fill-rule="evenodd" fill="${i === paths.length - 1 ? blade : VIVID.white}" d="${path}"/>`,
    )
    .join("")}</g>`;
}

/** The mark and the name, with the name's capitals this high on the base line. */
export function sign(x: number, base: number, cap: number, onInk: boolean) {
  const side = cap * (onInk ? 1.24 : 1.42);
  const at = x + side + cap * 0.3;
  const size = cap / CAP;
  return {
    svg: `${mark("sharpen", x, base - cap / 2 - side / 2, side, onInk)}${write("Sharpen", at, base, size, onInk ? VIVID.white : VIVID.ink, { face: "name" })}`,
    right: at + measure("Sharpen", size, { face: "name" }),
  };
}

/* ---------- codes ---------- */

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

const channelName = (label: string) =>
  label === "Android download" ? "Download" : clean(label);

/** What a code opens, in words. */
export function words({ label, platform, channel }: Link) {
  if (!platform)
    return products.player.name === label || products.gameday.name === label
      ? { title: label, detail: "Web guide" }
      : { title: clean(label), detail: channel ? clean(channel) : "" };
  return channel
    ? { title: clean(label), detail: `${platform}, ${channelName(channel)}` }
    : { title: platform, detail: channelName(label) };
}

type Codes = {
  /** The right edge of the last code. */
  right: number;
  top: number;
  side: number;
  gap?: number;
  size?: number;
  ink: string;
  first?: number;
};

export const codesWidth = (count: number, side: number, gap = 22) =>
  count * side + (count - 1) * gap;
export const codesHeight = (links: readonly Link[], side: number, size = 28) =>
  side + size * (links.some((link) => words(link).detail) ? 2.35 : 1.25);

/** A row of codes with its words under each. */
export function codes(
  links: readonly Link[],
  { right, top, side, gap = 22, size = 28, ink, first = 0 }: Codes,
) {
  const left = right - codesWidth(links.length, side, gap);
  return links
    .map((link, i) => {
      const x = left + i * (side + gap);
      const mid = x + side / 2;
      const { title, detail } = words(link);
      const room = side + gap * 0.5;
      const height = side + size * (detail ? 2.35 : 1.25);
      const small = fitSize(detail, room, size * 0.8, { face: "body" });
      return target(
        first + i,
        x,
        top,
        side,
        height,
        qr(link.url, x, top, side) +
          write(
            title,
            mid,
            top + side + size * 1.05,
            fitSize(title, room, size * 1.1, { face: "name" }),
            ink,
            { face: "name", align: "middle" },
          ) +
          (detail
            ? write(detail, mid, top + side + size * 2.05, small, ink, {
                face: "body",
                align: "middle",
              })
            : ""),
      );
    })
    .join("");
}

/* ---------- the sheet ---------- */

export function sheet(
  title: string,
  width: number,
  height: number,
  color: string,
  body: string,
  { bleed = 0, top = 0 } = {},
) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${top} ${width} ${height}" width="${width}" height="${height}" role="img">
    <title>${xml(title)}</title>
    <rect x="${-bleed}" y="${top - bleed}" width="${width + bleed * 2}" height="${height + bleed * 2}" fill="${color}"/>
    ${body}
  </svg>`;
}

/** A page on Letter. On A4 the same page has more field above and below. */
export const page = (
  title: string,
  body: string,
  paper: Paper = "letter",
  color: string = VIVID.white,
) =>
  sheet(
    title,
    1020,
    paper === "a4" ? 1470 : 1320,
    color,
    body,
    paper === "a4" ? { top: -75 } : {},
  );

/** Whose page it is, after a stroke, on the masthead's line. */
export function beside(
  team: string,
  x: number,
  base: number,
  ink: string,
  room: number,
) {
  const name = clean(team);
  if (!name) return "";
  const size = fitSize(name, room, 40, { face: "name" });
  return `<path d="M${x + 9} ${base + 5}L${x + 17} ${base - 35}h5L${x + 14} ${base + 5}Z" fill="${ink}"/>${write(name, x + 34, base, size, ink, { face: "name" })}`;
}

/** The name, whose page it is, and the headline climbing under them. */
export function masthead(title: string, team: string, onInk: boolean) {
  const ink = onInk ? VIVID.white : VIVID.ink;
  const name = sign(54, 92, 32, onInk);
  return `${band(-400, 244, onInk ? VIVID.ink : VIVID.sharpen)}${climb(
    `${name.svg}${beside(team, name.right + 14, 92, ink, 660 - name.right)}${write(
      title,
      54,
      227,
      fitSize(title, 912, 128),
      onInk ? VIVID.sharpen : VIVID.ink,
    )}`,
  )}`;
}
