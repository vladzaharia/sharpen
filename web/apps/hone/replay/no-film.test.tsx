import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Replays } from "./index";

const game = {
  id: "g1",
  game: "1",
  opponent: "Ice Hogs",
  startsAt: Date.UTC(2026, 11, 9, 20),
};
const page = (props: object, replays: object[] = [game]) =>
  renderToStaticMarkup(
    <Replays
      {...({
        data: { hone: true, plus: true, replays, practice: {} },
        staff: false,
        initialGame: "without-film",
        select: () => {},
        onBack: () => {},
        practice: () => {},
        ...props,
      } as unknown as Parameters<typeof Replays>[0])}
    />,
  );
const ways = (html: string) =>
  [...html.matchAll(/<button[^>]*class="button"[^>]*>([^<]*)</g)].map(
    (match) => match[1],
  );

describe("a game without film", () => {
  // The test runner resolves stylesheet and picture imports to nothing.
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  it("sends a player to the team's replays", () => {
    const html = page({});
    expect(html).toContain("No film of this game");
    expect(ways(html)).toEqual(["Team replays"]);
  });
  it("lets a Captain or Alternate add the film", () => {
    expect(ways(page({ staff: true, addFilm: () => {} }))).toEqual([
      "Add film",
    ]);
  });
  it("goes back when the team has no replay at all", () => {
    expect(ways(page({}, []))).toEqual(["Back to Hone+"]);
  });
  it("shows no tools and no ways to watch", () => {
    const html = page({});
    expect(html).not.toMatch(/Full screen|Settings|Skate line|Heat map/);
  });
});
