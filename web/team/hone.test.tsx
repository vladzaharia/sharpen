import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AdminState } from "../../src/team/coaching/service";
import type { VideoJob } from "../../src/team/coaching/video-api";
import { HoneSettings, rankingChoices } from "./hone";
import { type Finance, HoneUsage } from "./hone-usage";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://office.example/teams/t"));
});

const spent = {
  processingMicros: 500_000,
  recordingMicros: 0,
  attemptMicros: 100_000,
  openaiMicros: 150_000,
  anthropicMicros: 250_000,
  footageMinutes: 120,
  downloads: 2,
  downloadMinutes: 60,
};
const finance: Finance = {
  billed: true,
  livebarn: true,
  upload: true,
  budget: {
    teamId: "t",
    month: "2030-01",
    configured: true,
    limitMicros: 100_000_000,
    reserveMicros: 20_000_000,
    fixedMicros: 3_000_000,
    subscriptionMicros: 1_000_000,
    heldMicros: 1_000_000,
    spentMicros: 5_000_000,
    availableMicros: 74_000_000,
    own: {
      limitMicros: 38_000_000,
      spentMicros: 1_000_000,
      heldMicros: 0,
      availableMicros: 37_000_000,
    },
    scout: {
      limitMicros: 38_000_000,
      spentMicros: 0,
      heldMicros: 1_000_000,
      availableMicros: 37_000_000,
    },
    spent,
    held: { ...spent },
    remaining: {
      openaiMicros: 700_000,
      anthropicMicros: 1_500_000,
      footageMinutes: 360,
      downloads: 6,
      downloadMinutes: 180,
    },
  },
};

const usage = (allocation?: Finance, jobs?: VideoJob[]) =>
  renderToStaticMarkup(
    <HoneUsage
      finance={allocation}
      jobs={jobs}
      refresh={vi.fn()}
      refreshing={false}
    />,
  );

describe("Front Office team analysis", () => {
  it("leaves ranking sources available without a financial control on ordinary teams", () => {
    const controls = (plus: boolean) =>
      renderToStaticMarkup(
        <HoneSettings guild="g" team="t" plus={plus} disabled={false} />,
      );
    expect(controls(false)).toContain("Ranking sources");
    expect(controls(false)).not.toContain("Budget and usage");
    expect(controls(true)).toContain("Budget and usage");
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

  it("keeps the Pacific month and shows confirmed, held and protected amounts separately", () => {
    const html = usage(finance);
    expect(html).toContain("January 2030 · PT");
    expect(html).toContain("$5.00 of $100.00");
    expect(html).toContain("Pending</dt><dd>$1.00");
    expect(html).toContain("Protected buffer</dt><dd>$20.00");
    expect(html).toContain("Available</dt><dd>$74.00");
    expect(html).toContain("OpenAI</dt><dd>$0.70 of $1.00");
    expect(html).toContain("Anthropic</dt><dd>$1.50 of $2.00");
    expect(html).toContain("360 min of 600 min");
    expect(html).toContain("6 of 10");
    expect(html).toContain("180 min of 300 min");
    expect(html).toContain("Uploads and LiveBarn");
  });

  it("defaults paid work to off even if stale source flags are present", () => {
    expect(usage()).toContain("Monthly allocation unavailable");
    for (const denied of [
      { ...finance, billed: false },
      { ...finance, budget: { ...finance.budget, configured: false } },
    ]) {
      const html = usage(denied);
      expect(html).toContain("operator approval");
      expect(html).not.toContain("Video sources");
      expect(html).not.toContain("Uploads");
      expect(html).toContain("Pending</dt><dd>$1.00");
    }
    expect(usage({ ...finance, upload: false, livebarn: false })).toContain(
      "No video sources",
    );
  });

  it("limits recent entries, preserves zero settlements and omits raw review data", () => {
    const jobs = Array.from(
      { length: 9 },
      (_, i): VideoJob => ({
        id: String(i),
        gameId: null,
        title: "Hidden title",
        error: "Hidden error",
        state: i === 8 ? "uncertain" : "complete",
        level: "own",
        created: 1_893_480_000 + i,
        startsAt: 1_893_470_000,
        clips: 0,
        seen: 0,
        coverage: null,
        heldMicros: 123_456,
        paidMicros: i === 8 ? null : i === 0 ? 2_345_678 : 0,
      }),
    );
    const html = usage(finance, jobs);
    expect(html.match(/role="listitem"/g)).toHaveLength(8);
    expect(html).toContain("$0.123456 held");
    expect(html).toContain("Cost pending");
    expect(html).toContain("$0.00</span>");
    expect(html).not.toMatch(/Hidden|2\.345678|<video|<form/);
  });
});
