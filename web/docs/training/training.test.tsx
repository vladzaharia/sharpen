import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  drills,
  ratingFor,
  smallArea,
  variantsFor,
} from "../../../src/training/practice";
import { validSetup } from "../../../src/training/summary";
import { Browse } from "./browse";
import { Drill } from "./drill";
import {
  bookmark,
  defaults,
  findDrills,
  resolveDrill,
  setups,
} from "./library";
import { staticDrills } from "./static";

vi.mock("../../apps/hone/lesson/lesson.css?url", () => ({
  default: "/lesson.css",
}));

describe("public on-ice drills", () => {
  it("offers every lesson with and without scripts", () => {
    const list = findDrills(defaults);
    const page = renderToStaticMarkup(
      <Browse filters={defaults} change={() => {}} />,
    );
    const fallback = staticDrills();
    expect(list).toHaveLength(40);
    expect(list.map(({ x }) => x.id)).toEqual(drills.map(({ id }) => id));
    expect(fallback.match(/<details>/g)).toHaveLength(drills.length);
    for (const { i, x } of list) {
      expect(page).toContain(`href="${bookmark(x)}"`);
      expect(fallback).toContain(`id="${x.id}"`);
      expect(resolveDrill(`#${x.id}`)?.i).toBe(i);
    }
    expect(fallback).not.toMatch(/<script|<iframe|<video|<img|\/api\//);
  });

  it("round-trips every legal setup and variant without membership data", () => {
    const seen = new Set<string>();
    for (const i of drills.keys()) {
      const options = setups(i);
      for (const x of options) {
        const key = bookmark(x);
        expect(seen.has(key)).toBe(false);
        seen.add(key);
        const link = resolveDrill(key);
        expect(link?.i).toBe(i);
        expect(link?.x).toEqual(x);
      }
      for (const id of variantsFor(i)) {
        expect(
          options.some((x) => x.idKey === id),
          id,
        ).toBe(true);
      }
      for (const people of [1, 2, 3]) {
        for (const goalie of [true, false]) {
          const hash = `#${drills[i]?.id}/${people}${goalie ? "g" : "s"}`;
          expect(!!resolveDrill(hash)).toBe(validSetup(i, people, goalie));
        }
      }
    }
  });

  it("rejects invalid bookmarks, including impossible goalie drills", () => {
    for (const hash of [
      "#no-such-drill",
      "#catch-release/1g",
      "#low-outlet/0s",
      "#crease-track/4s",
      "#low-outlet/2s/3g",
      "#low-outlet/2s?team=other",
      "#constructor",
      "#%",
    ]) {
      expect(resolveDrill(hash)).toBeNull();
    }
  });

  it("ranks exact variant names and selects the matching setup", () => {
    expect(
      findDrills({ ...defaults, query: "low sweep shot" })[0]?.x.idKey,
    ).toBe("s6");
    expect(findDrills({ ...defaults, query: "stopping" })[0]?.x).toBeDefined();
    const basics = findDrills({
      ...defaults,
      category: "Basics",
      level: "Beginner",
      size: "Solo",
      role: "Skaters only",
      space: "Small area",
      intensity: "Low",
    });
    expect(basics.length).toBeGreaterThan(0);
    for (const { i, x } of basics) {
      expect(smallArea(i)).toBe(true);
      expect(ratingFor(x)).toMatchObject({
        basic: true,
        difficulty: 1,
        intensity: 1,
      });
      expect(x.players).toBe("1 skater");
    }
    const goalie = findDrills({
      ...defaults,
      size: "Pair",
      role: "With a goalie",
    });
    expect(goalie.some(({ x }) => x.idKey === "h7")).toBe(true);
    expect(
      goalie.every(({ x }) => x.selectedGoalie && x.selectedCount === 2),
    ).toBe(true);
    const empty = renderToStaticMarkup(
      <Browse
        filters={{ ...defaults, query: "unavailable drill" }}
        change={() => {}}
      />,
    );
    expect(empty).toContain("No drills match.");
    expect(empty).toContain("Clear filters");
  });

  it.each([
    ["#catch-release", "Catch and release", "t=172s"],
    ["#catch-release/1s", "Low sweep shot", "t=54s"],
    ["#crease-track/2g", "Post to angle", "1 goalie + 1 skater"],
  ])(
    "opens %s with its own replay, resources and clock",
    (hash, title, cue) => {
      const choice = resolveDrill(hash);
      if (!choice) throw new Error(hash);
      const page = renderToStaticMarkup(
        <Drill
          choice={choice}
          origin="https://sharpen.example"
          choose={() => {}}
        />,
      );
      expect(page).toContain(title);
      expect(page).toContain(cue);
      expect(page).toContain('class="hone-rink"');
      expect(page).toContain('aria-label="Rink replay"');
      expect(page).toContain('role="timer"');
      expect(page).toContain("Start drill");
      expect(page).toContain("Videos and guides");
      expect(page).toContain("Copy link");
      expect(page).not.toMatch(
        /<iframe|<video|<img|\/api\/|\/apps\/|Sign in|Save drill|Share session/,
      );
      for (const tag of page.match(/<a [^>]*href="https:[^>]+>/g) ?? []) {
        expect(tag).toContain('rel="noopener noreferrer"');
        expect(tag).toContain('target="_blank"');
      }
    },
  );
});
