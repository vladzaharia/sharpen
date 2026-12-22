import { describe, expect, it } from "vitest";
import {
  parseRoster,
  parseScheduleCsv,
  parseTicker,
} from "../src/team/league/sources/khl/khl";
import { withoutAddresses } from "../src/team/league/sources/plain";

const ctx = { seasonRef: "1", leagueTeamRef: "1" };
const LINK = "https://evil.example.com/x";

describe("names from a league's pages hold no address", () => {
  it("in the schedule file", () => {
    const [game] =
      parseScheduleCsv(
        `date,time,away team,home team,arena,away score,home score,game type,scoresheet,summary,preview,recap\n2030-01-15,19:00,Otters ${LINK},Pelicans evil.example.com,Rink discord.gg/x,,,REG,,,/game/5/preview,\n`,
        ctx,
      ).games ?? [];
    expect(game?.away.name).toBe("Otters");
    expect(game?.home.name).toBe("Pelicans");
    expect(game?.rink).toBe("Rink");
  });

  it("in the ticker", () => {
    const batch = parseTicker(
      JSON.stringify({
        upcoming: [
          {
            id: 5,
            date: "2030-01-15",
            time: "19:00",
            home: `Pelicans ${LINK}`,
            away: "Otters www.evil.example.com",
            homeTeam: 1,
            awayTeam: 2,
          },
        ],
      }),
      ctx,
    );
    const names = [
      ...(batch.games ?? []).flatMap((g) => [g.home.name, g.away.name]),
      ...(batch.teams ?? []).map((t) => t.name),
    ];
    expect(names.sort()).toEqual(["Otters", "Otters", "Pelicans", "Pelicans"]);
  });

  it("in the roster", () => {
    const batch = parseRoster(
      `<table><tr><td>9</td><td><a href="/player/7/home">Sam Ng ${LINK}</a></td><td>Skater</td></tr></table>`,
      ctx,
    );
    expect(JSON.stringify(batch)).not.toContain("evil");
    expect(JSON.stringify(batch)).toContain("Sam Ng");
  });

  it("takes time in proportion to the text", () => {
    for (const piece of ["a.", "a-", "http:", "www", "x://", "a.com-"])
      withoutAddresses(piece.repeat(100_000));
  });
});
