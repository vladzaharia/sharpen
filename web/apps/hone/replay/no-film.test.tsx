import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Replays } from "./index";
import { GoneFilm, NoFilm } from "./room";

const game = {
  id: "g1",
  game: "1",
  opponent: "Ice Hogs",
  startsAt: Date.UTC(2026, 11, 9, 20) / 1000,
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
  [
    ...html.matchAll(
      /<button[^>]*class="button[^"]*"[^>]*>(?:<[^>]*>)*([^<]*)</g,
    ),
  ].map((match) => match[1]);

describe("a game without film", () => {
  // The test runner resolves stylesheet and picture imports to nothing.
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  it("sends a player to the team's replays", () => {
    const html = page({});
    // The large line is set in two.
    expect(html.replace(/<[^>]*>/g, "")).toContain("No film of this game");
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
    const heading = {
      name: "Game film",
      back: () => {},
      games: [
        {
          id: "g1",
          name: "Wed Dec 9, Ice Hogs",
          opponent: "Ice Hogs",
          startsAt: game.startsAt,
          ice: false,
        },
      ],
      select,
    };
    type Node = {
      type?: unknown;
      props?: { onClick?: () => void; open?: Node; children?: unknown };
    };
    // The list is a component of its own, so the walk opens it too.
    const find = (node: unknown): (() => void) | undefined => {
      if (Array.isArray(node)) return node.map(find).find(Boolean);
      const element = node as Node;
      if (
        typeof element?.type === "function" &&
        element.type.name === "OtherGames"
      )
        return find(
          (element.type as (props: unknown) => unknown)(element.props),
        );
      if (element?.props?.open) return element.props.open.props?.onClick;
      return element?.props && find(element.props.children);
    };
    find(NoFilm({ view: "empty", heading, children: null }))?.();
    expect(select).toHaveBeenCalledWith("g1");
  });
  it("rows name the opponent and lead with its day", () => {
    const html = page({});
    expect(html).toContain("list-row__dated");
    expect(html).toContain("list-row__chevron");
    expect(html).toContain("Ice Hogs");
  });
  it("gives an ice session no crest", () => {
    const session = { ...game, sessionId: "s", opponent: "Drop-in, Rink" };
    expect(page({}, [game])).toContain('class="crest');
    expect(page({}, [session])).not.toContain('class="crest');
  });
  it("says it as every empty page does", () => {
    const html = page({});
    expect(html).toContain("empty--poster");
    expect(html).not.toContain("hone-glass__stage");
  });
  it("has no list without other games", () => {
    expect(page({}, [])).not.toContain("Other games");
  });
  it("shows no tools and no ways to watch", () => {
    const html = page({});
    expect(html).not.toMatch(/Full screen|Settings|Skate line|Heat map/);
  });
  it("says a film that is gone, with the way to its list", () => {
    const heading = {
      name: "Wed Dec 9, Ice Hogs",
      back: () => {},
      game: "gone",
      games: [{ ...game, id: "gone" }, game],
      select: () => {},
    } as unknown as NonNullable<Parameters<typeof GoneFilm>[0]["heading"]>;
    const words = (html: string) => html.replace(/<[^>]*>/g, "");
    const html = renderToStaticMarkup(<GoneFilm heading={heading} />);
    expect(words(html)).toContain("Film not found");
    expect(ways(html)).toEqual(["Game replays"]);
    expect(
      ways(renderToStaticMarkup(<GoneFilm heading={heading} session />)),
    ).toEqual(["Scrimmages"]);
    expect(
      ways(
        renderToStaticMarkup(<GoneFilm heading={{ ...heading, games: [] }} />),
      ),
    ).toEqual(["Back to Hone+"]);
    expect(renderToStaticMarkup(<GoneFilm />)).toContain("Film not found");
  });
});
