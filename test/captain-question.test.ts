import { afterEach, describe, expect, it, vi } from "vitest";
import { runGameMerged } from "../src/team/league/game-merged";
import { Bench } from "./scenes/bench";
import { answers, club, crests, game, positions, TEAM } from "./scenes/club";

let bench: Bench | undefined;
afterEach(() => {
  for (const undo of bench?.undo ?? []) undo();
  bench = undefined;
  vi.useRealTimers();
});

/** Thursday's card is up, the goalie is in, and two goalies take sub requests. */
async function dropped() {
  const made = new Bench();
  bench = made;
  await made.hold();
  await club("2026-12-10T09:00", game(), crests, positions)(made);
  await made.alarm();
  made.at("2026-12-17T10:00");
  await made.alarm();
  await answers({ Moreau: "in", Germaine: "in", Dolo: "in" })(made);
  await made.press("tm:game:northshore:in", "Goldberg");
  await made.inServer((_, sql) => {
    for (const [seq, person] of [
      [1, "Gaffney"],
      [2, "Belchior"],
    ] as const) {
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = ?", person);
      sql.exec(
        "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, 'G', ?, 'Hollander', 0) ON CONFLICT DO NOTHING",
        TEAM,
        person,
        seq,
      );
    }
  });
  made.at("2026-12-17T16:50");
  await made.press("tm:game:northshore:out", "Goldberg");
  await made.alarm();
  return made;
}
const told = (made: Bench) =>
  made.inServer((_, sql) =>
    sql
      .exec<{ person_id: string; shown: string }>(
        "SELECT person_id, shown FROM captain_lists WHERE kind = 'goalie' ORDER BY made_at",
      )
      .toArray(),
  );

describe("a goalie drops out", () => {
  it("asks the Captain once, and the other one after ten minutes", async () => {
    const made = await dropped();
    await made.alarm();
    expect(await told(made)).toHaveLength(1);
    made.at("2026-12-17T17:01");
    await made.alarm();
    const people = (await told(made)).map((row) => row.person_id);
    expect(people.sort()).toEqual(["Dolo", "Hollander"]);
  });

  it("asks nobody else once somebody is asked, and one press redraws both", async () => {
    const made = await dropped();
    made.at("2026-12-17T17:01");
    await made.alarm();
    await made.press("Ask Gaffney", "Hollander");
    await made.alarm();
    const rows = await told(made);
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.shown).toContain("Gaffney is asked");
    const asks = await made.inServer((_, sql) =>
      sql.exec("SELECT state FROM sub_asks").toArray(),
    );
    expect(asks).toEqual([{ state: "asking" }]);
  });
});

describe("changes of mind, and games joined into one", () => {
  it("keeps one question however often the same player drops out", async () => {
    const made = await dropped();
    for (const hour of ["18", "19", "20"]) {
      made.at(`2026-12-17T${hour}:00`);
      await made.press("tm:game:northshore:in", "Goldberg");
      await made.alarm();
      made.at(`2026-12-17T${hour}:05`);
      await made.press("tm:game:northshore:out", "Goldberg");
      await made.alarm();
    }
    expect((await told(made)).map((row) => row.person_id).sort()).toEqual([
      "Dolo",
      "Hollander",
    ]);
    const rang = made.out.filter(
      (out) =>
        !out.edited &&
        JSON.stringify(out.message).includes("Goldberg is out tonight"),
    );
    expect(rang).toHaveLength(2);
  });

  it("moves the question to the game that stays", async () => {
    const made = await dropped();
    const moved = await made.inServer((_, sql) => {
      // The row the two sources' games are joined into.
      const columns = sql
        .exec<{ name: string }>("SELECT name FROM pragma_table_info('games')")
        .toArray()
        .map((column) => column.name)
        .filter((name) => !["id", "external_id", "source_key"].includes(name));
      sql.exec(
        `INSERT INTO games (id, ${columns}) SELECT 'kept', ${columns} FROM games WHERE id = 'northshore'`,
      );
      runGameMerged(sql, "northshore", "kept", 0);
      return sql
        .exec<{ game_id: string }>(
          "SELECT DISTINCT game_id FROM captain_lists WHERE kind = 'goalie'",
        )
        .toArray();
    });
    expect(moved).toEqual([{ game_id: "kept" }]);
  });
});
