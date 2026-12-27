import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../client";
import { FilmSeason, type SeasonAnswer } from "./film";

const state = vi.hoisted(() => ({
  data: undefined as unknown,
  isError: false,
  isPaused: false,
  keys: [] as unknown[][],
  asked: [] as boolean[],
  again: undefined as unknown,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (query: { queryKey: unknown[]; enabled: boolean }) => {
    state.again = query;
    state.keys.push(query.queryKey);
    state.asked.push(query.enabled);
    return {
      data: state.data,
      isError: state.isError,
      isPaused: state.isPaused,
    };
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
  {
    isError = false,
    isPaused = false,
    onFilm = 5 as number | undefined,
    waiting = false,
  } = {},
) => {
  state.data = data;
  state.isError = isError;
  state.isPaused = isPaused;
  return renderToStaticMarkup(
    <FilmSeason
      app={about === "team" ? "gameday" : "player"}
      about={about}
      guild="guild"
      team="team"
      onFilm={onFilm}
      waiting={waiting}
    />,
  );
};

/** The answer with some figures not seen enough. */
const unseen = (from: SeasonAnswer, ...ids: string[]): SeasonAnswer => ({
  ...from,
  figures: from.figures.map((row) =>
    ids.includes(row.id) ? { ...row, value: null, why: "few" as const } : row,
  ),
});
const tiles = (html: string) =>
  [...html.matchAll(/<small>(.*?)<\/small>/g)].map((match) => match[1]);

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
    expect(tiles(html)).toHaveLength(6);
    expect(html).not.toContain("In each game");
  });

  it("holds its place from the page's count until the figures come", () => {
    const html = draw(undefined, "player", { onFilm: 4 });
    expect(html).toContain("From film");
    expect(html).toContain("4 games on film");
    expect(html).toContain('aria-busy="true"');
    expect(tiles(html)).toHaveLength(6);
    expect(html).not.toContain("<button");
    expect(state.asked.at(-1)).toBe(true);
  });

  it("is not asked for and not there without two games in the page's answer", () => {
    for (const onFilm of [undefined, 0, 1]) {
      state.asked.length = 0;
      state.data = answer("player", 5);
      const html = renderToStaticMarkup(
        <FilmSeason
          app="player"
          about="player"
          guild="guild"
          team="team"
          onFilm={onFilm}
        />,
      );
      expect(html).toBe("");
      expect(state.asked).toEqual([false]);
    }
  });

  it("goes when the figures count fewer than two games", () => {
    expect(draw(answer("player", 1))).toBe("");
    expect(draw(answer("player", 0))).toBe("");
  });

  it("goes when the figures cannot be had", () => {
    expect(draw(undefined, "player", { isError: true })).toBe("");
    expect(draw(undefined, "player", { isPaused: true })).toBe("");
  });

  it("holds its place with no count while the page shows another season", () => {
    const html = draw(answer("player", 5), "player", { waiting: true });
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("games on film");
    expect(state.asked.at(-1)).toBe(false);
  });

  it("never shows an answer about somebody else", () => {
    expect(draw(answer("team", 5), "player")).toBe("");
  });

  it("gives the place of a figure without a number to the next one", () => {
    const html = draw(unseen(answer("player", 5), "rest"));
    expect(tiles(html)).toEqual([
      "shift",
      "late",
      "still",
      "crowd",
      "sprints",
      "ice",
    ]);
    expect(html).not.toContain("Not enough seen");
  });

  it("has fewer places with fewer figures", () => {
    const html = draw(unseen(answer("player", 5), "rest", "late", "ice"));
    expect(tiles(html)).toEqual(["shift", "still", "crowd", "sprints"]);
  });

  it("asks again quietly when the server has no place free", () => {
    draw(undefined);
    const { retry, retryDelay } = state.again as {
      retry: (failed: number, error: Error) => boolean;
      retryDelay: (failed: number, error: Error) => number;
    };
    const full = new ApiError("Busy", 503, 7_000);
    // Until it gives up the query is not failed, so the places stand.
    expect([0, 1, 2, 3].map((failed) => retry(failed, full))).toEqual([
      ...[true, true, true, false],
    ]);
    expect(retryDelay(0, full)).toBe(7_000);
    for (const status of [403, 404, 500])
      expect(retry(0, new ApiError("No", status))).toBe(false);
  });

  it("calls the dots Faceoffs in the section", () => {
    const team = answer("team", 3);
    team.figures = team.figures.map((row) =>
      row.id === "faceoffs" ? { ...row, name: "Faceoffs by dot" } : row,
    );
    const html = draw(team, "team");
    expect(tiles(html)).toContain("Faceoffs");
    expect(html).not.toContain("by dot");
  });
});
