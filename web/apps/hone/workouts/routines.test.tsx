import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { defaultSheet } from "../../../../src/training/away/session";
import {
  type ActiveWorkout,
  limits,
  type SavedWorkout,
} from "../../../../src/training/away/workout";
import { StageContext } from "../../../shell/stage";
import { Routines } from "./routines";

// A linked stylesheet with no address is a React error, and a test fails on it.
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./workouts.css?url", () => ({ default: "/workouts.css" }));
vi.mock("../film/drills.css?url", () => ({ default: "/drills.css" }));

const nothing = () => {};
const stage = {
  setTop: nothing,
  setLit: nothing,
  setQuiet: nothing,
  name: nothing,
  arrive: nothing,
};
const sheet = defaultSheet("steady-start");
if (!sheet) throw new Error("No such workout");
const saved = (count: number): SavedWorkout[] =>
  Array.from({ length: count }, (_, i) => ({
    ...sheet,
    id: `r${i}`,
    at: 0,
    name: `Routine ${i + 1}`,
  }));

/** The buttons of the page: what each is called, and whether it can be pressed. */
function buttons(routines: SavedWorkout[], active?: ActiveWorkout) {
  const yes = async () => true;
  const html = renderToStaticMarkup(
    <StageContext value={stage}>
      <Routines
        state={{ saved: [], log: [], routines, active }}
        busy={false}
        send={yes}
        change={yes}
        open={nothing}
        back={nothing}
        browse={nothing}
        editRoutine={nothing}
      />
    </StageContext>,
  );
  return [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(
    ([, attributes = "", inside = ""]) => ({
      name:
        attributes.match(/aria-label="([^"]*)"/)?.[1] ??
        inside.replace(/<[^>]+>/g, ""),
      off: / disabled=""/.test(attributes),
    }),
  );
}
const names = (...of: Parameters<typeof buttons>) =>
  buttons(...of).map((b) => b.name);

describe("My routines", () => {
  it("starts, edits and deletes each routine from the list", () => {
    const all = names(saved(2));
    for (const name of ["Routine 1", "Routine 2"])
      for (const act of ["Start", "Edit", "Delete"])
        expect(all).toContain(`${act} ${name}`);
  });
  it("goes back to the workout under way instead of starting another", () => {
    const all = names(saved(2), { key: "steady-start", done: 0, at: 0, sheet });
    expect(all.filter((n) => n.startsWith("Start"))).toEqual([]);
    expect(all.filter((n) => n === `Resume ${sheet.name}`)).toHaveLength(3);
  });
  it("offers a new one, and workouts to begin from, before any is saved", () => {
    const all = names([]);
    expect(all).toContain("New routine");
    // The way back, the new one and four workouts.
    expect(all.length).toBeGreaterThanOrEqual(5);
  });
  it("takes no more than it can keep", () => {
    const add = (count: number) =>
      buttons(saved(count)).find((b) => b.name === "New")?.off;
    expect(add(limits.routines - 1)).toBe(false);
    expect(add(limits.routines)).toBe(true);
  });
});
