import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HubData } from "../data";
import { FilmPlace } from "./doors";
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
const markup = (of: HubData, staff = false, Part = FilmPlace) => {
  const props = { data: of, staff, go: () => {}, onClose: () => {} };
  return renderToStaticMarkup(
    <Part {...(props as unknown as Parameters<typeof Library>[0])} />,
  );
};
const guide = (html: string) =>
  html.match(
    /<a [^>]*href="([^"]*)"[^>]*>(?:<svg.*?<\/svg>)?Hone\+ guide/,
  )?.[1];

describe("The Hone+ guide among the film and reviews", () => {
  it("leads a player and a captain each to their own guide", () => {
    expect(guide(markup(data()))).toMatch(/\/hone\+\/player$/);
    expect(guide(markup(data(), true))).toMatch(/\/hone\+\/captain$/);
  });
  it("is not there without Hone+", () => {
    expect(markup(data({ plus: false }))).not.toContain("Hone+ guide");
  });
  it("leaves the library to the drills", () => {
    const html = markup(data(), true, Library);
    expect(html).toContain("Goalie drills");
    expect(html).not.toMatch(/Hone\+ guide|Team findings|Scouting/);
  });
});
