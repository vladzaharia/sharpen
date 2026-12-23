import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GameFace } from "../web/apps/office/game-face";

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
  renderToStaticMarkup(<GameFace data={data} now={now} />).replace(
    /[\u00a0\u202f]/g,
    " ",
  );

describe("a game's face", () => {
  it.each([
    ["game", "Kraken Community Iceplex, Rink 2", "/rinks/iceplex?sheet=2"],
    ["practice", "Sno-King Renton, Small Ice", "/rinks/renton?sheet=2"],
    ["game", "Everett Community Ice Rink, Main Rink", "/rinks/angel"],
    ["game", "KCI", "/rinks/iceplex"],
  ])("links the %s rink %s to its guide", (kind, rink, path) => {
    const html = render(game({ kind, rink }), STARTS - 1800);
    expect(html).toContain(`href="${path}"`);
    expect(html).toContain("Locker room 3");
  });
  it("keeps an ambiguous name as text", () => {
    const html = render(game({ rink: "Everett" }), STARTS - 1800);
    expect(html).toContain("Everett");
    expect(html).not.toContain("href=");
  });
  it("opens the public guide on the apex from the manager host", () => {
    vi.stubGlobal("location", {
      origin: "https://frontoffice.sharpen.localhost",
    });
    expect(render(game({ rink: "KCI, Rink 3" }), STARTS - 1800)).toContain(
      'href="https://rinks.sharpen.localhost/iceplex?sheet=3"',
    );
  });
  it("shows both sides, the time and the facts before the game", () => {
    const html = render(game(), STARTS - 5 * 86400);
    for (const word of [
      "Ice Owls",
      "Northshore",
      'aria-label="7:15 PM"',
      "Locker room 3",
      "Dark jersey",
      "Home",
    ])
      expect(html).toContain(word);
  });
  it("shows a practice with one team and no stale result", () => {
    const html = render(
      game({ kind: "practice", goals_for: 5, goals_against: 1 }),
      STARTS - 1800,
    );
    expect(html).toContain('aria-label="7:15 PM"');
    expect(html).not.toMatch(/Northshore|5–1|Home/);
  });
  it.each([
    ["cancelled", "Cancelled"],
    ["postponed", "Postponed"],
  ])("says when a game is %s and hides a stale sheet", (status, word) => {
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
    expect(html).toContain(word);
    expect(html).not.toMatch(/Old name|1–4|Overtime/);
  });
  it("says a move in full: the day it left and the time it had", () => {
    const day = render(
      game({ previous_starts_at: STARTS - 86400 }),
      STARTS - 5 * 86400,
    );
    expect(day).toContain("Moved from Fri Dec 11, 7:15 PM");
    const time = render(
      game({ previous_starts_at: STARTS - 3600 }),
      STARTS - 5 * 86400,
    );
    expect(time).toContain("6:15 PM");
    expect(time).toContain("7:15 PM");
    expect(time).not.toContain("Moved from Sat");
  });
  it("shows our score first, home or away, with how it ended", () => {
    const html = render(
      game({
        home: 0,
        status: "final",
        goals_for: 2,
        goals_against: 4,
        decided_in: "OT",
        resultInfo: { mvp: "Jane Doe", score: { unofficial: true } },
      }),
      STARTS + 86400,
    );
    for (const word of [
      "2–4",
      "Overtime",
      "Away",
      "MVP Jane Doe",
      "Unofficial",
    ])
      expect(html).toContain(word);
    expect(html).not.toContain('aria-label="7:15 PM"');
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
