export const suites = [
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
export const groups = {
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
    firefox: [
      "sharpen-ui-browser-check",
      "tours-browser-check filters",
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

// The groups that CI runs, each on its own runner. "rest" holds every suite that no group names.
export const ciGroups = [
  "profile",
  "gameday-1",
  "gameday-2",
  "gameday-3",
  "hone-1",
  "hone-2",
  "identity",
  "guides",
  "components",
  "parts",
  "players-1",
  "players-2",
  "players-3",
  "settings",
  "reach",
  "rest",
];

export function planOf(group) {
  if (group === "all") return { suites };
  if (Object.hasOwn(groups, group)) return groups[group];
  if (group !== "rest")
    throw new Error(`Unknown browser check group "${group}"`);
  const named = new Set(Object.values(groups).flatMap((entry) => entry.suites));
  return { suites: suites.filter((suite) => !named.has(suite)) };
}
