import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { planOf } from "./ci/browser-groups.mjs";

const [first, second] = process.argv.slice(2);
const list = first === "--list";
const group = (list ? second : first) ?? "all";
const plan = planOf(group);

if (list) {
  console.log(JSON.stringify(plan));
} else {
  const ci = process.env.GITHUB_ACTIONS === "true";
  const red = [];
  const run = (suite, env, title = suite) => {
    const [name, ...options] = suite.split(" ");
    const script = fileURLToPath(new URL(`./${name}.mjs`, import.meta.url));
    if (ci) console.log(`::group::${title}`);
    const { status, error, signal } = spawnSync(
      process.execPath,
      [script, ...options],
      {
        env,
        stdio: "inherit",
      },
    );
    if (ci) console.log("::endgroup::");
    if (error) throw error;
    if (signal) console.error(`${title} stopped with ${signal}`);
    // The next suite still runs, so that one run names every red one.
    if (status !== 0) red.push(title);
  };
  for (const suite of plan.suites)
    run(
      suite,
      suite === "gameday-browser-check" && plan.gameDayShard
        ? { ...process.env, GAMEDAY_SHARD: plan.gameDayShard }
        : suite === "player-browser-check" && plan.playerShard
          ? { ...process.env, PLAYER_SHARD: plan.playerShard }
          : suite === "hone-browser-check" && plan.honeShard
            ? { ...process.env, HONE_SHARD: plan.honeShard }
            : process.env,
    );
  // Firefox does not start on every computer, so only CI repeats these in it.
  if (ci && plan.firefox)
    for (const suite of plan.firefox)
      run(
        suite,
        {
          ...process.env,
          SHARPEN_BROWSER: "firefox",
          SHARPEN_SCREENSHOTS: `${process.env.SHARPEN_SCREENSHOTS}/firefox`,
        },
        `${suite} in Firefox`,
      );
  if (red.length) {
    console.error(`Failed: ${red.join(", ")}`);
    process.exit(1);
  }
}
