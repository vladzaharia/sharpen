import { afterEach, describe, expect, it, vi } from "vitest";
import { short } from "./scenes/03-league";
import { Bench } from "./scenes/bench";

let bench: Bench | undefined;
afterEach(() => {
  for (const undo of bench?.undo ?? []) undo();
  bench = undefined;
  vi.useRealTimers();
});

describe("near a forfeit", () => {
  it("asks the Captain whom to ask, with the minimum and who has not answered", async () => {
    const made = new Bench();
    bench = made;
    await made.hold();
    await short(made);
    made.at("2026-12-16T20:30");
    await made.alarm();
    const said = () => JSON.stringify(made.out);
    expect(said()).toContain("5 skaters for Thu, and 6 are needed");
    expect(said()).toContain("The first yes plays");
    expect(said()).toContain("Without them it counts as a loss");
    expect(said()).toContain("The rule");
    await made.press("Ask all 3", "Dolo");
    await made.alarm();
    await made.press("I'm in", "Braden");
    const asks = await made.inServer((_, sql) =>
      sql.exec("SELECT state FROM sub_asks").toArray(),
    );
    expect(asks).toEqual([{ state: "filled" }]);
  });
});
