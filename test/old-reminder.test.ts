import { expect, it } from "vitest";
import { guildId } from "./helpers";
import { Bench } from "./scenes/bench";
import { club, game } from "./scenes/club";

const pressOld = async (action: string) => {
  const bench = new Bench();
  try {
    await bench.hold();
    await club("2026-12-16T12:00", game())(bench);
    await bench.pressDirect(`tm:dm:${guildId}:northshore:${action}`, "Mendoza");
    return JSON.stringify(bench.out.at(-1)?.message);
  } finally {
    for (const undo of bench.undo) undo();
  }
};

it("draws the game's ticket for an old reminder pressed by someone who is in", async () => {
  const shown = await pressOld("in");
  expect(shown).toContain(`tm:dm:${guildId}:gd:northshore:late`);
  expect(shown).toContain(`tm:dm:${guildId}:gd:northshore:out`);
});

it("draws the ask about games for an old reminder pressed with any other answer", async () => {
  expect(await pressOld("out")).toContain("Out on Thu 9:30 PM vs Northshore");
});
