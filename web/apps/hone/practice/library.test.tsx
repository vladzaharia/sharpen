import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  activity,
  drills,
  needsLane,
  netReq,
  ratingFor,
  smallArea,
} from "../../../../src/training/practice";
import { validSetup } from "../../../../src/training/summary";
import { DrillPreview } from "../lesson/preview";
import { allDrills, type Filters, Library, search } from "./library";
import { draftOf } from "./session";

vi.mock("./library.css?url", () => ({ default: "/library.css" }));
vi.mock("../lesson/lesson.css?url", () => ({ default: "/lesson.css" }));

const empty = draftOf(null);
const find = (filters: Partial<Filters>, plan = empty) =>
  search({ ...allDrills, ...filters }, plan, [6, 7, 8, 31]);

function render(filters: Partial<Filters>, plan = empty) {
  return renderToStaticMarkup(
    <Library
      filters={{ ...allDrills, ...filters }}
      change={() => {}}
      favorites={[]}
      actions={{ plan, toggle: () => {}, open: () => {}, busy: false }}
      shortcut={<button type="button">My plan</button>}
    />,
  );
}

describe("Drill library", () => {
  it("finds every valid group and player mix exactly once", () => {
    for (const [index, size] of ["Solo", "Pair", "Trio"].entries()) {
      const people = index + 1;
      for (const goalie of [false, true]) {
        const role = goalie ? "With a goalie" : "Skaters only";
        const results = find({ size, role });
        expect(results.map(({ i }) => i)).toEqual(
          [...drills.keys()].filter((i) => validSetup(i, people, goalie)),
        );
        for (const { i, x } of results) {
          expect(x.selectedCount).toBe(people);
          expect(x.selectedGoalie).toBe(goalie);
          expect(x.idKey).toBe(activity(i, people, goalie).idKey);
        }
      }
    }
  });

  it("searches alternate titles without changing the plan or substituting a different setup", () => {
    const plan = { ...empty, drills: [6] };
    expect(find({ query: " LOW   sweep shot " })[0]?.x.idKey).toBe("s6");
    expect(find({ query: "Catch and release" }, plan)[0]?.x.idKey).toBe("d6");
    expect(find({ query: "Low sweep shot", size: "Pair" })).toEqual([]);
    expect(find({ query: "Pass to a cone" })[0]?.x.idKey).toBe("s7");
    expect(find({ query: "Shoot on the goalie's signal" })[0]?.x.idKey).toBe(
      "g6",
    );
    expect(find({ collection: "In plan", size: "Pair" }, plan)).toEqual([]);
    expect(find({ collection: "In plan" }, plan)[0]?.x.idKey).toBe("s6");
  });

  it("combines space and rating filters with the selected variant and collection", () => {
    const short = find({
      category: "Basics",
      role: "Skaters only",
      size: "Solo",
      space: "Small area",
      level: "Beginner",
      intensity: "Low",
    });
    expect(short[0]?.i).toBe(8);
    for (const { i, x } of short) {
      expect(smallArea(i)).toBe(true);
      expect(ratingFor(x)).toEqual({
        basic: true,
        difficulty: 1,
        intensity: 1,
      });
    }
    const lane = find({ space: "Open lane" });
    expect(lane.some(({ i }) => i === 16)).toBe(true);
    expect(lane.every(({ i }) => needsLane(drills[i], i))).toBe(true);
    const goal = find({
      collection: "Saved",
      space: "Net or crease",
      size: "Pair",
      role: "With a goalie",
      category: "Basics",
    });
    expect(goal.every(({ i }) => netReq(i))).toBe(true);
    expect(goal.map(({ x }) => x.idKey)).toEqual(["g6", "h7"]);
  });

  it("orders the same drills by name, minutes or the displayed ratings", () => {
    const names = find({ sort: "A–Z" }).map(({ x }) => x.title);
    expect(names).toEqual(names.toSorted((a, b) => a.localeCompare(b, "en")));
    for (const sort of ["Shortest", "Easiest", "Most intense"]) {
      const ordered = find({ sort }).map(({ x }) =>
        sort === "Shortest"
          ? x.minutes
          : sort === "Easiest"
            ? ratingFor(x).difficulty
            : -ratingFor(x).intensity,
      );
      expect(ordered).toHaveLength(drills.length);
      expect(ordered).toEqual(ordered.toSorted((a, b) => a - b));
    }
  });

  it("shows the matching diagram, meters, numeric range and plan action", () => {
    const x = activity(6, 1, false);
    const html = render({ query: "Low sweep shot" });
    expect(html).toContain(renderToStaticMarkup(<DrillPreview x={x} />));
    expect(html).toContain("1 drill</h2>");
    expect(html).toContain("Low, 1 of 3");
    expect(html).toContain("Beginner, 1 of 3");
    expect(html).toContain("1–2");
    expect(html).toContain("Add to plan · Low sweep shot");
    expect(
      render({ query: "Low sweep shot" }, { ...empty, drills: [6] }),
    ).toContain("Remove from plan · Low sweep shot");
    expect(render({ collection: "Saved" })).toContain("No saved drills.");
    expect(render({ query: "unavailable drill" })).toContain("Clear filters");
  });
});
