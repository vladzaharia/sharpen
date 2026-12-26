import { matchTick } from "../../src/team/players-discord";
import { type Bench, stored } from "./bench";
import { closed, club, game, TEAM, typing } from "./club";
import { noTeam } from "./no-team";
import type { Scene } from "./scene";

const ROSTER = [
  ["900044", "Reed", "44"],
  ["900014", "Reed Hitch", "14"],
] as const;
const TARGET = "khl:990001:900044";

/** The league has two names that could be Reed, and no name of theirs is linked. */
const league = (bench: Bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl', '990001', '990100', 0, 1)",
    );
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '990001', '990100', '920001', 'test', 1)",
      TEAM,
    );
    sql.exec(
      "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', '990001', '990100', '920001', 'Ice Owls', 1)",
    );
    for (const [ref, name, number] of ROSTER) {
      sql.exec(
        "INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES ('khl', '990001', ?, ?, 1)",
        ref,
        typing.as(name),
      );
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', '990001', '990100', '920001', ?, ?, 1, 1)",
        ref,
        number,
      );
    }
  });

const arrived = club("2026-12-10T18:20", game(), league);

const firstIn = async (bench: Bench) => {
  await bench.alarm();
  await bench.press("In", "Reed");
};

const asked = async (bench: Bench) => {
  await bench.inServer((core) => matchTick(core));
  await bench.alarm();
};

export default [
  {
    page: "02",
    title: "The first In asks who you are",
    ...stored(arrived, firstIn),
  },
  {
    page: "02",
    title: "Your first ticket",
    ...stored(arrived, async (bench) => {
      await firstIn(bench);
      await bench.press("tm:me:-:claim", "Reed", [TARGET]);
      await bench.alarm();
    }),
  },
  {
    page: "02",
    title: "We think we know you",
    ...stored(arrived, asked),
  },
  {
    page: "02",
    title: "That's me",
    ...stored(arrived, async (bench) => {
      await asked(bench);
      await bench.press("That’s me", "Reed");
    }),
  },
  {
    page: "02",
    title: "The name is taken",
    ...stored(arrived, async (bench) => {
      await asked(bench);
      await bench.inServer((_, sql) =>
        sql.exec(
          "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('Hitch', 'khl', '990001', '900044', 'test', 1)",
        ),
      );
      await bench.press("That’s me", "Reed");
    }),
  },
  {
    page: "02",
    title: "In the server, on no team",
    ...stored(club("2026-12-16T12:14", game(), noTeam), async (bench) => {
      await bench.command("next", [], "Reed");
    }),
  },
  {
    page: "02",
    title: "Messages do not arrive",
    ...stored(club("2026-12-10T18:23", game()), async (bench) => {
      await closed("Moreau")(bench);
      await bench.command("next", [], "Moreau");
      return bench.out.findLast((out) => out.private);
    }),
  },
] satisfies Scene[];
