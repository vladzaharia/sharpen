import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "./browsers.mjs";
import { PINNED_NOW } from "./player-checks/fixture.mjs";
import { tally } from "./tally.mjs";

// Every Player page check in scripts/player-checks, against the preview with the fixture-mocked API.
// SHARPEN_PREVIEW_URL picks the preview; screenshots land in SHARPEN_SCREENSHOTS.
// SHARPEN_BROWSER is the engine: chromium, or webkit for Safari's.
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-player";
await fs.mkdir(output, { recursive: true });

const folder = new URL("./player-checks/", import.meta.url);
const files = (await fs.readdir(fileURLToPath(folder)))
  .filter(
    (name) =>
      name.endsWith(".mjs") &&
      name !== "fixture.mjs" &&
      name.includes(process.argv[2] ?? ""),
  )
  .sort();
// `PLAYER_SHARD=2/3` deals the sorted scenario files out in turn and runs the
// second hand. Every viewport of a scenario runs on the same runner. An
// unsharded invocation still exercises all scenarios.
const shard = process.env.PLAYER_SHARD || "1/1";
const [hand, hands] = shard.split("/").map(Number);
if (!/^[1-9]\/[1-9]$/.test(shard) || hand > hands)
  throw new Error(`PLAYER_SHARD must look like 1/3, got "${shard}".`);
const names = files.filter((_, i) => i % hands === hand - 1);
if (!names.length) throw new Error("No Player check files matched.");

const engine = { chromium, webkit }[process.env.SHARPEN_BROWSER || "chromium"];
if (!engine) throw new Error("SHARPEN_BROWSER must be chromium or webkit.");
const launched = await engine.launch();
// Every context a check opens starts at the one pinned instant, so each check sees the same "now".
const browser = new Proxy(launched, {
  get(target, key) {
    if (key === "newContext")
      return async (...args) => {
        const context = await target.newContext(...args);
        await context.clock.install({ time: PINNED_NOW * 1000 });
        return context;
      };
    if (key === "newPage")
      return async (...args) => {
        const context = await browser.newContext(...args);
        return context.newPage();
      };
    const value = Reflect.get(target, key, target);
    return typeof value === "function" ? value.bind(target) : value;
  },
});
const parts = tally();
try {
  for (const name of names) {
    const check = (await import(new URL(name, folder).href)).default;
    const said = `player ${name.replace(/\.mjs$/, "")}`;
    if (await parts.run(said, () => check({ browser, origin, output })))
      console.log(`${said}: ok`);
  }
} finally {
  await launched.close();
}
parts.end();
