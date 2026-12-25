// Every page of the Front Office menu, as the browser checks open it, with the sessions pages it
// reaches from This week.
const guild = "guild=100000000000000002";
const team = "/teams/5c4533ae-612f-4a56-9e89-249a55dac16c";

export const officePaths = [
  ["this week", "/dashboard"],
  ["people", "/people"],
  ["teams", "/teams"],
  ["a team", team],
  ["suspensions", `${team}?part=discipline`],
  ["games", "/games"],
  ["a game", "/games/g-next"],
  ["suspended", "/suspensions"],
  ["league", "/league"],
  ["a season", "/league/seasons/77"],
  ["rules", "/rules"],
  ["sync history", "/sync-history"],
  ["sessions", "/sessions"],
  ["a session", "/events/100000000000000100"],
  ["schedule", "/sessions?view=schedule"],
  ["import", "/sessions?view=import"],
  ["reports", "/sessions?view=reports&by=hollow"],
  ["settings", "/settings"],
  ...[
    "roles",
    "channels",
    "time",
    "teams?part=league",
    "teams?part=rulebooks",
    "teams?part=defaults",
    "teams?part=messages",
    "sharpening?part=booking",
    "sharpening?part=posts",
    "sharpening?part=equipment",
    "offers",
    "ice-times?part=rinks",
    "ice-times?part=posts",
  ].map((part) => [part.replace("?part=", " "), `/settings/${part}`]),
  ["setup", "/setup"],
].map(([name, path]) => [
  name,
  `${path}${path.includes("?") ? "&" : "?"}${guild}`,
]);

/** The pages of the people who run Sharpen. */
export const operatorPaths = [
  ["servers", "/platform"],
  ["a server", "/platform/servers/100000000000000009"],
  ["accounts", "/platform/accounts"],
  ["an account", "/platform/accounts/100000000000000061"],
  ["app versions", "/platform/apps"],
  ["audit", "/platform/audit"],
  ["operator reports", "/platform/reports"],
  ["deletions", "/platform/deletions"],
];
