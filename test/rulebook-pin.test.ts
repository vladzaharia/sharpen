import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Profiles } from "../src/profiles";
import { applyDisciplineAction, disciplineView } from "../src/team/discipline";
import type { Who } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { applyPlayerAction } from "../src/team/players";
import { rulesView } from "../src/team/rules/api";
import {
  boundSets,
  ruleValue,
  ruleValues,
  seedRules,
} from "../src/team/rules/store";
import { admin, guildId, interaction, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const URL = "https://krakenhockeyleague.com/team/11260?season=2143";
const SEASON = "khl:9941:2143";
const manager: Who = {
  access: { manager: true },
  actorId: "100000000000000300",
  rank: () => null,
};
const root = { administrator: true, manager: true };

/** The 25 keys the app defines (values.ts), each as the KHL guidelines of 9/15/2026 give it; null is unset. */
const EXPECTED: Record<string, unknown> = {
  penalty_length: {
    early: { minor: 180, major: 420, misconduct: 600 },
    late: { minor: 120, major: 300, misconduct: 600 },
    carryoverReduction: { numerator: 1, denominator: 3 },
    overtimeExpands: false,
  },
  three_penalty_limit: {
    limit: 3,
    counts: {
      misconduct: 1,
      doubleMinor: 2,
      penaltyShot: 1,
      delayedWithGoal: 1,
      benchMinor: 0,
    },
  },
  three_penalty_ladder: {
    steps: [
      { occurrence: 3, games: 1 },
      { occurrence: 4, games: 2 },
      { occurrence: 5, games: 4 },
      { occurrence: 6, games: 8 },
    ],
    committeeFrom: 7,
  },
  major_minimum: { games: 2 },
  second_major_minimum: { games: 4 },
  third_major_minimum: { games: 20 },
  game_misconduct_games: { games: 1 },
  match_minimum: { games: 1, openEnded: true },
  window_months: { months: 12, rolling: true },
  appeal_minimum_games: { games: 3 },
  appeal_days: { days: 7 },
  roster_skaters: { min: 9, max: 24 },
  roster_goalies: { min: 1, max: 1 },
  start_minimum: { players: 6 },
  forfeit_below: { players: 4 },
  playoff_minimum_games: { fallWinter: 8, summer: 4 },
  division_gap: { divisions: 2 },
  forfeit_playoff_risk: { forfeits: 3 },
  ineligible_ladder: {
    steps: [
      { occurrence: 1, effect: "forfeit", captainGamesMin: 2 },
      { occurrence: 2, effect: "playoff-ban", captainGamesMin: 10 },
      { occurrence: 3, effect: "season-forfeited", captainGamesMin: null },
    ],
  },
  reentry_total_games: { games: 20 },
  served_on_forfeit: null,
  served_across_teams: null,
  count_game_misconduct_with_major: null,
  count_match: null,
  reentry_window: null,
};

const setup = () =>
  workshop().mutate(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "module-state",
    state: "setup",
  });
const linked = () =>
  runInDurableObject(workshop(), (_, state) => {
    seedRules(state.storage);
    const sql = state.storage.sql;
    const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
    applyPlayerAction(
      { sql, who: manager, now: Date.now() / 1000 },
      { action: "season-link", teamId: team, url: URL },
    );
    return team;
  });
/** A message as structured output, a select's options by value so their order does not matter. */
const normal = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(normal);
  if (node && typeof node === "object")
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) => [
        k,
        k === "options" && Array.isArray(v)
          ? v
              .map(normal)
              .sort((a, b) =>
                String((a as { value: string }).value).localeCompare(
                  String((b as { value: string }).value),
                ),
              )
          : normal(v),
      ]),
    );
  return node;
};
const search = (value: string) =>
  interaction({
    type: 2,
    data: { name: "rules", options: [{ name: "search", type: 3, value }] },
  });

/** Entries by key, so the order they are stored in does not matter. */
const byKey = <T extends { key: string }>(entries: T[]) =>
  entries.toSorted((a, b) => a.key.localeCompare(b.key));
const shown = (view: ReturnType<typeof rulesView>) => ({
  sets: view.sets.map((s) => s.id).sort(),
  league: view.league?.id,
  usah: view.usah?.id,
  entries: byKey(view.entries).map((e) => ({
    key: e.key,
    group: e.group,
    topic: e.topic,
    title: e.title,
    body: e.body,
    citation: e.citation,
    page: e.page,
    leagueDecides: e.league_decides,
    replaces: e.replaces,
    url: e.url,
  })),
  values: byKey(view.values).map((v) => [v.key, v.value, v.entryKey]),
  canEdit: view.canEdit,
  canBind: view.canBind,
});

const CARD_APPEAL = {
  type: 4,
  data: {
    flags: 32832,
    components: [
      {
        type: 17,
        accent_color: 2662524,
        components: [
          {
            type: 10,
            content:
              "## Appeals\nOnly suspensions of 3 games or more. The player, or the captain for them, writes to the Discipline Committee within 7 calendar days of the suspension being issued, saying why and naming witnesses. A referee's call is not a basis.\n<:sharpen_rules:1580191645817643008> [KHL rules p.21](https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=21)",
          },
          {
            type: 1,
            components: [
              {
                type: 3,
                custom_id: "tm:rules:appeals:more:appeal",
                placeholder: "More…",
                options: [
                  {
                    label: "While an appeal is pending",
                    value: "appeal-pending",
                    description: "KHL rules p.22",
                  },
                  {
                    label: "Do not approach officials",
                    value: "dont-approach",
                    description: "KHL rules p.21",
                  },
                ],
              },
            ],
          },
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 5,
                label: "All rules",
                url: "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf",
                emoji: {
                  id: "1580191596391964774",
                  name: "sharpen_league",
                  animated: false,
                },
              },
            ],
          },
        ],
      },
    ],
    allowed_mentions: {
      parse: [],
    },
  },
};
const CARD_USAH = {
  type: 4,
  data: {
    flags: 32832,
    components: [
      {
        type: 17,
        accent_color: 2662524,
        components: [
          {
            type: 10,
            content: "## No rules found",
          },
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 5,
                label: "All rules",
                url: "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf",
                emoji: {
                  id: "1580191596391964774",
                  name: "sharpen_league",
                  animated: false,
                },
              },
            ],
          },
        ],
      },
    ],
    allowed_mentions: {
      parse: [],
    },
  },
};
const CARD_NONE = {
  type: 4,
  data: {
    flags: 32832,
    components: [
      {
        type: 17,
        accent_color: 2662524,
        components: [
          {
            type: 10,
            content: "## No rules found",
          },
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 5,
                label: "All rules",
                url: "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf",
                emoji: {
                  id: "1580191596391964774",
                  name: "sharpen_league",
                  animated: false,
                },
              },
            ],
          },
        ],
      },
    ],
    allowed_mentions: {
      parse: [],
    },
  },
};
/** The linked season, an administrator: every entry as [key, group, page, url], and the 25 values. */
const VIEW_SEASON = {
  sets: ["khl:9941:2026-09-15", "usah:2025-29"],
  league: "khl:9941:2026-09-15",
  usah: "usah:2025-29",
  entries: [
    [
      "adding-players",
      "usah",
      16,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=50",
    ],
    [
      "appeal-pending",
      "league",
      22,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=22",
    ],
    [
      "appeals",
      "league",
      21,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=21",
    ],
    [
      "bench",
      "usah",
      15,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=49",
    ],
    [
      "bench-minor-server",
      "usah",
      84,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=118",
    ],
    [
      "captain-letters",
      "league",
      5,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=5",
    ],
    [
      "captain-privileges",
      "usah",
      16,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=50",
    ],
    [
      "captain-protest",
      "usah",
      16,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=50",
    ],
    [
      "captains",
      "league",
      5,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=5",
    ],
    [
      "carry-over",
      "league",
      12,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=12",
    ],
    [
      "coincidental",
      "usah",
      85,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=119",
    ],
    [
      "conduct",
      "league",
      12,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=12",
    ],
    [
      "dont-approach",
      "league",
      21,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=21",
    ],
    [
      "dues",
      "league",
      5,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=5",
    ],
    [
      "face-protection",
      "league",
      9,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=9",
    ],
    [
      "forfeits",
      "league",
      8,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=8",
    ],
    [
      "game-format",
      "league",
      11,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=11",
    ],
    [
      "game-misconduct",
      "usah",
      87,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=121",
    ],
    [
      "goalie-games-separate",
      "league",
      16,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=16",
    ],
    [
      "goalie-penalties",
      "usah",
      91,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=125",
    ],
    [
      "gretzky-rule",
      "league",
      17,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=17",
    ],
    [
      "harassment",
      "league",
      17,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=17",
    ],
    [
      "id-challenge",
      "league",
      16,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=16",
    ],
    [
      "illegal-players-duty",
      "league",
      6,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=6",
    ],
    [
      "ineligible-player",
      "league",
      15,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=15",
    ],
    [
      "jerseys",
      "league",
      7,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=7",
    ],
    [
      "major",
      "league",
      14,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=14",
    ],
    [
      "match",
      "usah",
      88,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=122",
    ],
    [
      "no-roster",
      "league",
      6,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=6",
    ],
    [
      "past-season-end",
      "league",
      15,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=15",
    ],
    [
      "penalty-lengths",
      "league",
      12,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=12",
    ],
    [
      "playoff-eligibility",
      "league",
      16,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=16",
    ],
    [
      "playoff-format",
      "league",
      11,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=11",
    ],
    [
      "playoff-goalie-sub",
      "league",
      16,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=16",
    ],
    [
      "playoff-violation",
      "league",
      16,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=16",
    ],
    [
      "registration",
      "league",
      4,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=4",
    ],
    [
      "replacing-suspended",
      "league",
      15,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=15",
    ],
    [
      "roster-locked",
      "league",
      6,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=6",
    ],
    [
      "roster-size",
      "league",
      6,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=6",
    ],
    [
      "roster-start-cleanup",
      "league",
      6,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=6",
    ],
    [
      "rule-changes",
      "league",
      22,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=22",
    ],
    [
      "scorekeeper-roster",
      "league",
      6,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=6",
    ],
    [
      "shootout",
      "league",
      12,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=12",
    ],
    [
      "start-minimum",
      "usah",
      15,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=49",
    ],
    [
      "suspended-at-rink",
      "usah",
      83,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=117",
    ],
    [
      "third-period-carryover",
      "league",
      12,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=12",
    ],
    [
      "three-majors",
      "league",
      14,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=14",
    ],
    [
      "three-penalty-ejection",
      "league",
      13,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=13",
    ],
    [
      "three-penalty-ladder",
      "league",
      14,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=14",
    ],
    [
      "tiebreakers",
      "league",
      12,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=12",
    ],
    [
      "timeout",
      "usah",
      206,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=240",
    ],
    [
      "too-many-men",
      "usah",
      17,
      "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=51",
    ],
    [
      "twenty-games",
      "league",
      15,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=15",
    ],
    [
      "two-division",
      "league",
      16,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=16",
    ],
    [
      "two-majors",
      "league",
      14,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=14",
    ],
    [
      "unapproved-players",
      "league",
      6,
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=6",
    ],
  ],
  values: [
    ["appeal_days", '{"days":7}', "appeals"],
    ["appeal_minimum_games", '{"games":3}', "appeals"],
    ["count_game_misconduct_with_major", null, null],
    ["count_match", null, null],
    ["division_gap", '{"divisions":2}', "two-division"],
    ["forfeit_below", '{"players":4}', "start-minimum"],
    ["forfeit_playoff_risk", '{"forfeits":3}', "forfeits"],
    ["game_misconduct_games", '{"games":1}', "game-misconduct"],
    [
      "ineligible_ladder",
      '{"steps":[{"occurrence":1,"effect":"forfeit","captainGamesMin":2},{"occurrence":2,"effect":"playoff-ban","captainGamesMin":10},{"occurrence":3,"effect":"season-forfeited","captainGamesMin":null}]}',
      "ineligible-player",
    ],
    ["major_minimum", '{"games":2}', "major"],
    ["match_minimum", '{"games":1,"openEnded":true}', "match"],
    [
      "penalty_length",
      '{"early":{"minor":180,"major":420,"misconduct":600},"late":{"minor":120,"major":300,"misconduct":600},"carryoverReduction":{"numerator":1,"denominator":3},"overtimeExpands":false}',
      "penalty-lengths",
    ],
    [
      "playoff_minimum_games",
      '{"fallWinter":8,"summer":4}',
      "playoff-eligibility",
    ],
    ["reentry_total_games", '{"games":20}', "twenty-games"],
    ["reentry_window", null, null],
    ["roster_goalies", '{"min":1,"max":1}', "roster-size"],
    ["roster_skaters", '{"min":9,"max":24}', "roster-size"],
    ["second_major_minimum", '{"games":4}', "two-majors"],
    ["served_across_teams", null, null],
    ["served_on_forfeit", null, null],
    ["start_minimum", '{"players":6}', "start-minimum"],
    ["third_major_minimum", '{"games":20}', "three-majors"],
    [
      "three_penalty_ladder",
      '{"steps":[{"occurrence":3,"games":1},{"occurrence":4,"games":2},{"occurrence":5,"games":4},{"occurrence":6,"games":8}],"committeeFrom":7}',
      "three-penalty-ladder",
    ],
    [
      "three_penalty_limit",
      '{"limit":3,"counts":{"misconduct":1,"doubleMinor":2,"penaltyShot":1,"delayedWithGoal":1,"benchMinor":0}}',
      "three-penalty-ejection",
    ],
    ["window_months", '{"months":12,"rolling":true}', "three-penalty-ladder"],
  ],
  canEdit: true,
  canBind: true,
};
const VIEW_SEARCH = {
  sets: ["khl:9941:2026-09-15", "usah:2025-29"],
  league: "khl:9941:2026-09-15",
  usah: "usah:2025-29",
  entries: [
    {
      key: "forfeits",
      group: "league",
      topic: "forfeits",
      title: "Forfeits",
      body: "A forfeit is a 1–0 loss and is not made up. Three forfeits in a season may remove the team from the playoffs.",
      citation: "p.8",
      page: 8,
      leagueDecides: 0,
      replaces: null,
      url: "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=8",
    },
    {
      key: "ineligible-player",
      group: "league",
      topic: "eligibility",
      title: "Ineligible or suspended player used",
      body: "Using a player not on the official roster or serving a suspension forfeits the game, at once if found during it. Captain and alternates get at least 2 games, even if absent. 2nd time in a season: playoff ban and at least 10 games. 3rd: rest of season forfeited.",
      citation: "p.15 to 16, Supp. Rule 3, 2",
      page: 15,
      leagueDecides: 0,
      replaces: null,
      url: "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=15",
    },
    {
      key: "start-minimum",
      group: "usah",
      topic: "game",
      title: "Players to start",
      body: "A team starts with at least 6 players; below 4 at any time is a forfeit. At most 20 dressed, 18 skaters. Whether this applies in the league is not stated.",
      citation: "201(a), p.15",
      page: 15,
      leagueDecides: 1,
      replaces: null,
      url: "https://cdn3.sportngin.com/attachments/document/4f1a-3442850/2025-29_USAH_Playing_Rules___Casebook.pdf#page=49",
    },
    {
      key: "unapproved-players",
      group: "league",
      topic: "subs",
      title: "Adding players",
      body: "Adding players without written league approval, including players from the team whose game just ended, can mean C/A suspensions, forfeited wins, a playoff ban or expulsion.",
      citation: "p.6, Team Rosters 7",
      page: 6,
      leagueDecides: 0,
      replaces: null,
      url: "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=6",
    },
  ],
  values: [
    ["appeal_days", '{"days":7}', "appeals"],
    ["appeal_minimum_games", '{"games":3}', "appeals"],
    ["count_game_misconduct_with_major", null, null],
    ["count_match", null, null],
    ["division_gap", '{"divisions":2}', "two-division"],
    ["forfeit_below", '{"players":4}', "start-minimum"],
    ["forfeit_playoff_risk", '{"forfeits":3}', "forfeits"],
    ["game_misconduct_games", '{"games":1}', "game-misconduct"],
    [
      "ineligible_ladder",
      '{"steps":[{"occurrence":1,"effect":"forfeit","captainGamesMin":2},{"occurrence":2,"effect":"playoff-ban","captainGamesMin":10},{"occurrence":3,"effect":"season-forfeited","captainGamesMin":null}]}',
      "ineligible-player",
    ],
    ["major_minimum", '{"games":2}', "major"],
    ["match_minimum", '{"games":1,"openEnded":true}', "match"],
    [
      "penalty_length",
      '{"early":{"minor":180,"major":420,"misconduct":600},"late":{"minor":120,"major":300,"misconduct":600},"carryoverReduction":{"numerator":1,"denominator":3},"overtimeExpands":false}',
      "penalty-lengths",
    ],
    [
      "playoff_minimum_games",
      '{"fallWinter":8,"summer":4}',
      "playoff-eligibility",
    ],
    ["reentry_total_games", '{"games":20}', "twenty-games"],
    ["reentry_window", null, null],
    ["roster_goalies", '{"min":1,"max":1}', "roster-size"],
    ["roster_skaters", '{"min":9,"max":24}', "roster-size"],
    ["second_major_minimum", '{"games":4}', "two-majors"],
    ["served_across_teams", null, null],
    ["served_on_forfeit", null, null],
    ["start_minimum", '{"players":6}', "start-minimum"],
    ["third_major_minimum", '{"games":20}', "three-majors"],
    [
      "three_penalty_ladder",
      '{"steps":[{"occurrence":3,"games":1},{"occurrence":4,"games":2},{"occurrence":5,"games":4},{"occurrence":6,"games":8}],"committeeFrom":7}',
      "three-penalty-ladder",
    ],
    [
      "three_penalty_limit",
      '{"limit":3,"counts":{"misconduct":1,"doubleMinor":2,"penaltyShot":1,"delayedWithGoal":1,"benchMinor":0}}',
      "three-penalty-ejection",
    ],
    ["window_months", '{"months":12,"rolling":true}', "three-penalty-ladder"],
  ],
  canEdit: true,
  canBind: true,
};
const VIEW_TOPIC = {
  sets: ["khl:9941:2026-09-15", "usah:2025-29"],
  league: "khl:9941:2026-09-15",
  usah: "usah:2025-29",
  entries: [
    {
      key: "appeal-pending",
      group: "league",
      topic: "appeals",
      title: "While an appeal is pending",
      body: "The player serves the suspension while the appeal is pending.",
      citation: "p.22, Appeals 5",
      page: 22,
      leagueDecides: 0,
      replaces: null,
      url: "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=22",
    },
    {
      key: "appeals",
      group: "league",
      topic: "appeals",
      title: "Appeals",
      body: "Only suspensions of 3 games or more. The player, or the captain for them, writes to the Discipline Committee within 7 calendar days of the suspension being issued, saying why and naming witnesses. A referee's call is not a basis.",
      citation: "p.21, Appeals 1, 2",
      page: 21,
      leagueDecides: 0,
      replaces: null,
      url: "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=21",
    },
    {
      key: "dont-approach",
      group: "league",
      topic: "appeals",
      title: "Do not approach officials",
      body: "Never approach league officials or scorekeepers about a suspension; it may be treated as harassment. Questions go to the commissioner by phone.",
      citation: "p.21 to 22, Appeals 4",
      page: 21,
      leagueDecides: 0,
      replaces: null,
      url: "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=21",
    },
  ],
  values: [],
  canEdit: false,
  canBind: false,
};

describe("what a team linked to the Kraken Hockey League reads from the rules", () => {
  it("resolves every rule key to the value the guidelines give, and leaves five unset", async () => {
    await setup();
    await linked();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const sets = boundSets(sql, SEASON);
      expect(sets.league?.id).toBe("khl:9941:2026-09-15");
      const resolved = Object.fromEntries(
        ruleValues(sql, sets.league?.id ?? "").map((v) => [
          v.key,
          ruleValue(sql, sets, v.key),
        ]),
      );
      expect(Object.keys(EXPECTED)).toHaveLength(25);
      expect(resolved).toEqual(EXPECTED);
    });
  });

  it("renders the /rules card for a rule of the linked league", async () => {
    await setup();
    await linked();
    expect(normal(await workshop().handle(search("appeal")))).toEqual(
      CARD_APPEAL,
    );
  });

  it("renders the /rules card for a rule USA Hockey states", async () => {
    await setup();
    await linked();
    expect(normal(await workshop().handle(search("timeout")))).toEqual(
      CARD_USAH,
    );
  });

  it("renders the empty /rules card when nothing matches", async () => {
    await setup();
    await linked();
    expect(normal(await workshop().handle(search("zzzz")))).toEqual(CARD_NONE);
  });

  it("serves the reference for the linked season", async () => {
    await setup();
    await linked();
    await runInDurableObject(workshop(), (_, state) => {
      const view = shown(
        rulesView(state.storage.sql, root, { season: SEASON }),
      );
      expect({
        ...view,
        entries: view.entries.map((e) => [e.key, e.group, e.page, e.url]),
      }).toEqual(VIEW_SEASON);
    });
  });

  it("serves the reference for a search", async () => {
    await setup();
    await linked();
    await runInDurableObject(workshop(), (_, state) => {
      expect(
        shown(rulesView(state.storage.sql, root, { q: "forfeit" })),
      ).toEqual(VIEW_SEARCH);
    });
  });

  it("serves the reference for a topic of the linked season, without values to a member", async () => {
    await setup();
    await linked();
    await runInDurableObject(workshop(), (_, state) => {
      expect(
        shown(
          rulesView(
            state.storage.sql,
            { administrator: false, manager: false },
            { season: SEASON, topic: "appeals" },
          ),
        ),
      ).toEqual(VIEW_TOPIC);
    });
  });

  it("allows an appeal of three games with seven days, and none of two games", async () => {
    await setup();
    await runInDurableObject(workshop(), (_, state) => {
      seedRules(state.storage);
      const sql = state.storage.sql;
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      applyPlayerAction(
        { sql, who: manager, now: Date.now() / 1000 },
        { action: "season-link", teamId: team, url: URL },
      );
      sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Skater 1')");
      for (const [key, games] of [
        ["k2", 2],
        ["k3", 3],
      ] as const) {
        sql.exec(
          "INSERT INTO suspensions (id, person_id, provider, league_ref, team_id, source, league_key, state, on_date, games, entered_by, created_at) VALUES (?, 'p1', 'khl', '9941', ?, 'league', ?, 'active', '2026-12-08', ?, 'test', 0)",
          `s${key}`,
          team,
          key,
          games,
        );
        sql.exec(
          "INSERT INTO league_suspension_rows (provider, league_ref, league_key, player_ref, league_team_ref, season_ref, on_date, games, first_seen, last_seen) VALUES ('khl', '9941', ?, '1', '11260', '2143', '2026-12-08', ?, 0, 0)",
          key,
          games,
        );
      }
      const deadlines = Object.fromEntries(
        (disciplineView(sql, manager, team)?.suspensions ?? []).map((row) => [
          row.games,
          row.appealDeadline,
        ]),
      );
      expect(deadlines).toEqual({ 2: null, 3: "2026-12-15" });
      const appeal = (id: string) =>
        applyDisciplineAction(
          {
            sql,
            who: manager,
            personId: undefined,
            now: Date.now() / 1000,
            zone: "America/Los_Angeles",
          },
          { action: "susp-appeal", id, expectedVersion: 0 },
        );
      expect(() => appeal("sk2")).toThrow("too short");
      expect(() => appeal("sk3")).not.toThrow();
    });
  });

  it("reads a suspension dated 2025-01-01 under the linked league's current rules, as there is no dating yet", async () => {
    await setup();
    await runInDurableObject(workshop(), (_, state) => {
      seedRules(state.storage);
      const sql = state.storage.sql;
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      applyPlayerAction(
        { sql, who: manager, now: Date.now() / 1000 },
        { action: "season-link", teamId: team, url: URL },
      );
      sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Skater 1')");
      for (const games of [2, 3]) {
        sql.exec(
          "INSERT INTO suspensions (id, person_id, provider, league_ref, team_id, source, state, on_date, games, entered_by, created_at) VALUES (?, 'p1', 'khl', '9941', ?, 'entered', 'active', '2025-01-01', ?, 'test', 0)",
          `old${games}`,
          team,
          games,
        );
      }
      const deadlines = Object.fromEntries(
        (disciplineView(sql, manager, team)?.suspensions ?? []).map((row) => [
          row.games,
          row.appealDeadline,
        ]),
      );
      // Today's code: the 9/15/2026 values apply whatever the date; 3 games plus 7 days.
      expect(deadlines).toEqual({ 2: null, 3: "2025-01-08" });
    });
  });

  it("reads no league's rules for a team with no league link", async () => {
    await setup();
    await runInDurableObject(workshop(), (_, state) => {
      seedRules(state.storage);
      const sql = state.storage.sql;
      const team = new Profiles(sql).saveTeam({ name: "Red Team" });
      sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Skater 1')");
      sql.exec(
        "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at) VALUES ('u2', 'p1', ?, 'entered', 'active', '2026-12-08', 2, 'test', 0)",
        team,
      );
      const rows = disciplineView(sql, manager, team)?.suspensions ?? [];
      expect(rows.map((row) => row.appealDeadline)).toEqual([null]);
      expect(() =>
        applyDisciplineAction(
          {
            sql,
            who: manager,
            personId: undefined,
            now: Date.now() / 1000,
            zone: "America/Los_Angeles",
          },
          { action: "susp-appeal", id: "u2", expectedVersion: 0 },
        ),
      ).not.toThrow();
    });
  });

  it("leaves the forfeit counting flag unset and the forfeit threshold at four players", async () => {
    await setup();
    await linked();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const sets = boundSets(sql, SEASON);
      expect(ruleValue(sql, sets, "served_on_forfeit")).toBeNull();
      expect(ruleValue(sql, sets, "forfeit_below")).toEqual({ players: 4 });
    });
  });
});
