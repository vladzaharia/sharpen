/** The duties of Wednesday's game, to the Captain: the beer open, water and scorekeeper taken. */

import { saveDutiesOn, setDuty } from "../../src/team/duties";
import { fogHawks, id, onTeam, WED } from "./03-captain-answers";
import { type Bench, stored } from "./bench";
import { answers, club, type Person, TEAM } from "./club";
import type { Scene } from "./scene";

const PLAYERS: Person[] = [
  "Hollander",
  "Shoresy",
  "Hitch",
  "Dunlop",
  "Conway",
  "Wu",
];

const duties = (bench: Bench) =>
  bench.inServer((_, sql) => {
    saveDutiesOn(sql, TEAM, ["beer", "water", "scorekeeper"]);
    for (const [duty, person] of [
      ["water", "Conway"],
      ["scorekeeper", "Wu"],
    ] as const)
      setDuty(
        sql,
        { personId: "Hollander", rank: () => "captain" },
        WED,
        duty,
        person,
        0,
      );
  });

export default [
  {
    page: "03",
    title: "Whose turn it is",
    ...stored(
      club(
        "2026-12-22T19:40",
        onTeam(...PLAYERS),
        fogHawks,
        answers(Object.fromEntries(PLAYERS.map((p) => [p, "in"])), WED),
        duties,
      ),
      async (b) => {
        await b.pressDirect(id("duty"), "Hollander");
        return b.out.findLast((one) => one.private);
      },
    ),
  },
] satisfies Scene[];
