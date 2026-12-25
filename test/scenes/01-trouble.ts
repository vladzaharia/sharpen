/** Somebody drops out on the day, and the Captain is asked whom to ask. */

import { type Bench, type Out, stored } from "./bench";
import { answers, club, crests, game, positions, TEAM } from "./club";
import type { Scene } from "./scene";

const listed = async (bench: Bench) => {
  await club("2026-12-10T09:00", game(), crests, positions)(bench);
  await bench.alarm();
  bench.at("2026-12-17T10:00");
  await bench.alarm();
  await answers({
    Moreau: "in",
    Germaine: "in",
    Dolo: "in",
  })(bench);
  // Pressed, so that the log knows they were in before they dropped out.
  for (const person of ["Goldberg", "Jonesy"] as const)
    await bench.press("tm:game:northshore:in", person);
  await bench.inServer((_, sql) => {
    for (const [seq, person, position] of [
      [1, "Gaffney", "G"],
      [2, "Belchior", "G"],
      [3, "Braden", "W"],
      [4, "Wu", "W"],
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

/** The newest question the Captain got. */
const last = (bench: Bench) =>
  [...bench.out]
    .reverse()
    .find((out) => JSON.stringify(out.message).includes(" is out ")) as Out;

const scene = (
  title: string,
  time: string,
  who: "Goldberg" | "Jonesy",
): Scene => ({
  page: "01",
  title,
  ...stored(listed, async (bench) => {
    bench.at(`2026-12-17T${time}`);
    await bench.press("tm:game:northshore:out", who);
    await bench.alarm();
    return last(bench);
  }),
});

export default [
  scene("Hollander hears it first", "16:50", "Goldberg"),
  scene("Hollander, on the bench", "21:05", "Jonesy"),
] satisfies Scene[];
