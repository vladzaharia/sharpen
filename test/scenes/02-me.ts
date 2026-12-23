import {
  playerPrefs,
  savePlayerPrefs,
  setSubWindow,
} from "../../src/team/player-prefs";
import { type Bench, stored } from "./bench";
import { barnOwls, club, game, lineup, season, TEAM } from "./club";
import type { Scene } from "./scene";

const FRIDAY = "2026-12-18T10:05";
const WEDNESDAY = "2026-12-16T12:20";

/** Bo's lines from the league's sheets of this fall, oldest first: goals and assists a night. */
const FALL: [string, string, number, number][] = [
  ["2026-09-24T21:30", "Northshore", 1, 0],
  ["2026-10-01T21:30", "Wolves", 0, 1],
  ["2026-10-08T21:30", "Fog Hawks", 0, 0],
  ["2026-10-15T21:30", "Northshore", 2, 0],
  ["2026-10-22T21:30", "Wolves", 0, 2],
  ["2026-10-29T21:30", "Fog Hawks", 0, 0],
  ["2026-11-05T21:30", "Northshore", 1, 0],
  ["2026-11-12T21:30", "Fog Hawks", 1, 1],
  ["2026-11-19T21:30", "Wolves", 1, 1],
  ["2026-11-25T21:30", "Northshore", 1, 1],
  ["2026-11-30T21:30", "Wolves", 2, 1],
];
/** A played game of his club with a sheet line for each of these players. */
const sheet =
  (who: "Bo" | "Remy" | "Rae" | "Tay" = "Bo") =>
  async (bench: Bench) => {
    for (const [n, [at, opponent, goals, assists]] of FALL.entries()) {
      const id = `${who}-${n}`;
      await game({ id, at, opponent })(bench);
      await bench.inServer((_, sql) =>
        sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, person_id, goalie, goals, assists, pim, saves, shots_against, goals_against, source, sheet_hash, fetched_at)
           VALUES ('team', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'upload', 'h', 0)`,
          TEAM,
          id,
          who,
          TEAM,
          who,
          who,
          who === "Remy" ? 1 : 0,
          goals,
          assists,
          n === 3 || n === 7 || n === 9 ? 2 : 0,
          who === "Remy" ? 30 + n : null,
          who === "Remy" ? 33 + n : null,
          who === "Remy" ? n % 4 : null,
        ),
      );
    }
  };

/** Bo as somebody who registered, with his team and hollow. */
const registered = async (bench: Bench) => {
  await bench.inServer((_, sql) => {
    sql.exec("UPDATE people SET team_id = ?", TEAM);
    sql.exec(
      "UPDATE profiles SET registered_at = 1, preferred_hollow = 'radius-1_2' WHERE person_id = 'Bo'",
    );
    for (const [position, rank] of [
      ["W", 1],
      ["C", 2],
    ])
      sql.exec(
        "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES ('Bo', ?, ?, 'self', 'test', 0)",
        position,
        rank,
      );
    sql.exec(
      "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', '990001', '900001', 'Bo', 1)",
    );
    sql.exec(
      "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', '990001', '1', '920001', '900001', '8', 1, 1)",
    );
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '990001', '1', '920001', 'test', 1)",
      TEAM,
    );
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('Bo', 'khl', '990001', '900001', 'test', 1)",
    );
  });
};
const me = async (b: Bench, fields?: Record<string, string>) => {
  await b.command("profile", [], "Bo");
  if (!fields) return;
  await b.press("profile:edit");
  await b.submit(fields);
};

/** A choice from Everything. */
const open = async (
  b: Bench,
  view: string,
  who: "Bo" | "Remy" | "Robin" = "Bo",
) => {
  await b.command("everything", [], who);
  await b.press("tm:me:-:open-view", who, [view]);
};

/** A list's choices, pressed one after another from Everything's view. */
const choose =
  (view: string, ...picks: [string, string[]][]) =>
  async (b: Bench) => {
    await open(b, view);
    for (const [id, values] of picks) await b.press(id, "Bo", values);
  };

const scene = (
  page: "02" | "06",
  title: string,
  seed: ReturnType<typeof club>,
  act: (b: Bench) => Promise<unknown>,
): Scene => ({
  page,
  title,
  ...stored(seed, async (b) => {
    await act(b);
  }),
});

export default [
  scene("02", "Bo's season", club(FRIDAY, sheet()), (b) => open(b, "stats")),
  scene("02", "A goalie's season", club(FRIDAY, sheet("Remy")), (b) =>
    open(b, "stats", "Remy"),
  ),
  scene("02", "Leaders", club(FRIDAY, sheet(), sheet("Rae")), async (b) => {
    await open(b, "stats");
    await b.press("tm:me:-:leaders", "Bo");
  }),
  scene("02", "Before the first game", club(WEDNESDAY, game()), async (b) => {
    await open(b, "stats");
    await b.press("I'm in for Thu", "Bo");
    await open(b, "stats");
  }),
  scene("02", "Reminders", club(WEDNESDAY, game()), choose("reminders")),
  scene(
    "02",
    "The three choices",
    club(WEDNESDAY, game()),
    choose("reminders"),
  ),
  scene(
    "02",
    "Changes only",
    club(WEDNESDAY, game()),
    choose("reminders", ["tm:me:-:reminders-submit", ["essentials"]]),
  ),
  scene("02", "Sub requests", club(WEDNESDAY, game()), async (b) => {
    await b.inServer((_, sql) => {
      savePlayerPrefs(sql, "Bo", {
        subRequests: "any",
        subPositions: ["C", "W"],
      });
      const now = Math.floor(Date.now() / 1000);
      setSubWindow(sql, "Bo", now, {
        until: Date.parse("2026-12-16T21:00:00-08:00") / 1000,
        expectedVersion: playerPrefs(sql, "Bo", now).subVersion ?? 0,
      });
    });
    await open(b, "sub-prefs");
  }),
  scene(
    "02",
    "Positions",
    club(WEDNESDAY, game()),
    choose(
      "ranks",
      ["tm:me:1:ranks-pick", ["W"]],
      ["tm:me:2:ranks-pick", ["C"]],
    ),
  ),
  scene(
    "02",
    "Duties",
    club(WEDNESDAY, season, barnOwls, lineup()),
    choose("duties", ["tm:me:ice-owls:duties-save", ["beer", "pucks"]]),
  ),
  scene("02", "The rulebook", club(WEDNESDAY, game()), async (b) => {
    await b.command("rules", [], "Bo");
    await b.press("tm:rules:league-1:topic", "Bo", ["suspensions"]);
    await b.press("tm:rules:league-1:entry", "Bo", [
      "khl:9941:2026-09-15:reference-2/three-penalty-ladder",
    ]);
  }),
  scene("06", "No rule by that word", club(WEDNESDAY, game()), (b) =>
    b.command(
      "rules",
      [{ name: "search", type: 3, value: "glove pass" }],
      "Bo",
    ),
  ),
  scene("06", "No stats yet", club(WEDNESDAY, game()), (b) =>
    open(b, "stats", "Robin"),
  ),
  scene("02", "Who you are here", club(WEDNESDAY, registered), (b) => me(b)),
  scene("02", "Change", club(WEDNESDAY, registered), (b) =>
    me(b).then(() => b.press("profile:edit")),
  ),
  scene(
    "02",
    "The new number is on the sweater",
    club(WEDNESDAY, registered),
    (b) => me(b, { number: "88" }),
  ),
  scene("02", "A number that is taken", club(WEDNESDAY, registered), (b) =>
    me(b, { number: "22" }),
  ),
  scene("02", "Phone number", club(WEDNESDAY, registered), (b) =>
    me(b).then(() => b.press("Phone number")),
  ),
  scene("02", "Deleted", club(WEDNESDAY, registered), async (b) => {
    await me(b);
    await b.press("Phone number");
    await b.submit({ phone: "415 555 0142" });
    await b.press("Delete my number");
  }),
] satisfies Scene[];
