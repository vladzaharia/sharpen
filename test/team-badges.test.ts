import { describe, expect, it } from "vitest";
import { CANT_ADD, NO_THREAD } from "../src/copy";
import { type Link, teamBadges, unaddedNames } from "../web/team-badges";

type Teams = Parameters<typeof teamBadges>[0];

const data = {
  channels: [{ id: "c1", name: "blue", state: "ok" }],
  guildRoleIds: ["r1"],
} as unknown as Teams;
const link = (overrides: Partial<Link>) =>
  ({
    id: "t1",
    channelId: "c1",
    roles: [{ id: "r1" }],
    thread: null,
    unadded: [],
    ...overrides,
  }) as unknown as Link;
const shown = (value: Link) =>
  teamBadges(data, value).map(({ text, state }) => [text, state]);

describe("team badges", () => {
  it("shows nothing for a team without a problem", () => {
    expect(shown(link({}))).toEqual([]);
  });

  it("shows no channel problem while posts go to a working fallback, and one when nothing can post", () => {
    const fallback = { channelId: "c1", via: "team.games" as const };
    expect(shown(link({ channelId: "gone", effective: fallback }))).toEqual([]);
    expect(shown(link({ channelId: null, effective: fallback }))).toEqual([]);
    expect(shown(link({ channelId: "gone", effective: null }))).toEqual([
      ["Can't post", "cant-post"],
    ]);
  });

  it("shows who could not be added on its own", () => {
    expect(shown(link({ unadded: ["Raj"] }))).toEqual([
      [`${CANT_ADD} Raj`, "cant-add"],
    ]);
  });

  it("shows who could not be added beside the team's worst problem", () => {
    expect(shown(link({ channelId: null, unadded: ["Raj"] }))).toEqual([
      ["No channel", "no-channel"],
      [`${CANT_ADD} Raj`, "cant-add"],
    ]);
    expect(shown(link({ channelId: "gone", unadded: ["Raj", "Kim"] }))).toEqual(
      [
        ["Can't post", "cant-post"],
        [`${CANT_ADD} Raj, Kim`, "cant-add"],
      ],
    );
    expect(
      shown(link({ thread: "permission", unadded: ["Raj"] })).map(([t]) => t),
    ).toEqual([NO_THREAD, `${CANT_ADD} Raj`]);
  });

  it("counts people whose name is not known, and many people", () => {
    expect(unaddedNames(link({ unadded: [""] }))).toBe("1 person");
    expect(unaddedNames(link({ unadded: ["Raj", ""] }))).toBe("2 people");
    expect(unaddedNames(link({ unadded: ["A", "B", "C", "D"] }))).toBe(
      "4 people",
    );
  });
});
