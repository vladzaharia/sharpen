/** The rare cases of a game's answers: a third goalie, more names than one list takes, a message taken as an answer. */

import { fogHawks, id, lowerId, onTeam, WED } from "./03-captain-answers";
import { type Bench, stored } from "./bench";
import { answers, club, type Person, TEAM } from "./club";
import type { Scene } from "./scene";

const NETS: Person[] = ["Goldberg", "Gaffney", "Belchior"];
const goalies = (bench: Bench) =>
  bench.inServer((_, sql) => {
    for (const person of NETS)
      sql.exec(
        "INSERT OR REPLACE INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES (?, '', 'goalie', 'self', 'test', 0)",
        person,
      );
    sql.exec(
      "INSERT INTO team_game_settings (team_id, max_dressed, goalies, max_goalies) VALUES (?, 16, 2, 2)",
      TEAM,
    );
  });

/** Enough more players that the names run past one list. */
const crowd = (count: number) => (bench: Bench) =>
  bench.inServer((_, sql) => {
    const [team] = sql
      .exec<{ roles: string }>(
        "SELECT roles FROM profiles WHERE person_id = 'Moreau'",
      )
      .toArray();
    for (let n = 1; n <= count; n++) {
      const name = `Skater ${"ABCDEFGHIJKLMNOPQRSTUVWXYZ"[n - 1]}`;
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", name, name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        `1000000000000009${String(n).padStart(2, "0")}`,
        name,
        team?.roles ?? "[]",
      );
    }
  });

const message = (bench: Bench) =>
  bench.held(
    "Take as an answer",
    { author: "Jonesy", content: "can't make it wed, sorry" },
    "Hollander",
  );

export default [
  {
    page: "06",
    title: "A third goalie",
    ...stored(
      club(
        "2026-12-21T12:10",
        fogHawks,
        goalies,
        answers({ Goldberg: "in", Gaffney: "in" }, WED),
      ),
      async (b) => {
        await b.pressDirect(id("in"), "Belchior");
      },
    ),
  },
  {
    page: "06",
    title: "More names than Discord takes",
    ...stored(club("2026-12-21T18:32", fogHawks, crowd(24)), async (b) => {
      await b.pressDirect(id("manage"), "Hollander");
    }),
  },
  {
    page: "06",
    title: "Hollander holds Jonesy's message: Take as an answer",
    ...stored(
      club("2026-12-21T12:40", onTeam("Jonesy"), lowerId("Jonesy"), fogHawks),
      async (b) => {
        await message(b);
      },
    ),
  },
] satisfies Scene[];
