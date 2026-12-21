import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GameSummary } from "../web/team/game";

const stubOrigin = vi.hoisted(() => {
  const install = () => {
    vi.stubGlobal("location", { origin: "https://sharpen.example" });
  };
  install();
  return install;
});
beforeEach(stubOrigin);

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
const textOf = (html: string) =>
  html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

describe("game summary", () => {
  it.each([
    ["game", "Kraken Community Iceplex, Rink 2", "/rinks/iceplex?sheet=2"],
    ["practice", "Sno-King Renton, Small Ice", "/rinks/renton?sheet=2"],
    ["game", "Everett Community Ice Rink, Main Rink", "/rinks/angel"],
    ["game", "KCI", "/rinks/iceplex"],
  ])("links the %s rink %s without room or team data", (kind, rink, path) => {
    const html = render(game({ kind, rink }), STARTS - 1800);
    expect(html).toContain(`aria-label="Rink guide, ${rink}"`);
    expect(html).toContain(`href="${path}"`);
    expect(html).toContain('rel="noreferrer"');
    expect(html).toContain("Locker room 3");
  });
  it("keeps an ambiguous name as text", () => {
    const html = render(game({ rink: "Everett" }), STARTS - 1800);
    expect(html).toContain("Home · Everett");
    expect(html).not.toContain("Rink guide");
  });
  it("opens the public guide on the apex from the manager host", () => {
    vi.stubGlobal("location", {
      origin: "https://frontoffice.sharpen.localhost",
    });
    const html = render(game({ rink: "KCI, Rink 3" }), STARTS - 1800);
    expect(html).toContain(
      'href="https://sharpen.localhost/rinks/iceplex?sheet=3"',
    );
  });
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
  it("uses the shared game clock and one heading for tonight's game", () => {
    const html = render(game(), STARTS - 38 * 60);
    expect(html).toContain("Sat Dec 12 · PT");
    expect(html).toContain("In 38 min");
    expect(html).not.toContain("data-lit");
    expect(html).toContain('aria-label="Ice Owls vs Northshore"');
    expect(html.match(/<h[1-6] /g)).toHaveLength(1);
    expect(html).toContain("<h1 ");
    expect(
      render(game({ starts_at: STARTS - 8 * 3600 }), STARTS - 9 * 3600),
    ).toContain("Sat Dec 12 · PT");
  });
  it("shows a practice with one team and a time, and no opponent or stale result", () => {
    const html = render(
      game({ kind: "practice", goals_for: 5, goals_against: 1 }),
      STARTS - 1800,
    );
    expect(html).toContain('aria-label="Ice Owls practice"');
    expect(html).not.toContain("Northshore");
    expect(html).not.toContain("Final");
    expect(html).toContain("In 30 min");
  });
  it.each(["cancelled", "postponed"])(
    "strikes the time and hides a stale sheet when %s",
    (status) => {
      const html = render(
        game({
          status,
          goals_for: 1,
          goals_against: 4,
          decided_in: "OT",
          resultInfo: { mvp: "Old name", score: { outcome: "Lost" } },
        }),
        STARTS - 1800,
      );
      expect(html).toContain("<s>");
      expect(html).not.toMatch(/Old name|Lost|Overtime|Final|In 30 min/);
    },
  );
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
    expect(html).toContain("Won in overtime");
    expect(textOf(html)).toContain("Home · Kirkland");
    expect(html).toContain('href="/rinks/kirkland"');
    expect(html).toContain("Locker room 3");
    expect(html).toContain("Dark jersey");
    expect(html).not.toContain('aria-label="7:15 PM"');
  });
  it("puts the away team's score on the right", () => {
    const html = render(
      game({ home: 0, status: "final", goals_for: 2, goals_against: 4 }),
      STARTS + 86400,
    );
    expect(html).toContain('aria-label="4 to 2"');
    expect(html).toContain('aria-label="Northshore vs Ice Owls"');
    expect(textOf(html)).toContain("Away · Kirkland");
    expect(html).toContain("Lost");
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
  it("waits for a result after the game and names the MVP as a fact", () => {
    expect(render(game(), STARTS + 3600)).toContain("Awaiting result");
    expect(render(game(), STARTS + 3599)).toContain("In progress");
    expect(render(game(), STARTS - 3600)).not.toContain("Awaiting result");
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
