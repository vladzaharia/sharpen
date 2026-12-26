import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";
import { publicHoliday } from "../../src/core/holidays";
import { RINK_GUIDES } from "../../src/core/rink-guides";
import { surveys } from "./maps/surveys";
import { placeAsked, placeIn, placePath } from "./navigation";
import { placeSign } from "./plan/signs";
import { found } from "./search";
import { holidayHours, noticeOf, shelves } from "./shelf";
import { railPlaces, roomNumber } from "./words";

const asked = (search: string) => placeAsked(new URLSearchParams(search));

describe("the address of a place", () => {
  it("names a room by its number and any other place by its key", () => {
    expect(placePath("iceplex", undefined, "l5")).toBe("/rinks/iceplex?room=5");
    expect(placePath("iceplex", 2, "desk")).toBe(
      "/rinks/iceplex?sheet=2&place=desk",
    );
  });
  it("comes back as the same place, at every rink", () => {
    for (const { id } of RINK_GUIDES)
      for (const key of Object.keys(surveys[id].places)) {
        const { search } = new URL(placePath(id, 1, key), "https://a.test");
        expect(placeIn(surveys[id], asked(search)), `${id} ${key}`).toBe(key);
      }
  });
  it.each([
    "room=99",
    "room=05x",
    "room=<b>",
    "room=-1",
    "place=constructor",
    "place=nowhere",
    "",
  ])("leaves the plan as it is on %s", (search) =>
    expect(placeIn(surveys.iceplex, asked(search))).toBeUndefined(),
  );
  it("takes only a room this rink has", () => {
    expect(placeIn(surveys.iceplex, asked("room=5"))).toBe("l5");
    expect(placeIn(surveys.everett, asked("room=5"))).toBeUndefined();
  });
});

describe("parking", () => {
  it.each(RINK_GUIDES)(
    "starts with a lot at $id, and no lot twice",
    (guide) => {
      const { places, trips, parking } = found(
        guide,
        surveys[guide.id],
        "parking",
      );
      expect(parking).toBe(true);
      const names = [...trips, ...places].map(([, { name }]) => name);
      expect(new Set(names).size, names.join()).toBe(names.length);
      const kinds = [
        ...trips.map(([key]) => /^(?:\d+|lot\w*)$/i.test(key)),
        ...places.map(([key]) => placeSign(key) === "parking"),
      ];
      expect(kinds[0], names.join()).toBe(true);
      expect(kinds.lastIndexOf(true), names.join()).toBe(
        kinds.filter(Boolean).length - 1,
      );
    },
  );
});

describe("locker rooms", () => {
  it.each(RINK_GUIDES)("are shown or asked for at $id", (guide) => {
    const survey = surveys[guide.id];
    const known = Object.keys(survey.places).some(roomNumber);
    for (const text of ["", "locker room", "rooms"]) {
      const { rooms, unknown, staff } = found(guide, survey, text);
      expect(rooms.length > 0).toBe(known);
      expect(unknown).toBe(!known);
      expect(survey.places[staff]).toBeDefined();
    }
  });
  it("have one sign, between the desk and the others", () => {
    for (const { id } of RINK_GUIDES)
      for (const { label } of railPlaces(id, surveys[id].places).flat())
        expect(label).not.toMatch(/^(?:locker )?rooms?$/i);
  });
});

describe("a public holiday", () => {
  it("is every day on which a rink may close early", () => {
    const year = (n: number) => {
      const first = Temporal.PlainDate.from({ year: n, month: 1, day: 1 });
      return Array.from({ length: first.daysInYear }, (_, days) =>
        first.add({ days }),
      )
        .filter(publicHoliday)
        .map((date) => date.toString().slice(5));
    };
    expect(year(2026)).toEqual([
      "01-01",
      "04-05",
      "05-25",
      "07-04",
      "09-07",
      "11-26",
      "12-24",
      "12-25",
      "12-31",
    ]);
    expect(year(2027).slice(1, 3)).toEqual(["03-28", "05-31"]);
    // Three of the hard years for Easter.
    expect(year(2038)[1]).toBe("04-25");
    expect(year(2049)[1]).toBe("04-18");
    expect(year(2076)[1]).toBe("04-19");
  });
  it("is asked of the clock in Seattle", () => {
    expect(holidayHours(new Date("2026-12-26T07:59:00Z"))).toBe(true);
    expect(holidayHours(new Date("2026-12-26T08:00:00Z"))).toBe(false);
  });
  it("leaves out the closing time of a usual day, and links the rink", () => {
    const christmas = new Date("2026-12-25T20:00:00Z");
    for (const { id } of RINK_GUIDES) {
      for (const { rows } of shelves(id, christmas))
        for (const { end } of rows) expect(end ?? "").not.toMatch(/^to /);
      expect(noticeOf(id).href, id).toMatch(/^https:/);
    }
  });
});
