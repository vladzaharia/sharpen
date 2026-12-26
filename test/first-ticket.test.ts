import { describe, expect, it } from "vitest";
import { stored } from "./scenes/bench";
import { CHANNELS, club, game } from "./scenes/club";
import { brokenMode } from "./team-stub";

describe.skipIf(brokenMode)("The first ticket of a team", () => {
  it("alone says that reminders come, and keeps saying it", async () => {
    let seen: string[] = [];
    await stored(
      club(
        "2026-12-10T09:00",
        game(),
        game({ id: "later", at: "2026-12-15T21:30" }),
      ),
      async (b) => {
        await b.alarm();
        const tickets = () =>
          [
            ...new Map(
              b.out
                .filter((out) => out.channel === CHANNELS["ice-owls"])
                .map((out) => [out.id, JSON.stringify(out.message)]),
            ).values(),
          ].filter((message) => message.includes("In or out?"));
        seen = tickets();
        return b.out.at(-1) as (typeof b.out)[number];
      },
    ).build();
    expect(seen).toHaveLength(2);
    const told = seen.filter((message) => message.includes("Reminders come"));
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("tm:me:-:reminders");
  });
});
