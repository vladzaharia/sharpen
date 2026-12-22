import { Temporal } from "@js-temporal/polyfill";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { calendarRange } from "./dates";
import type { CalendarItem } from "./model";
import { CalendarEntry, CalendarRow, CalendarTime } from "./row";
import {
  type Choices,
  calendarFilters,
  calendarListing,
  calendarRows,
  categoriesFor,
  listedRegions,
  visibleRinks,
} from "./selection";

const zone = "America/Los_Angeles";
const now = Temporal.Instant.from("2026-12-23T08:04Z").epochMilliseconds / 1000;
const range = calendarRange({}, "2026-12-23");
const item = (
  kind: CalendarItem["kind"],
  key: string,
  extra: Partial<CalendarItem> = {},
): CalendarItem => ({
  key,
  kind,
  startsAt: now + 1200,
  look: { name: "", sign: <i />, paint: "steel" },
  body: null,
  ...extra,
});
const overnight = item("game", "game-b", {
  teamId: "b",
  startsAt: now - 1800,
  endsAt: now + 3100,
});
const options: Choices = {
  teams: [
    { id: "a", name: "Owls" },
    { id: "b", name: "Harbor" },
  ],
  items: [
    item("practice", "practice", { teamId: "a" }),
    overnight,
    item("event", "first", { teamId: "a" }),
    item("event", "second", { teamId: "b" }),
    item("sharpening", "slot"),
    overnight,
  ],
  sharpening: true,
  ice: {
    types: ["stick-puck", "drop-in"],
    regions: [{ id: "nw", name: "North shore" }],
    arenas: [
      {
        rinkId: "x",
        name: "Rink one",
        listings: [{ kind: "stick-puck" }, { kind: "drop-in" }],
      },
      {
        rinkId: "y",
        name: "Aréna two",
        region: "nw",
        listings: [{ kind: "drop-in" }],
      },
    ],
    items: [
      item("stick-puck", "sp", { rinkId: "x" }),
      item("drop-in", "drop", { rinkId: "y", mine: true }),
      item("drop-in", "open", { rinkId: "x" }),
    ],
  },
};

function keys(search: Record<string, string>, choices = options, at = now) {
  return calendarListing(choices, range, search, zone, at).visible.map(
    ({ item }) => item.key,
  );
}

it("shows one overnight link until the end, with its original date", () => {
  expect(keys({})).toEqual([
    "game-b",
    "practice",
    "first",
    "second",
    "slot",
    "drop",
  ]);
  const { visible } = calendarRows(
    options,
    range,
    calendarFilters({}, options),
    zone,
    now,
  );
  expect(visible[0]?.day).toBe("2026-12-22");
  expect(keys({}, options, overnight.endsAt)).not.toContain("game-b");
  expect(keys({ types: "team", include: "event", teams: "b" })).toEqual([
    "second",
  ]);
  expect(keys({ types: "team", teams: "a" })).toEqual(["practice", "first"]);
  expect(
    keys({ types: "team,drop-in", include: "practice", region: "nw" }),
  ).toEqual(["practice", "drop"]);
  expect(keys({ types: "drop-in", mode: "mine" })).toEqual(["drop"]);
  expect(keys({ types: "drop-in", mode: "all" })).toEqual(["drop", "open"]);
  expect(keys({ rinks: "x", types: "stick-puck,drop-in" })).toEqual([
    "sp",
    "open",
  ]);
  expect(keys({ teams: "a" }, { ...options, teamId: "b" })).toEqual([
    "game-b",
    "second",
    "slot",
    "drop",
  ]);
});

it("opens discovery for a teamless skater without picks and never hides their invite", () => {
  const solo: Choices = {
    teams: [],
    items: [],
    ice: {
      ...options.ice,
      items: options.ice.items.filter((item) => !item.mine),
    },
  };
  expect(categoriesFor(solo)).toEqual(["stick-puck", "drop-in"]);
  expect(keys({}, solo)).toEqual(["sp", "open"]);
  expect(keys({ mode: "mine" }, solo)).toEqual([]);
  expect(keys({}, { ...solo, items: [overnight] })).toEqual(["game-b"]);
  expect(keys({ mode: "all" }, { ...solo, items: [overnight] })).toEqual([
    "game-b",
    "sp",
    "open",
  ]);
});

it("defaults to all events only when the selected dates have no plans", () => {
  const tomorrow = item("game", "game", { teamId: "a", startsAt: now + 86400 });
  const choices: Choices = {
    ...options,
    items: [tomorrow],
    ice: {
      ...options.ice,
      items: [
        item("drop-in", "pick", { mine: true, startsAt: now + 7 * 86400 }),
        item("stick-puck", "open"),
      ],
    },
  };
  expect(keys({}, choices)).toEqual(["game"]);
  expect(keys({}, { ...choices, teamId: "b" })).toEqual(["open"]);
  expect(keys({ mode: "mine" }, { ...choices, teamId: "b" })).toEqual([]);
  const month = calendarRange({ view: "month" }, range.today);
  const listing = calendarListing(choices, month, {}, zone, now);
  expect(listing.filters.mode).toBe("all");
  expect(listing.visible.map(({ item }) => item.key)).toEqual(["open"]);
  expect(listing.byDay.get("2026-12-24")).toEqual([tomorrow]);
  expect(
    calendarListing(choices, month, {}, zone, now, true).filters.mode,
  ).toBe("mine");
  expect(
    calendarListing(choices, month, {}, zone, now, false, true).filters.mode,
  ).toBe("mine");
  for (const status of [{ busy: true }, { unavailable: () => true }]) {
    const partial = { ...choices, ice: { ...choices.ice, ...status } };
    expect(calendarListing(partial, month, {}, zone, now).filters.mode).toBe(
      "mine",
    );
  }
});

it("filters by the kinds a rink offers, including days with no sessions", () => {
  const choices = { ...options, ice: { ...options.ice, items: [] } };
  expect(visibleRinks(choices.ice, undefined, "", ["stick-puck"])).toEqual([
    choices.ice.arenas[0],
  ]);
  expect(
    calendarFilters({ types: "stick-puck", rinks: "x,y" }, choices).rinks,
  ).toEqual(["x"]);
  expect(
    calendarFilters({ types: "drop-in", rinks: "x,y" }, choices).rinks,
  ).toEqual(["x", "y"]);
});

it("drops a region when its only rink does not offer the selected kind", () => {
  const choices = { ...options, ice: { ...options.ice, items: [] } };
  const search = { types: "stick-puck", region: "nw", rinks: "y" };
  expect(listedRegions(choices.ice, ["stick-puck"])).toEqual([]);
  expect(calendarFilters(search, choices)).toMatchObject({
    types: ["stick-puck"],
    region: undefined,
    rinks: [],
  });
});

it("keeps a one-rink region for any supported type even on an empty day", () => {
  const choices = { ...options, ice: { ...options.ice, items: [] } };
  for (const types of ["drop-in", "stick-puck,drop-in", ""]) {
    const search = { types, region: "nw", rinks: "x,y" };
    expect(calendarFilters(search, choices)).toMatchObject({
      region: "nw",
      rinks: ["y"],
    });
  }
});

it("retires stale categories and searches authorized rink names and regions locally", () => {
  const current = {
    ...options,
    ice: { types: [], arenas: [], regions: [], items: [] },
  };
  expect(keys({ types: "drop-in", rinks: "x", teams: "old" }, current)).toEqual(
    ["game-b", "practice", "first", "second", "slot"],
  );
  expect(visibleRinks(options.ice, undefined, "NORTH arena")).toEqual([
    options.ice.arenas[1],
  ]);
  expect(visibleRinks(options.ice, "nw", "Rink")).toEqual([]);
});

it("keeps the date, title, mark and controls separate, including the travel clock", () => {
  const clock = {
    startsAt: overnight.startsAt,
    endsAt: overnight.endsAt,
    timeZone: zone,
    deviceZone: "America/New_York",
  };
  const row = renderToStaticMarkup(
    <CalendarEntry
      value={{ key: overnight.key, day: "2026-12-22", today: range.today }}
    >
      <CalendarRow
        {...clock}
        title="Harbor"
        marker={{ logoUrl: "/logo.png", name: "Harbor" }}
        team="Owls"
        action={<button type="button">Reply</button>}
        link={(content) => <a href="#game">{content}</a>}
      />
    </CalendarEntry>,
  );
  expect(row).toContain('dateTime="2026-12-22"');
  expect(row).toContain("<strong>Harbor<img");
  expect(row).toContain(" · Owls");
  expect(row.indexOf("Reply")).toBeGreaterThan(row.indexOf("</a>"));
  const travel = renderToStaticMarkup(<CalendarTime {...clock} visitorOnly />);
  expect(travel).toContain("EST");
  expect(travel).not.toContain("PT");
});
