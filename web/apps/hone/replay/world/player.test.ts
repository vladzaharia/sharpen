import { describe, expect, it } from "vitest";
import { sweaterKit } from "../../../../../packages/ui/src/ice";
import { player } from "./player";
import { type Skater, sureEnough } from "./seen";
import type { Look } from "./view";

const look: Look = {
  side: "a",
  color: 10,
  number: 18,
  kind: "skater",
  kindSure: 100,
  sure: 100,
};
function drawn(changes: Partial<Look> = {}, over: Partial<Skater> = {}) {
  return player(
    {
      id: 8,
      x: 40,
      y: 55,
      known: "seen",
      look: { ...look, ...changes },
      chosen: false,
      moved: false,
      ...over,
    },
    [40, 30],
    [42, 33],
    100,
  );
}

describe("3D player", () => {
  it("separates an edited position from the pose's recorded anchor", () => {
    const moved = drawn({}, { moved: true, chosen: true });
    expect(moved.path).toEqual({ id: 8, at: [42, 33] });
    expect(moved.xy).toEqual([40, 30]);
    expect(moved.chosen && moved.moved).toBe(true);
  });
  it("keeps uncertain readings distinct from uncertain places", () => {
    const unsure = drawn({ sure: sureEnough - 1 });
    expect(unsure.label).toBe("18");
    expect(unsure.faint).toBe(true);
    expect(unsure.hollow).toBe(false);
    expect(drawn({ number: null, color: null }).label).toBe("");
    expect(drawn({ number: 0 }).label).toBe("0");
    expect(drawn({}, { known: "worked" }).worked).toBe(true);
    expect(drawn({}, { known: "hollow", moved: true }).hollow).toBe(true);
  });
  it("uses the actual kit, with legible ink on a pale sweater", () => {
    const one = drawn({ kit: "#a9d4f0" });
    expect(one.kit.primary).toBe("#a9d4f0");
    expect(sweaterKit(one.kit).number).not.toBe("#ffffff");
    expect(sweaterKit(drawn().kit).number).toBe("#ffffff");
  });
  it("puts a mask on the goalie and no stick on nonplayers", () => {
    expect(drawn({ kind: "goalie" })).toMatchObject({
      role: "goalie",
      noStick: false,
    });
    for (const kind of ["official", "other", "unknown"] as const)
      expect(drawn({ kind }).noStick).toBe(true);
    expect(drawn({ kind: "official", kit: "#4d8bba" })).toMatchObject({
      official: true,
      label: "",
      kit: { primary: "#ffffff" },
    });
  });
  it("converts a heading from the drawing to the ice without turning for the camera", () => {
    expect(drawn({}, { heading: -90 }).heading).toBeCloseTo(Math.PI / 2);
    expect(drawn({}, { heading: 180 }).heading).toBeCloseTo(-Math.PI);
  });
});
