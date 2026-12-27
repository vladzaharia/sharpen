import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";
import { finishes, modelKey } from "../../web/apps/hone/rig/looks.ts";
import { chromium } from "../browsers.mjs";
import { pack } from "./pack.mjs";

export const assets = [
  ...Object.keys(finishes).flatMap((style) =>
    [false, true].flatMap((goalie) =>
      [false, true].map((far) => modelKey(style, goalie, far)),
    ),
  ),
  "stick",
  "puck",
  "rink",
];
export const destination = resolve(import.meta.dirname, "../../dist/ice");
export const output = resolve(destination, "models");

export async function bake(names = assets) {
  await mkdir(output, { recursive: true });
  const { outputFiles } = await build({
    entryPoints: [resolve(import.meta.dirname, "assets.mjs")],
    bundle: true,
    format: "iife",
    write: false,
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.abort());
    page.on("console", (message) => console.log(message.text()));
    page.on("pageerror", (error) => console.error(error));
    await page.addScriptTag({ content: outputFiles[0].text });
    for (const name of names) {
      if (!assets.includes(name)) throw new Error("Unknown model");
      const encoded = await page.evaluate((key) => window.generate(key), name);
      const bytes = pack(Buffer.from(encoded, "base64"));
      await writeFile(resolve(output, `${name}.glb`), bytes);
      console.log(name, bytes.length);
    }
  } finally {
    await browser.close();
  }
}
if (import.meta.main)
  await bake(process.argv.length > 2 ? process.argv.slice(2) : assets);
