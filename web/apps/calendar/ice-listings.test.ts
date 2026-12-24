import { expect, it } from "vitest";
import type { IceSession, PlayerIce } from "../../../src/player/views";
import {
  iceClock,
  iceCount,
  iceCoverage,
  iceLabels,
  iceName,
  icePlace,
  iceRole,
} from "./ice-listings";
import type { CalendarIceFilter } from "./model";

const zone = "America/Los_Angeles";
const monday = "2026-12-14";
const from = "2026-12-15";
const through = "2026-12-16";
const localWeek = { monday, through, stale: false };
const rink = {
  id: "south",
  name: "South",
};
const data: PlayerIce = {
  status: "available",
  now: Date.parse("2026-12-14T15:00:00Z") / 1000,
  timeZone: zone,
  iceTimeZone: zone,
  areaName: "Seattle",
  from: monday,
  to: "2026-12-31",
  types: ["stick-puck", "drop-in"],
  sessions: [],
  regions: [rink],
  arenas: [
    {
      name: "Arena",
      rinkId: "a",
      region: rink.id,
      listings: [
        {
          kind: "stick-puck",
          url: "https://arena.example/stick",
          weeks: [localWeek],
        },
        {
          kind: "drop-in",
          url: "https://arena.example/drop",
          weeks: [{ ...localWeek, through: null, stale: true }],
        },
      ],
    },
    {
      name: "Other",
      rinkId: "b",
      listings: [
        {
          kind: "drop-in",
          url: "https://other.example/drop",
          weeks: [
            { ...localWeek, through: "2026-12-20" },
            { monday: "2026-12-21", through: null, stale: false },
          ],
        },
      ],
    },
  ],
};
const window: CalendarIceFilter = {
  from,
  to: through,
  mode: "all",
  types: data.types,
  rinks: [],
};

it("limits coverage to the visible categories, rinks and region", () => {
  expect(iceCoverage(data, { ...window, types: ["stick-puck"] })).toBeNull();
  expect(iceCoverage(data, { ...window, rinks: ["b"] })).toBeNull();
  expect(iceCoverage(data, { ...window, types: [] })).toBeNull();
  expect(iceCoverage(data, window)).toMatchObject({
    any: true,
    label: "Some rink times out of date",
  });
  expect(
    iceCoverage(data, { ...window, region: "south", types: ["drop-in"] }),
  ).toMatchObject({
    any: false,
    label: "Rink times out of date",
  });
});

it("keeps unpublished dates separate from a failed source and from no matches", () => {
  const filter: CalendarIceFilter = { ...window, types: ["stick-puck"] };
  expect(iceCoverage(data, { ...filter, to: "2026-12-17" })).toBeNull();
  expect(
    iceCoverage(data, { ...filter, from: "2026-12-17", to: "2026-12-18" }),
  ).toMatchObject({ label: "Rink times not published yet", any: false });
  expect(
    iceCoverage(data, { ...filter, from: "2026-12-25", to: "2026-12-26" }),
  ).toMatchObject({ label: "Rink times not published yet", any: false });
  expect(
    iceCoverage(data, {
      ...filter,
      from: "2026-12-25",
      to: "2026-12-26",
      mode: "mine",
    }),
  ).toBeNull();
  expect(
    iceCoverage(data, {
      ...window,
      from: "2026-12-21",
      to: "2026-12-22",
      rinks: ["b"],
    }),
  ).toMatchObject({ label: "Rink times unavailable", any: false });
});

it("uses the city day at each edge of the club's date", () => {
  const east = { ...data, timeZone: "America/New_York" };
  const week: CalendarIceFilter = {
    ...window,
    types: ["stick-puck"],
    from: "2026-12-17",
    to: "2026-12-17",
  };
  expect(iceCoverage(east, week)).toBeNull();
  expect(iceCoverage(data, week)).toMatchObject({
    label: "Rink times not published yet",
    any: false,
  });
});

const start = Date.parse("2026-12-15T07:45:00Z") / 1000;
const session: IceSession = {
  kind: "drop-in",
  key: "a",
  kindName: "Drop in",
  title: "Drop in · Arena",
  rinkId: "a",
  rinkName: "Arena",
  monday,
  startsAt: start,
  endsAt: start + 3600,
  source: {
    url: "https://arena.example/drop",
    timeZone: zone,
    areaName: "Seattle",
  },
  name: null,
  group: null,
  surface: null,
  spots: null,
  goingCount: 2,
  goingSkaters: 1,
  goingGoalies: 1,
  mine: true,
  as: "goalie",
  state: "open",
  canGo: true,
  goingAs: ["skater", "goalie"],
  defaultAs: "goalie",
};
it("keeps the club, overnight rink and travelling member clocks distinct", () => {
  const east = "America/New_York";
  const clocks = iceClock(session, east, "Asia/Tokyo");
  expect(clocks.date).toContain("Dec 15");
  expect(clocks.local).toContain("2:45");
  expect(clocks.rink).toMatch(/Mon 11:45\sPM – Tue 12:45\sAM/);
  expect(clocks.visitor).toContain("Tue 4:45");
  expect(iceClock(session, east, zone).visitor).toBeNull();
  expect(iceClock(session, zone, zone).rink).toBeNull();
});

it("names each kind and keeps personal role and club intentions separate from capacity", () => {
  expect(iceCount(session)).toBe("1 skater · 1 goalie");
  expect(iceCount({ ...session, goingGoalies: 0 })).toBe(
    "1 skater · 0 goalies",
  );
  expect(iceCount({ ...session, kind: "stick-puck", goingCount: 1 })).toBe(
    "1 player",
  );
  expect(iceName("drop-in")).toBe("Drop-in");
  expect(iceName("stick-puck")).toBe("Stick and Puck");
  expect(iceRole(null)).toBe("Going");
  expect(iceRole("goalie")).toBe("Goalie");
});

it("retains the class name and supplied restrictions without guessing the age or repeating a sheet", () => {
  expect(
    iceLabels({
      ...session,
      name: "Skills & gameplay",
      group: "Skills classes",
    }),
  ).toEqual({
    title: "Skills & gameplay",
    kind: "",
    restriction: "Skills classes",
    sheet: "",
  });
  expect(
    iceLabels({ ...session, name: "40+ hockey", group: "45 and over" }),
  ).toMatchObject({ title: "40+ hockey", kind: "Drop-in", restriction: "" });
  expect(
    iceLabels({ ...session, name: "Drop in", group: "Invite only" }),
  ).toMatchObject({ title: "Drop-in", restriction: "Invite only" });
  expect(
    iceLabels({ ...session, name: "Rink 2", surface: "Rink 2" }).title,
  ).toBe("Drop-in");
  expect(iceLabels({ ...session, name: "Rink 2" })).toMatchObject({
    title: "Drop-in",
    sheet: "Rink 2",
  });
  expect(
    icePlace({
      ...session,
      name: "Rink 1",
      surface: null,
      rinkId: "kraken",
      rinkName: "Kraken Community Iceplex",
    }),
  ).toBe("Iceplex, Rink 1");
  expect(
    icePlace({
      ...session,
      name: null,
      surface: null,
      rinkId: "everett",
      rinkName: "Everett Community Ice Rink Main Rink",
    }),
  ).toBe("Everett, Main");
  expect(
    iceLabels({ ...session, name: "Pad B", group: "45 and over" }),
  ).toMatchObject({ sheet: "Pad B", restriction: "45 and over" });
  expect(
    iceLabels({
      ...session,
      name: "Novice",
      group: "Skaters in Division 6 or lower",
    }),
  ).toEqual({
    title: "Novice drop-in",
    kind: "",
    restriction: "Skaters in Division 6 or lower",
    sheet: "",
  });
  expect(iceLabels({ ...session, name: "Adult drop-in" }).title).toBe(
    "Adult drop-in",
  );
});
