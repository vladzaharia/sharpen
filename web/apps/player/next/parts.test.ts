import { expect, it } from "vitest";
import { placeFacts, sixFacts } from "./parts";

it("keeps my spot and both duties when the night has more than six facts", () => {
  expect(
    sixFacts(
      ["rink", "room", "arrive", "jersey"],
      ["spot"],
      ["pucks", "snacks"],
      ["who"],
    ),
  ).toEqual(["rink", "room", "arrive", "spot", "pucks", "snacks"]);
});

it("says when to arrive, and only when the drive has a time", () => {
  const night = {
    game: {
      kind: "league",
      timeZone: "America/Los_Angeles",
      place: "",
    },
  } as unknown as Parameters<typeof placeFacts>[0];
  const words = (arrive?: number) =>
    placeFacts(night, { arrive, jersey: false }).map(({ text }) =>
      String(text).replace(/\s/gu, " "),
    );
  expect(words(Date.parse("2026-12-17T20:45:00-08:00") / 1000)).toContain(
    "Arrive 8:45 PM",
  );
  expect(words().join()).not.toContain("Arrive");
});
