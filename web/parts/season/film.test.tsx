import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FilmSeason, type SeasonAnswer } from "./film";

const state = vi.hoisted(() => ({
  data: undefined as unknown,
  isError: false,
  keys: [] as unknown[][],
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (query: { queryKey: unknown[] }) => {
    state.keys.push(query.queryKey);
    return { data: state.data, isError: state.isError };
  },
}));
vi.mock("../../offline/read", () => ({
  read: (query: unknown) => query,
}));
vi.mock("../../shell/styles", () => ({ Styles: () => null }));
vi.mock("../../shell/side", () => ({
  Task: ({ title }: { title: string }) => <div data-task={title} />,
}));

const answer = (about: SeasonAnswer["about"], games: number): SeasonAnswer => ({
  about,
  games,
  figures: (about === "team"
    ? ["ready", "change", "spread", "long_wide", "lines", "faceoffs", "other"]
    : ["shift", "rest", "late", "still", "crowd", "sprints", "ice"]
  ).map((id, index) => ({
    id,
    name: id,
    value: index + 1,
    unit: "",
    low: index,
    high: index + 2,
    rank: index,
    moments: [1000],
  })) as unknown as SeasonAnswer["figures"],
});

const draw = (
  data: SeasonAnswer | undefined,
  about: "player" | "team" = "player",
  isError = false,
) => {
  state.data = data;
  state.isError = isError;
  return renderToStaticMarkup(
    <FilmSeason
      app={about === "team" ? "gameday" : "player"}
      about={about}
      guild="guild"
      team="team"
    />,
  );
};

describe("From film over a season", () => {
  it("draws a player's own figures with the count of games", () => {
    const html = draw(answer("player", 5));
    expect(html).toContain("From film");
    expect(html).toContain("5 games on film");
    expect(html).toContain("All figures");
  });

  it("draws the team's figures", () => {
    const html = draw(answer("team", 2), "team");
    expect(html).toContain("2 games on film");
    expect(state.keys.at(-1)).toContain("gameday");
  });

  it("shows the six with no spread under them", () => {
    const html = draw(answer("player", 5));
    expect(html.match(/<small>/g)).toHaveLength(6);
    expect(html).not.toContain("In each game");
  });

  it("is not there with fewer than two games", () => {
    expect(draw(answer("player", 1))).toBe("");
    expect(draw(answer("player", 0))).toBe("");
  });

  it("is not there without an answer", () => {
    expect(draw(undefined)).toBe("");
    expect(draw(answer("player", 5), "player", true)).toBe("");
  });

  it("never shows an answer about somebody else", () => {
    expect(draw(answer("team", 5), "player")).toBe("");
  });
});
