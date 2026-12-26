import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Replays } from "./index";
import { NoFilm } from "./room";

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
  it("lists the other games, and a row leads to its game", () => {
    expect(page({})).toContain("Other games");
    const select = vi.fn();
    const tree = NoFilm({
      view: "empty",
      heading: {
        name: "Game film",
        back: () => {},
        games: [{ id: "g1", name: "Ice Hogs" }],
        select,
      },
      children: null,
    });
    const find = (node: unknown): (() => void) | undefined => {
      if (Array.isArray(node)) return node.map(find).find(Boolean);
      const element = node as {
        type?: unknown;
        props?: { onClick?: () => void; children?: unknown };
      };
      if (element?.type === "button") return element.props?.onClick;
      return element?.props && find(element.props.children);
    };
    find(tree)?.();
    expect(select).toHaveBeenCalledWith("g1");
  });
  it("has no list without other games", () => {
    expect(page({}, [])).not.toContain("Other games");
  });
  it("shows no tools and no ways to watch", () => {
    const html = page({});
    expect(html).not.toMatch(/Full screen|Settings|Skate line|Heat map/);
  });
});
