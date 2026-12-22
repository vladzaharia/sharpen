import { describe, expect, it } from "vitest";
import { subWindows } from "../../../src/core/sub-window";
import { cutoffs, deviceName, findTeams, teamSweater } from "./words";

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

it("calls a large touch screen a tablet", () => {
  expect(deviceName(true, 820)).toBe("This tablet");
  expect(deviceName(true, 390)).toBe("This phone");
  expect(deviceName(false, 900)).toBe("This phone");
});
