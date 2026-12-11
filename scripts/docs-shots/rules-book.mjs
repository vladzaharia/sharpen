/** Entries of the shipped rulebooks (src/team/rules/seed), word for word, for the Rules screens and the Player app. */
const khlPdf =
  "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf";
const usahPdf =
  "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf";

export const rulebooks = {
  league: { id: "set1", title: "Kraken Hockey League guidelines", url: khlPdf },
  usah: { id: "set2", title: "USA Hockey rules", url: usahPdf },
};
export const topics = ["captains", "penalties", "suspensions", "game"];

/** [group, key, topic, title, body, citation, page, league decides, overrides] */
export const entries = [
  [
    "league",
    "captains",
    "captains",
    "Captains and Alternates",
    "Each team elects at least one captain and ideally one or two alternates. They organize the team, manage dues and are the contact with the league and with officials.",
    "p.5",
    5,
    false,
    null,
  ],
  [
    "league",
    "penalty-lengths",
    "penalties",
    "Penalty lengths",
    "Periods 1 and 2: minor 3:00, major 7:00, misconduct 10:00. Period 3 and overtime: 2:00, 5:00, 10:00; the same when period 3 runs on run time.",
    "p.12 to 13, 1, 2, 5",
    12,
    false,
    null,
  ],
  [
    "league",
    "three-penalty-ejection",
    "penalties",
    "Three penalties in a game",
    "A player is ejected on their third penalty of a game. Misconducts count; a double minor counts 2; a penalty-shot foul and a delayed penalty with a goal count 1; a bench minor does not count.",
    "p.13, 7 to 10; 3 Penalties in 1 Game, 1",
    13,
    false,
    "401(b)",
  ],
  [
    "league",
    "three-penalty-ladder",
    "suspensions",
    "Repeated three-penalty games",
    "Three-penalty games in 12 months: 3rd, 1 game; 4th, 2; 5th, 4; 6th, 8; 7th, a meeting with the disciplinary committee. Served from the team's next game. Whether the 12 months roll or are fixed is not stated.",
    "p.14, 2",
    14,
    true,
    "411(a)",
  ],
  [
    "usah",
    "start-minimum",
    "game",
    "Players to start",
    "A team starts with at least 6 players; below 4 at any time is a forfeit. At most 20 dressed, 18 skaters. Whether this applies in the league is not stated.",
    "201(a), p.15",
    15,
    true,
    null,
  ],
];

/** The entry in the shape of the rules view, from a helper that builds one. */
export const viewEntries = (build) =>
  entries.map(
    ([group, key, topic, title, body, citation, page, decides, overrides]) =>
      build(group, key, topic, title, body, {
        citation,
        page,
        league_decides: decides ? 1 : 0,
        overrides,
        url: `${rulebooks[group].url}#page=${page}`,
        replaces: overrides ? `USAH ${overrides}` : null,
      }),
  );
