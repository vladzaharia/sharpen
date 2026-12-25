import { queueAnsweredFor } from "../../src/team/nudges";
import { settleSeats } from "../../src/team/waitlist";
import { type Bench, stored } from "./bench";
import { answers, club, crests, game, TEAM } from "./club";
import type { Scene } from "./scene";

const two = club(
  "2026-12-16T12:00",
  game(),
  game({
    id: "hawks",
    at: "2026-12-23T21:00",
    opponent: "Fog Hawks",
    rink: "Rink 1",
  }),
  answers({ Hollander: "in", Germaine: "in", Jonesy: "in" }),
  answers({ Hollander: "in", Germaine: "in" }, "hawks"),
  crests,
);
const asked = async (bench: Bench) => {
  await bench.alarm();
};

const scenes: Scene[] = [
  {
    page: "01",
    title: "Two games without an answer",
    ...stored(two, asked),
  },
  {
    page: "01",
    title: "The same message after In Thu",
    ...stored(two, async (bench) => {
      await bench.alarm();
      return bench.press("In Thu", "Mendoza");
    }),
  },
  {
    page: "01",
    title: "Hollander answers for Moreau",
    ...stored(two, async (bench) => {
      await answers({ Moreau: "out" })(bench);
      await answers({ Moreau: "in" }, "hawks")(bench);
      await bench.inServer((core) => {
        queueAnsweredFor(
          core,
          "northshore",
          "Moreau",
          "out",
          { name: "Hollander", rank: "captain" },
          Math.floor(Date.now() / 1000),
        );
      });
      bench.at("2026-12-16T19:40");
      await bench.alarm();
      const told = bench.out.findLast((out) =>
        JSON.stringify(out.message).includes("marked you"),
      );
      if (!told) throw new Error("Moreau was not told");
      return told;
    }),
  },
  {
    page: "01",
    title: "A spot opens",
    ...stored(two, async (bench) => {
      await bench.inServer((_core, sql) => {
        sql.exec(
          "INSERT INTO team_game_settings (team_id, max_dressed, goalies, max_skaters) VALUES (?, 4, 1, 3)",
          TEAM,
        );
      });
      await answers({ Mendoza: "in" })(bench);
      bench.at("2026-12-16T18:10");
      await bench.inServer((_core, sql) => {
        sql.exec(
          "UPDATE availability SET wait_seq = 1 WHERE person_id = 'Mendoza' AND game_id = 'northshore'",
        );
        sql.exec(
          "UPDATE availability SET status = 'out' WHERE person_id = 'Jonesy' AND game_id = 'northshore'",
        );
        settleSeats(sql, "northshore", Math.floor(Date.now() / 1000));
      });
      await bench.alarm();
    }),
  },
];

export default scenes;
