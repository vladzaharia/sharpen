import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { activity } from "../../../src/training/practice";
import { StageContext } from "../../shell/stage";
import { DrillPage } from "./drill-page";
import { draftOf } from "./practice/session";

const noop = () => {};
vi.mock("./drill-page.css?url", () => ({ default: "/drill-page.css" }));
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

function page(i: number, people: number, goalie: boolean) {
  return renderToStaticMarkup(
    <StageContext
      value={{
        setTop: noop,
        setLit: noop,
        setQuiet: noop,
        name: noop,
        arrive: noop,
      }}
    >
      <DrillPage
        choice={{ i, x: activity(i, people, goalie) }}
        editor={{
          state: {
            revision: 1,
            self: null,
            roster: [],
            priorities: [],
            favorites: [6],
            plan: null,
            shared: [],
            log: [],
          },
          staff: false,
          busy: false,
          send: async () => false,
        }}
        actions={{ plan: draftOf(null), toggle: noop, open: noop, busy: false }}
        back={noop}
        select={noop}
        start={noop}
        viewPlan={noop}
      />
    </StageContext>,
  );
}

describe("The page of one drill", () => {
  it("keeps the selected setup, gear and safety beside one rink", () => {
    for (const [i, n, net] of [
      [0, 2, false],
      [6, 1, false],
      [6, 2, true],
      [31, 3, true],
      [39, 3, false],
    ] as const) {
      const x = activity(i, n, net);
      const html = page(i, n, net);
      expect(html.match(/<h1/g)).toHaveLength(1);
      for (const word of [x.players, x.gear, x.space[1], x.fix, x.target])
        expect(html).toContain(word);
      expect(html).toContain("<ol");
      expect(html).toContain(`${x.minutes} min`);
      expect(html).toContain("Start drill");
      expect(html).toContain("Add to plan");
      expect(html).toContain("Videos and guides");
    }
  });

  it("keeps a saved solo shot separate from the paired catch", () => {
    const solo = page(6, 1, false);
    expect(solo).toContain(">Saved<");
    expect(solo).toContain("t=54s");
    expect(solo).not.toContain("t=172s");
    expect(page(6, 2, false)).toContain("t=172s");
    expect(page(6, 2, true)).not.toContain(">Solo<");
  });
});
