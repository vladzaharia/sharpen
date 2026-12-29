import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HubData } from "../data";
import { Library } from "./library";

vi.mock("../film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("../film/clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("../replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("../film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("../film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("../lesson/lesson.css?url", () => ({ default: "/lesson.css" }));
vi.mock("../../../shell/side", () => ({
  Task: ({ children }: { children: unknown }) => children,
}));

const data = (more: Partial<HubData> = {}) =>
  ({
    team: "t",
    hone: true,
    plus: true,
    practice: { shared: [], log: [], favorites: [], priorities: [] },
    ...more,
  }) as unknown as HubData;
describe("The drills of a team without Hone+", () => {
  it("has the ways to train under them", () => {
    const props = {
      data: data(),
      staff: true,
      go: () => {},
      onClose: () => {},
    };
    const html = renderToStaticMarkup(
      <Library {...(props as unknown as Parameters<typeof Library>[0])} />,
    );
    expect(html).toContain("Goalie drills");
    expect(html).toContain("Group plan");
    expect(html).not.toMatch(/Hone\+ guide|Reviews|Scouting/);
  });
});
