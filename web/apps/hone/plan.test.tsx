import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { stepsFor } from "../../../src/team/coaching/next-step";
import type { IcePlan } from "../../../src/team/coaching/practice-api";
import { rivers } from "../../../src/team/coaching/rivers";
import { stepDrills } from "../../../src/team/coaching/step-card";
import { StageContext } from "../../shell/stage";
import { LogPage } from "./library-log";
import { fitting, PlanPage } from "./plan-page";
import { SetupSide } from "./plan-setup";
import {
  ownShare,
  ShareTask,
  sharedWith,
  shareMissing,
  withSelf,
} from "./plan-share";
import { SharedPage } from "./plan-shared";
import { planDrill, StepsTask } from "./plan-steps";
import { draftOf, type Editor, issue } from "./practice/session";

vi.mock("./how.css?url", () => ({ default: "/how.css" }));
vi.mock("./plan.css?url", () => ({ default: "/plan.css" }));
vi.mock("./library.css?url", () => ({ default: "/library.css" }));
vi.mock("./lesson/lesson.css?url", () => ({ default: "/lesson.css" }));
vi.mock("./film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("./film/clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("./replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));
vi.mock("./film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("./film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("./film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("../../shell/side.css?url", () => ({ default: "/side.css" }));

// A task opens in the browser, beside its page or over it.
vi.mock("../../shell/side", async (original) => ({
  ...(await original<typeof import("../../shell/side")>()),
  Task: ({ children, footer }: { children: ReactNode; footer: ReactNode }) => (
    <section>
      {children}
      {footer}
    </section>
  ),
}));

const self = { id: "owner", name: "Racki" };
const roster = [
  self,
  { id: "net", name: "Wu", number: "0" },
  { id: "a", name: "Dolo" },
  { id: "b", name: "Dunlop" },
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
const never = async () => false;
const stage = {
  setTop: noop,
  setLit: noop,
  setQuiet: noop,
  name: noop,
  arrive: noop,
};
const markup = (page: ReactNode) =>
  renderToStaticMarkup(<StageContext value={stage}>{page}</StageContext>);
function render(e: Editor, dirty = false) {
  return markup(
    <PlanPage
      name="Hone"
      editor={e}
      dirty={dirty}
      actions={{
        plan: draftOf(e.state.plan, e.staff),
        open: noop,
        toggle: noop,
        busy: e.busy,
      }}
      change={noop}
      save={async () => true}
      reset={noop}
      build={never}
      update={noop}
      start={noop}
      library={noop}
      shared={noop}
      log={noop}
      back={noop}
    />,
  );
}
/** The opening tag of the button that says this, or carries it as its name. */
function control(html: string, name: string) {
  return html
    .match(/<button[\s\S]*?<\/button>/g)
    ?.find(
      (b) =>
        b.includes(`aria-label="${name}"`) ||
        b.replace(/<[^>]*>/g, "").trim() === name,
    )
    ?.match(/^<button[^>]*>/)?.[0];
}

describe("The plan", () => {
  it("identifies goalie-only work within a group skate", () => {
    const html = render(editor({ ...group, drills: [28, 31] }));
    expect(html.match(/Goalie only/g)).toHaveLength(1);
  });
  it("shows the drills in order, their minutes and what is left for warm-up", () => {
    const html = render(editor(group));
    const text = html.replace(/<[^>]*>/g, "");
    expect(text).toContain("18 of 18 min");
    expect(text).toContain("Warm-up and resets");
    expect(html).toMatch(/Across and set.*Post to angle/);
    expect(html).not.toContain("Add to plan");
    expect(html.match(/aria-label="Actions for /g)).toHaveLength(2);
    expect(html.match(/aria-label="Move [^"]*, arrow keys"/g)).toHaveLength(2);
    expect(control(html, "Start session")).not.toContain("disabled");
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
    const e = editor(solo, false);
    const setup = markup(
      <SetupSide
        editor={e}
        draft={draftOf(solo, false)}
        change={noop}
        build={never}
      />,
    );
    expect(setup).toContain("No drills fit");
    expect(setup).toContain("Use 9 min");
    expect(control(setup, "Build a plan")).toContain("disabled");
    const drills = { ...draftOf(solo, false), drills: [16] };
    drills.setup = { ...drills.setup, minutes: 24 };
    const offered = fitting(drills, e.state).map(({ x }) => x.title);
    expect(
      offered.filter((title) => title === "Three-point handles"),
    ).toHaveLength(1);
    expect(offered).not.toContain("Low sweep shot");
    expect(render(e)).toContain("No drills yet");
    expect(control(render(e), "Share plan")).toBeUndefined();
  });
  it("keeps mismatched and unavailable drills removable but blocks the start", () => {
    const plan = { ...group, minutes: 17, drills: [31, 7, 16, 200] };
    const saved = render(editor(plan));
    expect(saved).toContain("Skaters only");
    expect(saved).toContain("Actions for Drill unavailable");
    expect(saved).toContain("Use 24 min");
    expect(control(saved, "Start session")).toContain("disabled");
    const changed = render(editor(plan), true);
    expect(control(changed, "Save")).toContain("disabled");
    expect(control(changed, "Discard changes")).not.toContain("disabled");
  });
});

describe("Steps for a team", () => {
  const plan = draftOf(group, true);
  it("offers each step with a drill that takes the group, or the one already in the plan", () => {
    for (const place of ["forward", "defense", "goalie"] as const)
      for (const step of stepsFor(place)) {
        const drills = stepDrills(step);
        const fits = drills.find(({ i }) => !issue(i, plan.setup));
        expect(planDrill(step, { ...plan, drills: [] }).i).toBe(
          (fits ?? drills[0])?.i,
        );
        const last = drills.at(-1)?.i as number;
        expect(planDrill(step, { ...plan, drills: [last] }).i).toBe(last);
      }
  });
  it("starts with the forwards and names nobody", () => {
    const page = markup(
      <StepsTask
        actions={{ plan, open: noop, toggle: noop, busy: false }}
        onClose={noop}
      />,
    );
    for (const { name } of stepsFor("forward")) expect(page).toContain(name);
    for (const { name } of rivers("forward", {})) expect(page).toContain(name);
    for (const { name } of rivers("goalie", {}))
      expect(page).not.toContain(`aria-label="${name}"`);
    for (const { name } of roster) expect(page).not.toContain(name);
  });
});

describe("Sharing the plan", () => {
  function share(e: Editor, dirty = false) {
    return markup(
      <ShareTask
        title="Share plan"
        plan={draftOf(e.state.plan, e.staff)}
        editor={e}
        dirty={dirty}
        change={noop}
        save={async () => true}
        onClose={noop}
      />,
    );
  }
  it("offers a saved plan whose players are all named, and nobody else's", () => {
    const staff = editor(group);
    expect(control(render(staff), "Share plan")).not.toContain("disabled");
    expect(control(share(staff), "Share plan")).not.toContain("disabled");
    expect(share(staff)).toContain("They see the skaters");
    // Nothing is held against anyone before they press.
    const unnamed = editor({ ...group, participants: [] });
    expect(share(unnamed)).toContain("Only the people named see");
    expect(share(unnamed)).not.toContain('role="alert"');
    expect(control(share(unnamed), "Share plan")).not.toContain("disabled");
    expect(control(share({ ...staff, busy: true }), "Share plan")).toContain(
      "disabled",
    );
    // One button, saved or not.
    expect(control(share(staff, true), "Share plan")).toBeDefined();
    expect(control(share(staff, true), "Save")).toBeUndefined();
    expect(shareMissing(draftOf(unnamed.state.plan), unnamed)).toBe(
      "Name every player to share.",
    );
    // The one who shares is not among the three.
    const full = editor(group, false);
    expect(shareMissing(draftOf(group), full)).toBe(
      "Include yourself to share.",
    );
  });
  it("names the player who shares, and never puts a skater in the net", () => {
    const own = (plan: Partial<IcePlan>, staff = false) => {
      const e = editor({ ...group, ...plan }, staff);
      return withSelf(draftOf(e.state.plan, staff), e).participants;
    };
    const [first, second] = group.participants;
    expect(own({ goalie: false, participants: [] })).toEqual([self.id]);
    expect(own({ goalie: true, participants: [] })).toEqual([]);
    expect(own({ goalie: true, participants: [first] as never })).toEqual([
      first?.id,
      self.id,
    ]);
    expect(own({ participants: [first, second] as never }, true)).toEqual([
      first?.id,
      second?.id,
    ]);
    expect(own({})).toEqual(group.participants.map((p) => p.id));
  });
  it("keeps a share its own when a name in the plan changes", () => {
    const e = editor(group);
    e.state.shared = [
      { ...group, at, id: "mine", mine: true, owner: self.name },
    ];
    const renamed = draftOf({ ...group, participants: [] }, true);
    expect(ownShare(renamed, e)?.id).toBe("mine");
    // Once the new name is saved too, only its id still tells.
    e.state.plan = { ...group, participants: [] };
    expect(ownShare(renamed, e)).toBeUndefined();
    e.state.plan = { ...group, participants: [], shareId: "mine" };
    expect(ownShare(renamed, e)?.id).toBe("mine");
  });
  it("offers to stop a session that is shared", () => {
    const staff = editor(group);
    staff.state.shared = [
      { ...group, at, id: "mine", mine: true, owner: self.name },
    ];
    expect(control(share(staff), "Stop sharing")).toBeDefined();
    expect(control(share(staff), "Share plan")).toBeUndefined();
  });
  it("offers a changed plan's new version beside the way to stop", () => {
    const e = editor(group);
    e.state.shared = [
      { ...group, drills: [31], at, id: "mine", mine: true, owner: self.name },
    ];
    e.state.plan = { ...group, shareId: "mine" };
    expect(control(share(e), "Share plan")).toBeDefined();
    expect(control(share(e), "Stop sharing")).toBeDefined();
    expect(control(share(e, true), "Share plan")).toBeDefined();
    // A newly built plan has no share of its own.
    e.state.plan = { ...group, drills: [7] };
    expect(ownShare(draftOf(e.state.plan, true), e)).toBeUndefined();
  });
  it("names who sees it, by the whole name where two share a first", () => {
    const sam = { id: "a", name: "Dolo Reed" };
    const jo = { id: "b", name: "Dunlop" };
    expect(sharedWith([sam], false)).toBe("Dolo will see it");
    expect(sharedWith([sam], true)).toBe("Dolo sees it");
    expect(sharedWith([sam, jo], true)).toBe("Dolo and Dunlop see it");
    expect(sharedWith([sam, { id: "c", name: "Dolo Hill" }], true)).toBe(
      "Dolo Reed and Dolo Hill see it",
    );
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
    const html = markup(
      <LogPage
        head={{ paint: "accent", name: "OnIce Training" }}
        editor={e}
        open={noop}
        pick={noop}
        tabs={null}
        goalie={false}
        openSession={noop}
      />,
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
    const past = markup(
      <LogPage
        head={{ paint: "accent", name: "OnIce Training" }}
        editor={e}
        open={noop}
        pick={noop}
        tabs={null}
        goalie={false}
        openSession={noop}
      />,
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
    const html = markup(
      <SharedPage
        title="OnIce Training"
        editor={e}
        side={null}
        open={noop}
        viewPlan={noop}
        library={noop}
        log={noop}
        start={noop}
        copy={noop}
        back={noop}
        replace
      />,
    );
    // The goalie's plate stands beside the name, on both plans.
    const people = html.match(/<ul class="hone-plan__people">[\s\S]*?<\/ul>/g);
    expect(people).toHaveLength(2);
    expect(people?.[0]).toMatch(/>G<[\s\S]*<b>[^<]*Wu<\/b>/);
    expect(html).toContain("14 min of drills, 4 min for warm-up");
    expect(html.match(/Stop sharing/g)).toHaveLength(1);
    expect(html.match(/Copy to plan/g)).toHaveLength(2);
  });
});

describe("A note for next time", () => {
  it("stands on a saved plan and says who sees it", () => {
    const e = editor({ ...group, drills: [7], note: "Bring more pucks" });
    const html = render(e);
    expect(html).toContain("Bring more pucks");
    expect(html).toContain("Only you see it");
    e.state.plan = null;
    expect(render(e)).not.toContain("Note for next time");
  });
});
