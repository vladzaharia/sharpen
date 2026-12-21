import { describe, expect, it } from "vitest";
import { defaults, minutes } from "../../../src/mobile/planner";
import {
  calendarIce,
  changeIceChoice,
  fittingRoles,
  iceTrips,
  searchRinks,
} from "./ice-trips";

const start = Date.parse("2026-12-19T03:00:00Z");
const end = start + 60 * minutes;
const plan = {
  id: "ice-example",
  kind: "ice" as const,
  title: "Friday drop-in",
  start,
  end,
  place: "Harbor Ice",
  zone: "America/Los_Angeles",
  confirmed: false,
  cancelled: false,
};
const session = {
  kind: "drop-in" as const,
  as: null,
  defaultAs: "goalie" as const,
  goingAs: ["skater" as const, "goalie" as const],
};
const trip = defaults("player").trip;
const window = { start: start - 90 * minutes, end: end + 90 * minutes };
const snapshot = { at: window.start, plans: [] };
describe("Find ice for a position", () => {
  it("carries only the selected calendar rinks and ice type into a search", () => {
    const day = "2026-12-17";
    const filters = {
      mode: "mine" as const,
      teams: [],
      types: ["team" as const, "drop-in" as const],
      region: "south",
      rinks: [],
    };
    const ice = {
      items: [],
      types: ["drop-in" as const, "stick-puck" as const],
      regions: [],
      arenas: [
        {
          rinkId: "a",
          name: "First",
          region: "north",
          listings: [{ kind: "drop-in" as const }],
        },
        {
          rinkId: "b",
          name: "Second",
          region: "south",
          listings: [{ kind: "drop-in" as const }],
        },
        {
          rinkId: "c",
          name: "Third",
          region: "south",
          listings: [{ kind: "drop-in" as const }],
        },
        {
          rinkId: "d",
          name: "Practice only",
          region: "south",
          listings: [{ kind: "stick-puck" as const }],
        },
      ],
    };
    expect(searchRinks(ice, "goalie").map((a) => a.rinkId)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(searchRinks(ice, "stick-puck").map((a) => a.rinkId)).toEqual(["d"]);
    expect(
      changeIceChoice({ rinks: ["b", "d"], choice: "all" }, ice, "skater"),
    ).toEqual({ rinks: ["b"], choice: "skater" });
    expect(calendarIce(day, filters, ice)).toEqual({
      day,
      rinks: ["b", "c"],
      choice: "drop-in",
    });
    expect(
      calendarIce(day, { ...filters, types: ["team"], rinks: ["b"] }, ice),
    ).toEqual({ day, rinks: ["b"], choice: "all" });
  });
  it("narrows to open drop-in positions without resurrecting a conflicting slot", () => {
    const options = iceTrips(session, plan, trip, window, snapshot);
    const goalie = options.find((o) => o.role === "goalie");
    if (!goalie) throw new Error("Expected a goalie range");
    expect(
      fittingRoles(session, options, undefined, "goalie")?.session.goingAs,
    ).toEqual(["goalie"]);
    expect(
      fittingRoles(session, options, new Set([goalie.range.id]), "goalie"),
    ).toBeUndefined();
    expect(
      fittingRoles(session, options, undefined, "stick-puck"),
    ).toBeUndefined();
    expect(
      fittingRoles(
        { ...session, kind: "stick-puck" },
        options,
        undefined,
        "goalie",
      ),
    ).toBeUndefined();
    expect(fittingRoles(session, options, undefined, "drop-in")?.trips).toEqual(
      options,
    );
  });

  it("checks changing twice and respects both boundaries of the free period", () => {
    for (const limited of [
      { ...window, start: start - 50 * minutes },
      { ...window, end: end + 50 * minutes },
    ]) {
      const options = iceTrips(session, plan, trip, limited, snapshot);
      expect(options.map((o) => o.role)).toEqual(["skater"]);
      expect(fittingRoles(session, options)?.session).toMatchObject({
        defaultAs: "skater",
        goingAs: ["skater"],
      });
    }
    expect(
      iceTrips(
        session,
        plan,
        trip,
        { ...window, end: end + 49 * minutes },
        snapshot,
      ),
    ).toEqual([]);
  });
  it("sends only opaque intervals and excludes the role with a private clash", () => {
    const options = iceTrips(session, plan, trip, window, snapshot);
    const [skater, goalie] = options;
    if (!skater || !goalie) throw new Error("Expected both positions");
    expect(skater.range.id).not.toBe(goalie.range.id);
    expect(skater.range).toEqual({
      id: expect.stringMatching(/^[\da-f]{32}$/),
      start: start - 50 * minutes,
      end: end + 50 * minutes,
    });
    expect(goalie.range).toEqual({
      id: expect.any(String),
      start: start - 65 * minutes,
      end: end + 65 * minutes,
    });
    expect(
      fittingRoles(session, options, new Set([goalie.range.id]))?.session
        .goingAs,
    ).toEqual(["skater"]);
    expect(
      fittingRoles(session, options, new Set(options.map((o) => o.range.id))),
    ).toBeUndefined();
  });
  it("checks a known hockey trip, even when private calendars are off", () => {
    const game = {
      ...plan,
      id: "game-first",
      kind: "game" as const,
      start: start - 120 * minutes,
      end: start - 53 * minutes,
      confirmed: true,
      include: false,
      path: "/apps/player",
    };
    expect(
      iceTrips(session, plan, trip, window, { ...snapshot, plans: [game] }).map(
        (o) => o.role,
      ),
    ).toEqual(["skater"]);
  });
  it("uses the player's role for stick and puck without adding a role choice", () => {
    const stick = { ...session, kind: "stick-puck" as const, goingAs: [] };
    const options = iceTrips(stick, plan, trip, window, snapshot);
    expect(options.map((o) => o.role)).toEqual(["goalie"]);
    expect(fittingRoles(stick, options)?.session).toBe(stick);
    expect(
      iceTrips(session, plan, trip, window, {
        at: start - 49 * minutes,
        plans: [],
      }),
    ).toEqual([]);
  });
});
