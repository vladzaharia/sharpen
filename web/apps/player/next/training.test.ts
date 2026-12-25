import { describe, expect, it } from "vitest";
import { stepCard } from "../../../../src/team/coaching/step-card";
import { scrimmageFixture } from "../../../../test/scrimmage-fixture";
import type { HubData } from "../../hone/data";
import { leadDrill } from "./drill";
import { latestFilm, ownReview } from "./training";

const date = "2030-01-13";
const latest = { ...scrimmageFixture(date), myNumber: 0 };
const earlier = { ...scrimmageFixture("2030-01-06"), myNumber: 8 };
const hub = (more: object = {}) =>
  ({
    guildId: "server",
    team: "ours",
    hone: true,
    plus: true,
    now: 1_797_000_000,
    scrimmages: { sessions: [latest, earlier] },
    ...more,
  }) as unknown as HubData;
const practice = (more: object = {}) => ({
  plan: null,
  self: { id: "self", name: "Kim", number: "0" },
  revision: 0,
  log: [],
  roster: [],
  shared: [],
  favorites: [],
  priorities: [],
  ...more,
});

describe("the latest film", () => {
  it("is the newest one", () => {
    expect(latestFilm(hub(), "self", false)?.session.date).toBe(date);
    expect(latestFilm(hub({ scrimmages: null }), "self", false)).toBeNull();
    expect(latestFilm(undefined, "self", false)).toBeNull();
  });
  it("is never somebody else's", () => {
    const data = hub({ practice: practice() });
    expect(latestFilm(data, "self", false)).not.toBeNull();
    expect(latestFilm(data, "other", false)).toBeNull();
  });
  it.each([
    [true, undefined, false],
    [false, "goalie", false],
    [true, "skater", true],
  ])("goalie %s who plays %s here: %s", (goalie, position, shown) => {
    const data = hub({ practice: practice({ position }) });
    expect(!!latestFilm(data, "self", goalie)).toBe(shown);
  });
  it("offers a review only for the same date, player and sweater", () => {
    const review = {
      gameId: `scrimmage-${date}`,
      personId: "self",
      number: 0,
      role: "skater",
      startsAt: latest.startsAt,
    };
    const of = (patch: object) => {
      const film = latestFilm(
        hub({ practice: practice(), reviews: [{ ...review, ...patch }] }),
        "self",
        false,
      );
      return film && ownReview(film);
    };
    expect(of({})).toBe(review.gameId);
    for (const patch of [
      { personId: "not-me" },
      { number: 8 },
      { startsAt: earlier.startsAt },
    ])
      expect(of(patch)).toBeUndefined();
  });
});

describe("the drill", () => {
  const data = (more: object = {}) =>
    hub({ practice: practice(more), scrimmages: null });
  it("is the one of the next step, on its own setup", () => {
    const at = (goalie: boolean, more = {}) => {
      const lead = leadDrill(data(more), goalie);
      const card = stepCard(data(more), goalie ? "goalie" : "skater");
      expect(lead).toMatchObject({
        i: card?.drill.i,
        detail: card?.detail,
        planned: false,
      });
      return card?.step.id;
    };
    expect(at(false)).toBe("keep-spacing");
    expect(at(true)).toBe("g-stance");
    expect(at(true, { goals: { goalie: "posts" } })).toBe("posts");
  });
  it("starts the skills in order without Hone+", () => {
    const basic = (more: object = {}) => ({ ...data(more), plus: false });
    expect(leadDrill(basic(), false)).toMatchObject({ i: 16, planned: false });
    expect(leadDrill(basic(), true)).toMatchObject({ i: 52, detail: "1g" });
    expect(
      leadDrill(basic({ goals: { goalie: "g-depth" } }), true),
    ).toMatchObject({ i: 53, detail: "1g" });
  });
  it("comes from a saved plan first", () => {
    const plan = {
      people: 1,
      minutes: 24,
      goalie: false,
      drills: [0, 14],
      basics: false,
      small: false,
      participants: [],
    };
    expect(leadDrill(data({ plan }), true)).toMatchObject({
      i: 0,
      detail: "1s",
      planned: true,
    });
  });
});
