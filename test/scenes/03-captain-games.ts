/** A team's own game or practice, to the Captain: the one form, a time nobody reads, then change and cancel. */

import { fogHawks, id, WED } from "./03-captain-answers";
import { type Bench, stored } from "./bench";
import { answers, club, TEAM } from "./club";
import type { Scene } from "./scene";

const open = (b: Bench) => b.pressDirect(`tm:game:${TEAM}:add`, "Hollander");

const filled = (b: Bench, time: string) =>
  b.submit(
    {
      kind: "practice",
      them: "",
      day: "2027-01-05",
      time,
      rinkname: "Rink 1",
    },
    "Hollander",
  );

const seeded = club("2026-12-22T19:40");
const wednesday = club(
  "2026-12-22T19:40",
  fogHawks,
  answers({ Hollander: "in", Shoresy: "in", Hitch: "in" }, WED),
);

export default [
  {
    page: "03",
    title: "One form",
    ...stored(seeded, async (b) => {
      await open(b);
    }),
  },
  {
    page: "03",
    title: "A time nobody can read",
    ...stored(seeded, async (b) => {
      await open(b);
      await filled(b, "quarter past 8");
    }),
  },
  {
    page: "03",
    title: "Before the team sees it",
    ...stored(seeded, async (b) => {
      await open(b);
      await filled(b, "8:15 PM");
    }),
  },
  {
    page: "03",
    title: "Change it",
    ...stored(wednesday, async (b) => {
      await b.pressDirect(id("change"), "Hollander");
    }),
  },
  {
    page: "03",
    title: "Cancel it",
    ...stored(wednesday, async (b) => {
      await b.pressDirect(id("cancel"), "Hollander");
    }),
  },
] satisfies Scene[];
