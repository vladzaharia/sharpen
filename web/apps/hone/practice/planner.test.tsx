import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { IcePlan } from "../../../../src/team/coaching/practice-api";
import { LogPage } from "../library-log";
import { Shared } from "./history";
import { Planner, PlannerStyles } from "./planner";
import { draftOf, type Editor } from "./session";

vi.mock("./planner.css?url", () => ({ default: "" }));
vi.mock("./library.css?url", () => ({ default: "/library.css" }));
vi.mock("../lesson/lesson.css?url", () => ({ default: "/lesson.css" }));
vi.mock("../film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("../film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("../film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("../../../shell/side.css?url", () => ({ default: "/side.css" }));

const self = { id: "owner", name: "Pat" };
const roster = [
  self,
  { id: "net", name: "Alex", number: "0" },
  { id: "a", name: "Sam" },
  { id: "b", name: "Jo" },
];
const group: IcePlan = {
  people: 3,
  goalie: true,
  minutes: 18,
  small: false,
  basics: false,
  drills: [31, 7],
  participants: roster.slice(1),
};
const at = 1_796_932_800;
function editor(plan: IcePlan, staff = true): Editor {
  return {
    staff,
    busy: false,
    send: async () => false,
    state: {
      revision: 2,
      roster,
      self,
      plan,
      priorities: [6, 8],
      favorites: [8],
      shared: [],
      log: [],
    },
  };
}
const noop = () => {};
function render(e: Editor, dirty = false) {
  return renderToStaticMarkup(
    <Planner
      editor={e}
      dirty={dirty}
      actions={{
        plan: draftOf(e.state.plan, e.staff),
        open: noop,
        toggle: noop,
        busy: e.busy,
      }}
      change={noop}
      save={noop}
      reset={noop}
      build={noop}
      update={noop}
      start={noop}
      library={noop}
      shared={noop}
      log={noop}
    />,
  );
}

describe("Session planner", () => {
  it("omits the stylesheet link when Workers supplies an empty asset URL", () => {
    expect(renderToStaticMarkup(<PlannerStyles />)).toBe("");
  });
  it("identifies goalie-only work within a group skate", () => {
    const html = render(editor({ ...group, drills: [28, 31] }));
    expect(html.match(/Goalie only/g)).toHaveLength(1);
  });
  it("shows the ordered group variants, real gear and four-minute reserve", () => {
    const html = render(editor(group));
    expect(html).toContain("14 of 18 min");
    expect(html).toContain("4 min for warm-up");
    expect(html).toContain("Reorder");
    expect(html).toMatch(/Across and set.*Post to angle/);
    expect(html).toContain("full goalie gear");
    expect(html).not.toContain("Add to plan");
    expect(html.match(/class="hp-map"/g)).toHaveLength(2);
  });
  it("offers the shortest workable setup and filters saved drills against space and time", () => {
    const solo = {
      ...group,
      people: 1,
      goalie: false,
      small: true,
      minutes: 5,
      drills: [],
      participants: [],
    };
    const short = render(editor(solo, false));
    expect(short).toContain("No drills fit");
    expect(short).toContain("Use 9 min");
    expect(short).toMatch(/<button[^>]*disabled=""[^>]*>Build session/);
    const available = render(editor({ ...solo, minutes: 9 }, false));
    expect(available.match(/Add to plan · Three-point handles/g)).toHaveLength(
      1,
    );
    expect(available).not.toContain("Low sweep shot");
    expect(available).not.toContain("Share session");
  });
  it("keeps mismatched and unavailable drills removable but blocks the start", () => {
    const html = render(
      editor({ ...group, minutes: 17, drills: [31, 7, 16, 200] }),
      true,
    );
    expect(html).toContain("Skaters only");
    expect(html).toContain("Remove from plan · Unavailable drill");
    expect(html).toContain("Use 24 min");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save changes/);
    expect(html).toMatch(
      /<button[^>]*disabled=""[^>]*>[^<]*<svg.*?<\/svg>Run practice/,
    );
  });
  it("allows a saved staff plan to reach confirmation while withholding incomplete and ineligible groups", () => {
    const staff = editor(group);
    const button = /<button[^>]*>Share session<\/button>/;
    expect(render(staff).match(button)?.[0]).toMatch(/aria-haspopup="dialog"/);
    expect(render(staff).match(button)?.[0]).not.toContain("disabled");
    for (const html of [
      render(staff, true),
      render(editor(group, false)),
      render(editor({ ...group, participants: [] })),
      render({ ...staff, busy: true }),
    ]) {
      expect(html.match(button)?.[0]).toContain("disabled");
    }
    staff.state.shared = [
      { ...group, at, id: "mine", mine: true, owner: self.name },
    ];
    expect(render(staff)).toContain("Stop sharing");
    expect(render(staff)).not.toContain("Share session");
  });
});

describe("Session history", () => {
  it("totals only logged drill minutes and never exposes a player's roster in the log", () => {
    const e = editor(group, false);
    e.state.log = [
      { id: "1", at, people: 1, goalie: false, minutes: 5, drills: [8] },
      {
        id: "2",
        at: at - 86400,
        people: 3,
        goalie: true,
        minutes: 14,
        drills: [31, 7],
      },
    ];
    const html = renderToStaticMarkup(
      <LogPage editor={e} open={noop} pick={noop} tabs={null} />,
    );
    expect(html).toContain("19 min");
    const older = {
      id: "1",
      at: at - 172800,
      people: 1,
      goalie: false,
      minutes: 8,
      drills: [0],
    };
    e.state.rallyHistory = { revision: 3, ice: [older] };
    const past = renderToStaticMarkup(
      <LogPage editor={e} open={noop} pick={noop} tabs={null} />,
    );
    expect(past).toContain("Saved in Rally");
    expect(past).toContain("19 min");
    expect(past).not.toContain("27 min");
    expect(past.match(/<summary/g)).toHaveLength(3);
    expect(html).toContain("1 goalie + 2 skaters");
    expect(html).toContain("Solo");
    expect(html).toContain("Trio");
    expect(html).not.toContain("Pair");
    for (const { name } of roster) expect(html).not.toContain(name);
  });
  it("distinguishes shared time from drill time and limits revocation to the owner", () => {
    const e = editor(group);
    e.state.shared = [true, false].map((mine) => ({
      ...group,
      at,
      id: String(mine),
      mine,
      owner: self.name,
    }));
    const html = renderToStaticMarkup(
      <Shared
        editor={e}
        open={noop}
        viewPlan={noop}
        start={noop}
        copy={noop}
        replace
      />,
    );
    expect(html).toContain("Alex · #0 (G)");
    expect(html).toContain("14 min of drills · 4 min for warm-up");
    expect(html.match(/Stop sharing/g)).toHaveLength(1);
    expect(html.match(/Copy to plan/g)).toHaveLength(2);
  });
});
