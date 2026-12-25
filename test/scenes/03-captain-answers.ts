/** Who's in for Wednesday's game, to the Captain: the roll, the reminder, an answer for somebody. */

import { type Bench, stored } from "./bench";
import { answers, club, game, PEOPLE, type Person, TEAM } from "./club";
import type { Scene } from "./scene";

export const WED = "foghawks";
export const id = (action: string) => `tm:game:${WED}:${action}`;

/** Only these of the cast are on the team; the others keep their names and no team role. */
export const onTeam =
  (...names: Person[]) =>
  (bench: Bench) =>
    bench.inServer((_, sql) => {
      for (const [name, { roles }] of Object.entries(PEOPLE))
        if (!names.includes(name as Person))
          sql.exec(
            "UPDATE profiles SET roles = ? WHERE person_id = ?",
            JSON.stringify(roles.filter((role) => !role.endsWith("301"))),
            name,
          );
    });

export const fogHawks = game({
  id: WED,
  at: "2026-12-23T21:00",
  opponent: "Fog Hawks",
  rink: "Rink 1",
});

const SILENT = ["Moreau", "Jonesy", "Conway"] as const;
const IN = [
  "Hollander",
  "Dunlop",
  "Germaine",
  "Dolo",
  "Shoresy",
  "Hitch",
] as const;
const answered = answers(
  {
    ...Object.fromEntries(IN.map((name) => [name, "in"])),
    Goldberg: "out",
  },
  WED,
);
const team = onTeam(...IN, ...SILENT, "Goldberg", "Mendoza", "Reed");
/** Mendoza sits out two games. */
const suspended = (person: string) => (bench: Bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, note, entered_by, created_at) VALUES (?, ?, ?, 'entered', 'active', '2026-12-01', 2, '', 'Hollander', 0)",
      `s-${person}`,
      person,
      TEAM,
    );
  });
const without = (person: Person) => (bench: Bench) =>
  bench.inServer((_, sql) => {
    sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = ?", person);
  });
/** Conway takes no messages and gave the Captains a number. */
const unreachable = (bench: Bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, NULL, 1, 1)",
      PEOPLE.Conway.id,
    );
    sql.exec(
      "INSERT INTO person_phones (person_id, phone, set_by, set_at) VALUES ('conway', '555 0127', 'conway', 0)",
    );
  });

/**
 * A button that names a player takes the lower-case id an account has; the cast's ids are names.
 * It runs before anything else refers to the player.
 */
export const lowerId = (person: Person) => (bench: Bench) =>
  bench.inServer((_, sql) => {
    const low = person.toLowerCase();
    sql.exec(
      "INSERT INTO people (id, name, number) SELECT ?, name, number FROM people WHERE id = ?",
      low,
      person,
    );
    sql.exec(
      "UPDATE profiles SET person_id = ? WHERE person_id = ?",
      low,
      person,
    );
    sql.exec("DELETE FROM people WHERE id = ?", person);
  });

const roll = (...adds: ((bench: Bench) => Promise<unknown>)[]) =>
  club(
    "2026-12-21T18:05",
    lowerId("Conway"),
    team,
    fogHawks,
    answered,
    without("Reed"),
    suspended("Mendoza"),
    ...adds,
  );
const open = (bench: Bench) => bench.pressDirect(id("manage"), "Hollander");
const answerFor = async (bench: Bench, person: string) => {
  await open(bench);
  await bench.press(id("for"), "Hollander", [person]);
};

/** The league lists everybody named but one. */
export const leagueWithout =
  (missing: Person, players: Person[]) => (bench: Bench) =>
    bench.inServer((_, sql) => {
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '1', '1', '1', 'test', 0)",
        TEAM,
      );
      players.forEach((person, at) => {
        sql.exec(
          "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '1', ?, 'test', 0)",
          person,
          `${at}`,
        );
        if (person !== missing)
          sql.exec(
            "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', '1', '1', '1', ?, 0, 0)",
            `${at}`,
          );
      });
    });
export default [
  {
    page: "03",
    title: "The roll of one game",
    ...stored(roll(), async (b) => {
      await open(b);
    }),
  },
  {
    page: "03",
    title: "One of them can't be reached",
    ...stored(roll(unreachable), async (b) => {
      await open(b);
      await b.press(id("nudge-send"), "Hollander");
    }),
  },
  {
    page: "03",
    title: "Hollander called, and answers for Conway",
    ...stored(roll(), async (b) => {
      await answerFor(b, "conway");
    }),
  },
  {
    page: "03",
    title: "The receipt",
    ...stored(roll(), async (b) => {
      await answerFor(b, "conway");
      await b.press(id("in:conway"), "Hollander");
    }),
  },
  {
    page: "03",
    title: "An answer the league may not like",
    ...stored(
      club(
        "2026-12-21T18:10",
        lowerId("Reed"),
        team,
        fogHawks,
        answered,
        suspended("reed"),
      ),
      async (b) => {
        // A suspended player is not in the list: the question comes from their own view's button.
        await b.pressDirect(id("in:reed"), "Hollander");
      },
    ),
  },
  {
    page: "03",
    title: "Not on the league's roster",
    ...stored(
      club(
        "2026-12-21T18:10",
        lowerId("Reed"),
        team,
        fogHawks,
        answered,
        leagueWithout("reed" as Person, ["reed" as Person, "Hollander"]),
      ),
      async (b) => {
        await b.pressDirect(id("in:reed"), "Hollander");
      },
    ),
  },
] satisfies Scene[];
