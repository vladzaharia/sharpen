/** The team's players in Discord: the add form, the list after it, and taking somebody off. */

import { fogHawks, id, lowerId, onTeam, WED } from "./03-captain-answers";
import { type Bench, stored } from "./bench";
import { club, type Person, TEAM } from "./club";
import type { Scene } from "./scene";

const team = onTeam("Hollander", "Dunlop", "Germaine", "Mendoza", "Reed");
const open = () => club("2026-12-21T18:05", lowerId("Conway"), team, fogHawks);
const addForm = (b: Bench) =>
  b.pressDirect(`tm:game:${TEAM}:player-add:${WED}`, "Hollander");
const add = async (b: Bench, name: string, jersey: string, pos: string) => {
  await addForm(b);
  await b.submit({ name, jersey, pos }, "Hollander");
};
/** Wu was added by hand and is In on Wednesday: the one player who can be taken off. */
const askOff = async (b: Bench) => {
  await add(b, "Wu", "90", "W");
  const wu = await b.inServer((_, sql) => {
    const { id: personId } = sql
      .exec<{ id: string }>(
        "SELECT person_id AS id FROM team_players WHERE team_id = 'ice-owls' ORDER BY added_at DESC LIMIT 1",
      )
      .one();
    sql.exec(
      "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, ?, 'in', 'ca', 'test', 0, 0)",
      WED,
      personId,
    );
    return personId as Person;
  });
  await b.pressDirect(id(`player-remove:${wu}`), "Hollander");
};

export default [
  {
    page: "03",
    title: "Add a player",
    ...stored(open(), addForm),
  },
  {
    page: "03",
    title: "Added",
    ...stored(open(), (b) => add(b, "Reilly", "66", "C")),
  },
  {
    page: "03",
    title: "Take somebody off",
    ...stored(open(), askOff),
  },
] satisfies Scene[];
