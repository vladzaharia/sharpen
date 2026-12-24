import { describe, expect, it } from "vitest";
import { stored } from "./scenes/bench";
import { answers, club, game } from "./scenes/club";
import { brokenMode } from "./team-stub";

describe.skipIf(brokenMode)("Your last game on Next", () => {
  it("is one line with the score and the way to the stats, once there is a score", async () => {
    const seen: string[] = [];
    await stored(
      club(
        "2026-12-10T09:00",
        game({ id: "old", at: "2026-12-03T21:30" }),
        answers({ Moreau: "in" }, "old"),
        game(),
      ),
      async (b) => {
        const next = async () => {
          await b.command("next", [], "Moreau");
          seen.push(JSON.stringify(b.out.at(-1)?.message));
        };
        await next();
        await b.inServer((_, sql) => {
          sql.exec(
            "UPDATE games SET status = 'final', goals_for = 4, goals_against = 2, result = 'W' WHERE id = 'old'",
          );
        });
        await next();
        return b.out.at(-1) as (typeof b.out)[number];
      },
    ).build();
    expect(seen[0]).not.toContain("Your last game");
    expect(seen[1]).toContain("Won 4–2 against Northshore");
    expect(seen[1]).toContain("tm:me:-:stats");
  });
});
