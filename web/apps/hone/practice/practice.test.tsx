import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  IcePlan,
  PracticeState,
} from "../../../../src/team/coaching/practice-api";
import { activity, drills, ratingFor } from "../../../../src/training/practice";
import { validSetup } from "../../../../src/training/summary";
import { StageContext } from "../../../shell/stage";
import { Practice } from "./index";
import { allDrills, search } from "./library";
import {
  audience,
  canBuild,
  canSave,
  draftOf,
  longRoute,
  type PracticeProps,
  roles,
  samePlan,
  toggleDrill,
  validTime,
} from "./session";

vi.mock("./practice.css?url", () => ({ default: "/practice.css" }));
vi.mock("../plan.css?url", () => ({ default: "/plan.css" }));
vi.mock("../runner.css?url", () => ({ default: "/runner.css" }));
vi.mock("../library.css?url", () => ({ default: "/hone-library.css" }));
vi.mock("../drill-page.css?url", () => ({ default: "/drill-page.css" }));
vi.mock("../drill-why.css?url", () => ({ default: "/drill-why.css" }));
vi.mock("../how.css?url", () => ({ default: "/how.css" }));
vi.mock("../lesson/lesson.css?url", () => ({ default: "/lesson.css" }));
vi.mock("../film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("../film/clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("../replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("../film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("../film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("../../../shell/side.css?url", () => ({ default: "/side.css" }));

const roster = ["G", "A", "B"].map((id) => ({ id, name: `Player ${id}` }));
const plan: IcePlan = {
  people: 3,
  goalie: true,
  minutes: 20,
  basics: false,
  small: false,
  participants: roster,
  drills: [31, 7],
};
const state: PracticeState = {
  revision: 1,
  self: roster[1] ?? null,
  roster,
  priorities: [],
  favorites: [],
  plan,
  shared: [],
  log: [],
};
const noop = () => {};
const stage = {
  setTop: noop,
  setLit: noop,
  setQuiet: noop,
  name: noop,
  arrive: noop,
};
function markup(start: PracticeProps["start"], data: PracticeState = state) {
  return renderToStaticMarkup(
    <StageContext value={stage}>
      <Practice
        start={start}
        staff={false}
        state={data}
        send={async () => false}
        busy={false}
        onBack={noop}
      />
    </StageContext>,
  );
}

describe("A running session", () => {
  it("covers the page and its bar while it runs", () => {
    expect(markup("skate")).toMatch(/class="hone-runner[^"]*"/);
  });
});

describe("Practice library", () => {
  const empty = draftOf(null);
  it("searches the exact setup and keeps bookmarks separate from plans", () => {
    expect(search(allDrills, empty, [])).toHaveLength(drills.length);
    const basics = search({ ...allDrills, category: "Basics" }, empty, []);
    expect(basics).toHaveLength(27);
    expect(basics[0]?.i).toBe(8);
    expect(basics.every(({ x }) => ratingFor(x).basic)).toBe(true);
    expect(
      search(
        { ...allDrills, category: "Basics", size: "Pair" },
        empty,
        [],
      ).some(({ i }) => i === 6),
    ).toBe(false);
    expect(
      search({ ...allDrills, query: "offside" }, empty, []).some(
        ({ i }) => i === 0,
      ),
    ).toBe(true);
    expect(
      search({ ...allDrills, collection: "Saved" }, draftOf(plan), [21]).map(
        ({ i }) => i,
      ),
    ).toEqual([21]);
    expect(
      search({ ...allDrills, collection: "In plan" }, draftOf(plan), [21]).map(
        ({ x }) => x.idKey,
      ),
    ).toEqual(["d7", "d31"]);
    expect(
      search(
        { ...allDrills, level: "Beginner", intensity: "High" },
        empty,
        [],
      ).some(({ i }) => i === 21),
    ).toBe(true);
  });
  it("opens the selected illustration and timed technique directly", () => {
    const pair = markup(6, { ...state, plan: null });
    expect(pair).toContain("Catch and release");
    expect(pair).toContain("t=172s");
    const html = markup(6, {
      ...state,
      plan: {
        ...plan,
        goalie: false,
        people: 1,
        participants: roster.slice(1, 2),
        drills: [6],
      },
    });
    expect(html).toContain("Low sweep shot");
    expect(html).toContain("hone-rink");
    expect(html).toContain("t=54s");
    expect(html).toContain("Compare the full play");
    expect(html).not.toContain("<iframe");
    expect(
      markup(-1)
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " "),
    ).toContain("Drill not found");
  });
});

describe("Practice planning", () => {
  it("keeps four minutes free and leaves the old plan untouched for review", () => {
    expect(draftOf(null).setup).toMatchObject({
      people: 1,
      minutes: 30,
      goalie: false,
    });
    expect(draftOf(null, true).setup.people).toBe(3);
    expect([4, 5, 7.5, 120, 121].map(validTime)).toEqual([
      false,
      true,
      false,
      true,
      false,
    ]);
    const draft = draftOf(plan);
    expect(canBuild({ ...draft.setup, minutes: 5 })).toBe(false);
    expect(canSave({ ...draft, setup: { ...draft.setup, minutes: 17 } })).toBe(
      false,
    );
    const next = toggleDrill(draft, { i: 30, x: activity(30, 3, true) }, false);
    expect(next.setup.minutes).toBe(26);
    expect(canSave(next)).toBe(true);
    expect(samePlan(draft, draftOf(plan))).toBe(true);
    const skater = toggleDrill(
      draft,
      { i: 16, x: activity(16, 1, false) },
      false,
    );
    expect(skater.drills).toEqual([31, 7, 16]);
    expect(canSave(skater)).toBe(false);
  });
  it("never shares with an unnamed, unlisted, duplicate or ineligible group", () => {
    const draft = draftOf(plan);
    expect(audience(draft, state, false).map((p) => p.id)).toEqual(["G", "B"]);
    expect(audience(draft, { ...state, self: null }, true)).toEqual([]);
    expect(
      audience(draft, { ...state, roster: roster.slice(1) }, true),
    ).toEqual([]);
    for (const participants of [[], ["G"], ["G", "A", "A"]]) {
      expect(audience({ ...draft, participants }, state, true)).toEqual([]);
    }
    const pair = draftOf({
      ...plan,
      people: 2,
      participants: roster.filter((p) => p.id !== "A"),
      drills: [7],
    });
    expect(audience(pair, state, false)).toEqual([]);
    expect(audience(pair, state, true)).toHaveLength(2);
    expect(markup("plan")).toMatch(
      /<button(?![^>]*disabled)[^>]*>(?:(?!<\/button>).)*Share plan</s,
    );
    expect(markup("log")).not.toContain("Player G");
  });
  it("keeps the goalie in G and switches only skaters in every catalog setup", () => {
    for (const people of [1, 2, 3])
      for (const goalie of [false, true])
        for (const i of drills.keys()) {
          if (!validSetup(i, people, goalie)) continue;
          const x = activity(i, people, goalie);
          const ids = roster.slice(0, people).map((p) => p.id);
          const first = roles(x, ids, roster, 0),
            next = roles(x, ids, roster, 1);
          expect(next.goalie).toEqual(first.goalie);
          expect(next.goalie?.label).toBe(goalie ? "Player G" : undefined);
          expect(first.turns).toHaveLength(people - Number(goalie));
          if (first.rotate)
            expect(next.turns[0]?.name).toEqual(first.turns[1]?.name);
          if (longRoute([i], { people, goalie }))
            expect(x.parallel).toBeFalsy();
        }
    const unnamed = roles(activity(31, 3, true), [], roster, 0);
    expect(unnamed.turns.map((turn) => turn.name.label)).toEqual([
      "Skater 1",
      "Skater 2",
    ]);
    expect(unnamed.goalie?.label).toBe("Goalie");
  });
});
