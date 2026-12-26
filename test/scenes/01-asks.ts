/** The ask a sub or a goalie gets, and what the same message reads once somebody answered. */

import { quietTimes } from "../../src/team/posts";
import { startAsk, stopAsk } from "../../src/team/sub-asks";
import { type Bench, type Out, stored } from "./bench";
import { answers, club, game, type Person, TEAM } from "./club";
import type { Scene } from "./scene";

const captain = { personId: "Hollander", rank: () => "captain" as const };
const ask = async (bench: Bench, who: Person, kind: "goalie" | "skater") => {
  await bench.inServer((core, sql) => {
    // A sub is not on the team.
    sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = ?", who);
    sql.exec(
      "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, ?, 1, 'Hollander', 0) ON CONFLICT DO NOTHING",
      TEAM,
      who,
      kind === "goalie" ? "G" : "W",
    );
    const quiet = quietTimes(core);
    if (!quiet) throw new Error("No quiet times");
    startAsk(
      sql,
      captain,
      "northshore",
      { kind, mode: "order", personIds: [who], too: who === "Belchior" },
      Math.floor(Date.now() / 1000),
      quiet,
    );
  });
  await bench.alarm();
};
export const asked =
  (who: Person, kind: "goalie" | "skater", ...also: Person[]) =>
  async (bench: Bench) => {
    await club(
      "2026-12-17T16:51",
      // A rink with a guide, and nine skaters in.
      game({ rink: "Iceplex, Rink 2" }),
      answers(
        Object.fromEntries(
          [
            "Moreau",
            "Germaine",
            "Jonesy",
            "Hollander",
            "Dolo",
            "Dunlop",
            "Mendoza",
            "Conway",
            "Goldberg",
          ].map((name) => [name, "in"]),
        ),
      ),
    )(bench);
    for (const person of [who, ...also]) await ask(bench, person, kind);
  };
/** The last request: other posts of the day go out around it. */
const last = (bench: Bench, words = ":sub-") =>
  [...bench.out]
    .reverse()
    .find((out) => JSON.stringify(out.message).includes(words)) as Out;
const scene = (
  title: string,
  seed: (bench: Bench) => Promise<unknown>,
  act: (bench: Bench) => Promise<unknown> = async () => {},
  /** Which request is shown, where edits to two go out in either order. */
  words?: string,
): Scene => ({
  page: "01",
  title,
  ...stored(seed, async (bench) => {
    await act(bench);
    return last(bench, words);
  }),
});

const two = asked("Gaffney", "goalie", "Belchior");

export default [
  scene("Gaffney is asked", asked("Gaffney", "goalie")),
  scene(
    "Belchior says yes",
    two,
    async (bench) => {
      await bench.press("I'm in", "Belchior");
      // The ticket's picture follows the answer.
      await bench.alarm();
    },
    "you are in goal",
  ),
  scene("Gaffney says yes a minute later", two, async (bench) => {
    await bench.press("I'm in", "Belchior");
    await bench.press("I'm in", "Gaffney");
  }),
  scene("Gaffney says no", asked("Gaffney", "goalie"), (bench) =>
    bench.press("Can't", "Gaffney"),
  ),
  scene("The ask is withdrawn", asked("Gaffney", "goalie"), async (bench) => {
    await bench.inServer((_, sql) => {
      const { id } = sql.exec("SELECT id FROM sub_asks").one() as {
        id: string;
      };
      stopAsk(sql, captain, id, Math.floor(Date.now() / 1000));
    });
    await bench.alarm();
  }),
  scene("Braden is asked", asked("Braden", "skater")),
] satisfies Scene[];
