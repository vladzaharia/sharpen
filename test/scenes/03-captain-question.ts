/** A Captain asks the team: the form, the question in the channel and the answer it becomes. */

import { fogHawks, id } from "./03-captain-answers";
import { type Bench, stored } from "./bench";
import { club, type Person } from "./club";
import type { Scene } from "./scene";

const monday = club("2026-12-21T18:25", fogHawks);

const form = {
  q: "Where do we eat after Wed's game?",
  a: "Rink Grill\nPizza at Dunlop's\nStraight home",
  end: "game",
};

/** The drawing's answers, by the place each picked. */
const VOTES: Person[][] = [
  ["Hollander", "Dolo"],
  ["Dunlop", "Germaine", "Shoresy", "Hitch", "Conway"],
  ["Moreau"],
];

const answered = async (b: Bench) => {
  await b.pressDirect(id("question"), "Hollander");
  await b.submit(form, "Hollander");
  await b.alarm(4);
  const [asked] = await b.inServer((_, sql) =>
    sql.exec<{ id: string }>("SELECT id FROM team_questions").toArray(),
  );
  for (const [answer, who] of VOTES.entries())
    for (const person of who)
      await b.pressDirect(`tm:game:${asked?.id}:vote:${answer}`, person);
  await b.alarm(4);
};

export default [
  {
    page: "03",
    title: "Ask the team",
    ...stored(monday, async (b) => {
      await b.pressDirect(id("words"), "Hollander");
      await b.pressDirect(id("question"), "Hollander");
    }),
  },
  {
    page: "03",
    title: "The question in the channel",
    ...stored(monday, answered),
  },
  {
    page: "03",
    title: "The same after puck drop",
    ...stored(monday, async (b) => {
      await answered(b);
      b.at("2026-12-23T21:00");
      await b.alarm(4);
    }),
  },
] satisfies Scene[];
