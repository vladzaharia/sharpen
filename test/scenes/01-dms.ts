import { queueAnsweredFor } from "../../src/team/nudges";
import { type Bench, stored } from "./bench";
import { answers, club, crests, game } from "./club";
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
];

export default scenes;
