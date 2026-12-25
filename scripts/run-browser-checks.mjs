import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { suitesOf } from "./ci/browser-groups.mjs";

const [first, second] = process.argv.slice(2);
const list = first === "--list";
const group = (list ? second : first) ?? "all";
const suites = suitesOf(group);

if (list) {
  console.log(suites.join("\n"));
} else {
  const ci = process.env.GITHUB_ACTIONS === "true";
  const env =
    group === "firefox"
      ? { ...process.env, SHARPEN_BROWSER: "firefox" }
      : process.env;
  const red = [];
  for (const suite of suites) {
    const [name, ...options] = suite.split(" ");
    const script = fileURLToPath(new URL(`./${name}.mjs`, import.meta.url));
    if (ci) console.log(`::group::${suite}`);
    const { status, error, signal } = spawnSync(
      process.execPath,
      [script, ...options],
      { env, stdio: "inherit" },
    );
    if (ci) console.log("::endgroup::");
    if (error) throw error;
    if (signal) console.error(`${suite} stopped with ${signal}`);
    // The next suite still runs, so that one run names every red one.
    if (status !== 0) red.push(suite);
  }
  if (red.length) {
    console.error(`Failed: ${red.join(", ")}`);
    process.exit(1);
  }
}
