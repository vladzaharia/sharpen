// The same contours and flat planes at skate height and in the rafters.
export const ink = "#0c161e";
export const navy = "#1c303f";
export const steel = "#385369";
export const edge = "#78a0b5";
export const white = "#f8fbfa";
export const ice = "#e7f3f7";
export const shade = "#b4cfdc";
export const lime = "#c9fa3d";
export const red = "#ef4c52";
export const blue = "#5c9ac1";
export const repeat = (n, make) =>
  Array.from({ length: n }, (_, i) => make(i)).join("");
export const group = (transform, part) =>
  `<g transform="${transform}">${part}</g>`;
export const fill = (d, color = ink) => `<path fill="${color}" d="${d}"/>`;
export const line = (d, color = ink, width = 1) =>
  `<path fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="${width}" stroke="${color}" d="${d}"/>`;
export const cut = (d, color, width = 1.6, stroke = ink) =>
  `<path fill="${color}" stroke="${stroke}" stroke-linejoin="round" stroke-width="${width}" d="${d}"/>`;
export const oval = (x, y, w, h, color) =>
  `<ellipse cx="${x}" cy="${y}" rx="${w}" ry="${h}" fill="${color}"/>`;
export const rect = (x, y, w, h, color) =>
  `<path fill="${color}" d="M${x} ${y}h${w}v${h}h-${w}Z"/>`;
export const use = (name, transform = "") =>
  `<use href="#${name}"${transform ? ` transform="${transform}"` : ""}/>`;

// Sixteen-unit block numerals remain legible in external SVGs with no fonts.
const digits = [
  "M2 0H8L10 2V14L8 16H2L0 14V2ZM4 3V13H6V3Z",
  "M1 3L5 0H8V13H10V16H1V13H4V5L1 6Z",
  "M0 2L2 0H8L10 2V8L4 11V13H10V16H0V9L6 6V3H4V5H0Z",
  "M0 2L2 0H8L10 2V7L8 8L10 9V14L8 16H2L0 14V11H4V13H6V10H3V6H6V3H4V5H0Z",
  "M5 0H9V9H11V12H9V16H5V12H0V8ZM5 5L3 9H5Z",
  "",
  "",
  "M0 0H10V3L5 16H1L6 4H0Z",
  "M2 0H8L10 2V6L8 8L10 10V14L8 16H2L0 14V10L2 8L0 6V2ZM4 3V6H6V3ZM4 10V13H6V10Z",
  "M0 2L2 0H8L10 2V14L8 16H0V13H6V10H2L0 8ZM4 3V7H6V3Z",
];
export function number(value, color) {
  const chars = String(value);
  return [...chars]
    .map(
      (c, i) =>
        `<path transform="translate(${12 * i - 6 * chars.length + 1} -8)" fill="${color}" fill-rule="evenodd" d="${digits[+c]}"/>`,
    )
    .join("");
}

// Build a compact sheet with only the parts the camera actually uses.
export function plates(parts, art) {
  return (
    Object.entries(parts)
      .map(([id, part]) => `<g id="${id}">${part}</g>`)
      .join("") + art
  );
}

// Clip each cell in its own viewport. A single outer <use> moving over this
// grid avoids fetching a new fragment on every exposure in WebKit.
export function film(id, columns, frames, parts) {
  const cells = frames
    .map((drawing, i) => {
      const x = (i % columns) * 640,
        y = Math.floor(i / columns) * 426;
      return `<svg x="${x}" y="${y}" width="640" height="426" overflow="hidden">${drawing}</svg>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg"><defs>${plates(parts, `<g id="${id}">${cells}</g>`)}</defs></svg>`;
}
