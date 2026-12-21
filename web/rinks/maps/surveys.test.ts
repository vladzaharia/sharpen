import { describe, expect, it } from "vitest";
import { RINK_GUIDES, rinkGuide } from "../../../src/core/rink-guides";
import {
  chosenSite,
  mapDirections,
  target,
  travelMode,
  tripFor,
} from "../navigation";
import { pinLabel } from "./model";
import { roomDestination, roomMarker } from "./rooms";
import { surveys } from "./surveys";

describe("rink and arrival maps", () => {
  it.each(RINK_GUIDES)(
    "keeps every $id pin and arrival connected on both layouts",
    ({ id, sheets }) => {
      const survey = surveys[id];
      const layouts = [survey.floor, survey.upper];
      for (const site of Object.keys(survey.trips)) {
        const mode = travelMode(site);
        expect(tripFor(survey, `${mode}.${site}`)).toEqual({ mode, site });
      }
      for (const mode of ["drive", "walk", "transit", "bike"] as const) {
        const site = chosenSite(mode, survey);
        expect(tripFor(survey, `${mode}.${site}`)).toEqual({ mode, site });
      }
      for (const topic of [
        "bike.constructor",
        "transit.lot",
        "room.12",
        "drive.unknown",
      ])
        expect(tripFor(survey, topic)).toEqual(tripFor(survey));
      if (survey.campus) layouts.push(survey.campus);
      for (const trip of Object.values(survey.trips)) {
        expect(survey.doors, trip.name).toContain(trip.entrance);
        expect(survey.places[trip.entrance]).toBeDefined();
        if (trip.route) layouts.push(trip.route);
        else expect(survey.campus, trip.name).toBeDefined();
      }
      for (const side of ["wide", "narrow"] as const) {
        const floorIds = survey.floor[side].pins.map((p) => p.id);
        expect(floorIds).toContain(roomMarker(id, "roomArea"));
        for (const n of sheets.keys())
          expect(floorIds).toContain(id === "angel" ? "r2" : `r${n + 1}`);
        for (const layout of layouts) {
          const picture = layout[side];
          for (const pin of picture.pins) {
            const stop = pin.id.startsWith("@")
              ? survey.trips[pin.id.slice(1)]
              : survey.places[pin.id];
            expect(stop, pin.id).toBeDefined();
            expect(pinLabel(survey, pin).trim(), pin.id).not.toBe("");
            expect(
              pin.x >= 0 &&
                pin.x <= picture.width &&
                pin.y >= 0 &&
                pin.y <= picture.height,
              pin.id,
            ).toBe(true);
          }
        }
      }
      for (const label of [null, "LR1", "2", "12", "16", "Special"]) {
        const key = roomDestination(id, survey, label);
        expect(survey.places[key]?.way.steps.length, key).toBeGreaterThan(0);
      }
      expect(roomDestination(id, survey, null)).toBe("roomArea");
      expect(survey.places.roomArea?.way.steps.flat().join(" ")).toMatch(
        /screen/i,
      );
    },
  );

  it("matches only exact documented rooms, keeping unknown doors at staff or the known corridor", () => {
    const room = (id: keyof typeof surveys, label: string) =>
      roomDestination(id, surveys[id], label);
    expect(room("iceplex", "LR 01")).toBe("l1");
    expect(room("iceplex", "Locker Room #14")).toBe("l14");
    for (const label of [
      "17",
      "18",
      "1-2",
      "Rink 2",
      "U12",
      "Home 5",
      "9A",
      "0",
    ])
      expect(room("iceplex", label)).toBe("desk");
    expect(room("snoqualmie", "12")).toBe("l12");
    expect(room("snoqualmie", "13")).toBe("desk");
    expect(room("kirkland", "4")).toBe("l4");
    expect(room("kirkland", "5")).toBe("desk");
    expect(room("showare", "4")).toBe("corridor");
    expect(room("lynnwood", "Blue")).toBe("desk");
    expect(room("angel", "1")).toBe("arena");
    expect(roomMarker("angel", "roomArea")).toBe("arena");
    expect(surveys.angel.places.roomArea?.way.path).toEqual(
      surveys.angel.places.arena?.way.path,
    );
    expect(surveys.angel.places.roomArea?.way.path).not.toEqual(
      surveys.everett.places.roomArea?.way.path,
    );
  });

  it("keeps odd and even Iceplex rooms on opposite sides and the cafe across from the store", () => {
    const { places } = surveys.iceplex;
    for (let n = 1; n <= 14; n++) {
      const door = places[`l${n}`];
      expect(door?.hint).toBe(n % 2 ? "Rink 2 side" : "Rink 3 side");
      expect(door?.alternate?.steps[0]?.[0]).toMatch(/West boardwalk/);
      expect(door?.alternate?.transfer).toBeTruthy();
    }
    for (const way of [places.coffee?.way, places.coffee?.alternate])
      expect(way?.steps.flat().join(" ")).toContain(
        "across from the Team Store",
      );
    expect(places.shop?.hint).toBe("Across from Starbucks");
  });

  it("routes Everett players to the appropriate corner in both navigation apps", () => {
    for (const id of ["angel", "everett"] as const) {
      const guide = rinkGuide(id);
      expect(target(guide)).toContain(
        id === "angel" ? "Oakes Ave" : "Broadway",
      );
      for (const provider of ["apple", "google"] as const) {
        const url = new URL(mapDirections(guide, "transit", provider));
        expect(url.searchParams.get("destination")).toBe(target(guide));
        expect(
          url.searchParams.get(provider === "apple" ? "mode" : "travelmode"),
        ).toBe("transit");
      }
    }
  });
});
