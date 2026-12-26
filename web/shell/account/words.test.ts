import { describe, expect, it } from "vitest";
import { subWindows } from "../../../src/core/sub-window";
import {
  cutoffs,
  deviceName,
  findTeams,
  homeProfile,
  nextUp,
  subShown,
  teamSweater,
} from "./words";

const ZONE = "America/Los_Angeles";
/** Thursday, 5:45 PM. */
const NOW = Date.parse("2026-12-11T01:45:00Z") / 1000;

describe("cutoffs", () => {
  it("stand from the soonest to the latest, with the day of another date", () => {
    const list = cutoffs(subWindows(NOW, ZONE), NOW, ZONE);
    expect(list.map(({ time, unit }) => `${time} ${unit}`)).toEqual([
      "7:45 PM",
      "9:45 PM",
      "10:00 PM",
      "1:45 AM Fri",
    ]);
    expect(list.map(({ hours }) => hours)).toEqual([2, 4, 4.25, 8]);
  });

  it("never grow past the tallest slat", () => {
    const until = NOW + 20 * 3600;
    const [only] = cutoffs([{ until, label: "" }], NOW, ZONE);
    expect(only?.hours).toBe(8);
  });
});

describe("findTeams", () => {
  const teams = [{ name: "Ice Owls" }, { name: "North Shore" }];
  it("finds a part of a name in any case", () => {
    expect(findTeams(teams, " owl ")).toEqual([{ name: "Ice Owls" }]);
  });
  it("shows all of them before anything is typed, and none for another word", () => {
    expect(findTeams(teams, " ")).toBe(teams);
    expect(findTeams(teams, "wolves")).toEqual([]);
  });
});

describe("teamSweater", () => {
  const home = { primary: "#10243f", secondary: "#7fd6f7" };
  const away = { primary: "#ffffff", secondary: "#10243f" };
  it("is the home sweater, and the away one in a light theme", () => {
    const team = { color: "#123456", jerseyColors: { home, away } };
    expect(teamSweater(team)).toBe(home);
    expect(teamSweater(team, true)).toBe(away);
  });
  it("takes the team's color, or none", () => {
    expect(teamSweater({ color: "#123456" })).toEqual({ primary: "#123456" });
    expect(teamSweater(undefined)).toEqual({});
  });
});

it("says a game’s day as briefly as it can", () => {
  const zone = "America/Los_Angeles";
  const at = (iso: string) => Date.parse(iso) / 1000;
  const now = at("2026-12-22T10:00:00-08:00");
  const day = (iso: string) => nextUp(at(iso), now, zone);
  expect(day("2026-12-22T21:30:00-08:00")).toEqual({
    day: "Tonight",
    time: "9:30\u00a0PM",
  });
  expect(day("2026-12-22T14:15:00-08:00").day).toBe("Today");
  expect(day("2026-12-27T19:15:00-08:00").day).toBe("Sun");
  expect(day("2026-12-30T19:15:00-08:00").day).toBe("Dec 30");
  expect(day("2027-02-03T19:15:00-08:00").day).toBe("Feb 3");
  // Only a day 300 days or more away says its year.
  expect(day("2027-10-20T19:15:00-07:00").day).toBe("Oct 20, 2027");
});

it("calls a large touch screen a tablet", () => {
  expect(deviceName(true, 820)).toBe("This tablet");
  expect(deviceName(true, 390)).toBe("This phone");
  expect(deviceName(false, 900)).toBe("This phone");
});

it("shows the sent sub window until the answer, and the saved one after a refusal", () => {
  const saved = { on: true, until: 100 };
  expect(subShown(saved, { until: 200 })).toEqual({ on: true, until: 200 });
  expect(subShown(saved, { until: null })).toEqual({ on: false, until: 100 });
  expect(subShown(saved, undefined)).toBe(saved);
});

it("offers Register only where the club has Stride", () => {
  const stride = [{ app: { id: "player" } }];
  const rally = [{ app: { id: "gameday" } }];
  expect(homeProfile({ rows: stride })).toBe("register");
  expect(homeProfile({ rows: rally })).toBe("profile");
  expect(homeProfile({ rows: stride, identity: {} })).toBe("profile");
  const loose = { unregistered: true } as const;
  expect(homeProfile({ rows: stride, identity: loose })).toBe("register");
  expect(homeProfile({ rows: rally, identity: loose })).toBe("profile");
});
