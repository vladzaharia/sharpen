/** The game's ticket in the Captains channel. */

import { saveDutiesOn, setDuty } from "../../src/team/duties";
import { publishRoster, readRoster } from "../../src/team/roster";
import { type Bench, type Out, stored } from "./bench";
import { answers, CHANNELS, club, game, positions, TEAM } from "./club";
import type { Scene } from "./scene";

const seed = async (bench: Bench) => {
  await club(
    "2026-12-14T08:00",
    game({ at: "2026-12-16T21:00", opponent: "Fog Hawks" }),
    positions,
  )(bench);
  await bench.inServer(({ storage }) => {
    storage.kv.put("settings", {
      ...storage.kv.get<object>("settings"),
      team: { captainsChannelId: CHANNELS.captains },
    });
  });
  await bench.alarm();
};

const ticket = (bench: Bench) =>
  bench.out
    .filter((out: Out) =>
      /things? open|nothing open/.test(JSON.stringify(out.message)),
    )
    .slice(-1);

/** A day on: the goalie said yes, the beer is taken and the lines are sent. */
const settled = async (bench: Bench) => {
  await bench.inServer((_, sql) => {
    sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = 'Gaffney'");
    sql.exec(
      "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, 'Gaffney', 'G', 1, 'Hollander', 0) ON CONFLICT DO NOTHING",
      TEAM,
    );
    saveDutiesOn(sql, TEAM, ["beer"], Math.floor(Date.now() / 1000));
  });
  bench.at("2026-12-14T18:00");
  await bench.alarm();
  await answers({
    Moreau: "in",
    Germaine: "in",
    Dolo: "in",
    Hollander: "in",
    Dunlop: "in",
    Mendoza: "in",
    Jonesy: "in",
    Averman: "in",
    Conway: "in",
    Reed: "in",
  })(bench);
  // A typed name in the label is not the cast's, so the start of it finds the button.
  const ask = [...bench.out]
    .reverse()
    .map((out) => JSON.stringify(out.message).match(/"label":"(Ask Gaf[^"]*)"/))
    .find(Boolean)?.[1];
  await bench.press(
    ask ? (JSON.parse(`"${ask}"`) as string) : "Ask Gaffney",
    "Hollander",
  );
  await bench.alarm();
  await bench.press("I'm in", "Gaffney");
  await bench.alarm();
  bench.at("2026-12-15T18:10");
  await bench.inServer((_, sql) => {
    const now = Math.floor(Date.now() / 1000);
    setDuty(
      sql,
      { personId: "Dolo", rank: () => "captain" },
      "northshore",
      "beer",
      "Moreau",
      now,
    );
    publishRoster(
      sql,
      "northshore",
      "Hollander",
      readRoster(sql, "northshore")?.revision ?? 0,
      now,
    );
  });
  bench.at("2026-12-15T18:12");
  await bench.alarm(4);
};

export default [
  {
    page: "03",
    title: "The game in #captains",
    ...stored(seed, async (bench) => {
      bench.at("2026-12-14T09:00");
      await bench.alarm(2);
      await answers({ Moreau: "in", Germaine: "in", Dolo: "in" })(bench);
      bench.at("2026-12-14T18:30");
      await bench.alarm(2);
      return ticket(bench);
    }),
  },
  {
    page: "03",
    title: "The same a day later",
    ...stored(seed, async (bench) => {
      await settled(bench);
      return ticket(bench);
    }),
  },
] satisfies Scene[];
