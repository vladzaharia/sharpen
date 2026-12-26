import { describe, expect, it } from "vitest";
import { RINK_GUIDES, rinkGuide } from "../../src/core/rink-guides";
import { facilities } from "./details/facilities";
import { surveys } from "./maps/surveys";
import { printedAddress, publicSheet, sharePath, target } from "./navigation";
import { shelves } from "./shelf";
import { tripChoices } from "./way";
import { gamePoster, placePoster } from "./words";

const guideOf = (id: Parameters<typeof rinkGuide>[0]) => {
  const guide = rinkGuide(id);
  if (!guide) throw new Error(`No guide for ${id}`);
  return guide;
};

describe("a posted room without a numbered door", () => {
  it.each([
    ["renton", "desk", "5", "Room 5"],
    ["showare", "corridor", "2", "Room 2"],
    ["everett", "desk", "Visitor A", "Visitor A"],
    ["iceplex", "desk", "LR17", "Room 17"],
  ] as const)("says the room at %s first", (id, first, label, said) => {
    expect(gamePoster(id, first, "Guest Services", label).join(" ")).toBe(said);
  });
  it("keeps the place where no room is posted or its door is drawn", () => {
    expect(gamePoster("renton", "roomArea", "Room assignments", null)).toEqual([
      "Screens",
    ]);
    expect(gamePoster("snoqualmie", "l5", "Locker room 5", "5")).toEqual([
      "Room 5",
    ]);
  });
});

describe("the desk", () => {
  it("has the name the survey gives it at every rink", () => {
    for (const { id } of RINK_GUIDES) {
      const name = surveys[id].places.desk?.name;
      if (name) expect(placePoster(id, "desk", name).join(" "), id).toBe(name);
    }
  });
});

describe("where a person comes from", () => {
  it("offers every car park and stop of a kind the plan has no button for", () => {
    expect(
      tripChoices(surveys.everett, "drive").map(({ name }) => name),
    ).toEqual(["Hewitt lot", "County garage", "Event pickup"]);
    expect(
      tripChoices(surveys.lynnwood, "transit").map(({ id }) => id),
    ).toEqual(["bus", "altbus"]);
  });
  it("offers nothing for one way, or where the plan has the buttons", () => {
    expect(tripChoices(surveys.renton, "drive")).toEqual([]);
    expect(tripChoices(surveys.iceplex, "drive")).toEqual([]);
  });
});

describe("the printed address", () => {
  it("is the one Copy takes", () => {
    for (const guide of RINK_GUIDES)
      expect(printedAddress(guide).join(", ")).toBe(target(guide));
  });
});

describe("a shared guide", () => {
  it("keeps the sheet that is open", () => {
    expect(sharePath("iceplex", 2, "drive", "3")).toBe(
      "/rinks/iceplex?sheet=2&section=arrival&topic=drive.3",
    );
    expect(sharePath("renton", undefined, "walk", "foot")).toBe(
      "/rinks/renton?section=arrival&topic=walk.foot",
    );
  });
  it("reads only a sheet the rink has", () => {
    const guide = guideOf("iceplex");
    expect(publicSheet(guide, "3")).toBe(3);
    for (const value of [null, "", "0", "4", "1.5", "-1", "x", "02"])
      expect(publicSheet(guide, value), String(value)).toBeUndefined();
  });
});

describe("a closing time", () => {
  it("comes from the hours of the facility", () => {
    const hours = facilities.iceplex.hours.find(
      ([title]) => title === "Starbucks",
    );
    if (!hours) throw new Error("No hours");
    const fact = hours as unknown as string[];
    const was = hours[1];
    const end = () =>
      shelves("iceplex", new Date("2026-12-22T20:00:00Z"))
        .flatMap(({ rows }) => rows)
        .find(({ title }) => title === "Starbucks")?.end;
    try {
      fact[1] = "Daily 6:30\u00a0AM–9:15\u00a0PM.";
      expect(end()).toBe("to 9:15\u00a0PM");
      fact[1] = "Hours vary.";
      expect(end()).toBeUndefined();
    } finally {
      fact[1] = was;
    }
  });
});
