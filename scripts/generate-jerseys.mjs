import fs from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";

const font = new URL("../assets/fonts/Jersey93.ttf", import.meta.url);
const directory = new URL("../assets/emojis/", import.meta.url);
await fs.mkdir(directory, { recursive: true });
for (const number of Array.from({ length: 10 }, (_, i) => String(i))) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><text x="64" y="118" text-anchor="middle" font-family="&apos;Jersey 93&apos;" font-weight="400" font-size="110" fill="#ffffff" stroke="#102a46" stroke-width="5" paint-order="stroke">${number}</text></svg>`;
  const png = new Resvg(svg, {
    font: { fontFiles: [font.pathname], loadSystemFonts: false },
  })
    .render()
    .asPng();
  await fs.writeFile(new URL(`number_${number}.png`, directory), png);
}
await fs.writeFile(
  new URL("../src/jersey-font.json", import.meta.url),
  `${JSON.stringify({ data: (await fs.readFile(font)).toString("base64") }, null, 2)}\n`,
);
console.log("Generated 10 jersey digit emojis.");
