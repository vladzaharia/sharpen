import { describe, expect, it } from "vitest";
import { RINK_GUIDES, type RinkGuideId } from "../../src/core/rink-guides";
import { facilities } from "./details/facilities";
import { shelves } from "./shelf";

// A Tuesday and a Sunday in Seattle.
const tuesday = new Date("2026-12-22T20:00:00Z");
const sunday = new Date("2026-12-27T20:00:00Z");
const rows = (id: RinkGuideId, now = tuesday) =>
  shelves(id, now).flatMap((shelf) => shelf.rows);
const row = (id: RinkGuideId, title: string, now = tuesday) => {
  const hit = rows(id, now).find((one) => one.title === title);
  if (!hit) throw new Error(`No row ${title}`);
  return hit;
};

describe("shelves of the rink panel", () => {
  it("keeps every fact of every rink", () => {
    for (const { id } of RINK_GUIDES) {
      const { gear, visit, help, access } = facilities[id];
      const kept = rows(id).map(({ title, text }) => [title, text]);
      expect(kept.sort()).toEqual(
        [...gear, ...visit, ...help, ...access]
          .map(([title, text]) => [title, text])
          .sort(),
      );
    }
  });

  it("puts food and drink on a shelf of its own", () => {
    const food = shelves("iceplex", tuesday).find(
      (shelf) => shelf.name === "Food and drink",
    );
    expect(food?.rows.map(({ title }) => title)).toEqual([
      "Water and snacks",
      "Starbucks",
      "32 Bar & Grill",
    ]);
  });

  it("puts the store with the skates and gear", () => {
    expect(
      shelves("iceplex", tuesday)[0]?.rows.map((one) => one.title),
    ).toEqual(["Skate sharpening", "Rental skates", "Kraken Team Store"]);
  });

  it.each([
    ["Skate sharpening", "sharpening"],
    ["Rental skates", "skate"],
    ["Kraken Team Store", "shop"],
    ["Starbucks", "coffee"],
    ["32 Bar & Grill", "utensils"],
    ["Water and snacks", "water"],
    ["Guest Services", "desk"],
    ["First aid", "aid"],
    ["After dark", "moon"],
    ["Step-free access", "accessible"],
    ["Restrooms", "restroom"],
    ["Sensory support", "sensory"],
    ["Viewing and sled hockey", "seat"],
    ["Payment and Wi-Fi", "card"],
  ])("signs %s with %s", (title, sign) => {
    expect(row("iceplex", title).sign).toBe(sign);
  });

  it("gives every row of every rink a sign for what it is", () => {
    const unsigned = RINK_GUIDES.flatMap(({ id }) => rows(id))
      .filter((one) => one.sign === "route")
      .map((one) => one.title);
    expect(unsigned).toEqual([]);
  });

  it("says a short fact under the name where the rink has one", () => {
    expect(row("iceplex", "Skate sharpening").short).toBe(
      "30 to 60 min, some days longer",
    );
  });

  it("leaves a rink that only has a sentence with the sentence", () => {
    expect(row("lynnwood", "Sharpening").short).toBeUndefined();
  });

  it("shows the lowest price the sentence states", () => {
    expect(row("iceplex", "Skate sharpening").end).toBe("from $13.12");
  });

  it("closes the store earlier on a Sunday", () => {
    expect(row("iceplex", "Kraken Team Store").end).toBe("to 8:00\u00a0PM");
    expect(row("iceplex", "Kraken Team Store", sunday).end).toBe(
      "to 6:00\u00a0PM",
    );
  });
});
