/** The one message a Captain reads while their subs are asked. */

import { quietTimes } from "../../src/team/posts";
import { startAsk } from "../../src/team/sub-asks";
import { type Bench, type Out, stored } from "./bench";
import { answers, club, game, type Person, TEAM } from "./club";
import type { Scene } from "./scene";

const captain = { personId: "Hollander", rank: () => "captain" as const };
const ask = async (
  bench: Bench,
  kind: "goalie" | "skater",
  who: Person[],
  mode: "all" | "order" = "order",
  too = false,
) => {
  await bench.inServer((core, sql) => {
    for (const person of who) {
      // A sub is not on the team.
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = ?", person);
      sql.exec(
        "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, ?, ?, 'Hollander', 0) ON CONFLICT DO NOTHING",
        TEAM,
        person,
        kind === "goalie" ? "G" : "W",
        person === "Belchior" ? 2 : 1,
      );
    }
    const quiet = quietTimes(core);
    if (!quiet) throw new Error("No quiet times");
    startAsk(
      sql,
      captain,
      "northshore",
      { kind, mode, personIds: who, too },
      Math.floor(Date.now() / 1000),
      quiet,
    );
  });
  await bench.alarm();
};
const night = club(
  "2026-12-17T16:51",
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
      ].map((name) => [name, "in"]),
    ),
  ),
);
/** Belchior is on the list, and not yet asked. */
const listed = async (bench: Bench) => {
  await night(bench);
  await bench.inServer((_, sql) => {
    sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = 'Belchior'");
    sql.exec(
      "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, 'Belchior', 'G', 2, 'Hollander', 0)",
      TEAM,
    );
  });
};
const one = async (bench: Bench) => {
  await listed(bench);
  await ask(bench, "goalie", ["Gaffney"]);
};
const two = async (bench: Bench) => {
  await one(bench);
  await ask(bench, "goalie", ["Belchior"], "order", true);
};
/** A skater was asked and said no; two more are on the list. */
const skaters = async (bench: Bench) => {
  await night(bench);
  await bench.inServer((_, sql) => {
    for (const [seq, person] of ["Braden", "Conway", "Goldberg"].entries()) {
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = ?", person);
      sql.exec(
        "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, 'W', ?, 'Hollander', 0)",
        TEAM,
        person,
        seq + 1,
      );
    }
  });
  await ask(bench, "skater", ["Braden"]);
};
/** The newest message that reads so, whoever it is for. */
const last = (bench: Bench, words: RegExp) =>
  [...bench.out]
    .reverse()
    .find((out) => words.test(JSON.stringify(out.message))) as Out;
const scene = (
  title: string,
  seed: (bench: Bench) => Promise<unknown>,
  words: RegExp,
  act: (bench: Bench) => Promise<unknown> = async () => {},
): Scene => ({
  page: "01",
  title,
  ...stored(seed, async (bench) => {
    await act(bench);
    return last(bench, words);
  }),
});
const no = async (bench: Bench) => {
  await bench.press("Can't", "Gaffney");
  await bench.alarm();
};

export default [
  scene("Hollander, while Gaffney thinks", one, /is asked until/),
  scene("Two are asked", two, /are asked until/),
  {
    page: "01",
    title: "Ask more",
    ...stored(listed, async (bench) => {
      await bench.inServer((_, sql) => {
        for (const [seq, person] of ["Braden", "Conway"].entries()) {
          sql.exec(
            "UPDATE profiles SET roles = '[]' WHERE person_id = ?",
            person,
          );
          sql.exec(
            "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, 'G', ?, 'Hollander', 0)",
            TEAM,
            person,
            seq + 3,
          );
        }
      });
      await ask(bench, "goalie", ["Gaffney"]);
      const asker = last(bench, /is asked until/);
      await bench.press("Ask more", "Hollander");
      return [asker, last(bench, /cap-pick/)];
    }),
  },
  scene("Gaffney reads that she is not alone any more", two, /2 are asked/),
  scene(
    "Hollander has a goalie",
    two,
    /Ice Owls: Belchior is in goal/,
    async (bench) => {
      await bench.press("I'm in", "Belchior");
      await bench.alarm();
    },
  ),
  scene("The next one stands ready", one, /Ask Belchior/, no),
  scene("Someone else", one, /cap-pick/, async (bench) => {
    await no(bench);
    await bench.press("Someone else", "Hollander");
  }),
  scene(
    "The same for a skater",
    skaters,
    /Ask both|Ask them/,
    async (bench) => {
      await bench.press("Can't", "Braden");
      await bench.alarm();
    },
  ),
] satisfies Scene[];
