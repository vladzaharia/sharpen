import { describe, expect, it } from "vitest";
import type { AppId } from "../src/core/app-names";
import {
  type Entry,
  entriesFor,
  groupsFor,
  search,
} from "../src/shell/directory";
import { type Job, nextJobs } from "../src/shell/jobs";
import { type Level, levelOf, trainingName } from "../src/shell/level";
import { barPlace, placeOf } from "../src/shell/places";

const place = (
  name: string,
  rest: Partial<Omit<Entry, "name">> = {},
): Entry => ({
  id: name,
  group: "games",
  sign: "icon:map",
  name,
  to: `/${name}`,
  ...rest,
});

describe("groups of places", () => {
  const names = (app: AppId, level: Level | undefined) =>
    groupsFor(app, level).map((group) => group.name);
  it("has Hone+ or Training, never both, and Settings last", () => {
    for (const app of ["player", "gameday"] as const) {
      expect(names(app, "plus")).toEqual([
        "Games",
        "Team",
        "Ice Times",
        "Hone+",
        "Settings",
      ]);
      for (const level of ["basic", "off"] as const)
        expect(names(app, level)).toEqual([
          "Games",
          "Team",
          "Ice Times",
          "Training",
          "Settings",
        ]);
    }
  });
  it("puts sharpening before ice and the operator last in Front Office, and sharpening alone in Grind", () => {
    expect(names("dashboard", "plus")).toEqual([
      "Games",
      "Team",
      "Sharpening",
      "Ice Times",
      "Hone+",
      "Settings",
      "Platform",
    ]);
    expect(names("dashboard", "basic")).toEqual([
      "Games",
      "Team",
      "Sharpening",
      "Ice Times",
      "Training",
      "Settings",
      "Platform",
    ]);
    for (const level of ["plus", "basic", "off"] as const)
      expect(names("sharpening", level)).toEqual(["Sharpening", "Settings"]);
  });
  it("reads the level from what the server sends", () => {
    expect(
      ([{ hone: "plus" }, {}, { hone: "training" }] as const).map(levelOf),
    ).toEqual(["plus", "basic", "off"]);
    expect((["plus", "basic", "off"] as const).map(trainingName)).toEqual([
      "Hone+",
      "Training",
      "Training",
    ]);
  });
  it("names neither Hone+ nor Training before the team is loaded", () => {
    const level = levelOf(undefined);
    expect(level).toBeUndefined();
    expect(names("player", level)).toEqual([
      "Games",
      "Team",
      "Ice Times",
      "Settings",
    ]);
  });
});

describe("places of Hone+", () => {
  const film = place("Last game", {
    needs: "plus",
    words: "replay",
    fact: { text: "Won 4–2" },
  });
  const drills = place("Drills");
  const credits = place("Film credits", { needs: "plus" });
  it("are there with it", () => {
    expect(entriesFor([film, drills], "plus")).toEqual([film, drills]);
    expect(search([film, drills], [credits], "replay", "plus")).toEqual([film]);
    expect(search([drills], [credits], "film", "plus")).toEqual([credits]);
  });
  it.each(["basic", "off", undefined] as const)(
    "are nowhere on a team at %s",
    (level) => {
      expect(entriesFor([film, drills], level)).toEqual([drills]);
      for (const query of ["last game", "replay", "won 4", "film", "lsat gmae"])
        expect(search([film, drills], [credits], query, level)).toEqual([]);
      expect(search([film, drills], [credits], "", level)).toEqual([drills]);
      expect(placeOf(film.to, entriesFor([film, drills], level))).toBe(
        undefined,
      );
    },
  );
});

describe("search", () => {
  const entries = [
    place("Northshore", {
      fact: { text: "Tonight 9:30" },
      words: "lineup matchup recap",
    }),
    place("Barn Owls, sub", { words: "ask defense" }),
    place("Calendar", { words: "agenda month practice events" }),
    place("My season", { words: "goals assists stats" }),
    place("Leaders", { fact: { text: "Kim, 14 goals" } }),
    place("Roll call", { words: "attendance here late no-show" }),
    place("Duties", { words: "beer pucks scorekeeper" }),
    place("My skates", {
      fact: { text: "5/8″" },
      words: "sharpening hollow pairs",
    }),
    place("Tonight's trip", { words: "drive alarms park" }),
    place("Find ice", { words: "stick and puck drop in" }),
    place("Goalie drills", { words: "crease angle" }),
    place("Last game", { words: "hone+ film replay" }),
    place("Montréal Ærø"),
  ];
  const answers = [
    place("Kim", { sign: "plate:19C", words: "player person" }),
    place("Dee", { sign: "plate:31", words: "player person goalie" }),
    place("Bo", { sign: "plate:8", words: "player person" }),
    place("Change my hollow", { words: "sharpening depth" }),
  ];
  const find = (query: string) =>
    search(entries, answers, query, "plus").map((entry) => entry.name);

  it("shows the places as they stand without a query", () => {
    expect(search(entries, answers, "  ", "plus")).toEqual(entries);
  });
  it("puts names before words, and answers first among equals", () => {
    expect(find("kim")).toEqual(["Kim", "Leaders"]);
    expect(find("goalie")).toEqual(["Goalie drills", "Dee"]);
    expect(find("hollow")).toEqual(["Change my hollow", "My skates"]);
    expect(find("sharpening")).toEqual(["Change my hollow", "My skates"]);
  });
  it.each([
    ["cal", "Calendar"],
    ["nor", "Northshore"],
    ["barn ow", "Barn Owls, sub"],
    ["owls", "Barn Owls, sub"],
    ["rollcall", "Roll call"],
    ["roll-call", "Roll call"],
    ["TONIGHTS", "Tonight's trip"],
    ["tonight’s trip", "Tonight's trip"],
    ["h+", "Last game"],
    ["hone plus", "Last game"],
  ])("finds %s at the start of a word", (query, name) => {
    expect(find(query)[0]).toBe(name);
  });
  it("starts at words, not inside them", () => {
    expect(find("endar")).toEqual([]);
    expect(find("ice skates")).toEqual([]);
  });
  it.each([
    ["19", "Kim"],
    ["19c", "Kim"],
    ["31", "Dee"],
    ["8", "Bo"],
    ["9:30", "Northshore"],
    ["5/8", "My skates"],
  ])("finds the number %s", (query, name) => {
    expect(find(query)[0]).toBe(name);
  });
  it.each([
    ["montreal", "Montréal Ærø"],
    ["MONTRÉAL", "Montréal Ærø"],
    ["montre\u0301al aero", "Montréal Ærø"],
    ["çalendar", "Calendar"],
  ])("reads %s without its accents", (query, name) => {
    expect(find(query)).toEqual([name]);
  });
  it.each([
    ["norhtshore", "Northshore"],
    ["nrothshore", "Northshore"],
    ["nothsh", "Northshore"],
    ["calender", "Calendar"],
    ["calandar", "Calendar"],
    ["goaly", "Goalie drills"],
    ["galie", "Goalie drills"],
    ["shapening", "Change my hollow"],
    ["atendance", "Roll call"],
    ["barn owsl", "Barn Owls, sub"],
    ["duty", "Duties"],
    ["skating", "My skates"],
  ])("forgives %s", (query, name) => {
    expect(find(query)[0]).toBe(name);
  });
  it.each(["zamboni", "xq", "calendar zamboni", "32", "kmi", "???"])(
    "finds nothing for %s",
    (query) => {
      expect(find(query)).toEqual([]);
    },
  );
});

describe("jobs", () => {
  const job = (id: string, rank: number, rest: Partial<Job> = {}): Job => ({
    id,
    place: id,
    rank,
    ...rest,
  });
  const ids = (jobs: Job[], put: Record<string, number> = {}, now = 1000) =>
    nextJobs(jobs, put, now).map(({ id }) => id);
  it("comes up in rank, with the pinned one on top", () => {
    const jobs = [
      job("clip", 4),
      job("sub", 2),
      job("tonight", 9, { pinned: true }),
      job("reply", 3),
    ];
    expect(ids(jobs)).toEqual(["tonight", "sub", "reply", "clip"]);
    expect(jobs[0]?.id).toBe("clip");
  });
  it("sends what was put off to the end, the last one furthest", () => {
    const jobs = [job("a", 1), job("b", 2), job("c", 3)];
    expect(ids(jobs, { a: 20 })).toEqual(["b", "c", "a"]);
    expect(ids(jobs, { a: 20, b: 10 })).toEqual(["c", "b", "a"]);
    expect(ids([...jobs, job("p", 4, { pinned: true })], { p: 5 })[0]).toBe(
      "p",
    );
  });
  it("drops a job the moment its time is up", () => {
    const jobs = [job("a", 1, { until: 1000 }), job("b", 2, { until: 1001 })];
    expect(ids(jobs)).toEqual(["b"]);
    expect(ids(jobs, {}, 1001)).toEqual([]);
  });
  it("sets no limit where the time could not be read", () => {
    expect(ids([job("a", 1, { until: Number.NaN })])).toEqual(["a"]);
  });
});

describe("the place of a page", () => {
  const entries = [
    place("results", { to: "/games?view=results" }),
    place("games", { to: "/games" }),
    place("rules", { to: "/games/rules/" }),
    place("home", { to: "/" }),
    place("elsewhere", { to: "https://rally.example/team" }),
  ];
  it.each([
    ["/games", "games"],
    ["/games/", "games"],
    ["/games/12", "games"],
    ["/games/rules/4", "rules"],
    ["/", "home"],
    ["/gamesheet", undefined],
    ["/team", undefined],
  ])("%s", (pathname, id) => {
    expect(placeOf(pathname, entries)?.id).toBe(id);
  });

  it("keeps a place marked on the pages that stand under it", () => {
    const entries = [
      place("bench", { to: "/grind?guild=1" }),
      place("sessions", {
        to: "/grind/sessions?guild=1",
        also: ["/grind/schedule"],
      }),
    ];
    expect(placeOf("/grind/schedule", entries)?.id).toBe("sessions");
    expect(placeOf("/grind/walk-in", entries)?.id).toBe("bench");
  });

  it("keeps a place marked on the views of its page that it names", () => {
    const entries = [
      place("overview", { to: "/hone?team=2" }),
      place("reviews", {
        to: "/hone?team=2&section=findings",
        also: ["/hone?team=2&section=review"],
      }),
    ];
    const at = (search: string) => placeOf("/hone", entries, search)?.id;
    expect(at("?team=2&section=review&player=7")).toBe("reviews");
    expect(at("?team=2")).toBe("overview");
  });

  it("knows which view of a page is shown", () => {
    const at = (to: string) => place(to, { to });
    const views = [
      at("/hone?guild=1&team=2"),
      at("/hone?guild=1&team=2&section=away"),
      at("/hone?guild=1&team=2&section=ice"),
    ];
    const shown = (search: string) => placeOf("/hone", views, search)?.to;
    expect(shown("?guild=1&team=2&section=ice&month=5")).toBe(views[2]?.to);
    expect(shown("?guild=1&team=2")).toBe(views[0]?.to);
    expect(shown("?guild=1&team=2&section=review")).toBe(views[0]?.to);
    expect(shown("?team=9")).toBe(views[0]?.to);
  });
});

describe("the bar of a phone", () => {
  const entry = (to: string, group: Entry["group"] = "games"): Entry => ({
    id: to,
    group,
    sign: "icon:swords",
    name: to,
    to,
    words: "",
  });
  const entries = ["game", "lineup", "roll", "after"].map((tab) =>
    entry(`/apps/gameday/g1?guild=1&tab=${tab}`),
  );
  const bar = { next: "/apps/gameday?guild=1", main: entries[1] as Entry };
  const at = (pathname: string, search = "") =>
    barPlace(pathname, search, bar, placeOf(pathname, entries, search));
  it("lights Next on the front page only", () => {
    expect(at("/apps/gameday", "?guild=1")).toBe("next");
  });
  it("lights the main place on its own tab", () => {
    expect(at("/apps/gameday/g1", "?guild=1&tab=lineup")).toBe("main");
  });
  it.each(["game", "roll", "after"])(
    "lights nothing on another tab of the same page: %s",
    (tab) => {
      expect(at("/apps/gameday/g1", `?guild=1&tab=${tab}`)).toBeUndefined();
    },
  );
  it("lights the main place while its work is open on the front page", () => {
    const working = { ...bar, working: true };
    expect(barPlace("/apps/gameday", "?guild=1", working, undefined)).toBe(
      "main",
    );
  });
});
