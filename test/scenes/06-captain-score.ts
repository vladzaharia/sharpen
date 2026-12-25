/** A score that somebody else entered while his form was open. */

import { fogHawks, id, onTeam, WED } from "./03-captain-answers";
import { stored } from "./bench";
import { club, PEOPLE } from "./club";
import type { Scene } from "./scene";

export default [
  {
    page: "06",
    title: "What he typed is kept",
    ...stored(
      club("2026-12-23T22:58", onTeam("Hollander", "Dolo"), fogHawks),
      async (b) => {
        await b.pressDirect(id("result"), "Hollander");
        await b.inServer((_, sql) => {
          sql.exec(
            "UPDATE games SET status = 'final', goals_for = 3, goals_against = 2, result = 'W', result_source = 'ca', result_by = ? WHERE id = ?",
            PEOPLE.Dolo.id,
            WED,
          );
        });
        await b.submit({ goalsFor: "4", goalsAgainst: "2" }, "Hollander");
      },
    ),
  },
] satisfies Scene[];
