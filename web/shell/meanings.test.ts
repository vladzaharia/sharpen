import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import gameday from "../apps/gameday/places.ts?raw";
import office from "../apps/office/places.ts?raw";
import stride from "../apps/player/places.ts?raw";
import sharpening from "../apps/sharpening/places.ts?raw";
import { MEANINGS, type Meaning } from "./meanings";
import { Sign } from "./sign";

const meanings = Object.keys(MEANINGS) as Meaning[];

/** The meanings that may wear one icon, because no menu holds both. */
const SHARED = ["audit past", "calendar sessions", "subs walkIn"];

describe("signs", () => {
  it("gives each meaning its own icon, but for the named pairs", () => {
    const shared = meanings.flatMap((one, at) =>
      meanings
        .slice(at + 1)
        .filter((other) => MEANINGS[other] === MEANINGS[one])
        .map((other) => [one, other].sort().join(" ")),
    );
    expect(shared.sort()).toEqual(SHARED);
  });

  it("never shows the same sign twice in one menu", () => {
    for (const source of [gameday, office, sharpening, stride]) {
      const used = new Set(
        [...source.matchAll(/signFor\("(\w+)"\)/g)].map(
          (found) => found[1] as Meaning,
        ),
      );
      expect(used.size).toBeGreaterThan(0);
      const icons = [...used].map((meaning) => MEANINGS[meaning]);
      expect(icons).toEqual([...new Set(icons)]);
    }
  });

  it("draws an icon for every meaning", () => {
    for (const of of meanings)
      expect(() => renderToString(createElement(Sign, { of }))).not.toThrow();
  });
});
