import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { TeamCredits } from "../../../src/credits/catalog";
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
};
const privateTerms = /\$|USD|budget|cost|charge|paid|price|OpenAI|Anthropic/i;
const credits: TeamCredits = {
  balance: {
    plan: "regular",
    month: "2030-01",
    included: 300,
    used: 38,
    reserved: 0,
    grantBalance: 0,
    available: 262,
  },
  kinds: [
    { feature: "game", used: 30, count: 2 },
    { feature: "scrimmage", used: 8, count: 2 },
  ],
};

const renderUsage = (
  data?: VideoUsage,
  jobs?: VideoJob[],
  purse: TeamCredits = credits,
) =>
  renderToStaticMarkup(
    <HoneUsage
      usage={data}
      credits={data && purse}
      jobs={jobs}
      refresh={vi.fn()}
      refreshing={false}
    />,
  );
const left = (available: number, part: Partial<TeamCredits["balance"]> = {}) =>
  renderUsage(usage, [], {
    balance: { ...credits.balance, ...part, available },
    kinds: [],
  });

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
    expect(html).not.toContain("Team credits");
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

  it("leads with what is left, its reset day and what it went on", () => {
    const html = renderUsage(usage, []);
    expect(html).toContain("Team credits");
    expect(html).toContain("Resets Fri Feb 1");
    expect(html).toContain("<b>262</b> left");
    expect(html).toContain("Game analysis<small>2 games</small></dt><dd>30<");
    expect(html).toContain("Scrimmage<small>2 games</small></dt><dd>8<");
    expect(html).toContain('role="img"');
    expect(html).toContain("Film</dt><dd>240 min");
    expect(html).toContain("Uploads and LiveBarn");
    expect(html).toContain("No analysis yet");
    expect(html).not.toMatch(/Recording|Video usage|>Low<|>Empty</);
    expect(html).not.toMatch(privateTerms);
  });

  it("shows the number alone when nothing was used, and says Low or Empty", () => {
    const full = left(300, { used: 0 });
    expect(full).toContain("<b>300</b> left");
    expect(full).not.toMatch(/role="img"|Game analysis|>Low<|>Empty</);
    expect(left(9)).toContain(">Low<");
    expect(left(0)).toContain(">Empty<");
    expect(left(0, { included: 0 })).not.toContain("Resets");
  });

  it("says what scouting has read against the month's limit", () => {
    const html = renderUsage(
      { ...usage, scouting: { games: 3, minutes: 330, limit: 600 } },
      [],
    );
    expect(html).toContain("Scouting</dt><dd>3 games, 330 of 600 min<");
    expect(html).not.toMatch(privateTerms);
  });

  it("keeps prior usage when analysis is off and hides stale sources", () => {
    expect(renderUsage()).toContain("load credits");
    const html = renderUsage({ ...usage, enabled: false });
    expect(html).toContain("Video analysis is off");
    expect(html).not.toMatch(/Comes from|Uploads|LiveBarn/);
    expect(html).toContain("240 min");
    expect(html).not.toMatch(privateTerms);
  });

  it("names the eight newest requests by their game, and by kind without one", () => {
    const jobs = Array.from(
      { length: 9 },
      (_, i): VideoJob => ({
        id: String(i),
        gameId: i === 7 ? "game" : null,
        title: i === 7 ? "Northshore" : "Hidden title",
        error: "Hidden error",
        state: i === 8 ? "uncertain" : "complete",
        level: i === 8 ? "medium" : "own",
        created: Date.UTC(2030, 0, 1, 8, i) / 1000,
        startsAt: Date.UTC(2030, 0, 1, 8, i) / 1000 - 3600,
        coverage: null,
      }),
    );
    const html = renderUsage(usage, jobs);
    expect(html.match(/<li>/g)).toHaveLength(8);
    expect(html).toContain("Basic scouting");
    // The game's own day and time, not when its film came in.
    expect(html).toContain("Northshore");
    expect(html).toMatch(/Mon Dec 31(, 2029)?, 11:08\sPM/);
    expect(html).not.toMatch(/11:00\sPM/);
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
