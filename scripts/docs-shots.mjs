// Captures every screenshot the guides show, as webp files in public/docs/img/.
// Usage: SHARPEN_PREVIEW_URL=http://127.0.0.1:<port> node scripts/docs-shots.mjs
// DOCS_SHOTS_ONLY=<text> keeps only the shots whose name contains the text.
import { chromium } from "playwright";
import { run as admin } from "./docs-shots/admin.mjs";
import { written } from "./docs-shots/common.mjs";
import { run as gameday } from "./docs-shots/gameday.mjs";
import { run as player } from "./docs-shots/player.mjs";
import { run as start } from "./docs-shots/start.mjs";

const kinds = ["desktop", "phone"];
const only = process.env.DOCS_SHOTS_ONLY || "";
// A run for one guide's shots skips the others' browsers.
const groups = ["start", "admin", "captain", "player"];
const use = (group) =>
  !only ||
  !groups.some((name) => only.startsWith(name)) ||
  only.startsWith(group);
if (use("start")) await start(kinds);
if (use("admin")) await admin(kinds);
if (use("captain")) await gameday(kinds);
if (use("player")) {
  const browser = await chromium.launch({ headless: true });
  await player(browser, kinds);
  await browser.close();
}
const bytes = written.reduce((sum, item) => sum + item.bytes, 0);
console.log(`${written.length} shots, ${Math.round(bytes / 1024)} KB`);
