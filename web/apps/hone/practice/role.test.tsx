import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Opportunity } from "../../../../src/team/coaching/learning-types";
import { sessionCode } from "../../../../src/team/coaching/lesson-links";
import { topicLesson } from "../../../../src/team/coaching/lessons";
import type { IcePlan } from "../../../../src/team/coaching/practice-api";
import { StageContext } from "../../../shell/stage";
import { Practice } from "./index";
import { draftOf } from "./session";

vi.mock("./practice.css?url", () => ({ default: "/practice.css" }));
vi.mock("../plan.css?url", () => ({ default: "/plan.css" }));
vi.mock("../runner.css?url", () => ({ default: "/runner.css" }));
vi.mock("../library.css?url", () => ({ default: "/library.css" }));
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
vi.mock("./session", async (load) => {
  const session = await load<typeof import("./session")>();
  return { ...session, draftOf: vi.fn(session.draftOf) };
});

const plan: IcePlan = {
  people: 3,
  goalie: true,
  minutes: 30,
  basics: false,
  small: false,
  participants: [],
  drills: [7, 31],
};

const noop = () => {};
const stage = {
  setTop: noop,
  setLit: noop,
  setQuiet: noop,
  name: noop,
  arrive: noop,
};

type Props = ComponentProps<typeof Practice>;
function open(
  start: Props["start"],
  options: Pick<Props, "detail" | "learning" | "skills" | "goalie"> & {
    staff?: boolean;
    plus?: boolean;
  } = {},
  saved: IcePlan | null = null,
) {
  vi.mocked(draftOf).mockClear();
  const html = renderToStaticMarkup(
    <StageContext value={stage}>
      <Practice
        plus
        staff={false}
        busy={false}
        start={start}
        goalie={false}
        {...options}
        state={{
          plan: saved,
          log: [],
          roster: [],
          shared: [],
          self: null,
          favorites: [],
          revision: 0,
          priorities: [],
        }}
        send={async () => false}
        onBack={() => {}}
      />
    </StageContext>,
  );
  // A direct lesson has no tabs until logging. The same library role
  // initializes the planner, even when a saved plan overrides its defaults.
  const call = vi.mocked(draftOf).mock.calls.find((args) => args.length === 3);
  // A big line may be cut in two: it still reads as one.
  return {
    html,
    words: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "),
    goalie: call?.[2],
  };
}

describe("Practice library on return from a lesson", () => {
  it("keeps the pages of a team without Hone+", () => {
    const basic = { plus: false };
    const page = open("onice", basic).html;
    expect(page).toContain("hone-library__top");
    expect(page).not.toContain("hone-head");
    expect(open("onice", { ...basic, goalie: true }).html).not.toContain(
      "hone-library__planfoot",
    );
    // The plan is a page there, with every way on.
    const { html } = open("plan", basic, plan);
    for (const words of ["Training log", "Shared plans", "Start session"])
      expect(html).toContain(words);
    expect(html).not.toContain("hone-library__planfoot");
  });
  it("keeps team practice and redirects retired staff log shortcuts", () => {
    for (const entry of ["onice", "log"] as const) {
      const { html } = open(entry, { staff: true, detail: "log" });
      expect(html).toContain("OnIce Training");
      expect(html).toContain("34 sessions");
      expect(html).not.toMatch(
        />Log<|Training log|Nothing logged|TrainAway|Watch/,
      );
    }
    expect(open("onice", { detail: "log" }).words).toContain("Nothing logged");
    expect(open("plan", { staff: true }, plan).html).toContain("Start session");
    expect(open("plan", { staff: true }, plan).html).not.toContain(
      "Training log",
    );
    // The plan is a sheet over the last tab, behind the bar at the foot.
    expect(open("plan", {}, plan).words).toContain("My plan");
    expect(open("plan", { staff: true }, plan).words).toContain("Group plan");
  });
  it("uses the exact setup of a drill shared by skaters and goalies", () => {
    const direct = open(
      7,
      { detail: "3g" },
      { ...plan, goalie: false, drills: [7] },
    );
    expect(direct.html).toContain("Post to angle");
    expect(direct.goalie).toBe(true);
    expect(open(7, { detail: "2s" }, plan).goalie).toBe(false);
    expect(open(7, {}, plan).goalie).toBe(true);
    expect(open(7, { detail: "4g" }).words).toContain("Drill not found");
  });

  it("follows a direct preset independently of the saved plan", () => {
    expect(open("sessions", { detail: "11" }).goalie).toBe(true);
    expect(open("sessions", { detail: "0" }, plan).goalie).toBe(false);
    expect(open("sessions", { detail: "011" }).goalie).toBe(false);
  });

  it("resolves a guided session only from the current lesson", () => {
    const lesson = topicLesson("goalieSet");
    if (!lesson) throw new Error("Expected goalie lesson");
    const card: Opportunity = {
      id: "set",
      source: "personal",
      role: "goalie",
      title: "Set at release",
      samples: [],
      lesson,
    };
    const detail = sessionCode(lesson);
    const guided = open("sessions", { detail, learning: { cards: [card] } });
    expect(guided.html).toContain("Start session");
    expect(guided.goalie).toBe(true);
    const missing = open("sessions", { detail, learning: { cards: [] } });
    expect(missing.words).toContain("Session not found");
    expect(missing.goalie).toBe(false);
  });

  it("uses the active skate without changing ordinary OnIce landings", () => {
    expect(open("skate", {}, plan).goalie).toBe(true);
    expect(open("onice", {}, plan).html).toContain("34 sessions");
    expect(open("onice", { goalie: true }).html).toContain("21 sessions");
    expect(open("library", {}, plan).html).toContain("36 drills");
    expect(open("library", { goalie: true }).html).toContain("36 drills");
  });

  it("restores the selected role and search when returning from a skill", () => {
    const skills = { role: "goalie" as const, query: "Post play" };
    const view = open("onice", { skills });
    expect(view.html).toContain("OnIce Training");
    expect(view.html).toContain('value="Post play"');
    expect(
      open("onice", { goalie: true, skills: { role: "skater" } }).html,
    ).toContain("40 skills");
  });
});
