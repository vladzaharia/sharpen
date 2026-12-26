import { afterEach, describe, expect, it, vi } from "vitest";
import type { Core } from "../src/core/module";
import { type AlertRow, alertMessage } from "../src/team/alerts";
import { runGameMerged } from "../src/team/league/game-merged";
import { listed, movedGame } from "./scenes/01-moved";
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

describe("two can't make a moved game", () => {
  it("takes two yeses, and the third reads that it is settled", async () => {
    const made = new Bench();
    bench = made;
    await made.hold();
    await listed(made);
    made.at("2026-12-10T18:00");
    await movedGame(made);
    await made.alarm();
    await made.press("Ask all 3", "Dolo");
    await made.alarm();
    expect(JSON.stringify(made.out)).toContain("The first two yeses play");
    const state = () =>
      made.inServer((_, sql) => ({
        ask: sql.exec("SELECT state FROM sub_asks").one().state,
        people: sql
          .exec("SELECT person_id, state FROM sub_ask_people ORDER BY seq")
          .toArray()
          .map((row) => `${row.person_id} ${row.state}`),
      }));
    await made.press("I'm in", "Braden");
    expect((await state()).ask).toBe("asking");
    await made.press("I'm in", "Wu");
    expect(await state()).toEqual({
      ask: "filled",
      people: ["Braden accepted", "Wu accepted", "Reed taken"],
    });
    await made.press("I'm in", "Reed");
    expect(JSON.stringify(made.out.at(-1))).toMatch(/never mind|taken|filled/i);
    expect((await state()).people).toContain("Reed taken");
  });
});

describe("a Captain whose direct messages are closed", () => {
  it("is still named in the thread when a goalie drops out, and nobody else is", async () => {
    const made = await dropped();
    await made.inServer((_, sql) => {
      sql.exec(
        "INSERT INTO dm_channels (user_id, checked_at, blocked_at) SELECT discord_id, 0, 1 FROM profiles WHERE person_id = 'Dolo' ON CONFLICT(user_id) DO UPDATE SET blocked_at = 1",
      );
    });
    const named = await made.inServer(({ storage }, sql) => {
      const [alert] = sql
        .exec<AlertRow>("SELECT * FROM ca_alerts WHERE kind = 'goalie-out'")
        .toArray();
      return JSON.stringify(
        alert && alertMessage({ storage } as Core, alert, false),
      );
    });
    const ids = await made.inServer((_, sql) =>
      sql
        .exec<{ person_id: string; discord_id: string }>(
          "SELECT person_id, discord_id FROM profiles WHERE person_id IN ('Dolo', 'Hollander')",
        )
        .toArray(),
    );
    for (const { person_id, discord_id } of ids)
      expect(named.includes(`<@${discord_id}>`)).toBe(person_id === "Dolo");
  });
});

describe("changes of mind, and games joined into one", () => {
  it("keeps one question however often the same player drops out", async () => {
    const made = await dropped();
    for (const hour of ["18", "19"]) {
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
