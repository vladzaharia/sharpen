/** "Is this you?" on a scrimmage's film, as the player it asks sees it. */
import { filmOf, writeNumbers } from "../../src/team/coaching/record/numbers";
import { historyPrefix } from "../../src/team/coaching/replays";
import { guildId } from "../helpers";
import { scrimmageFixture } from "../scrimmage-fixture";
import { putMadeUpFilm, unread } from "../support/made-up-film";
import { stored } from "./bench";
import { club, PEOPLE } from "./club";
import type { Scene } from "./scene";

type Bench = Parameters<Parameters<typeof stored>[1]>[0];

const date = "2026-12-13";
const report = scrimmageFixture(date);
const wearing = [
  ["Moreau", Number(PEOPLE.Moreau.number)],
  ["Germaine", 22],
] as const;
const [skater] = report.skaters;
if (skater)
  report.skaters = wearing.map(([, number]) => ({ ...skater, number }));

const asked = async (bench: Bench) => {
  const prefix = historyPrefix(guildId, "ice-owls", report);
  const record = await putMadeUpFilm(prefix);
  await bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('ice-owls',1,1)",
    );
    sql.exec(
      "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('ice-owls',?,?)",
      date,
      JSON.stringify(report),
    );
    for (const [person, number] of wearing) {
      sql.exec(
        "INSERT INTO hone_scrimmage_links VALUES('ice-owls',?,?,?)",
        date,
        number,
        person,
      );
      sql.exec(
        "INSERT INTO hone_scrimmage_colors VALUES('ice-owls',?,?,1)",
        date,
        number,
      );
    }
    writeNumbers(sql, "ice-owls", filmOf(prefix), unread, record);
  });
  await bench.command("next", [], "Moreau");
  return bench.pressOn(
    bench.out.at(-1),
    `tm:me:ice-owls:train-scrim-you:${date}`,
    "Moreau",
  );
};

const scenes: Scene[] = [
  {
    page: "05",
    title: "Is this you?",
    ...stored(club(`${date}T21:00`), async (bench) => {
      bench.at("2026-12-18T09:05");
      return asked(bench);
    }),
  },
];

export default scenes;
