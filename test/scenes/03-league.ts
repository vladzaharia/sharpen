/** The league moves several games at once: one message. */

import { recordVerified } from "../../src/core/slots";
import { raiseSyncFailed } from "../../src/team/league/alerts";
import { seedRules } from "../../src/team/rules/store";
import { chooseBook } from "../helpers/team-rulebook";
import { listed } from "./01-moved";
import { type Bench, clock, type Out, stored } from "./bench";
import { answers, CHANNELS, club, crests, game, positions, TEAM } from "./club";
import { moved, saying } from "./league-moves";
import type { Scene } from "./scene";

export const threeGames = async (bench: Bench) => {
  await club(
    "2026-12-19T08:00",
    game({ id: "ducks", at: "2027-01-02T19:45", opponent: "Puddle Ducks" }),
    game({ id: "barn", at: "2027-01-07T21:30", opponent: "Barn Owls" }),
    game({ id: "wolves", at: "2027-01-13T20:45", opponent: "Wolves" }),
    crests,
    positions,
  )(bench);
  await bench.alarm();
};
export const threeMoved = moved([
  { game: "ducks", time: "2027-01-02T19:00" },
  { game: "barn", rink: "Rink 4" },
  { game: "wolves", time: "2027-01-13T20:00" },
]);

/** A rulebook with a minimum of six, five skaters in the evening before, and two who have said nothing. */
export const short = async (bench: Bench) => {
  await listed(bench);
  bench.at("2026-12-15T10:00");
  await bench.alarm();
  await bench.inServer((core, sql) => {
    seedRules(core.storage);
    chooseBook(sql, TEAM);
  });
  await answers({
    Conway: "in",
    Dunlop: "in",
    Mendoza: "in",
    Goldberg: "out",
    Hollander: "out",
    Shoresy: "out",
    Hitch: "out",
    Averman: "out",
    Tyler: "out",
  })(bench);
};

export default [
  {
    page: "03",
    title: "Three games at once",
    ...stored(threeGames, async (bench) => {
      await game({
        id: "practice",
        at: "2027-01-13T20:15",
        kind: "practice",
      })(bench);
      bench.at("2026-12-19T09:00");
      await threeMoved(bench);
      await bench.alarm();
      return saying(bench, "Take the new times?") as Out;
    }),
  },
  {
    page: "03",
    title: "Near a forfeit",
    ...stored(short, async (bench) => {
      // Two still to hear from, and no reminder has gone by itself yet.
      await answers({ Gaffney: "out", Belchior: "out", Hans: "out" })(bench);
      await bench.inServer((_, sql) => {
        sql.exec("UPDATE team_game_settings SET nudge = 0");
      });
      bench.at("2026-12-16T20:30");
      await bench.alarm();
      return saying(bench, "are needed") as Out;
    }),
  },
  {
    page: "06",
    title: "The league is silent",
    ...stored(listed, async (bench) => {
      const since = clock("2026-12-15T06:00");
      await bench.inServer((core, sql) => {
        sql.exec(
          "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES (?, 'khl', 'test', 1) ON CONFLICT(team_id) DO UPDATE SET source = 'khl'",
          TEAM,
        );
        sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '990001', '1', '920001', 'test', 1)",
          TEAM,
        );
        sql.exec(
          "INSERT INTO league_sync_log (team_id, kind, outcome, at) VALUES (?, 'schedule', 'failed', ?)",
          TEAM,
          since,
        );
        const settings = core.storage.kv.get<{ team?: object }>("settings");
        core.storage.kv.put("settings", {
          ...settings,
          team: { ...settings?.team, alertsChannelId: CHANNELS.captains },
        });
        recordVerified(core.storage, [CHANNELS.captains]);
        raiseSyncFailed(core, TEAM, since);
      });
      bench.at("2026-12-16T09:00");
      await bench.alarm(4);
      return saying(bench, "has not answered") as Out;
    }),
  },
] satisfies Scene[];
