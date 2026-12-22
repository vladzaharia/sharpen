import { describe, expect, it } from "vitest";
import { standingTeam } from "./places";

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
