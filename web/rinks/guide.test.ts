import { describe, expect, it } from "vitest";
import {
  RINK_GUIDES,
  type RinkGuideId,
  rinkGuide,
} from "../../src/core/rink-guides";
import { surveys } from "./maps/surveys";
import { found } from "./search";
import { firstStop, sceneOf } from "./way";
import {
  addressLines,
  doorName,
  factSign,
  foundRinks,
  halves,
  placePoster,
  tripLine,
  upToComma,
} from "./words";

const guideOf = (id: RinkGuideId) => {
  const guide = rinkGuide(id);
  if (!guide) throw new Error(`No guide for ${id}`);
  return guide;
};

describe("words of a guide", () => {
  it("calls both kinds of lettered door by their letter", () => {
    expect(doorName("East entrance C")).toBe("door C");
    expect(doorName("Door D")).toBe("door D");
    expect(doorName("East lobby")).toBe("East lobby");
  });
  it("breaks a long name where both lines are shortest", () => {
    expect(halves("Medical Pavilion")).toEqual(["Medical", "Pavilion"]);
    expect(halves("Elevator")).toEqual(["Elevator"]);
  });
  it("writes a room by its number and the desk by what the rink calls it", () => {
    expect(placePoster("snoqualmie", "l5", "Room 5")).toEqual(["Room 5"]);
    expect(placePoster("iceplex", "desk", "Guest Services")).toEqual([
      "Guest",
      "Services",
    ]);
  });
  it("keeps the first part of a hint", () => {
    expect(upToComma("Rink A side, past the desk")).toBe("Rink A side");
    expect(upToComma("Rink 2 · Smartsheet")).toBe("Rink 2");
  });
  it("starts a trip with what ends the ride", () => {
    expect(tripLine("drop", "drive", "East entrance C")).toBe(
      "Drop off, then door C",
    );
    expect(tripLine("lot", "drive", "East lobby")).toBe(
      "Park, then East lobby",
    );
  });
  it("gives a fact the sign of its subject", () => {
    expect(factSign("South lot")).toBe("parking");
    expect(factSign("Late nights")).toBe("moon");
    expect(factSign("SE Douglas St")).toBe("route");
  });
  it("splits every address into a street and a town", () => {
    for (const guide of RINK_GUIDES) {
      const [street, town] = addressLines(guide);
      expect(street, guide.id).not.toBe("");
      expect(town, guide.id).toMatch(/WA/);
    }
  });
  it("finds a rink by its town", () => {
    expect(foundRinks(RINK_GUIDES, "lynnwood").map(({ id }) => id)).toContain(
      "lynnwood",
    );
    expect(foundRinks(RINK_GUIDES, "")).toHaveLength(RINK_GUIDES.length);
    expect(foundRinks(RINK_GUIDES, "zzz")).toEqual([]);
  });
});

describe("the search inside a rink", () => {
  const guide = guideOf("snoqualmie");
  const survey = surveys.snoqualmie;
  it.each(["5", "room 5", "LR5", "locker room 5"])(
    "opens room 5 on %s",
    (text) =>
      expect(found(guide, survey, text).rooms.map(([key]) => key)).toEqual([
        "l5",
      ]),
  );
  it("sends a number the rink has no room for to the staff", () => {
    const { lost, rooms, places } = found(guide, survey, "40");
    expect(lost).toBe(true);
    expect(rooms).toEqual([]);
    expect(places.map(([key]) => key)).toEqual(["desk"]);
  });
  it("keeps the ways there out until something is written", () => {
    expect(found(guide, survey, "").trips).toEqual([]);
    expect(found(guide, survey, "parking").trips.length).toBeGreaterThan(0);
  });
  it("reaches every way there of every rink by its name", () => {
    for (const each of RINK_GUIDES)
      for (const [key, trip] of Object.entries(surveys[each.id].trips))
        expect(
          found(each, surveys[each.id], trip.name).trips.map(([id]) => id),
          `${each.id} ${key}`,
        ).toContain(key);
  });
});

describe("the picture of a guide", () => {
  const base = {
    id: "iceplex" as const,
    survey: surveys.iceplex,
    dest: "l3",
    chosen: true,
    from: surveys.iceplex.doors[0],
    site: Object.keys(surveys.iceplex.trips)[0] ?? "",
    arrival: false,
  };
  it("points at the room on its own level and at the elevator on the other", () => {
    expect(sceneOf({ ...base, layer: "floor" })).toMatchObject({
      kind: "floor",
      level: 1,
      pick: "l3",
    });
    expect(sceneOf({ ...base, layer: "upper" }).pick).not.toBe("l3");
  });
  it("opens at the room of the game before the sheet it is on", () => {
    const guide = guideOf("iceplex");
    expect(firstStop(guide, surveys.iceplex, 2, { label: "3" })).toBe("l3");
    expect(firstStop(guide, surveys.iceplex, 2)).toBe("r2");
    expect(firstStop(guide, surveys.iceplex)).toBe("roomArea");
  });
  it("draws the streets with the picked way there", () => {
    for (const { id } of RINK_GUIDES)
      for (const site of Object.keys(surveys[id].trips))
        expect(
          sceneOf({
            ...base,
            id,
            survey: surveys[id],
            layer: "floor",
            site,
            arrival: true,
          }).pick,
        ).toBe(`@${site}`);
  });
});

it("finds the Iceplex by the initials game listings use", () => {
  expect(foundRinks(RINK_GUIDES, "KCI").map(({ id }) => id)).toEqual([
    "iceplex",
  ]);
});
