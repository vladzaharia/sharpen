import { describe, expect, it } from "vitest";
import {
  type RallySnapshot,
  rallyBar,
  rallyPlaces,
  standingTeam,
  teamGame,
} from "./places";

const team = { id: "sabers", guildId: "one" };
const teams = [{ id: "sabers" }];

describe("the team Rally's places stand on", () => {
  it("takes the page's own team", () => {
    expect(
      standingTeam(undefined, { guild: "one", team, refused: false }),
    ).toBe(team);
  });
  it("keeps the last one while a game is read or refused", () => {
    expect(standingTeam(team, { guild: "one", refused: false })).toBe(team);
    expect(standingTeam(team, { guild: "one", teams, refused: false })).toBe(
      team,
    );
  });
  it("never crosses servers, not even with the old page's team", () => {
    expect(
      standingTeam(team, { guild: "two", refused: false }),
    ).toBeUndefined();
    expect(
      standingTeam(team, { guild: "two", team, refused: false }),
    ).toBeUndefined();
  });
  it("lets go once the server says there is no team", () => {
    expect(
      standingTeam(team, { guild: "one", teams: [], refused: false }),
    ).toBeUndefined();
    expect(standingTeam(team, { guild: "one", refused: true })).toBeUndefined();
  });
});

describe("the next game in Rally's places", () => {
  const game: NonNullable<RallySnapshot["game"]> = {
    id: "g1",
    name: "vs Northshore",
    when: "Tonight 9:30 PM",
    opponent: true,
    practice: false,
    lineup: true,
    openGoal: true,
    roll: { here: 6, total: 11 },
  };
  const places = (
    next?: RallySnapshot["game"],
    counts?: RallySnapshot["counts"],
  ) =>
    rallyPlaces(
      {
        team: "sabers",
        coaching: false,
        calendar: {},
        game: next,
        counts,
        link: (path, values) =>
          `${path}?${new URLSearchParams(values as Record<string, string>)}`,
      },
      undefined,
    );
  it("has the season with its record, once there is one", () => {
    const season = (record?: string | null) =>
      rallyPlaces(
        {
          team: "sabers",
          coaching: false,
          calendar: {},
          record,
          link: (path) => path,
        },
        undefined,
      ).find((entry) => entry.name === "Season");
    expect(season("7–3–1")).toMatchObject({
      group: "games",
      to: "/apps/gameday/team/season",
      fact: { text: "7–3–1" },
    });
    expect(season(null)?.fact).toBeUndefined();
  });
  const named = (entries: ReturnType<typeof places>, name: string) =>
    entries.find((entry) => entry.name === name);

  it("opens the game and what is done for it", () => {
    const entries = places(game);
    expect(entries.slice(0, 4).map(({ name, to }) => [name, to])).toEqual([
      ["vs Northshore", "/apps/gameday/g1?tab=game"],
      ["Lineup", "/apps/gameday/g1?tab=lineup"],
      ["Roll call", "/apps/gameday/g1?tab=roll"],
      ["Wrap-up", "/apps/gameday/g1?tab=after"],
    ]);
    expect(named(entries, "Lineup")?.fact).toEqual({
      text: "Goal is open",
      tone: "bad",
    });
    expect(named(entries, "Roll call")?.fact?.text).toBe("6 of 11");
    expect(rallyBar("/apps/gameday", entries).main?.name).toBe("Lineup");
  });
  it("counts the week's games beside the calendar", () => {
    const fact = (week: number) =>
      named(places(undefined, { players: 13, subs: 6, week }), "Calendar")?.fact
        ?.text;
    expect(fact(2)).toBe("2 this week");
    expect(fact(0)).toBeUndefined();
  });
  it("says nothing it has not read", () => {
    const entries = places({ ...game, openGoal: false, roll: undefined });
    expect(named(entries, "Lineup")?.fact).toBeUndefined();
    expect(named(entries, "Roll call")?.fact).toBeUndefined();
  });
  it("offers no lineup for a game without one", () => {
    const entries = places({ ...game, lineup: false });
    expect(named(entries, "Lineup")).toBeUndefined();
    expect(rallyBar("/apps/gameday", entries).main?.name).toBe("Calendar");
  });
  it("keeps the calendar without a game", () => {
    expect(places()[0]?.name).toBe("Calendar");
  });
});

describe("the game the menu stands on", () => {
  // The server lists each team's current game: the one started and not yet wrapped up, else the next.
  const listed = (status: string, teamId = "sabers") => ({
    id: `${teamId}-${status}`,
    teamId,
    status,
    startsAt: 0,
  });
  it("keeps a game after the puck has dropped", () => {
    expect(teamGame([listed("scheduled")], "sabers")?.id).toBe(
      "sabers-scheduled",
    );
  });
  it("keeps a game with a final score while its wrap-up is open", () => {
    expect(teamGame([listed("final")], "sabers")?.id).toBe("sabers-final");
  });
  it("takes only the team's own game", () => {
    expect(teamGame([listed("scheduled", "other")], "sabers")).toBeUndefined();
  });
  it("has none without a team", () => {
    expect(teamGame([listed("scheduled")], undefined)).toBeUndefined();
  });
});
