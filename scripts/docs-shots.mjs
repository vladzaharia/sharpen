// Browser captures for public/docs/img/. The game-day-*, widget-* and shortcut-*
// images come directly from the iOS simulator and Android emulator.
// Usage: SHARPEN_PREVIEW_URL=http://127.0.0.1:<port> node scripts/docs-shots.mjs
// DOCS_SHOTS_ONLY=<text> keeps only the shots whose name contains the text.
import { chromium } from "./browsers.mjs";
import { run as admin } from "./docs-shots/admin.mjs";
import { run as adminMore } from "./docs-shots/admin-more.mjs";
import { run as adminNew } from "./docs-shots/admin-new.mjs";
import { written } from "./docs-shots/common.mjs";
import { run as gameday, shared } from "./docs-shots/gameday.mjs";
import { run as gamedayApproval } from "./docs-shots/gameday-approval.mjs";
import { run as gamedayMore } from "./docs-shots/gameday-more.mjs";
import { run as gamedayNew } from "./docs-shots/gameday-new.mjs";
import { run as gamedayNewer } from "./docs-shots/gameday-newer.mjs";
import { run as honePlus } from "./docs-shots/hone-plus.mjs";
import { run as player } from "./docs-shots/player.mjs";
import { run as playerMore } from "./docs-shots/player-more.mjs";
import { run as start } from "./docs-shots/start.mjs";
import { captainTraining, playerTraining } from "./docs-shots/training.mjs";

const kinds = ["desktop", "phone"];
const only = process.env.DOCS_SHOTS_ONLY || "";
// A run for one guide's shots skips the others' browsers.
const groups = ["start", "admin", "captain", "player", "hone-plus"];
const use = (group) =>
  !only ||
  !groups.some((name) => only.startsWith(name)) ||
  only.startsWith(group);
if (use("start")) await start(kinds);
if (use("admin")) {
  await admin(kinds);
  await adminMore(kinds);
  await adminNew(kinds);
}
if (use("captain") && process.env.DOCS_APPROVAL_ONLY) {
  // Only the eligibility approval shots: the shared setup, then theirs.
  process.env.DOCS_MORE_ONLY = "1";
  await gameday(kinds);
  await gamedayApproval(kinds);
} else if (use("captain")) {
  await gameday(kinds);
  await captainTraining();
  await gamedayMore(kinds);
  await gamedayNewer(kinds);
  await gamedayApproval(kinds);
  await gamedayNew(kinds);
}
if (use("player")) {
  const browser = await chromium.launch({ headless: true });
  await player(browser, kinds);
  await playerMore(browser, kinds);
  await playerTraining(browser);
  await browser.close();
}
if (use("hone-plus")) {
  const browser = await chromium.launch({ headless: true });
  await honePlus(browser);
  await browser.close();
}
// The harness opens its browser when it is imported; left open, it keeps the script running.
await (await import("./gameday-harness.mjs")).browser.close();
const bytes = written.reduce((sum, item) => sum + item.bytes, 0);
console.log(`${written.length} shots, ${Math.round(bytes / 1024)} KB`);
