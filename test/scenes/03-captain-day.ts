/** What is open, to the Captain: the week ahead, what is new on Tuesday, and the noon of a game. */

import { type Bench, type Out, stored } from "./bench";
import { answers, club, game, TEAM } from "./club";
import type { Scene } from "./scene";

const people = (names: string[], status: "in" | "out") =>
  Object.fromEntries(names.map((name) => [name, status]));
const seed = club(
  "2026-12-14T17:00",
  game(),
  answers({
    ...people(
      ["Moreau", "Germaine", "Hollander", "Dolo", "Dunlop", "Mendoza"],
      "in",
    ),
  }),
);
const listed = async (bench: Bench) => {
  await seed(bench);
  await bench.inServer((_, sql) => {
    for (const [seq, person, position] of [
      [1, "Gaffney", "G"],
      [2, "Braden", "W"],
      [3, "Conway", "W"],
    ] as const) {
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = ?", person);
      sql.exec(
        "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, ?, ?, 'Hollander', 0) ON CONFLICT DO NOTHING",
        TEAM,
        person,
        position,
        seq,
      );
    }
  });
};
/** The newest list, whoever it is for; `sent` leaves out an older one brought up to date. */
const last = (bench: Bench, sent: boolean) =>
  [...bench.out].reverse().find(
    (out) =>
      !(sent && out.edited) &&
      // A player's reminder ("1 game to answer") is not a Captain's list.
      /### Ice(?![^"]*(to answer|skate ))/.test(JSON.stringify(out.message)),
  ) as Out;
const scene = (
  title: string,
  act: (bench: Bench) => Promise<unknown>,
  sent = false,
): Scene => ({
  page: "03",
  title,
  ...stored(listed, async (bench) => {
    await act(bench);
    return last(bench, sent);
  }),
});
/** Presses by the start of a label: a typed name in it is not the cast's. */
const pressFrom = (bench: Bench, start: string) => {
  const wanted = new RegExp(`"label":"(${start}[^"]*)"`);
  const label = [...bench.out]
    .reverse()
    .map((out) => JSON.stringify(out.message).match(wanted)?.[1])
    .find(Boolean);
  return bench.press(label ? JSON.parse(`"${label}"`) : start, "Hollander");
};
const monday = async (bench: Bench) => {
  bench.at("2026-12-14T18:00");
  await bench.alarm();
};

const doAll = async (bench: Bench) => {
  await monday(bench);
  await pressFrom(bench, "Do all");
  await bench.alarm();
};
const takenBack = async (bench: Bench) => {
  await doAll(bench);
  await pressFrom(bench, "Stop asking Gaf");
};

export default [
  scene("Everything that is open, in one message", monday),
  scene("One is settled, its line is gone", async (bench) => {
    await monday(bench);
    await pressFrom(bench, "Ask Gaf");
    await bench.alarm();
  }),
  scene(
    "Tuesday, only what is new",
    async (bench) => {
      await monday(bench);
      await pressFrom(bench, "Ask Gaf");
      bench.at("2026-12-15T12:00");
      await bench.alarm();
    },
    true,
  ),
  {
    page: "03",
    title: "Do all 4",
    ...stored(listed, async (bench) => {
      await doAll(bench);
      return [...bench.out]
        .reverse()
        .find((out) =>
          JSON.stringify(out.message).includes("nothing left for you"),
        ) as Out;
    }),
  },
  scene("One ask is taken back", takenBack),
  {
    page: "03",
    title: "What Gaffney sees then",
    ...stored(listed, async (bench) => {
      await takenBack(bench);
      await bench.alarm();
      return [...bench.out]
        .reverse()
        .find((out) =>
          JSON.stringify(out.message).includes("never mind"),
        ) as Out;
    }),
  },
  {
    page: "03",
    title: "Dolo was asked as well",
    ...stored(listed, async (bench) => {
      await doAll(bench);
      return [...bench.out]
        .reverse()
        .find((out) => JSON.stringify(out.message).includes("did all")) as Out;
    }),
  },
  scene("The day of the game, only if something is open", async (bench) => {
    bench.at("2026-12-17T12:00");
    // The reminders of the whole week are due as well, and go out first.
    await bench.alarm(4);
  }),
] satisfies Scene[];
