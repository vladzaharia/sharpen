import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { VideoJob } from "../../../../src/team/coaching/video-api";
import type { Desk } from "./api";
import { History } from "./history";

const link = vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
  return vi.fn();
});
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useSearch: () => ({}),
  Link: ({ search }: { search: object }) => {
    link(search);
    return null;
  },
}));

const job: VideoJob = {
  id: "job",
  gameId: "game",
  title: "Bears",
  state: "complete",
  level: "own",
  startsAt: 10,
  created: 100,
  coverage: null,
  error: null,
};

function history(...jobs: VideoJob[]) {
  const desk = {
    guild: "server",
    data: { team: "team", guildId: "server" },
    options: { jobs },
  } as Desk;
  return renderToStaticMarkup(<History desk={desk} />);
}

describe("Rally analysis history", () => {
  it("opens a reviewed goalie clip's game and never links to the latest game by accident", () => {
    link.mockClear();
    history({ ...job, goalieCamera: true, gameId: "older" });
    expect(link).toHaveBeenCalledWith({
      guild: "server",
      team: "team",
      section: "camera",
      game: "older",
    });
    link.mockClear();
    const cameraSessionId = "e".repeat(32);
    history({ ...job, goalieCamera: true, gameId: null, cameraSessionId });
    expect(link).toHaveBeenCalledWith({
      guild: "server",
      team: "team",
      section: "camera",
      detail: cameraSessionId,
    });
    link.mockClear();
    history({ ...job, goalieCamera: true, gameId: null });
    expect(link).not.toHaveBeenCalled();
  });
  it("marks only what is not a normal result and never how the film was read", () => {
    for (const html of [
      history(job),
      history({ ...job, level: "deep", gameId: null }),
    ]) {
      expect(html).not.toContain(">Reviewed<");
      expect(html).toContain('aria-label="More for Bears"');
      expect(html).not.toMatch(
        /sampled|screened|clips?|observations?|frames|1:23|\$|USD/,
      );
    }
    expect(history({ ...job, partial: true })).toContain(">Partly reviewed<");
  });

  it("says when a job waits", () => {
    expect(history({ ...job, state: "running", waiting: true })).toContain(
      "Waiting",
    );
  });

  it("says how far the film was seen when time ran out", () => {
    expect(history({ ...job, coverage: { cut: 125 } })).toContain(
      "Film seen up to 2:05",
    );
    expect(history(job)).not.toContain("Film seen");
  });

  it("has nothing to withdraw before a result, and an empty history says so", () => {
    const html = history({ ...job, state: "reserved" });
    expect(html).toContain("Starting");
    expect(html).not.toContain('aria-label="More for');
    expect(history(job)).toContain('aria-label="More for');
    expect(history()).toContain("No reviews yet");
  });

  it("lists a held goalie clip under To answer", () => {
    const desk = {
      guild: "server",
      data: { team: "team", guildId: "server" },
      options: {
        jobs: [],
        asks: [
          {
            id: "a",
            name: "Gaffney",
            number: 31,
            seconds: 221,
            credits: 1,
            left: 3,
            team: "Ice Owls",
            game: "vs Bears",
            startsAt: Date.UTC(2026, 11, 22, 20) / 1000,
          },
        ],
      },
    } as unknown as Desk;
    const html = renderToStaticMarkup(<History desk={desk} />);
    expect(html).toContain("To answer");
    expect(html).toContain("Gaffney, in goal");
    // The year is named too when the game is far from the clock of the run.
    expect(html).toMatch(/vs Bears, Tue Dec 22(, 2026)?, 4 min/);
    expect(html).toContain(">Answer<");
  });
});
