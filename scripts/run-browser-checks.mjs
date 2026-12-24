import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const suites = [
  "browser-check",
  "modules-browser-check",
  "settings-browser-check",
  "setup-browser-check",
  "profile-browser-check",
  "brand-kit-check",
  "apps-browser-check",
  "hone-browser-check",
  "hosts-browser-check",
  "email-sign-in-browser-check",
  "sign-in-methods-browser-check",
  "posted-forms-browser-check",
  "gameday-browser-check",
  "rules-browser-check",
  "office-games-check",
  "office-people-check",
  "tour-browser-check",
  "tour-content-browser-check",
  "tours-browser-check",
  "platform-browser-check",
  "site-browser-check",
  "install-browser-check",
  "player-browser-check",
  "scan-browser-check",
  "grind-pair-check",
  "grind-bench-check",
  "docs-browser-check",
  "sharpen-ui-browser-check",
  "holiday-browser-check",
  "shell-history-check",
  "layer-check",
  "motion-parts-check",
  "offline-browser-check",
  "parts-shots --check",
  "no-flash-check",
  "reach-check",
  "first-paint-check",
];

// A runner's limit is 20 minutes. A group that comes past 15 gives a suite to a shorter one.
const groups = {
  profile: {
    suites: ["profile-browser-check", "office-people-check", "brand-kit-check"],
  },
  "gameday-1": {
    suites: ["gameday-browser-check"],
    gameDayShard: "1/3",
  },
  "hone-1": { suites: ["hone-browser-check"], honeShard: "1/2" },
  "hone-2": {
    suites: ["hone-browser-check", "site-browser-check"],
    honeShard: "2/2",
  },
  hone: { suites: ["hone-browser-check"] },
  identity: {
    suites: [
      "hosts-browser-check",
      "email-sign-in-browser-check",
      "sign-in-methods-browser-check",
      "posted-forms-browser-check",
      "scan-browser-check",
      "grind-pair-check",
      "platform-browser-check",
    ],
  },
  "gameday-2": {
    suites: ["gameday-browser-check"],
    gameDayShard: "2/3",
  },
  "gameday-3": {
    suites: ["gameday-browser-check"],
    gameDayShard: "3/3",
  },
  "players-1": {
    suites: ["player-browser-check"],
    playerShard: "1/3",
  },
  "players-2": {
    suites: ["player-browser-check"],
    playerShard: "2/3",
  },
  "players-3": {
    suites: ["player-browser-check"],
    playerShard: "3/3",
  },
  players: {
    suites: ["player-browser-check", "scan-browser-check", "grind-pair-check"],
  },
  components: {
    suites: [
      "grind-bench-check",
      "sharpen-ui-browser-check",
      "apps-browser-check",
      "shell-history-check",
      "motion-parts-check",
    ],
  },
  parts: { suites: ["parts-shots --check"] },
  settings: { suites: ["settings-browser-check", "modules-browser-check"] },
  reach: {
    suites: [
      "first-paint-check",
      "reach-check",
      "no-flash-check",
      "holiday-browser-check",
    ],
  },
  guides: {
    suites: [
      "docs-browser-check",
      "tour-browser-check",
      "tour-content-browser-check",
      "tours-browser-check",
      "install-browser-check",
    ],
  },
};

const [first, second] = process.argv.slice(2);
const list = first === "--list";
const group = (list ? second : first) ?? "all";
const named = new Set(Object.values(groups).flatMap((entry) => entry.suites));
let plan;
if (group === "all") plan = { suites };
else if (group === "rest")
  plan = { suites: suites.filter((suite) => !named.has(suite)) };
else if (Object.hasOwn(groups, group)) plan = groups[group];
else throw new Error(`Unknown browser check group "${group}"`);

if (list) {
  console.log(JSON.stringify(plan));
} else {
  const ci = process.env.GITHUB_ACTIONS === "true";
  const red = [];
  for (const suite of plan.suites) {
    const env =
      suite === "gameday-browser-check" && plan.gameDayShard
        ? { ...process.env, GAMEDAY_SHARD: plan.gameDayShard }
        : suite === "player-browser-check" && plan.playerShard
          ? { ...process.env, PLAYER_SHARD: plan.playerShard }
          : suite === "hone-browser-check" && plan.honeShard
            ? { ...process.env, HONE_SHARD: plan.honeShard }
            : process.env;
    const [name, ...options] = suite.split(" ");
    const script = fileURLToPath(new URL(`./${name}.mjs`, import.meta.url));
    if (ci) console.log(`::group::${suite}`);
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
    if (signal) console.error(`${suite} stopped with ${signal}`);
    // The next suite still runs, so that one run names every red one.
    if (status !== 0) red.push(suite);
  }
  if (red.length) {
    console.error(`Failed: ${red.join(", ")}`);
    process.exit(1);
  }
}
