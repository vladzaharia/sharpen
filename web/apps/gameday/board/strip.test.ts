import { describe, expect, it } from "vitest";
import { type GameAlert, stripAlerts } from "../lineup-model";

const alert = (id: string, kind: string) => ({ id, kind }) as GameAlert;

describe("what the strip over the benches says", () => {
  const goalieOut = alert("a1", "goalie-out");
  const lateIn = alert("a2", "late-in");

  it("says the goalie is out while the one who dropped out still stands in net", () => {
    expect(stripAlerts([goalieOut], false)).toEqual([goalieOut]);
  });

  it("leaves a goalie who is out to the open goal and keeps the rest", () => {
    expect(stripAlerts([goalieOut, lateIn], true)).toEqual([lateIn]);
  });
});
