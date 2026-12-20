import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { activity } from "../../../../src/training/practice";
import { Detail } from "./drill";
import { draftOf, type Editor, type Skate } from "./session";
import { TimedSkate } from "./skate";

vi.mock("./drill.css?url", () => ({ default: "/drill.css" }));
vi.mock("../lesson/lesson.css?url", () => ({ default: "/lesson.css" }));

const roster = ["Ari", "Lee", "Jo"].map((name) => ({ id: name, name }));
const editor: Editor = {
  state: {
    revision: 1,
    self: roster[0] ?? null,
    roster,
    priorities: [],
    favorites: [6],
    plan: null,
    shared: [],
    log: [],
  },
  staff: false,
  busy: false,
  send: async () => false,
};
const noop = () => {};

function detail(i: number, people: number, goalie: boolean) {
  return renderToStaticMarkup(
    <Detail
      choice={{ i, x: activity(i, people, goalie) }}
      editor={editor}
      actions={{ plan: draftOf(null), toggle: noop, open: noop, busy: false }}
      back={noop}
      select={noop}
      start={noop}
      viewPlan={noop}
    />,
  );
}

function skate(drills: number[], extra: Partial<Skate> = {}) {
  return renderToStaticMarkup(
    <TimedSkate
      editor={editor}
      skate={{
        drills,
        goalie: false,
        people: 3,
        participants: roster.map((p) => p.id),
        ...extra,
      }}
      back={noop}
      logged={noop}
    />,
  );
}

describe("Drill detail", () => {
  it("keeps the selected setup, gear and safety beside one rink", () => {
    for (const [i, n, net] of [
      [0, 2, false],
      [6, 1, false],
      [6, 2, true],
      [31, 3, true],
      [39, 3, false],
    ] as const) {
      const x = activity(i, n, net);
      const html = detail(i, n, net);
      expect(html.match(/class="hone-lesson"/g)).toHaveLength(1);
      expect(html).toContain(x.players);
      expect(html).toContain(x.gear);
      expect(html).toContain(x.space[1]);
      expect(html).toContain(x.fix);
      expect(html).toContain(x.target);
      expect(html).toContain("<ol");
      expect(html).toContain(`${x.minutes} min</span>`);
      expect(html).toContain("Start drill</button>");
      expect(html.indexOf("Start drill")).toBeLessThan(
        html.indexOf('class="hone-lesson"'),
      );
      expect(html).toContain("Add to plan");
      expect(html).toContain("Videos and guides");
    }
  });

  it("keeps a saved solo shot separate from the paired catch", () => {
    const solo = detail(6, 1, false);
    expect(solo).toContain("Unsave drill");
    expect(solo).toContain("Compare the full play");
    expect(solo).toContain("t=54s");
    expect(solo).not.toContain("t=172s");
    expect(detail(6, 2, false)).toContain("t=172s");
    expect(detail(6, 2, true)).not.toContain(">Solo<");
  });
});

describe("On-ice timer", () => {
  it("identifies the current drill, its duration and the next setup", () => {
    const html = skate([31, 7], { goalie: true });
    expect(html).toContain("Drill 1 of 2");
    expect(html).toContain("8:00");
    expect(html).toContain('role="timer"');
    expect(html).toContain("<progress");
    expect(html).toContain("Next · Post to angle");
    expect(html).toContain("G · Goalie");
    expect(html).toContain("Switch roles");
    expect(html).toContain("Complete drill");
  });

  it("keeps long routes single file and separate stations parallel", () => {
    const lane = skate([16]);
    expect(lane).toContain("One skater at a time.");
    expect(lane.match(/Wait outside</g)).toHaveLength(2);
    expect(lane).toContain("Switch roles");
    const parallel = skate([8]);
    expect(parallel).toContain("With one puck, take turns.");
    expect(parallel).not.toContain("Switch roles");
  });

  it("withholds controls and names for revoked or invalid sessions", () => {
    for (const html of [skate([31]), skate([8], { shareId: "revoked" })]) {
      expect(html).toContain("Session unavailable");
      expect(html).not.toMatch(/Ari|Start timer|Complete drill/);
    }
  });
});
