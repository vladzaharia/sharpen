import { describe, expect, it } from "vitest";
import { answersFor } from "../src/team/availability";
import { saveDutiesOn } from "../src/team/duties";
import {
  fogHawks,
  id,
  leagueWithout,
  lowerId,
  onTeam,
  WED,
} from "./scenes/03-captain-answers";
import { lines, open, PLACES, PLAYERS, swap } from "./scenes/03-captain-lines";
import { Bench } from "./scenes/bench";
import { club, TEAM } from "./scenes/club";

type Add = Parameters<typeof lines>[1];

/** Wednesday's lines, to its Captain, with these changes to what the server holds. */
async function on(run: (bench: Bench) => Promise<void>, ...adds: Add[]) {
  const bench = new Bench();
  try {
    await bench.hold();
    await lines(PLACES, ...adds)(bench);
    await run(bench);
  } finally {
    for (const undo of bench.undo) undo();
  }
}
const said = (bench: Bench) => JSON.stringify(bench.out.at(-1));
const press = (bench: Bench, action: string, values?: string[]) =>
  bench.press(id(action), "Hollander", values);
const sql = (bench: Bench, statement: string, ...args: unknown[]) =>
  bench.inServer((_, db) => {
    db.exec(statement, ...args);
  });
const slots = (bench: Bench) =>
  bench.inServer((_, db) =>
    Object.fromEntries(
      db
        .exec<{ slot: string; person_id: string }>(
          "SELECT slot, person_id FROM roster_slots WHERE game_id = ? AND person_id IS NOT NULL",
          WED,
        )
        .toArray()
        .map((row) => [row.person_id, row.slot]),
    ),
  );
const send = async (bench: Bench) => {
  await open(bench);
  await press(bench, "publish");
};

describe("the Captain's lines in Discord", () => {
  it("swaps a player on the ice with a spare", () =>
    on(async (bench) => {
      await open(bench);
      await swap(bench, "l2w2", "spare");
      await swap(bench, "l1w2", "s1");
      expect(await slots(bench)).toMatchObject({
        Jonesy: "L1W2",
        Shoresy: "S1",
      });
    }));

  it("swaps a spare with a player who is not playing", () =>
    on(async (bench) => {
      await open(bench);
      await swap(bench, "l2w2", "spare");
      await swap(bench, "l1w2", "scratch");
      await swap(bench, "s1", "sc1");
      const now = await slots(bench);
      expect(now.Jonesy).toMatch(/^SC/);
      expect(now.Shoresy).toMatch(/^S\d/);
    }));

  it("refuses a move to where the player already is", () =>
    on(async (bench) => {
      await open(bench);
      await swap(bench, "l2w2", "spare");
      await swap(bench, "s1", "spare");
      expect(said(bench)).toContain("Choose two different");
    }));

  it("says a whole refusal", () =>
    on(async (bench) => {
      await open(bench);
      await swap(bench, "l2w2", "l2w2");
      expect(said(bench)).toContain("Choose two different places");
    }));

  it("offers only those who play to sit out", () =>
    on(
      async (bench) => {
        await open(bench);
        await swap(bench, "l1w2", "scratch");
        expect(said(bench)).toContain("Pick who sits");
        expect(said(bench)).not.toContain('"value":"SC1"');
      },
      (bench) =>
        sql(
          bench,
          "INSERT INTO team_game_settings (team_id, max_dressed, goalies, max_skaters) VALUES (?, 16, 1, 7)",
          TEAM,
        ),
    ));

  it("offers Rebuild where a sent place stands open", () =>
    on(async (bench) => {
      await send(bench);
      await sql(
        bench,
        "UPDATE roster_slots SET person_id = NULL, locked = 0 WHERE game_id = ? AND slot = 'P2L'",
        WED,
      );
      await sql(
        bench,
        "UPDATE roster_slots SET locked = 0 WHERE game_id = ?",
        WED,
      );
      await open(bench);
      expect(said(bench)).toContain(`${id("rebuild")}:`);
    }));

  it("drops Send the changes where there is nothing to send", () =>
    on(async (bench) => {
      await send(bench);
      await sql(
        bench,
        "UPDATE rosters SET needs_review = ? WHERE game_id = ?",
        JSON.stringify(["Shoresy has not played this season"]),
        WED,
      );
      await open(bench);
      expect(said(bench)).toContain("Shoresy has not");
      expect(said(bench)).not.toContain("Send the changes");
    }));

  it("says that changes wait where something stands against sending", () =>
    on(
      async (bench) => {
        await send(bench);
        await press(bench, "publish-anyway");
        // A change made in Rally waits to be sent.
        await sql(
          bench,
          "UPDATE roster_slots SET person_id = NULL WHERE game_id = ? AND slot = 'L1W2'",
          WED,
        );
        await open(bench);
        await press(bench, "publish");
        expect(said(bench)).toContain("not sent");
      },
      leagueWithout("Jonesy", PLAYERS),
      (bench) =>
        sql(bench, "UPDATE games SET season_ref = '1' WHERE id = ?", WED),
    ));

  it("refuses a send pressed on lines since changed before asking anything", () =>
    on(
      async (bench) => {
        await open(bench);
        const old = bench.out.at(-1);
        await swap(bench, "l2w2", "l1w2");
        const button = JSON.stringify(old).match(
          /tm:game:foghawks:publish:\d+/,
        );
        await bench.pressOn(old, button?.[0] ?? "", "Hollander");
        expect(said(bench)).not.toContain("elig_approved");
        expect(said(bench)).toContain("sharpen_denied");
      },
      leagueWithout("Jonesy", PLAYERS),
      (bench) =>
        sql(bench, "UPDATE games SET season_ref = '1' WHERE id = ?", WED),
    ));

  it("names no one on a button that approves one of several", () =>
    on(
      async (bench) => {
        await send(bench);
        expect(said(bench)).toContain('"label":"Approve a sub"');
      },
      leagueWithout("Jonesy", PLAYERS),
      // Dolo is on the league's list no more than Jonesy.
      (bench) =>
        sql(
          bench,
          "DELETE FROM league_roster WHERE player_ref = (SELECT player_ref FROM player_league_links WHERE person_id = 'Dolo')",
        ),
      (bench) =>
        sql(bench, "UPDATE games SET season_ref = '1' WHERE id = ?", WED),
    ));

  it("writes a name plainly on a button and escaped in the text", () =>
    on(
      async (bench) => {
        await open(bench);
        await press(bench, "swap");
        expect(said(bench)).toContain('"label":"Al_*B*, ');
      },
      (bench) =>
        sql(bench, "UPDATE people SET name = 'Al_*B*' WHERE id = 'Jonesy'"),
    ));

  it("counts those on the waitlist apart from those in", () =>
    on(async (bench) => {
      await sql(
        bench,
        "UPDATE availability SET wait_seq = 1 WHERE game_id = ? AND person_id = 'Jonesy'",
        WED,
      );
      await open(bench);
      await press(bench, "part", ["roll"]);
      expect(said(bench)).toContain("9 in for");
      expect(said(bench)).toContain("1 on the waitlist");
    }));
});

describe("an answer a Captain takes for somebody the league may not like", () => {
  it("keeps that they are late", async () => {
    const bench = new Bench();
    try {
      await bench.hold();
      await club(
        "2026-12-21T12:40",
        onTeam("Jonesy"),
        lowerId("Jonesy"),
        fogHawks,
        leagueWithout("jonesy" as "Jonesy", [
          "Hollander",
          "jonesy" as "Jonesy",
        ]),
      )(bench);
      await sql(bench, "UPDATE games SET season_ref = '1' WHERE id = ?", WED);
      await bench.held(
        "Take as an answer",
        { author: "Jonesy", content: "there but late" },
        "Hollander",
      );
      await bench.submit({ a: "late" }, "Hollander");
      await bench.press("Mark Jonesy in", "Hollander");
      await bench.inServer((_, db) => {
        expect(
          answersFor(db, WED).find((one) => one.person_id === "jonesy"),
        ).toMatchObject({ status: "in", timing: "late" });
      });
    } finally {
      for (const undo of bench.undo) undo();
    }
  });
});

describe("an answer a Captain takes as in", () => {
  it("is no longer late", () =>
    on(async (bench) => {
      for (const a of ["late", "in"]) {
        await bench.held(
          "Take as an answer",
          { author: "Jonesy", content: "wed" },
          "Hollander",
        );
        await bench.submit({ a }, "Hollander");
      }
      await bench.inServer((_, db) => {
        expect(
          answersFor(db, WED).find((one) => one.person_id === "Jonesy")?.timing,
        ).not.toBe("late");
      });
    }));
});

describe("the Captain's duties in Discord", () => {
  const skip = (bench: Bench) =>
    sql(
      bench,
      "INSERT INTO game_duties (game_id, duty, person_id, counted, set_by, set_at, version, skipped) VALUES (?, 'beer', NULL, 0, 'test', 0, 1, 1)",
      WED,
    );
  const duties = (bench: Bench) =>
    bench.inServer((_, db) => saveDutiesOn(db, TEAM, ["beer", "water"]));
  const shown = async (bench: Bench) => {
    await bench.pressDirect(id("duty"), "Hollander");
  };

  it("puts a skipped duty back to open", () =>
    on(
      async (bench) => {
        await shown(bench);
        await press(bench, "duty", ["beer"]);
        expect(said(bench)).toContain('"value":"open.1"');
      },
      duties,
      skip,
    ));

  it("offers no list on a started game", () =>
    on(async (bench) => {
      await sql(bench, "UPDATE games SET starts_at = 0 WHERE id = ?", WED);
      await shown(bench);
      expect(said(bench)).not.toContain(`${id("set-duty")}:`);
    }, duties));

  it("does not mark a refusal as done", () =>
    on(async (bench) => {
      await shown(bench);
      await press(bench, "set-duty:beer", ["Hollander.99"]);
      expect(said(bench)).not.toContain("sharpen_complete");
      expect(said(bench)).toContain("sharpen_denied");
    }, duties));
});
