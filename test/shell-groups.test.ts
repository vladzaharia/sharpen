import { describe, expect, it } from "vitest";
import type { GroupId } from "../src/shell/app";
import type { Entry } from "../src/shell/directory";
import {
  allGroups,
  besideIn,
  foundGroups,
  openGroups,
  pressGroup,
} from "../web/shell/groups";

const place = (
  name: string,
  group: GroupId,
  rest: Partial<Entry> = {},
): Entry => ({ id: name, group, name, sign: "icon:map", to: "/", ...rest });
const places = [
  place("Messages", "settings"),
  place("Calendar", "games"),
  place("Drills", "training"),
  place("Results", "games"),
  place("Duties", "team", { words: "results" }),
];
const shape = (groups: { name: string; entries: Entry[] }[]) =>
  groups.map(({ name, entries }) => [name, entries.map((entry) => entry.name)]);

describe("the groups of Everything", () => {
  it("follow the app and leave out what is empty", () => {
    expect(shape(allGroups("player", "basic", places))).toEqual([
      ["Games", ["Calendar", "Results"]],
      ["Team", ["Duties"]],
      ["Training", ["Drills"]],
      ["Settings", ["Messages"]],
    ]);
  });
  it("name an overview that stands alone after its group", () => {
    const hub = place("Overview", "training");
    expect(shape(allGroups("gameday", "basic", [hub]))).toEqual([
      ["Training", ["Training"]],
    ]);
    expect(
      shape(allGroups("gameday", "basic", [hub, place("Drills", "training")])),
    ).toEqual([["Training", ["Overview", "Drills"]]]);
  });
  it("do not name training before the team is loaded", () => {
    expect(
      shape(allGroups("player", undefined, places)).map(([name]) => name),
    ).toEqual(["Games", "Team", "Settings"]);
    expect(foundGroups("player", undefined, places, [], "drills")).toEqual([]);
  });
  it("put the group of the best answer first", () => {
    expect(shape(foundGroups("player", "basic", places, [], "dut"))).toEqual([
      ["Team", ["Duties"]],
    ]);
    const more = [...places, place("Messages from Kim", "team")];
    expect(shape(foundGroups("player", "basic", more, [], "messages"))).toEqual(
      [
        ["Settings", ["Messages"]],
        ["Team", ["Messages from Kim"]],
      ],
    );
  });
  it("name the group of an answer that the app does not list", () => {
    expect(
      shape(
        foundGroups("sharpening", "basic", [], [place("Kim", "team")], "kim"),
      ),
    ).toEqual([["Team", ["Kim"]]]);
  });
});

describe("the open groups", () => {
  const ids: GroupId[] = ["games", "team", "ice", "settings"];
  it("begin with the place you are in, or the first", () => {
    expect(openGroups("player", ids, undefined, null)).toEqual(["games"]);
    expect(openGroups("player", ids, "ice", null)).toEqual(["ice"]);
    expect(openGroups("dashboard", ids, undefined, null)).toEqual(["games"]);
    expect(openGroups("dashboard", ids, "ice", null)).toEqual(["ice"]);
  });
  it("stay as they were left until another group is entered", () => {
    const left = { at: "games" as const, open: ["team" as const] };
    expect(openGroups("player", ids, "games", left)).toEqual(["team"]);
    expect(openGroups("player", ids, undefined, left)).toEqual(["team"]);
    expect(openGroups("player", ids, "ice", left)).toEqual(["ice"]);
    expect(openGroups("dashboard", ids, "ice", left)).toEqual(["team", "ice"]);
    expect(
      openGroups("player", ids, "games", { at: "games", open: [] }),
    ).toEqual([]);
  });
  it("close each other, except in an office", () => {
    expect(pressGroup("player", ["games"], "team")).toEqual(["team"]);
    expect(pressGroup("player", ["games"], "games")).toEqual([]);
    expect(pressGroup("dashboard", ["games"], "team")).toEqual([
      "games",
      "team",
    ]);
  });
});

describe("what is open beside the page", () => {
  const groups = allGroups("player", "basic", [
    place("Calendar", "games", { to: "/schedule" }),
    place("Duties", "team", { to: "?side=settings/duties" }),
    place("Extra Usage", "settings", { to: "?side=credits" }),
    place("All settings", "settings", { to: "?side=settings" }),
  ]);

  it.each([
    ["settings", "All settings"],
    ["settings/trips/trips/times", "All settings"],
    ["settings/duties", "Duties"],
    ["settings/duties/t1", "Duties"],
    ["credits/t1", "Extra Usage"],
    ["creditsmore", undefined],
    ["", undefined],
    [undefined, undefined],
  ])("%s is marked at %s", (side, name) => {
    expect(besideIn(groups, side)?.name).toBe(name);
  });
});
