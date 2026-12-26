import { describe, expect, it } from "vitest";
import moved from "./scenes/01-moved";
import { threeGames, threeMoved } from "./scenes/03-league";
import { Bench, type Out } from "./scenes/bench";
import { saying } from "./scenes/league-moves";

const ids = (out: Out) =>
  [...JSON.stringify(out.message).matchAll(/"custom_id":"([^"]+)"/g)].map(
    (match) => match[1] as string,
  );

describe("The league moves games", () => {
  it("asks once for three differences, and the first answer counts", async () => {
    const club = new Bench();
    await club.hold();
    await threeGames(club);
    club.at("2026-12-19T09:00");
    await threeMoved(club);
    await club.alarm();
    const asked = club.out.filter((out) =>
      JSON.stringify(out.message).includes("Take the new times?"),
    );
    const captains = new Set(asked.map((out) => out.channel));
    expect(asked.length).toBe(captains.size);
    const one = saying(club, "Take the new times?") as Out;
    const [keep] = ids(one).filter((id) => id.includes("sched-keep"));
    const all = ids(one).find((id) => id.includes("sched-all")) as string;
    await Promise.all([
      club.press(keep as string, "Hollander"),
      club.press(all, "Dolo"),
    ]);
    await club.inServer((_, sql) => {
      const decided = sql
        .exec<{ game_id: string; decision: string | null }>(
          "SELECT game_id, decision FROM league_review WHERE kind = 'edited' ORDER BY game_id",
        )
        .toArray()
        .map((row) => `${row.game_id} ${row.decision ?? "open"}`);
      // Whichever press came first holds; the other changes nothing it answered.
      expect([
        "barn open,ducks keep,wolves open",
        "barn apply,ducks apply,wolves apply",
      ]).toContain(decided.join());
    });
  });

  it("asks the Captain about subs once a move leaves some out", async () => {
    const [scene] = moved;
    const built = await scene?.build();
    expect(JSON.stringify(built)).toContain("can't make");
    expect(JSON.stringify(built)).toContain("Ask all 3");
  });
});
