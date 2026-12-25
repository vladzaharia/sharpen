/** A Captain's word to the team: the form, the message in the channel, what is up and taking one down. */

import { fogHawks, id, WED } from "./03-captain-answers";
import { type Bench, stored } from "./bench";
import { answers, club, game } from "./club";
import type { Scene } from "./scene";

const monday = club(
  "2026-12-21T18:20",
  fogHawks,
  game({ id: "ducks", at: "2027-01-02T19:00", opponent: "Puddle Ducks" }),
  answers(
    { Hollander: "in", Shoresy: "in", Hitch: "in", Dolo: "in", Dunlop: "in" },
    WED,
  ),
);

const LOT = "North lot is closed. Park at the school and walk over";

const tell = async (b: Bench, text: string, who: "Hollander" | "Dolo") => {
  await b.pressDirect(id("word"), who);
  await b.submit({ text, about: WED, ring: "in" }, who);
};

export default [
  {
    page: "03",
    title: "Write it",
    ...stored(monday, async (b) => {
      await b.pressDirect(id("word"), "Hollander");
      await b.submit({ text: LOT, about: WED, ring: "no" }, "Hollander");
      await b.pressDirect(id("word"), "Hollander");
    }),
  },
  {
    page: "03",
    title: "In the channel",
    ...stored(monday, async (b) => {
      await tell(b, LOT, "Hollander");
      await b.alarm();
      return b.out
        .filter((x) => JSON.stringify(x.message ?? "").includes(LOT))
        .at(-1);
    }),
  },
  {
    page: "03",
    title: "What is up",
    ...stored(monday, async (b) => {
      await tell(b, LOT, "Hollander");
      await tell(b, "Bring both jerseys", "Dolo");
      await b.pressDirect(id("words"), "Hollander");
    }),
  },
  {
    page: "03",
    title: "Take one down",
    ...stored(monday, async (b) => {
      await tell(b, "Bring both jerseys", "Dolo");
      await b.pressDirect(id("words"), "Hollander");
      await b.press(id("word-mend"), "Hollander");
      await b.submit({ text: "Bring both jerseys", keep: "down" }, "Hollander");
    }),
  },
] satisfies Scene[];
