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
  it("separates footage samples from reviewed clips, including reviews with no retained clip", () => {
    const html = history({ ...job, coverage: { ...coverage, screening } });
    expect(html).toContain("1:23 screened");
    expect(html).toContain("3 clips reviewed (18.5 s) · 3 observations");
    expect(html.match(/reviewed/gi)).toHaveLength(1);
    expect(html).toContain("Withdraw");
    expect(html).not.toMatch(/frames|2 clips|sampled|windows|audited|\$|USD/);
  });

  it("says when a job waits and when only some of the plays were reviewed", () => {
    expect(
      history({ ...job, state: "running", waiting: true, coverage: null }),
    ).toContain("Waiting");
    const html = history({
      ...job,
      partial: true,
      coverage: { ...coverage, offered: 12, screening },
    });
    expect(html).toContain(">Partly reviewed<");
    expect(html).toContain("3 of 12 clips reviewed (18.5 s)");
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

  it("uses singulars and keeps a short review distinct from zero", () => {
    const html = history({
      ...job,
      clips: 1,
      seen: 1,
      coverage: {
        ...coverage,
        seconds: 1,
        sampledFrames: 5,
        intervals: [{ start: 0, end: 1 }],
        screening: {
          windows: 1,
          frames: 1,
          reviewed: 1,
          reviewedFrames: 3,
          reviewedSeconds: 0.4,
          audited: 0,
        },
      },
    });
    expect(html).toContain("1 s screened");
    expect(html).toContain("1 clip reviewed (0.4 s) · 1 observation<");
  });

  it("distinguishes screening alone from clips reviewed without observations", () => {
    const empty = { ...job, clips: 0, seen: 0 };
    const html = history({
      ...empty,
      coverage: {
        ...coverage,
        screening: {
          ...screening,
          reviewed: 0,
          reviewedFrames: 0,
          reviewedSeconds: 0,
          audited: 0,
        },
      },
    });
    expect(html).toContain("1:23 screened");
    expect(html).toContain("0 clips reviewed · 0 observations");
    expect(html).not.toContain(">Reviewed<");
    expect(
      history({ ...empty, coverage: { ...coverage, screening } }),
    ).toContain("3 clips reviewed (18.5 s) · 0 observations");
  });

  it("shows only newly reviewed clips when upgrading existing scouting footage", () => {
    const deep = { ...job, level: "deep", gameId: null } as const;
    const html = history(
      { ...deep, id: "first", clips: 0, seen: 0, additionalReviews: 1 },
      { ...deep, id: "second", additionalReviews: 3 },
    );
    expect(html).toContain("1 additional clip reviewed · 0 observations");
    expect(html).toContain("3 additional clips reviewed · 3 observations");
    expect(html).not.toMatch(/screened|sampled|1:23|\$|USD|>Reviewed</);
  });

  it("preserves the original labels for older jobs in the same list", () => {
    const html = history(
      job,
      {
        ...job,
        id: "old",
        clips: 1,
        seen: 1,
        coverage: { ...coverage, mode: "clips" },
      },
      { ...job, id: "new", coverage: { ...coverage, screening } },
    );
    expect(html).toContain("1:23 sampled · 2 clips · 3 observations");
    expect(html).toContain("1:23 sampled · 1 clip · 1 observation<");
    expect(html.match(/>Reviewed</g)).toHaveLength(2);
    expect(html.match(/1:23 screened/g)).toHaveLength(1);
  });

  it("shows whole screened minutes and never credits a missing pass", () => {
    const full = {
      ...coverage,
      seconds: 4500,
      sampledFrames: 22500,
      intervals: [{ start: 0, end: 4500 }],
      screening: { ...screening, frames: 4500, windows: 563 },
    };
    expect(history({ ...job, coverage: full })).toContain("75 min screened");
    expect(
      history({
        ...job,
        coverage: { ...full, screening: { ...screening, frames: 0 } },
      }),
    ).not.toContain("75 min screened");
  });

  it("does not invent counts for an absent result or an empty history", () => {
    const html = history({ ...job, state: "reserved", coverage: null });
    expect(html).toContain("Starting");
    expect(html).not.toMatch(/screened|sampled|clips reviewed|observations/);
    expect(history()).toContain("No reviews yet.");
  });
});
