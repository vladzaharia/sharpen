export const suites = [
  "browser-check",
  "modules-browser-check",
  "settings-browser-check",
  "setup-browser-check",
  "profile-browser-check",
  "brand-kit-check",
  "apps-browser-check",
  "hone-browser-check",
  "hone-views-check",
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

const hands = (suite, count, name = suite.split("-")[0]) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `${name}-${i + 1}`,
      [`${suite} --shard=${i + 1}/${count}`],
    ]),
  );

// Each group has a runner of its own, and all start at once, so the longest one decides how long a
// run takes. They hold about 6 minutes each. A suite may carry options, so one can stand in several
// groups with a part of its work each.
const groups = {
  ...hands("gameday-browser-check", 6),
  ...hands("player-browser-check", 5),
  ...hands("hone-browser-check", 3),
  ...hands("parts-shots --check", 2),
  "profile-1": ["profile-browser-check phone", "rules-browser-check"],
  "profile-2": [
    "profile-browser-check desktop",
    "office-people-check",
    "office-games-check",
  ],
  "profile-3": [
    "profile-browser-check tablet",
    "setup-browser-check",
    "brand-kit-check",
  ],
  settings: ["settings-browser-check"],
  apps: ["apps-browser-check"],
  components: [
    "grind-bench-check",
    "sharpen-ui-browser-check",
    "shell-history-check",
    "motion-parts-check",
  ],
  identity: [
    "hosts-browser-check",
    "email-sign-in-browser-check",
    "sign-in-methods-browser-check",
    "posted-forms-browser-check",
    "scan-browser-check",
  ],
  platform: ["grind-pair-check", "platform-browser-check"],
  site: ["site-browser-check", "modules-browser-check"],
  tours: [
    "tours-browser-check rally",
    "tours-browser-check stride",
    "tour-browser-check",
  ],
  guides: [
    "docs-browser-check",
    "tour-content-browser-check",
    "tours-browser-check grind",
    "tours-browser-check office",
  ],
  reach: ["first-paint-check", "reach-check"],
  holidays: ["holiday-browser-check"],
  ...hands("no-flash-check", 2, "no-flash"),
  offline: ["offline-browser-check", "install-browser-check"],
};

// CI repeats these in Firefox, which does not start on every computer.
export const firefoxSuites = [
  "sharpen-ui-browser-check",
  "tours-browser-check filters",
  "motion-parts-check",
];

const scriptOf = (suite) => suite.split(" ")[0];
const named = new Set(Object.values(groups).flat().map(scriptOf));

/** The groups that CI runs. "rest" holds every suite that no group names. */
export const ciGroups = [...Object.keys(groups), "firefox", "rest"];

/** The suites of a group, or of all groups whose names begin with it, whole. */
export function suitesOf(group) {
  if (group === "all") return suites;
  if (group === "firefox") return firefoxSuites;
  if (group === "rest")
    return suites.filter((suite) => !named.has(scriptOf(suite)));
  if (Object.hasOwn(groups, group)) return groups[group];
  const whole = Object.keys(groups).filter((name) =>
    name.startsWith(`${group}-`),
  );
  if (!whole.length) throw new Error(`Unknown browser check group "${group}"`);
  return whole.flatMap((name) => groups[name]);
}
