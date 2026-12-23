import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { VideoUsage } from "../../../../src/team/coaching/video-api";
import { Allowances } from "./allowances";

const usage: VideoUsage = {
  teamId: "team",
  month: "2026-12",
  enabled: true,
  upload: true,
  livebarn: true,
  used: { footageMinutes: 240, downloads: 4, downloadMinutes: 120 },
  remaining: { footageMinutes: 360, downloads: 6, downloadMinutes: 200 },
};
const shown = (more?: Partial<VideoUsage>) =>
  renderToStaticMarkup(<Allowances usage={{ ...usage, ...more }} />);

describe("what is left of the month's video", () => {
  it("counts LiveBarn in the whole parts that both limits still allow", () => {
    const html = shown();
    expect(html).toContain("360 min of video left");
    expect(html).toContain("180 min of LiveBarn left");
    expect(html).toContain("Until Jan 1");
  });

  it("says nothing about LiveBarn to a team that has none", () => {
    const used = { footageMinutes: 0, downloads: 0, downloadMinutes: 0 };
    expect(shown({ livebarn: false, used })).not.toContain("LiveBarn");
  });

  it("is not there for a team without a limit", () => {
    expect(shown({ remaining: null })).toBe("");
  });
});
