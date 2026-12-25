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
  [...bench.out]
    .reverse()
    .find(
      (out) =>
        !(sent && out.edited) &&
        JSON.stringify(out.message).includes("### Ice Owls: "),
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
const monday = async (bench: Bench) => {
  bench.at("2026-12-14T18:00");
  await bench.alarm();
};

export default [
  scene("Everything that is open, in one message", monday),
  scene("One is settled, its line is gone", async (bench) => {
    await monday(bench);
    await bench.press("Ask Gaffney", "Hollander");
    await bench.alarm();
  }),
  scene(
    "Tuesday, only what is new",
    async (bench) => {
      await monday(bench);
      await bench.press("Ask Gaffney", "Hollander");
      bench.at("2026-12-15T12:00");
      await bench.alarm();
    },
    true,
  ),
  scene("The day of the game, only if something is open", async (bench) => {
    bench.at("2026-12-17T12:00");
    // The reminders of the whole week are due as well, and go out first.
    await bench.alarm(4);
  }),
] satisfies Scene[];
