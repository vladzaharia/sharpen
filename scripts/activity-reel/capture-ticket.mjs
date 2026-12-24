// npm run discord:preview -- --design DIR --only 01 --out OUT --shots SHOTS
// node scripts/activity-reel/capture-ticket.mjs OUT/01.html
// Keeps the built message of a game as the pictures show it. The preview has no
// crests, so its ticket is drawn again by the app's own code with those of the examples.
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "../browsers.mjs";
import { game, product } from "./kit.mjs";

const page = process.argv[2];
if (!page) throw new Error("Give the preview's 01.html");
const ticket = `data:image/svg+xml;base64,${Buffer.from(product.announced(game, "")).toString("base64")}`;
const browser = await chromium.launch();
try {
  const tab = await browser.newPage({
    viewport: { width: 1700, height: 900 },
    deviceScaleFactor: 2.8,
  });
  await tab.goto(pathToFileURL(page).href);
  const message = tab
    .locator(".bench>section")
    .filter({ has: tab.getByText("The card arrives", { exact: true }) })
    .locator("figure")
    .nth(1)
    .locator(".dk-msg");
  await message.evaluate(async (node, src) => {
    const image = node.querySelector(".dk-gal img");
    image.src = src;
    await image.decode();
    await document.fonts.ready;
  }, ticket);
  for (const [name, part] of [
    ["message", message],
    ["buttons", message.locator(".dk-row")],
  ])
    await part.screenshot({
      path: fileURLToPath(new URL(`ticket-${name}.png`, import.meta.url)),
    });
} finally {
  await browser.close();
}
