import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  Coverage,
  VideoJob,
} from "../../../../src/team/coaching/video-api";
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

const coverage: Coverage = {
  complete: false,
  mode: "full",
  seconds: 83,
  sampledFrames: 415,
  intervals: [{ start: 0, end: 83 }],
};
const screening = {
  windows: 11,
  frames: 83,
  reviewed: 3,
  reviewedFrames: 15,
  reviewedSeconds: 18.5,
  audited: 1,
};
const job: VideoJob = {
  id: "job",
  gameId: "game",
  title: "Bears",
  state: "complete",
  level: "own",
  startsAt: 10,
  created: 100,
  clips: 2,
  seen: 3,
  coverage,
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
  it("says the outcome and never how the film was read", () => {
    const read = { ...coverage, offered: 12, screening };
    for (const html of [
      history({ ...job, coverage: { ...coverage, mode: "clips" } }),
      history({ ...job, coverage: read }),
      history({ ...job, level: "deep", gameId: null, additionalReviews: 3 }),
    ]) {
      expect(html).toContain(">Reviewed<");
      expect(html).toContain('aria-label="More for Bears"');
      expect(html).not.toMatch(
        /sampled|screened|clips?|observations?|frames|1:23|\$|USD/,
      );
    }
    expect(history({ ...job, partial: true, coverage: read })).toContain(
      ">Partly reviewed<",
    );
  });

  it("says when a job waits", () => {
    expect(
      history({ ...job, state: "running", waiting: true, coverage: null }),
    ).toContain("Waiting");
  });

  it("says how far the film was seen when time ran out", () => {
    // Another camera was seen whole: the text is about the one cut short.
    const intervals = [{ start: 0, end: 600 }];
    const html = history({
      ...job,
      coverage: { ...coverage, intervals, cut: 125 },
    });
    expect(html).toContain("Film seen up to 2:05");
    expect(history({ ...job, coverage })).not.toContain("Film seen");
  });

  it("has nothing to withdraw before a result, and an empty history says so", () => {
    const html = history({ ...job, state: "reserved", coverage: null });
    expect(html).toContain("Starting");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>/);
    expect(history(job)).not.toMatch(/<button[^>]*disabled=""[^>]*>/);
    expect(history()).toContain("No reviews yet.");
  });
});
