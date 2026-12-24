// node scripts/activity-reel/build-art.mjs [--check] [cover|background|...]
// PNGs are rendered from the same self-contained SVGs that ship beside them.
import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { chromium } from "../browsers.mjs";
import * as gallery from "./gallery.mjs";
import { xml } from "./kit.mjs";
import * as art from "./stills.mjs";

const shelf = { width: 2048, height: 1152 };
const presence = { width: 1024, height: 1024 };
const directory = { width: 1920, height: 1080 };
export const STILLS = {
  cover: {
    ...shelf,
    draw: art.cover,
    title: "Sharpen",
    description: "In? Black on lime above one cut, lime on black below it.",
  },
  background: {
    ...shelf,
    draw: art.background,
    title: "Blue line",
    description: "One blue line climbs across the dark.",
  },
  "profile-banner": {
    width: 1360,
    height: 480,
    draw: art.banner,
    title: "Sharpen",
    description: "In? Black on lime above one cut, lime on black below it.",
  },
  "presence-gameday": {
    ...presence,
    draw: art.gameDay,
    title: "Game day",
    description: "An empty net.",
  },
  "presence-lineup": {
    ...presence,
    draw: art.lineup,
    title: "Lineup",
    description: "An Ice Owls sweater, number 24.",
  },
  "presence-sharpening": {
    ...presence,
    draw: art.sharpening,
    title: "Sharpening",
    description: "A sharpening ring above the hollow it cuts in a blade.",
  },
  "presence-general": {
    ...presence,
    draw: art.general,
    title: "Sharpen",
    description: "The Sharpen mark on a puck.",
  },
  discovery: {
    ...directory,
    draw: art.discovery,
    title: "Sharpen",
    description: "In? Black on lime above one cut, lime on black below it.",
  },
  "gallery-reply": {
    ...directory,
    draw: gallery.reply,
    title: "One tap and you’re in",
    description:
      "The ticket for Ice Owls against Northshore in Discord, Thursday at 9:30 PM, with In, Maybe and Out under it.",
  },
  "gallery-lineup": {
    ...directory,
    draw: gallery.lineup,
    title: "Set your lines",
    description:
      "Six Ice Owls sweaters on the ice: Dunlop 7, Hollander 24 C and Shoresy 69 in front, Dolo 3 A and Hitch 14 A behind them, Goldberg 33 in goal.",
  },
  "gallery-sharpening": {
    ...directory,
    draw: gallery.sharpening,
    title: "Know your hollow",
    description:
      "A receipt: a half-inch hollow, six passes, twelve cycles on the ring.",
  },
};

export function svg({ width, height, title, description, draw }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">
<title>${xml(title)}</title>
<desc>${xml(description)}</desc>
${draw()}
</svg>\n`;
}

async function render(page, markup, { width, height }) {
  await page.setViewportSize({ width, height });
  await page.setContent(
    `<!doctype html><body style="margin:0">${markup.replace("<svg ", '<svg style="display:block" ')}</body>`,
  );
  await page.evaluate(async (markup) => {
    const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
    const invalid = doc.querySelector("parsererror");
    if (invalid) throw new Error(invalid.textContent);
    if (doc.querySelector("text"))
      throw new Error("Lettering must be outlines");
    await Promise.all(
      [...document.querySelectorAll("image")].map((image) => {
        const picture = new Image();
        picture.src = image.getAttribute("href");
        return picture.decode();
      }),
    );
  }, markup);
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
