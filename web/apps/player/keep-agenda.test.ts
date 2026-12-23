import { describe, expect, it } from "vitest";
import type { Agenda } from "../../../src/mobile/model";
import { keepAgenda, keepSchedule } from "./keep";

const agenda = {
  app: "player",
  guild: "guild",
  scope: "scope",
  at: 1,
  expires: 2,
  from: 0,
  to: 3,
  zone: "America/Los_Angeles",
  refresh: "credential",
  teams: [{ id: "t1", name: "Blue Team" }],
  entries: [
    {
      teamId: "t1",
      gameId: "g1",
      plan: {
        id: "game-g1",
        kind: "game",
        title: "Blue Team vs Ice Hogs",
        place: "Everett",
        room: "3",
        spot: "Line 2 with <@123456789012345678>",
        start: 1,
        end: 2,
        bench: ["A teammate"],
      },
    },
  ],
} as unknown as Agenda;

describe("the trip kept on the phone", () => {
  const keep = keepAgenda;
  if (keep === "never") throw new Error("The agenda is not kept.");
  const kept = keep.restore(keep.fields(agenda));

  it("keeps the plan, its place and its locker room", () => {
    expect(kept.entries[0]?.plan).toMatchObject({
      place: "Everett",
      room: "3",
    });
  });
  it("leaves out the refresh credential", () => {
    expect(kept).not.toHaveProperty("refresh");
  });
  it("leaves out other people's names and ids", () => {
    expect(JSON.stringify(kept)).not.toMatch(/teammate|123456789012345678/);
  });
  it("goes with the person's teams", () => {
    expect(keep.of === "person" && keep.teams(agenda)).toEqual(["t1"]);
  });
});

describe("the schedule kept on the phone", () => {
  it("leaves out the sweater numbers of who is in", () => {
    if (keepSchedule === "never") throw new Error("The schedule is not kept.");
    const read = {
      teams: [],
      items: [
        {
          type: "event",
          startsAt: 1,
          event: { id: "e1", inNumbers: ["41"], counts: { in: 1 } },
        },
      ],
      arenas: [],
      regions: [],
      serverClock: { serverSeconds: 1, receivedAtMs: 1 },
    } as unknown as Parameters<typeof keepSchedule.fields>[0];
    expect(JSON.stringify(keepSchedule.fields(read))).not.toContain(
      "inNumbers",
    );
  });
});
