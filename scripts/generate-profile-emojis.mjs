import fs from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";

const shapes = {
  warning:
    '<path d="M32 4 62 58H2z" fill="#f3b642"/><path d="M32 19v20" stroke="#102236" stroke-width="6"/><circle cx="32" cy="49" r="3.5" fill="#102236"/>',
  register:
    '<path d="M10 6h30v46H10z" fill="none" stroke="white" stroke-width="6"/><path d="m23 27 7 7 17-19" fill="none" stroke="#28a07c" stroke-width="7"/><path d="M46 38v22m-11-11h22" stroke="white" stroke-width="6"/>',
  team: '<path d="M32 4 58 14v20c0 15-26 27-26 27S6 49 6 34V14z" fill="#28a07c"/><path d="m32 14 5 10 11 2-8 8 2 11-10-5-10 5 2-11-8-8 11-2z" fill="white"/>',
  history:
    '<path d="M11 17a25 25 0 1 1-3 27" fill="none" stroke="white" stroke-width="6"/><path d="M5 5v19h19" fill="none" stroke="#28a07c" stroke-width="7"/><path d="M33 17v17l12 7" fill="none" stroke="#28a07c" stroke-width="6"/>',
  scan: '<path d="M5 23V5h18m18 0h18v18m0 18v18H41M23 59H5V41" fill="none" stroke="white" stroke-width="6"/><path d="M13 15h10v10H13zm28 0h10v10H41zM13 39h10v10H13z" fill="white"/><path d="M32 14v34m8-15h12v18H31M2 32h60" fill="none" stroke="#28a07c" stroke-width="5"/>',
  label:
    '<path d="M4 7h32l25 25-29 29L4 33z" fill="white"/><circle cx="17" cy="20" r="6" fill="#28a07c"/><path d="m32 32 12 12m-6-18 12 12m-24 0 12 12" stroke="#28a07c" stroke-width="5"/>',
  hollow_change:
    '<path d="M12 22a22 22 0 0 1 39 0m0 20a22 22 0 0 1-39 0" fill="none" stroke="white" stroke-width="6"/><path d="M39 5v19h20M25 59V40H5" fill="none" stroke="#28a07c" stroke-width="6"/>',
  left_skate:
    '<path d="M23 5h22v26l13 9v11H14V32h9z" fill="white"/><path d="M10 57h49" stroke="#28a07c" stroke-width="6"/><path d="M26 13v14h9" fill="none" stroke="#28a07c" stroke-width="4"/>',
  right_skate:
    '<path d="M23 5h22v26l13 9v11H14V32h9z" fill="white"/><path d="M10 57h49" stroke="#28a07c" stroke-width="6"/><path d="M27 27V13h7c7 0 7 7 0 7h-7m7 0 6 7" fill="none" stroke="#28a07c" stroke-width="3"/>',
};
const directory = new URL("../assets/emojis/", import.meta.url);
await fs.mkdir(directory, { recursive: true });
for (const [name, shape] of Object.entries(shapes)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>${name}</title>${shape}</svg>`;
  await fs.writeFile(new URL(`sharpen_${name}.svg`, directory), svg);
  await fs.writeFile(
    new URL(`sharpen_${name}.png`, directory),
    new Resvg(svg, { fitTo: { mode: "width", value: 128 } }).render().asPng(),
  );
}
console.log(`Generated ${Object.keys(shapes).length} profile feature emojis.`);
