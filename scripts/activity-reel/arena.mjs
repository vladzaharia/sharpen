// Shared drawing for the Discord stills and reel. Read the same tokens as the interface.
import { readFileSync } from "node:fs";
export const source = (name) =>
  readFileSync(new URL(`../../${name}`, import.meta.url));
const palette = source("packages/ui/src/tokens-old.css").toString();
export const token = (name) => {
  const value = palette.match(
    new RegExp(`--${name}:\\s*(#[a-fA-F0-9]{6});`),
  )?.[1];
  if (!value) throw new Error(`Missing Arena color ${name}`);
  return value;
};
export const ink = token("ground");
export const surface = token("surface");
export const raised = token("raised");
export const steel = token("steel");
export const iceLine = token("ice-line");
export const lineStrong = token("line-strong");
export const silver = token("muted");
export const frost = token("frost");
export const snow = token("snow");
export const lime = token("accent");
export const selected = token("selected");

const logo = source("assets/interface/slot-cut.svg").toString();
const pathFor = (id) => {
  const data = logo.match(new RegExp(`<path id="${id}"[^>]* d="([^"]+)"`))?.[1];
  if (!data) throw new Error(`Missing Slot Cut ${id}`);
  return data;
};
const bodyPath = pathFor("body");
const bladePath = pathFor("blade");

const number = (n) => Number(n.toFixed(4));
export const group = (trans, body) => `<g transform="${trans}">${body}</g>`;
export const at = (x, y, scale, body) =>
  group(`translate(${x} ${y}) scale(${number(scale)})`, body);
const stroke = (color, width) =>
  color ? ` stroke="${color}" stroke-width="${width}"` : "";
export const path = (d, fill = "none", c, width = 2) =>
  `<path d="${d}" fill="${fill}"${stroke(c, width)}/>`;
export const line = (d, c, width) => path(d, "none", c, width);
export const rect = (x, y, w, h, fill, r = 0, c, width) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"${stroke(c, width)}/>`;
export const oval = (cx, cy, rx, ry, fill, c, width) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}"${stroke(c, width)}/>`;
export const dot = (x, y, r, fill, c, width) =>
  oval(x, y, r, r, fill, c, width);
export const mark = (x, y, size, body = snow, blade = lime) =>
  at(x, y, size / 16, path(bodyPath, body) + path(bladePath, blade));
export const repeat = (n, get) =>
  Array.from({ length: n }, (_, i) => get(i)).join("");
export const rounded = (d, color = snow, width = 4) =>
  path(d, color, ink, width);
export const xml = (body) =>
  String(body)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function text(
  x,
  y,
  body,
  size,
  fill = snow,
  family = "Archivo",
  weight = family === "Archivo" ? 820 : 600,
  anchor = "start",
) {
  const variation =
    family === "Archivo"
      ? `font-variation-settings:'wght' ${weight},'wdth' 82;letter-spacing:-.018em;word-spacing:.045em`
      : `letter-spacing:-.014em`;
  return `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" style="${variation}" fill="${fill}">${xml(body)}</text>`;
}
export const lockup = (x, cy, h) =>
  mark(x, cy - h * 0.5, h) +
  text(
    number(x + h * 1.08),
    number(cy + h * 0.375),
    "Sharpen",
    number(h * 1.06),
  );
