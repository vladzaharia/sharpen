import { afterEach, describe, expect, it, vi } from "vitest";
import { nudgeReach } from "../src/team/nudges";
import { full } from "./scenes/01-trouble";
import { Bench, type Out } from "./scenes/bench";
import { answers, closed, club, game, TEAM } from "./scenes/club";
import { allowNoControl, expectLogs } from "./setup";

let bench: Bench | undefined;
afterEach(() => {
  for (const undo of bench?.undo ?? []) undo();
  bench = undefined;
  vi.useRealTimers();
});

const seed = club(
  "2026-12-14T17:00",
  game(),
  answers({
    Moreau: "in",
    Germaine: "in",
    Hollander: "in",
    Dolo: "in",
    Dunlop: "in",
    Mendoza: "in",
  }),
);
/** A club with three subs on the list, one of them a goalie. */
async function listed() {
  const made = new Bench();
  bench = made;
  await made.hold();
  await seed(made);
  await made.inServer((_, sql) => {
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
  return made;
}
const monday = async (made: Bench) => {
  made.at("2026-12-14T18:00");
  await made.alarm();
};
const lists = (made: Bench) =>
  made.out.filter((out: Out) =>
    JSON.stringify(out.message).includes("Ice Owls: "),
  );
const asks = (made: Bench) =>
  made.inServer((_, sql) =>
    sql.exec<{ state: string }>("SELECT state FROM sub_asks").toArray(),
  );
describe("the Captain's list of what is open", () => {
  it("goes out once on Monday, and not again after a restart", async () => {
    const made = await listed();
    await monday(made);
    const rows = () =>
      made.inServer((_, sql) =>
        sql
          .exec<{ person_id: string }>(
            "SELECT person_id FROM captain_lists ORDER BY person_id",
          )
          .toArray()
          .map((row) => row.person_id),
      );
    expect(await rows()).toEqual(["Dolo", "Hollander"]);
    const sent = lists(made).length;
    await made.alarm(3);
    expect(lists(made)).toHaveLength(sent);
  });

  it("offers a reminder only for those one can still reach", async () => {
    const made = await listed();
    const { left, reminded } = await made.inServer((_, sql) => {
      const { id } = sql
        .exec<{ id: string }>("SELECT id FROM games ORDER BY starts_at LIMIT 1")
        .one();
      const [one, ...rest] = nudgeReach(sql, id);
      expect(rest.length).toBeGreaterThan(0);
      for (const person of rest)
        sql.exec(
          "INSERT INTO nudges (game_id, person_id, at, by) VALUES (?, ?, ?, 'Hollander')",
          id,
          person,
          Date.parse("2026-12-13T20:00:00Z") / 1000,
        );
      return { left: one as string, reminded: rest };
    });
    await monday(made);
    const list = JSON.stringify(lists(made).at(-1)?.message);
    expect(list).toContain(`"label":"Remind ${left}"`);
    // Who was reminded and still has not answered stays counted.
    expect(list).toContain(`${reminded.length + 1} have not answered Thu`);
    const remind = list.match(/tm:dm:[^"]+:list-remind/)?.[0] as string;
    const answer = await made.pressDirect(remind, "Hollander");
    expect(JSON.stringify(answer?.message)).not.toContain(
      "Nobody could be reminded",
    );
    expect(
      await made.inServer(
        (_, sql) =>
          sql
            .exec(
              "SELECT person_id FROM nudges WHERE person_id = ? AND by = 'Hollander'",
              left,
            )
            .toArray().length,
      ),
    ).toBe(1);
  });

  it("still names who has not answered when everybody was reminded", async () => {
    const made = await listed();
    const names = await made.inServer((_, sql) => {
      const { id } = sql
        .exec<{ id: string }>("SELECT id FROM games ORDER BY starts_at LIMIT 1")
        .one();
      const all = nudgeReach(sql, id);
      for (const person of all)
        sql.exec(
          "INSERT INTO nudges (game_id, person_id, at, by) VALUES (?, ?, ?, 'Hollander')",
          id,
          person,
          Date.parse("2026-12-13T20:00:00Z") / 1000,
        );
      return all;
    });
    expect(names.length).toBeGreaterThan(0);
    await monday(made);
    const list = JSON.stringify(lists(made).at(-1)?.message);
    expect(list).toContain(`${names.length} have not answered Thu`);
    expect(list).toContain(names[0]);
    expect(list).not.toContain("list-remind");
  });

  it("asks once when a line is pressed twice at once", async () => {
    const made = await listed();
    await monday(made);
    await Promise.all([
      made.press("Ask Gaffney", "Hollander"),
      made.press("Ask Gaffney", "Hollander"),
    ]);
    expect(await asks(made)).toEqual([{ state: "asking" }]);
  });

  it("writes a name on its button as it is, without escapes", async () => {
    const made = await listed();
    await made.inServer((_, sql) =>
      sql.exec("UPDATE people SET name = 'g_ney' WHERE id = 'Gaffney'"),
    );
    await monday(made);
    expect(JSON.stringify(lists(made).at(-1)?.message)).toContain(
      '"Ask g_ney"',
    );
  });

  it("asks nobody else than its button named, and draws the list again", async () => {
    const made = await listed();
    await made.inServer((_, sql) => {
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = 'Belchior'");
      sql.exec(
        "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, 'Belchior', 'G', 9, 'Hollander', 0)",
        TEAM,
      );
    });
    await monday(made);
    const id = JSON.stringify(lists(made).at(-1)?.message).match(
      /tm:dm:[^"]+:list-ask/,
    )?.[0] as string;
    await made.inServer((_, sql) =>
      sql.exec("DELETE FROM team_subs WHERE person_id = 'Gaffney'"),
    );
    const answer = await made.pressDirect(id, "Hollander");
    expect(JSON.stringify(answer?.message)).toContain(
      "That is already settled",
    );
    expect(await asks(made)).toEqual([]);
    await made.alarm();
    expect(JSON.stringify(made.out.at(-1)?.message)).toContain("Ask Belchior");
  });

  it("asks the Captain instead of filling a place lost on the day", async () => {
    const made = new Bench();
    bench = made;
    await made.hold();
    await full(made);
    made.at("2026-12-17T17:20");
    await made.press("tm:game:northshore:out", "Moreau");
    await made.press("tm:game:northshore:drop:out", "Moreau");
    await made.alarm();
    const waits = () =>
      made.inServer(
        (_, sql) =>
          sql
            .exec<{ wait_seq: number | null }>(
              "SELECT wait_seq FROM availability WHERE person_id = 'Braden'",
            )
            .one().wait_seq,
      );
    expect(await waits()).toBe(1);
    await made.press("Ask Braden", "Dolo");
    expect(await waits()).toBeNull();
  });

  /** Moreau says Out on the day, on a team led by `captain` or by nobody. */
  async function lost(
    captain: string,
    before?: (made: Bench) => Promise<unknown>,
  ) {
    const made = new Bench();
    bench = made;
    await made.hold();
    await full(made);
    await made.inServer((_, sql) => {
      sql.exec(
        "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) SELECT ?, person_id, CASE person_id WHEN ? THEN 'captain' ELSE 'player' END, 'test', 0 FROM profiles WHERE true ON CONFLICT DO UPDATE SET rank = excluded.rank",
        TEAM,
        captain,
      );
    });
    await before?.(made);
    made.at("2026-12-17T17:20");
    await made.press("tm:game:northshore:out", "Moreau");
    await made.press("tm:game:northshore:drop:out", "Moreau");
    await made.alarm();
    return made.inServer(
      (_, sql) =>
        sql
          .exec<{ wait_seq: number | null }>(
            "SELECT wait_seq FROM availability WHERE person_id = 'Braden'",
          )
          .one().wait_seq,
    );
  }

  it("fills the place where the team has nobody to ask", async () => {
    expect(await lost("")).toBeNull();
  });

  it("fills the place where the only Captain cannot be written to", async () => {
    expect(await lost("Hollander", closed("Hollander"))).toBeNull();
  });

  it("leaves the first one waiting in place when the move fails halfway", async () => {
    allowNoControl();
    expectLogs("module_tick_failed");
    expect(
      await lost("", (made) =>
        made.inServer((_, sql) => {
          sql.exec(
            "CREATE TRIGGER stuck BEFORE INSERT ON notices WHEN NEW.id LIKE '%:movedup:%' BEGIN SELECT RAISE(ABORT, 'stuck'); END",
          );
        }),
      ),
    ).toBe(1);
  });

  it("changes nothing for another person", async () => {
    const made = await listed();
    await monday(made);
    const id = JSON.stringify(lists(made).at(-1)?.message).match(
      /tm:dm:[^"]+:list-ask/,
    )?.[0] as string;
    await made.pressDirect(id, "Moreau");
    expect(await asks(made)).toEqual([]);
  });

  it("changes nothing for a former Captain, on a new ask or a waiting one", async () => {
    const made = await listed();
    await monday(made);
    await made.press("Ask Gaffney", "Hollander");
    await made.alarm();
    await made.inServer((_, sql) =>
      sql.exec(
        "INSERT OR REPLACE INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES (?, 'Hollander', 'player', 'test', 0)",
        TEAM,
      ),
    );
    await made.press("Stop asking", "Hollander");
    expect(await asks(made)).toEqual([{ state: "asking" }]);
  });

  it("changes nothing where the server has no settings", async () => {
    const made = await listed();
    await monday(made);
    await made.inServer(({ storage }) => {
      storage.kv.delete("settings");
    });
    await made.press("Ask Gaffney", "Hollander");
    expect(await asks(made)).toEqual([]);
  });

  it("sends nothing when nothing is open for the day", async () => {
    const made = await listed();
    made.at("2026-12-15T12:00");
    await made.inServer((_, sql) =>
      sql.exec("UPDATE games SET status = 'cancelled'"),
    );
    await made.alarm();
    expect(lists(made)).toHaveLength(0);
  });

  it("goes out at noon of a game that has something open", async () => {
    const made = await listed();
    made.at("2026-12-17T12:00");
    await made.alarm(4);
    expect(JSON.stringify(lists(made))).toContain("open for tonight");
  });
});

describe("Do all", () => {
  const texts = (made: Bench) => JSON.stringify(lists(made).at(-1)?.message);
  it("does every open line once when two Captains press together", async () => {
    const made = await listed();
    await monday(made);
    const label = texts(made).match(/Do all \d+/)?.[0] ?? "";
    await Promise.all([
      made.press(label, "Hollander"),
      made.press(label, "Dolo"),
    ]);
    const rows = await made.inServer((_, sql) =>
      sql
        .exec<{ n: number; holes: number }>(
          "SELECT COUNT(*) AS n, COUNT(DISTINCT game_id || kind) AS holes FROM sub_asks",
        )
        .one(),
    );
    expect(rows.n).toBeGreaterThan(0);
    expect(rows.n).toBe(rows.holes);
    const twice = await made.inServer((_, sql) =>
      sql
        .exec(
          "SELECT person_id FROM sub_ask_people GROUP BY ask_id, person_id HAVING COUNT(*) > 1",
        )
        .toArray(),
    );
    expect(twice).toEqual([]);
    // What one press did is done: nothing is left to press twice.
    expect(texts(made)).not.toContain("Do all");
    // The other Captain's list says who did it, with no press of their own.
    expect(JSON.stringify(lists(made).map((out) => out.message))).toContain(
      "Nothing left for you",
    );
    const nudges = await made.inServer((_, sql) =>
      sql
        .exec<{ n: number; people: number }>(
          "SELECT COUNT(*) AS n, COUNT(DISTINCT game_id || person_id) AS people FROM nudges",
        )
        .one(),
    );
    expect(nudges.n).toBe(nudges.people);
  });
});
