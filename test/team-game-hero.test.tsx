import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GameSummary } from "../web/team/game";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});

// Sat Dec 12 2026, 7:15 PM Pacific.
const STARTS = Date.UTC(2026, 11, 13, 3, 15) / 1000;
const game = (extra: object = {}) =>
  ({
    starts_at: STARTS,
    ends_at: STARTS + 3600,
    timeZone: "America/Los_Angeles",
    kind: "game",
    status: "scheduled",
    home: 1,
    rink: "Kirkland",
    locker_room: "3",
    jersey: "dark",
    season: null,
    opponent: "Northshore",
    opponentTeam: null,
    opponentLogo: null,
    team: { id: "t", name: "Ice Owls", logo_emoji_id: null },
    goals_for: null,
    goals_against: null,
    decided_in: null,
    previous_starts_at: null,
    resultInfo: { score: null },
    ...extra,
  }) as never;
const render = (data: never, now: number) =>
  renderToStaticMarkup(<GameSummary data={data} now={now} />);

describe("game summary", () => {
  it("shows both crests, the time and the facts before the game", () => {
    const html = render(game(), STARTS - 5 * 86400);
    expect(html).toContain("Ice Owls");
    expect(html).toContain("Northshore");
    expect(html).toContain('aria-label="7:15 PM"');
    expect(html).toContain("Sat Dec 12");
    expect(html).toContain("Locker room 3");
    expect(html).toContain("Dark jersey");
    expect(html).not.toContain("Today");
  });
  it("says Today on the day", () => {
    expect(render(game(), STARTS - 3600)).toContain("Today");
  });
  it("shows the score in segments once the game is final", () => {
    const html = render(
      game({
        status: "final",
        goals_for: 5,
        goals_against: 3,
        decided_in: "OT",
        resultInfo: {
          score: {
            text: "Won 5–3 in overtime",
            outcome: "Won",
            unofficial: false,
          },
        },
      }),
      STARTS + 86400,
    );
    expect(html).toContain('aria-label="5 to 3"');
    expect(html).toContain("Final");
    expect(html).toContain("Overtime");
    expect(html).not.toContain('aria-label="7:15 PM"');
  });
  it("puts the away team's score on the right", () => {
    const html = render(
      game({ home: 0, status: "final", goals_for: 2, goals_against: 4 }),
      STARTS + 86400,
    );
    expect(html).toContain('aria-label="4 to 2"');
  });
  it("says only the outcome and Unofficial under the digits", () => {
    const html = render(
      game({
        status: "final",
        goals_for: 1,
        goals_against: 3,
        resultInfo: {
          score: { text: "Lost 1–3", outcome: "Lost", unofficial: true },
        },
      }),
      STARTS + 86400,
    );
    expect(html).toContain("Lost");
    expect(html).toContain("Unofficial");
    expect(html).not.toContain("Lost 1–3");
  });
  it("says No result for a started game with none, and the MVP as a fact", () => {
    expect(render(game(), STARTS + 3600)).toContain("No result");
    expect(render(game(), STARTS - 3600)).not.toContain("No result");
    expect(
      render(
        game({
          status: "final",
          goals_for: 2,
          goals_against: 1,
          resultInfo: {
            score: { text: "Won 2–1", outcome: "Won", unofficial: false },
            mvp: "Jane Doe",
          },
        }),
        STARTS + 86400,
      ),
    ).toContain("MVP Jane Doe");
  });
  it("uses each team's own logo", () => {
    const html = render(
      game({
        team: { id: "t", name: "Ice Owls", logo_emoji_id: "1" },
        opponentLogo: "/league-logos/k/x.png",
      }),
      STARTS - 5 * 86400,
    );
    expect(html).toContain('src="/team-logos/1.png"');
    expect(html).toContain('src="/league-logos/k/x.png"');
  });
});
