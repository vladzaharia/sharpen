// node scripts/activity-reel/build-art.mjs [--check] [cover|background|...]
// PNGs are rendered from the same self-contained SVGs that ship beside them.
import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { chromium } from "../browsers.mjs";
import { source, xml } from "./arena.mjs";
import * as gallery from "./gallery.mjs";
import * as art from "./stills.mjs";

const shelf = { width: 2048, height: 1152, frame: [1024, 576] };
const presence = { width: 1024, height: 1024, frame: [512, 512] };
const directory = { width: 1920, height: 1080, frame: [1024, 576] };
export const STILLS = {
  cover: {
    ...shelf,
    crop: 13 / 11,
    draw: art.hero,
    title: "Sharpen",
    description:
      "A goalie in a dark Ice Owls jersey deflects the puck with an outstretched pad.",
  },
  background: {
    ...shelf,
    draw: art.background,
    title: "Empty rink",
    description: "Low lights above the ice and a goal in the far corner.",
  },
  "profile-banner": {
    width: 1360,
    height: 480,
    frame: [1360, 480],
    crop: 5 / 2,
    draw: art.bannerImage,
    title: "Sharpen",
    description: "The Ice Owls goalie turns a shot aside.",
  },
  "presence-gameday": {
    ...presence,
    draw: art.gameDay,
    title: "Game day",
    description: "A white goalie mask with a wire cage.",
  },
  "presence-lineup": {
    ...presence,
    draw: art.lineup,
    title: "Lineup",
    description: "A dark jersey with lime stripes and a white number 7.",
  },
  "presence-sharpening": {
    ...presence,
    draw: art.sharpening,
    title: "Sharpening",
    description: "Sparks fly as the wheel touches a skate blade.",
  },
  "presence-general": {
    ...presence,
    draw: art.general,
    title: "Sharpen",
    description: "A puck with the Sharpen mark at center ice.",
  },
  discovery: {
    ...directory,
    draw: gallery.discovery,
    title: "Sharpen",
    description:
      "From the bench, Ice Owls 19 and 27 watch their goalie make a save.",
  },
  "gallery-reply": {
    ...directory,
    draw: gallery.reply,
    title: "Ice Owls vs Northshore",
    description:
      "Lu answers In for Thursday’s game. The card now shows 11 skaters and one goalie.",
  },
  "gallery-lineup": {
    ...directory,
    draw: gallery.lineup,
    title: "Published lineup",
    description:
      "Dee can’t play. Remy accepts and Kim updates the lineup with Remy in goal.",
  },
  "gallery-sharpening": {
    ...directory,
    draw: gallery.sharpening,
    title: "Sharpened",
    description:
      "Jo’s skates have a half-inch hollow. Four passes per blade used eight ring cycles.",
  },
};

export function svg({ width, height, frame, title, description, draw }) {
  const scene = draw();
  const fonts = [
    ["Archivo", "archivo", "font-weight:100 900;font-stretch:62% 125%;"],
    ["Inter", "inter", "font-weight:100 900;"],
  ]
    .filter(([family]) => scene.includes(`font-family="${family}"`))
    .map(([family, file, range]) => {
      const font = source(`public/fonts/${file}-latin.woff2`).toString(
        "base64",
      );
      const license = source(`public/fonts/${family}-LICENSE.txt`).toString();
      return `<metadata>${xml(license)}</metadata>\n<style>@font-face{font-family:${family};${range}src:url(data:font/woff2;base64,${font}) format("woff2")}</style>`;
    })
    .join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${frame.join(" ")}" role="img" stroke-linecap="round" stroke-linejoin="round">
<title>${xml(title)}</title>
<desc>${xml(description)}</desc>
${fonts}
${scene}
</svg>\n`;
}

async function render(page, markup, { width, height, crop }) {
  await page.setViewportSize({ width, height });
  await page.setContent(
    `<!doctype html><body style="margin:0">${markup}</body>`,
  );
  await page.evaluate(
    async ({ markup, width, height, crop }) => {
      const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
      const invalid = doc.querySelector("parsererror");
      if (invalid) throw new Error(invalid.textContent);
      await Promise.all([...document.fonts].map((face) => face.load()));
      await document.fonts.ready;
      const margin = crop ? (width - height * crop) / 2 : 0;
      for (const text of document.querySelectorAll("text")) {
        const { left, top, right, bottom } = text.getBoundingClientRect();
        if (
          left < margin ||
          right > width - margin ||
          top < 0 ||
          bottom > height
        )
          throw new Error(`Text outside the crop: ${text.textContent}`);
      }
    },
    { markup, width, height, crop },
  );
  const pixels = await page.screenshot({
    omitBackground: true,
    clip: { x: 0, y: 0, width, height },
  });
  const image = sharp(pixels);
  if (!(await image.stats()).isOpaque) throw new Error("Incomplete background");
  const { data, info } = await image
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer({ resolveWithObject: true });
  if (info.width !== width || info.height !== height)
    throw new Error(`Expected ${width} × ${height} pixels`);
  return data;
}

async function build(args) {
  const check = args.includes("--check");
  const selected = args.filter((arg) => arg !== "--check");
  const names = selected.length ? selected : Object.keys(STILLS);
  for (const name of names)
    if (!Object.hasOwn(STILLS, name)) throw new Error(`Unknown still: ${name}`);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    await page.route("**/*", (route) => route.abort());
    const errors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    for (const name of names) {
      const still = STILLS[name];
      const doc = svg(still);
      const image = await render(page, doc, still);
      if (errors.length) throw new Error(`${name}: ${errors.join("\n")}`);
      for (const [extension, data] of [
        ["svg", Buffer.from(doc)],
        ["png", image],
      ]) {
        const file = new URL(
          `../../assets/activity/${name}.${extension}`,
          import.meta.url,
        );
        if (check) {
          if (!readFileSync(file).equals(data))
            throw new Error(`Rebuild ${name}.${extension}`);
        } else writeFileSync(file, data);
      }
      console.log(
        check ? "Checked" : "Wrote",
        name,
        still.width,
        "×",
        still.height,
      );
    }
  } finally {
    await browser.close();
  }
}
if (import.meta.main) await build(process.argv.slice(2));
