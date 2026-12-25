/** After a game: who was there, the one who was missing, and the league's sheet. */

import { fogHawks, id, onTeam, WED } from "./03-captain-answers";
import { type Bench, stored } from "./bench";
import { answers, club, PEOPLE, type Person, TEAM } from "./club";
import type { Scene } from "./scene";

const PLAYERS: Person[] = [
  "Moreau",
  "Germaine",
  "Jonesy",
  "Hollander",
  "Shoresy",
  "Hitch",
  "Dunlop",
  "Conway",
  "Wu",
  "Belchior",
];

const scored = (bench: Bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "UPDATE games SET status = 'final', goals_for = 4, goals_against = 2, result = 'W', result_source = 'ca', result_by = ? WHERE id = ?",
      PEOPLE.Dolo.id,
      WED,
    );
  });

const night = club(
  "2026-12-23T23:30",
  onTeam(...PLAYERS, "Dolo"),
  fogHawks,
  answers(Object.fromEntries(PLAYERS.map((p) => [p, "in"])), WED),
  scored,
);

/** The league's sheet holds another scorer and another count than ours. */
const corrected = (bench: Bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO league_review (id, kind, subject, field, game_id, team_id, detail, created_at, updated_at) VALUES ('r1', 'sheet', ?, '', ?, ?, ?, ?, ?)",
      WED,
      WED,
      TEAM,
      JSON.stringify({
        league: [
          "3 2:40 germaine hollander",
          "jonesy 0 G 1 A 6 PIM",
          "2 9:02 wu hollander",
        ],
        yours: [
          "3 2:40 jonesy hollander",
          "jonesy 0 G 1 A 8 PIM",
          "2 9:02 wu ",
        ],
        sheet: {
          players: ["Germaine", "Jonesy", "Hollander", "Wu"].map((name) => ({
            name,
          })),
          goalies: [],
        },
      }),
      Math.floor(Date.now() / 1000),
      Math.floor(Date.now() / 1000),
    );
  });

export default [
  {
    page: "03",
    title: "Who was there",
    ...stored(night, async (b) => {
      await b.pressDirect(id("after"), "Hollander");
    }),
  },
  {
    page: "03",
    title: "Somebody was missing",
    ...stored(night, async (b) => {
      await b.pressDirect(id("missing"), "Hollander");
    }),
  },
  {
    page: "03",
    title: "The league corrects its sheet",
    ...stored(
      club("2026-12-24T10:05", onTeam(...PLAYERS), fogHawks, scored, corrected),
      async (b) => {
        await b.alarm();
      },
    ),
  },
] satisfies Scene[];
