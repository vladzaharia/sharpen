import { expect, it } from "vitest";
import { playerPaths } from "../../routes";
import { gameDestination, gamesParams, gamesSearch } from "./game-search";

it("restores just the current Games filters", () => {
  const filters = {
    segment: "results",
    team: "club-2",
    season: "league:1:2026",
  };
  expect(
    gameDestination({
      origin: "games",
      ...filters,
      day: "2026-12-12",
      query: "extra",
    }),
  ).toEqual({
    to: playerPaths.games,
    label: "Results",
    search: filters,
  });
  expect(gamesSearch(gamesParams({ ...filters, segment: "upcoming" }))).toEqual(
    { team: "club-2" },
  );
  expect(gamesParams({ team: ["t1"], season: 1, segment: "leaders" })).toEqual({
    segment: "leaders",
  });
  expect(gamesParams({ team: 42, segment: ["results"], season: "s1" })).toEqual(
    { segment: "upcoming" },
  );
  expect(
    gamesParams({
      team: "a".repeat(129),
      season: "s".repeat(385),
      segment: "results",
    }),
  ).toEqual({ segment: "results" });
});

it("keeps a real calendar date and a known view in the club", () => {
  expect(
    gameDestination({
      origin: "schedule",
      day: "2028-02-29",
      view: "month",
      team: "other",
      season: "s1",
    }),
  ).toEqual({
    to: playerPaths.schedule,
    label: "Calendar",
    search: { day: "2028-02-29", view: "month" },
  });
  expect(
    gameDestination({ origin: "schedule", day: "2027-02-29", view: [] }).search,
  ).toEqual({});
  expect(
    gameDestination({
      origin: "schedule",
      day: "2027-01-01T23:00",
      view: "agenda",
    }).search,
  ).toEqual({ view: "agenda" });
});

it("uses local fallbacks for a fresh game, malformed origin or missing person", () => {
  for (const origin of [
    undefined,
    42,
    ["games"],
    "https://example.invalid",
    "//example.invalid",
    "constructor",
  ])
    expect(gameDestination({ origin, team: "t1" })).toEqual({
      to: playerPaths.games,
      label: "Upcoming",
      search: {},
    });
  expect(gameDestination({ origin: "profile", person: "../other" }).to).toBe(
    playerPaths.profile,
  );
  expect(gameDestination({ origin: "profile", person: "mate" }).params).toEqual(
    { personId: "mate" },
  );
  expect(
    gameDestination({ origin: "home", person: "mate", season: "s2" }).search,
  ).toEqual({});
  expect(gameDestination({ origin: "sharpening", segment: "leaders" }).to).toBe(
    playerPaths.sharpening,
  );
});
