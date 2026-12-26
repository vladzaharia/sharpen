import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AdminState } from "../../../src/team/coaching/service";
import type {
  VideoJob,
  VideoUsage,
} from "../../../src/team/coaching/video-api";
import {
  checkedSettings,
  HonePlus,
  HoneUsage,
  rankingChoices,
} from "./team-film";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://office.example/teams/t"));
});

const usage: VideoUsage = {
  teamId: "t",
  month: "2030-01",
  enabled: true,
  livebarn: true,
  upload: true,
  used: { footageMinutes: 240, downloads: 4, downloadMinutes: 120 },
  remaining: { footageMinutes: 360, downloads: 6, downloadMinutes: 180 },
};
const privateTerms =
  /\$|USD|budget|cost|charge|credit|paid|price|OpenAI|Anthropic/i;

const renderUsage = (data?: VideoUsage, jobs?: VideoJob[]) =>
  renderToStaticMarkup(
    <HoneUsage usage={data} jobs={jobs} refresh={vi.fn()} refreshing={false} />,
  );

describe("Front Office team analysis", () => {
  it("shows only the switch while Hone+ is off", () => {
    const html = renderToStaticMarkup(
      <HonePlus
        guild="g"
        team="t"
        on={false}
        busy={false}
        blocked={false}
        change={vi.fn()}
        film={false}
        changeFilm={vi.fn()}
      />,
    );
    expect(html).toContain("Hone+");
    expect(html).not.toContain("Video usage");
  });

  it("uses only the current tier’s sources in both directions of a change", () => {
    const settings: AdminState = {
      hone: true,
      plus: false,
      revision: 3,
      disabled: ["chemistry", "video"],
    };
    expect(rankingChoices({ ...settings, hone: false })).toEqual([]);
    const ordinary = rankingChoices(settings);
    expect(ordinary.map(({ id }) => id)).toEqual([
      "production",
      "skillCover",
      "chemistry",
      "equalTime",
    ]);
    expect(
      ordinary.find(({ id }) => id === "production")?.change(false),
    ).toEqual(["production", "chemistry"]);
    expect(ordinary.find(({ id }) => id === "chemistry")?.change(true)).toEqual(
      [],
    );
    const plus = rankingChoices({ ...settings, plus: true });
    expect(plus.find(({ id }) => id === "video")?.checked).toBe(false);
    expect(plus.find(({ id }) => id === "matchup")?.change(false)).toEqual([
      "chemistry",
      "video",
      "matchup",
    ]);
  });

  it("checks guild and team before accepting settings or recent activity", () => {
    const settings = {
      guildId: "g",
      csrf: "test",
      hone: true,
      plus: true,
      revision: 1,
      disabled: [],
    };
    const result = { ...settings, usage, jobs: [] };
    expect(checkedSettings(result, "g", "t")).toBe(result);
    expect(checkedSettings(settings, "g", "t")).toBe(settings);
    expect(() => checkedSettings(result, "other", "t")).toThrow(
      "Team unavailable.",
    );
    expect(() => checkedSettings(result, "g", "other")).toThrow(
      "Team unavailable.",
    );
    expect(() => checkedSettings({ ...settings, jobs: [] }, "g", "t")).toThrow(
      "Team unavailable.",
    );
  });

  it("shows the Pacific month and the server's usage without a quota", () => {
    const html = renderUsage(usage, []);
    expect(html).toContain("January 2030 · PT");
    expect(html).toContain("Uploads and LiveBarn");
    expect(html).toContain("Video</dt><dd>240 min");
    expect(html).toContain("Recording blocks</dt><dd>4<");
    expect(html).toContain("Recording</dt><dd>120 min");
    expect(html).toContain("No analysis yet");
    expect(html).not.toMatch(/left|allowance|quota/i);
    expect(html).not.toMatch(privateTerms);
  });

  it("keeps prior usage when analysis is off and hides stale sources", () => {
    expect(renderUsage()).toContain("load video usage");
    const html = renderUsage({ ...usage, enabled: false });
    expect(html).toContain("Video analysis is off");
    expect(html).not.toMatch(/Comes from|Uploads|LiveBarn/);
    expect(html).toContain("240 min");
    expect(html).not.toMatch(privateTerms);
    const exhausted = renderUsage({
      ...usage,
      upload: false,
      livebarn: false,
      remaining: { footageMinutes: 0, downloads: 0, downloadMinutes: 0 },
    });
    expect(exhausted).toContain("No video sources available");
    expect(exhausted).toContain("blocks</dt><dd>4<");
    expect(exhausted).toContain("120 min");
  });

  it("shows only levels, outcomes and Pacific timestamps for the eight newest requests", () => {
    const jobs = Array.from(
      { length: 9 },
      (_, i): VideoJob => ({
        id: String(i),
        gameId: null,
        title: "Hidden title",
        error: "Hidden error",
        state: i === 8 ? "uncertain" : "complete",
        level: i === 8 ? "medium" : "own",
        created: Date.UTC(2030, 0, 1, 8, i) / 1000,
        startsAt: 1_893_470_000,
        clips: 0,
        seen: 0,
        coverage: null,
      }),
    );
    const html = renderUsage(usage, jobs);
    expect(html.match(/<li>/g)).toHaveLength(8);
    expect(html).toContain("Basic scouting");
    expect(html).toMatch(/Tue Jan 1, 12:08\sAM PT/);
    expect(html).not.toMatch(/12:00\sAM PT/);
    expect(html).toContain("Needs review");
    expect(html).toContain("Reviewed");
    const [first] = jobs;
    if (!first) throw new Error("Missing job");
    expect(renderUsage(usage, [{ ...first, partial: true }])).toContain(
      "Partly reviewed",
    );
    expect(
      renderUsage(usage, [{ ...first, state: "running", waiting: true }]),
    ).toContain("Waiting");
    expect(html.indexOf("Basic scouting")).toBeLessThan(
      html.indexOf("Team film"),
    );
    expect(html).not.toMatch(/Hidden|<video|<form/);
    expect(html).not.toMatch(privateTerms);
    expect(renderUsage(undefined, jobs)).not.toContain("Recent analysis");
  });
});
