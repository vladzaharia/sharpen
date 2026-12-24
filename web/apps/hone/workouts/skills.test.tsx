import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StageContext } from "../../../shell/stage";
import { Skills } from "./skills";

vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("./workouts.css?url", () => ({ default: "/workouts.css" }));

const nothing = () => {};
const stage = {
  setTop: nothing,
  setLit: nothing,
  setQuiet: nothing,
  name: nothing,
  arrive: nothing,
};

/** The button with the figure at the top of the page. */
function figure() {
  const yes = async () => true;
  const html = renderToStaticMarkup(
    <StageContext value={stage}>
      <Skills
        {...{ role: "skater" as const }}
        state={{ saved: [], log: [] }}
        busy={false}
        send={yes}
        change={yes}
        open={nothing}
        back={nothing}
        browse={nothing}
        editRoutine={nothing}
        filters={{}}
        filter={nothing}
        ice={nothing}
      />
    </StageContext>,
  );
  return html.match(/<button[^>]*hone-workouts__turntable[^>]*>/)?.[0];
}

describe("The figure at the top of Skills", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("is a way to a page, with one name and no pressed state", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    expect(figure()).not.toContain("aria-pressed");
    expect(figure()).toMatch(/aria-label="[^",]+"/);
  });
});
