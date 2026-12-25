import { expect, it } from "vitest";
import { guildId } from "./helpers";
import { Bench } from "./scenes/bench";
import { club, game } from "./scenes/club";

it("still answers a press on a reminder sent before games were asked together", async () => {
  const bench = new Bench();
  try {
    await bench.hold();
    await club("2026-12-16T12:00", game())(bench);
    await bench.pressDirect(`tm:dm:${guildId}:northshore:in`, "Mendoza");
    const shown = JSON.stringify(bench.out.at(-1)?.message);
    expect(shown).toContain("In on Thu 9:30 PM vs Northshore");
  } finally {
    for (const undo of bench.undo) undo();
  }
});
