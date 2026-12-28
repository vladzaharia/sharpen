import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { activity } from "../../../../src/training/practice";
import { drillBlock } from "./drill";

vi.mock("../drill-page.css?url", () => ({ default: "/drill-page.css" }));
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
vi.stubGlobal("matchMedia", () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
}));

const lead = { i: 0, x: activity(0, 2, false) };
function markup(busy: boolean) {
  const props = {
    data: { practice: { favorites: [], plan: null }, learning: {} },
    staff: false,
    go: () => {},
    send: async () => true,
    busy,
    selection: {
      lead,
      more: [],
      paired: true,
      coach: {
        suggested: false,
        study: {
          id: "s",
          title: "Gap control",
          source: "play",
          samples: [],
        },
      },
    },
  } as unknown as Parameters<typeof drillBlock>[0];
  return renderToStaticMarkup(<>{drillBlock(props, 0, () => {})?.children}</>);
}
const button = (html: string, word: string) =>
  html
    .match(/<button.*?<\/button>/g)
    ?.find((b) => b.replace(/<[^>]+>/g, "").trim() === word);

describe("The drill on the training home", () => {
  it("holds Save back while another change is saving", () => {
    expect(button(markup(true), "Save")).toContain("disabled");
    expect(button(markup(false), "Save")).not.toContain("disabled");
  });
  it("shows that the row it comes from can be pressed", () => {
    expect(markup(false)).toMatch(/Gap control.*lucide-chevron-right/);
  });
});
