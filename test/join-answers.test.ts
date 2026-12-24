import { describe, expect, it } from "vitest";
import { type Bench, stored } from "./scenes/bench";
import { club, type Person, sharpener } from "./scenes/club";

const NOON = "2026-12-18T12:00";

const run = (act: (bench: Bench) => Promise<void>) =>
  stored(club(NOON, sharpener), act).build();

const last = (bench: Bench) => JSON.stringify(bench.out.at(-1)?.message);

const open = async (b: Bench, who: Person) => {
  await b.command("everything", [], who);
  await b.press("tm:me:-:open-view", who, ["reminders"]);
  return last(b);
};

describe("the reminder levels", () => {
  it("name the sharpening list to a sharpener alone", async () => {
    await run(async (b) => {
      const his = await open(b, "Hans");
      expect(his).toContain("sharpening list");
      expect(his).toContain("**Sharpening list:**");
      expect(await open(b, "Moreau")).not.toContain("sharpening list");
    });
  });

  it("call an offer a free slot, which nobody had to ask for", async () => {
    await run(async (b) => {
      const his = await open(b, "Hans");
      expect(his).toContain("a free slot before the game");
      expect(his).not.toContain("waited");
    });
  });
});
