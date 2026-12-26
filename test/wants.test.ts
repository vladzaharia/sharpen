import { describe, expect, it } from "vitest";
import { wanting } from "./scenes/03-wants";
import { type Bench, stored } from "./scenes/bench";
import { club } from "./scenes/club";

const run = (
  seed: (bench: Bench) => Promise<unknown>,
  act: (bench: Bench) => Promise<void>,
) => stored(club("2026-12-21T11:00", seed), act).build();

const asks = (bench: Bench) =>
  bench.out.filter((out) => JSON.stringify(out.message).includes("wants-"));

const day = async (bench: Bench, at = "2026-12-21T12:20") => {
  bench.at(at);
  await bench.alarm(3);
};

describe("the Captain's open asks", () => {
  it("sends nothing on a day with nothing open", async () => {
    await run(
      async () => {},
      async (bench) => {
        await day(bench);
        expect(asks(bench)).toHaveLength(0);
        await bench.command("everything", [], "Hollander");
      },
    );
  });

  it("sends one message a day, also after the alarm runs again", async () => {
    await run(wanting, async (bench) => {
      await day(bench);
      await day(bench, "2026-12-21T12:50");
      const sent = asks(bench).length;
      expect(sent).toBeGreaterThan(0);
      expect(new Set(asks(bench).map((out) => out.reader)).size).toBe(sent);
      await day(bench, "2026-12-22T12:20");
      expect(asks(bench)).toHaveLength(2 * sent);
    });
  });

  it("counts the first answer when two Captains press", async () => {
    await run(wanting, async (bench) => {
      await day(bench);
      const [first] = asks(bench);
      await bench.press("Yes to all 2", "Hollander");
      const answered = async () =>
        bench.inServer((_, sql) => ({
          join: sql
            .exec("SELECT state, answered_at FROM join_requests")
            .toArray(),
          claims: sql
            .exec(
              "SELECT 1 FROM link_suggestions WHERE source = 'claim' AND dismissed_at IS NULL",
            )
            .toArray().length,
        }));
      const before = await answered();
      expect(before.join).toMatchObject([{ state: "accepted" }]);
      // The message as the other one still has it.
      const yes = JSON.stringify(first?.message).match(
        /tm:dm:\d+:[a-z0-9:]+:wants-all/,
      )?.[0];
      await bench.pressDirect(yes as string, "Hollander");
      expect(await answered()).toEqual(before);
      expect(JSON.stringify(bench.out.at(-1)?.message)).toContain(
        "Nothing is waiting",
      );
    });
  });
});
