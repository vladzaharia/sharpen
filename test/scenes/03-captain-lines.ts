/** The lines of Wednesday's game, to the Captain: ready, swapped, open, rebuilt and sent. */

import { fogHawks, id, leagueWithout, onTeam, WED } from "./03-captain-answers";
import { type Bench, stored } from "./bench";
import { answers, club, type Person, TEAM } from "./club";
import type { Scene } from "./scene";

type Place = [slot: string, person: Person, position: string, rank?: number];
export const PLACES: Place[] = [
  ["L1W1", "Hollander", "W"],
  ["L1C", "Dunlop", "C"],
  ["L1W2", "Shoresy", "W"],
  ["L2W1", "Moreau", "W"],
  ["L2C", "Germaine", "C"],
  ["L2W2", "Jonesy", "W", 2],
  ["P1L", "Dolo", "D"],
  ["P1R", "Conway", "D"],
  ["P2L", "Hitch", "D"],
  ["G1", "Gaffney", "G"],
];
export const PLAYERS = PLACES.map(([, person]) => person);

/** The lines as drawn, standing as the draft of this game. */
const placed = (places: Place[]) => async (bench: Bench) => {
  // Opening the lines drafts them; the drawn places then stand in the draft's stead.
  await bench.pressDirect(id("lineup"), "Hollander");
  await bench.inServer((_, sql) => {
    sql.exec("DELETE FROM roster_slots WHERE game_id = ?", WED);
    for (const [slot, person, position, rank = 1] of places)
      sql.exec(
        "INSERT INTO roster_slots (game_id, slot, person_id, position, line, rank_used) VALUES (?, ?, ?, ?, ?, ?)",
        WED,
        slot,
        person,
        position,
        Number(/\d/.exec(slot)?.[0] ?? 1),
        rank,
      );
  });
  bench.out.length = 0;
};

/** Each of them plays where the drawing stands them. */
const posted = (places: Place[]) => (bench: Bench) =>
  bench.inServer((_, sql) => {
    for (const [, person, played] of places)
      if (played !== "G")
        sql.exec(
          "INSERT OR REPLACE INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES (?, ?, 1, 'self', 'test', 0)",
          person,
          played,
        );
      else
        sql.exec(
          "INSERT OR REPLACE INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES (?, '', 'goalie', 'self', 'test', 0)",
          person,
        );
  });

export const lines = (
  places = PLACES,
  ...adds: ((bench: Bench) => Promise<unknown>)[]
) =>
  club(
    "2026-12-22T18:02",
    onTeam(...PLAYERS, "Goldberg"),
    fogHawks,
    answers(
      {
        ...Object.fromEntries(places.map(([, person]) => [person, "in"])),
        Goldberg: "out",
      },
      WED,
    ),
    posted(places),
    ...adds,
    placed(places),
  );
export const open = (bench: Bench) =>
  bench.pressDirect(id("lineup"), "Hollander");
export const swap = async (bench: Bench, one: string, two: string) => {
  await bench.press(id("swap"), "Hollander");
  await bench.submit({ one, two }, "Hollander");
};

const withWu = PLACES.map(
  ([slot, person, ...rest]): Place => [
    slot,
    person === "Jonesy" ? "Wu" : person,
    ...rest,
  ],
);

export default [
  {
    page: "03",
    title: "Ready to send",
    ...stored(lines(), async (b) => {
      await open(b);
    }),
  },
  {
    page: "03",
    title: "Swap two",
    ...stored(lines(), async (b) => {
      await open(b);
      await b.press(id("swap"), "Hollander");
    }),
  },
  {
    page: "03",
    title: "Something is open",
    ...stored(
      lines(
        withWu,
        onTeam(...PLAYERS, "Goldberg", "Wu"),
        leagueWithout("Wu", [...PLAYERS, "Wu"]),
      ),
      async (b) => {
        await open(b);
        await b.press(id("publish"), "Hollander");
      },
    ),
  },
  {
    page: "03",
    title: "Rebuild",
    ...stored(lines(), async (b) => {
      await open(b);
      await swap(b, "l2w2", "l1w2");
      await swap(b, "l2w1", "l1w1");
      await b.press(id("rebuild"), "Hollander");
    }),
  },
  {
    page: "03",
    title: "Sent, then changed",
    ...stored(lines(), async (b) => {
      await open(b);
      await b.press(id("publish"), "Hollander");
      await swap(b, "l2w2", "l1w2");
    }),
  },
  {
    page: "03",
    title: "Approve a sub",
    ...stored(
      lines(
        withWu,
        onTeam(...PLAYERS, "Goldberg", "Wu"),
        leagueWithout("Wu", [...PLAYERS, "Wu"]),
        (bench) =>
          bench.inServer((_, sql) => {
            sql.exec("UPDATE games SET season_ref = '1' WHERE id = ?", WED);
          }),
      ),
      async (b) => {
        await open(b);
        await b.press(id("publish"), "Hollander");
        await b.press(id("approve"), "Hollander");
      },
    ),
  },
  {
    page: "03",
    title: "One too many",
    ...stored(
      lines(PLACES, (bench) =>
        bench.inServer((_, sql) => {
          sql.exec(
            "INSERT INTO team_game_settings (team_id, max_dressed, goalies, max_skaters) VALUES (?, 16, 1, 8)",
            TEAM,
          );
        }),
      ),
      async (b) => {
        await open(b);
      },
    ),
  },
  {
    page: "03",
    title: "Subs for a game",
    ...stored(lines(), async (b) => {
      await open(b);
      await b.press(id("part"), "Hollander", ["subs"]);
    }),
  },
] satisfies Scene[];
