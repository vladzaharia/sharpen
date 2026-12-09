import { describe, expect, it } from "vitest";
import { TEAM_MANAGEMENT } from "../src/copy";
import { operatorGroups } from "../web/navigation";

const names = (groups: ReturnType<typeof operatorGroups>) =>
  groups.map((group) => [
    group.heading ?? null,
    group.items.map((item) => item.label),
  ]);
const on = { on: true, players: true, manager: true };

describe("operator menu groups", () => {
  it("lists Team management before Sharpening", () => {
    expect(names(operatorGroups({ scheduler: false, teams: on }))).toEqual([
      [null, ["Overview"]],
      ["Team management", ["Games", "Players", "People", "Teams", "League"]],
      ["Sharpening", ["Scan", "Sessions", "Hollows", "Requests", "Labels"]],
      [null, ["Settings"]],
    ]);
  });

  it("leaves out what the person cannot reach", () => {
    const groups = operatorGroups({
      scheduler: false,
      teams: { on: true, players: false, manager: false },
    });
    expect(names(groups)[1]).toEqual([
      "Team management",
      ["Games", "People", "Teams"],
    ]);
  });

  it("drops the whole Team management group while Teams is off", () => {
    const groups = operatorGroups({
      scheduler: false,
      teams: { on: false, players: false, manager: false },
    });
    expect(groups.map((group) => group.module)).toEqual([
      "server",
      "sharpening",
      "server",
    ]);
    expect(names(groups)[1]).toEqual([
      "Sharpening",
      ["Scan", "Sessions", "Hollows", "Requests", "Labels", "People"],
    ]);
  });

  it("drops Sharpening and keeps Teams under Team management while Sharpening is off", () => {
    const groups = operatorGroups({
      scheduler: false,
      sharpening: false,
      teams: on,
    });
    expect(names(groups)).toEqual([
      [null, ["Overview"]],
      [TEAM_MANAGEMENT, ["Games", "Players", "People", "Teams", "League"]],
      [null, ["Settings"]],
    ]);
    expect(
      groups.flatMap((group) => group.items).find((i) => i.label === "Teams")
        ?.to,
    ).toBe("/teams");
  });

  it("keeps Overview and Settings with both modules off", () => {
    const groups = operatorGroups({
      scheduler: false,
      sharpening: false,
      teams: { on: false, players: false, manager: false },
    });
    expect(names(groups)).toEqual([
      [null, ["Overview"]],
      [null, ["Settings"]],
    ]);
  });

  it("gives an organizer Sessions alone", () => {
    expect(names(operatorGroups({ scheduler: true, teams: on }))).toEqual([
      [null, ["Sessions"]],
    ]);
  });

  it("gives no two items the same icon", () => {
    const items = operatorGroups({ scheduler: false, teams: on }).flatMap(
      (group) => group.items,
    );
    expect(new Set(items.map((item) => item.icon)).size).toBe(items.length);
  });
});
