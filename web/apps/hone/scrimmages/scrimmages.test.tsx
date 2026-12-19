import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  Scrimmage,
  ScrimmageHistory,
  ScrimmageSkater,
} from "../../../../src/team/coaching/scrimmage-types";
import { Scrimmages } from "./index";

vi.mock("./scrimmages.css?url", () => ({ default: "/scrimmages.css" }));
vi.mock("./link.css?url", () => ({ default: "/link.css" }));

function session(date: string, video = "demo_video1"): Scrimmage {
  const startsAt = Date.parse(`${date}T17:05:00-08:00`) / 1000;
  const skater: ScrimmageSkater = {
    number: 7,
    role: "skater",
    url: "",
    seconds: 89,
    shifts: 2,
    longest: 49,
    goalsFor: 1,
    goalsAgainst: 0,
    shiftStarts: [0, 123],
    shiftSeconds: [40, 49],
    estimatedEdges: 1,
    located: 76,
    offensive: 25,
    defensive: 45,
    partners: [
      { number: 7, seconds: 89 },
      { number: 0, seconds: 68 },
      { number: 8, seconds: 95 },
    ],
  };
  return {
    date,
    startsAt,
    endsAt: startsAt + 900,
    rink: "Test rink",
    opponent: "Visitors",
    offensive: 37,
    goals: [
      { at: 400, forTeam: true },
      { at: 24, forTeam: true },
      { at: 67, forTeam: false },
    ],
    video: {
      follow: { id: video, start: 15.7 },
      rink: { id: "demo_video2", start: 131.2 },
    },
    skaters: [
      skater,
      { ...skater, number: 0, partners: [], estimatedEdges: 0 },
    ],
    links: [],
  };
}

function fixture(): ScrimmageHistory {
  return {
    sessions: [
      session("2030-02-10"),
      session("2030-02-03", "demo_video3"),
      session("2030-01-27"),
      session("2030-01-20"),
      session("2030-01-13"),
      session("2030-01-06"),
    ],
    roster: [{ id: "test-person", name: "Skater A", number: "7" }],
    version: "test-version",
  };
}

function render(props: Partial<ComponentProps<typeof Scrimmages>> = {}) {
  return renderToStaticMarkup(
    <Scrimmages
      history={fixture()}
      onBack={vi.fn()}
      busy={false}
      staff={false}
      write={vi.fn()}
      {...props}
    />,
  );
}

describe("Scrimmage reports", () => {
  it("opens the newest Sunday in Pacific time with the team video score and both camera offsets", () => {
    const html = render().replaceAll("\u00a0", " ");
    expect(html).toContain('aria-label="Back"');
    expect(html).toContain("Scrimmage date");
    expect(html.match(/<option value="2030-/g)).toHaveLength(6);
    expect(html).toContain('value="2030-02-10" selected=""');
    expect(html).toContain("Test rink · 5:05 PM–5:20 PM PT");
    expect(html).toMatch(
      /Video score.*2–1.*Length.*15:00.*Skater time in their zone.*37%/,
    );
    expect(html).toContain("demo_video1&amp;t=15s");
    expect(html).toContain("demo_video2&amp;t=131s");
    expect(html).toContain('aria-label="Follow from faceoff"');
    expect(html).toContain('aria-label="Rink from faceoff"');
    expect(html).toMatch(
      /1–0.*0:24 · For.*1–1.*1:07 · Against.*2–1.*6:40 · For/,
    );
    expect(html).toMatch(
      /demo_video1&amp;t=39s"[^>]*aria-label="Follow at goal 1"/,
    );
    expect(html).toMatch(
      /demo_video2&amp;t=531s"[^>]*aria-label="Rink at goal 3"/,
    );
    expect(html).not.toMatch(
      /Link player|Unlink|<iframe|<video|Official stats|Possession|Skater A|Video estimates/,
    );
    expect(html.indexOf("Jersey #0")).toBeLessThan(html.indexOf("Jersey #7"));
  });

  it("shows only dated observations for a number, with no account inferred from the roster", () => {
    const history = fixture();
    const [latest, older, missing] = history.sessions;
    if (!latest || !older || !missing) throw Error();
    missing.skaters = missing.skaters.filter((s) => s.number !== 7);
    latest.links = [{ number: 7, personId: "test-person" }];
    const html = render({
      history,
      initialDate: older.date,
      initialNumber: "7",
    });
    expect(html).toContain('aria-label="Jersey #7 by date"');
    expect(html).toContain("Compare dates");
    expect(html).toContain('aria-current="date"');
    expect(html.split("Compare dates")[1]).not.toContain("Jan 27");
    expect(html).toContain("demo_video3&amp;t=15s");
    expect(html).not.toContain("demo_video1");
    expect(html).toMatch(/Ice time.*1:29.*Average.*0:45.*Longest.*0:49/);
    expect(html).toContain("On-ice goals · 1 for · 0 against");
    expect(html).toContain("1 estimated start or end");
    expect(html).toContain("76% of ice time located");
    expect(html).toMatch(/Zone time.*Offensive.*25%.*Defensive.*45%/);
    expect(html).toContain('aria-valuetext="1:08"');
    expect(html.match(/<meter /g)).toHaveLength(1);
    expect(html).not.toMatch(
      /Neutral|Unlink|Link player|Skater A|test-person|test-version|Possession|Points|Assists|Goalie|Official/,
    );
    expect(html).toContain("2:03 · 0:49 long");
    expect(html).toMatch(
      /demo_video3&amp;t=15s"[^>]*aria-label="Follow at shift 1"/,
    );
    expect(html).toMatch(
      /demo_video2&amp;t=254s"[^>]*aria-label="Rink at shift 2"/,
    );
  });

  it("shows the goal clock and reported jerseys separately from the playback lead-in", () => {
    const s = session("2030-01-06");
    s.goals = [
      { at: 50, watchAt: 38.6, forTeam: true, onIce: [0, 7], unmatched: 1 },
      { at: 99, watchAt: 0, forTeam: false, unmatched: 2 },
      { at: 105, forTeam: true },
    ];
    const html = render({ history: { sessions: [s] }, initialNumber: "7" });
    expect(html).toContain("0:50 · For");
    expect(html).toContain("1:39 · Against");
    expect(html).toContain("On ice · #0, #7, 1 unidentified");
    expect(html).toContain("On ice · 2 unidentified");
    expect(html.match(/On ice · /g)).toHaveLength(2);
    expect(html).not.toMatch(/scored|assist|credit|Skater A/);
    expect(html).toMatch(
      /demo_video1&amp;t=54s"[^>]*aria-label="Follow at goal 1"/,
    );
    expect(html).toMatch(
      /demo_video2&amp;t=169s"[^>]*aria-label="Rink at goal 1"/,
    );
    expect(html).toMatch(
      /demo_video2&amp;t=131s"[^>]*aria-label="Rink at goal 2"/,
    );
    expect(html).toMatch(
      /demo_video1&amp;t=120s"[^>]*aria-label="Follow at goal 3"/,
    );
  });

  it("accepts a confirmed zero jersey without treating 00 as its identity", () => {
    const s = { ...session("2030-01-06"), myNumber: 0 };
    const history = { sessions: [s] };
    const html = render({ history });
    expect(html).toContain('value="0" selected=""');
    expect(html).toContain("Video estimates");
    expect(html).not.toMatch(
      /Compare dates|estimated start|Shared ice|Link player/,
    );
    expect(render({ history, initialNumber: "00" })).not.toContain(
      "Video estimates",
    );
    expect(
      render({ history, initialDate: "2029-01-01", initialNumber: "0" }),
    ).not.toContain("Video estimates");
  });

  it("shows the assignment control only on a staff detail with data for that date", () => {
    const history = fixture();
    const [s] = history.sessions;
    if (!s) throw Error();
    expect(render({ history, staff: true })).not.toContain("Link player");
    expect(render({ history, staff: true, initialNumber: "7" })).toContain(
      'aria-label="Link player to #7"',
    );
    s.links = [{ number: 7, personId: "test-person" }];
    expect(render({ history, initialNumber: "7" })).not.toContain("Skater A");
    const staff = render({
      history,
      initialNumber: "7",
      staff: true,
      busy: true,
    });
    expect(staff).toContain('aria-label="Unlink Skater A from #7"');
    expect(staff.match(/<select[^>]*disabled/g)).toHaveLength(2);
    expect(
      render({ history: { sessions: [s] }, initialNumber: "7", staff: true }),
    ).not.toContain("Unlink");
  });

  it("omits invalid feeds and only links to the validated number and date", () => {
    const s = session("2030-01-06", "invalid");
    const row = s.skaters[0];
    if (!row) throw Error();
    const props = { history: { sessions: [s] }, initialNumber: "7" };
    row.url = "https://invalid.example/2030-01-06/7/";
    expect(render(props)).not.toContain("invalid.example");
    row.url = "https://skyblue-hockey.pages.dev/2030-01-13/7/";
    expect(render(props)).not.toContain("Open report");
    row.url = "https://skyblue-hockey.pages.dev/2030-01-06/0/";
    expect(render(props)).not.toContain("Open report");
    row.url = "https://skyblue-hockey.pages.dev/2030-01-06/7/";
    const html = render(props);
    expect(html).toContain("Open report");
    expect(html).not.toContain("Follow");
    expect(html).toContain("Rink at shift 2");
    expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(7);
  });

  it("keeps the team view usable without a jersey report or goals", () => {
    const s = { ...session("2030-01-06"), goals: [], skaters: [] };
    const html = render({
      history: { sessions: [s] },
      initialNumber: "7",
      staff: true,
    });
    expect(html).toContain("0–0");
    expect(html).toContain("No jersey reports.");
    expect(html).toContain("Follow from faceoff");
    expect(html).not.toMatch(/at goal|at shift|Link player/);
    expect(render({ history: { sessions: [] } })).toContain(
      "No scrimmages yet.",
    );
  });
});
