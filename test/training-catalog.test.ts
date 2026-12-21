import { describe, expect, it } from "vitest";
import {
  activity,
  appearsFor,
  byBasics,
  categories,
  drillAt,
  drills,
  effortLabels,
  fundamentalOrder,
  groupFit,
  levels,
  matchesClass,
  needsLane,
  netReq,
  peopleRange,
  planIDs,
  previewDrill,
  ratingFor,
  searchRank,
  smallArea,
  turnList,
  variantsFor,
} from "../src/training/practice";
import { cueTime, resources } from "../src/training/resources";
import { quickSessions } from "../src/training/sessions";
import {
  fitsSession,
  goaliePace,
  goalieSessionPace,
  type SessionOptions,
  selectSession,
  summaries,
  TrainingError,
  technique,
  validSetup,
} from "../src/training/summary";

const flags = [false, true];
const groups = [1, 2, 3].flatMap((people) =>
  flags.map((goalie) => ({ people, goalie })),
);

describe("training catalog", () => {
  it("keeps the same drill identifiers, instructions and ratings across views", () => {
    expect(summaries).toHaveLength(70);
    expect(drills).toHaveLength(summaries.length);
    expect(new Set(drills.map((d) => d.id)).size).toBe(drills.length);
    const setups = new Set<string>();
    const basics = [];
    for (const [i, d] of drills.entries()) {
      expect(summaries[i]).toEqual({
        title: d.title,
        skill: d.skill,
        minutes: d.minutes,
        category: d.category,
        min: d.min,
        max: d.max,
        goalie: d.goalie,
        gear: d.gear,
        steps: d.steps,
        target: d.target,
      });
      expect(categories).toContain(d.category);
      expect(peopleRange(i)).toMatch(/^[1-3](?:–[1-3])?$/);
      expect(d.minutes).toBeGreaterThan(0);
      expect(d.steps.length).toBeGreaterThan(0);
      expect(previewDrill(i)?.id).toBe(d.id);
      if (matchesClass(previewDrill(i, { basics: true }), "Basics"))
        basics.push(i);
      for (const { people, goalie } of groups) {
        const x = previewDrill(i, { count: people, net: goalie });
        expect(Boolean(x)).toBe(validSetup(i, people, goalie));
        if (!x) continue;
        for (const item of [x, activity(i, people, goalie, true)]) {
          setups.add(item.idKey);
          const rating = ratingFor(item);
          expect(
            matchesClass(
              item,
              item.category,
              levels[rating.difficulty],
              effortLabels[rating.intensity],
            ),
          ).toBe(true);
          expect(matchesClass(item, "Basics")).toBe(rating.basic);
        }
      }
    }
    expect(setups.size).toBe(100);
    expect(basics).toHaveLength(27);
    expect(basics.sort(byBasics)).toEqual(fundamentalOrder);
  });

  it("matches roles to both illustrations, including standby and parallel turns", () => {
    let setups = 0,
      lanes = 0;
    for (const { people, goalie } of groups)
      for (const [i, d] of drills.entries()) {
        if (!groupFit(d, i, people, goalie)) continue;
        setups++;
        const lane = needsLane(d, i);
        if (lane) lanes++;
        const x = activity(i, people, goalie);
        const skaters = Array.from(
          { length: people - Number(goalie) },
          (_, j) => j,
        );
        const turns = turnList(x, skaters);
        expect(turns).toHaveLength(skaters.length);
        expect(turns.every((t) => t.role)).toBe(true);
        expect(x.roles.length).toBeLessThanOrEqual(skaters.length);
        for (const { tracks, asset } of [x.pair.show, x.pair.avoid]) {
          expect(Boolean(tracks.G), asset).toBe(goalie);
          const actors = Object.keys(tracks).filter(
            (k) => k !== "G" && k !== "p",
          );
          expect(actors.map((k) => k.replace(/^-/, "")).sort(), asset).toEqual(
            x.roles.map((_, j) => String.fromCharCode(65 + j)),
          );
          if (lane)
            expect(
              actors.filter((k) => Array.isArray(tracks[k]?.[0])),
              asset,
            ).toHaveLength(1);
        }
      }
    expect([setups, lanes]).toEqual([169, 57]);
    expect(
      turnList(activity(8, 3, false), [1, 2, 3]).every(
        (t) => t.role === "Control the puck" && !t.letter,
      ),
    ).toBe(true);
    expect(turnList(activity(28, 2, true), [1])).toEqual([
      { name: 1, letter: "", role: "Watch from the side" },
    ]);
    expect(turnList(activity(2, 3, false), [1, 2, 3], 1)).toEqual([
      { name: 2, letter: "A", role: "Receive" },
      { name: 3, letter: "B", role: "Feed" },
      { name: 1, letter: "", role: "Wait outside" },
    ]);
  });

  it("fits every named session to its people and goalie", () => {
    expect(quickSessions).toHaveLength(34);
    for (const { title, setup, drills: ids, work } of quickSessions) {
      const { people: count, goalie: net } = setup;
      expect(setup.minutes).toBe(work + 4);
      expect(
        ids.every((i) => fitsSession(i, setup)),
        title,
      ).toBe(true);
      expect(new Set(ids).size).toBe(ids.length);
      const items = ids.map((i) => previewDrill(i, { count, net }));
      expect(items.every(Boolean), title).toBe(true);
      if (setup.basics)
        expect(items.every((x) => matchesClass(x, "Basics"))).toBe(true);
    }
  });

  it("finds aliases and puts a named drill ahead of a passing reference", () => {
    const solo = activity(0, 1, false);
    expect(appearsFor(solo, "  OFFSIDE   timing ")).toBe(true);
    expect(searchRank(solo, "staggered entry")).toBe(0);
    expect(searchRank(solo, "carry over")).toBe(1);
    expect(appearsFor(solo, "crossover")).toBe(false);
    expect(previewDrill(7, { category: "Puck skills" })?.category).toBe(
      "Puck skills",
    );
    expect(previewDrill(7, { category: "Goalie" })?.selectedGoalie).toBe(true);
  });

  it("keeps a no-shot search separate from slow feeds and live shots", () => {
    for (const people of [1, 2, 3]) {
      for (const i of drills.keys()) {
        const x = previewDrill(i, { count: people, net: true });
        if (!x) continue;
        const pace = [44, 60, 61, 63, 69].includes(i)
          ? "Slow feeds"
          : [6, 30, 31, 51, 62, 68].includes(i)
            ? "Low shots"
            : "No shots";
        expect(goaliePace(i), x.title).toBe(pace);
        expect(x.gear, x.title).toContain("full goalie gear");
        expect(netReq(i), x.title).toBe(true);
        expect(appearsFor(x, "  no  shots  "), x.title).toBe(
          pace === "No shots",
        );
        expect(appearsFor(x, "no-shot goalie"), x.title).toBe(
          pace === "No shots",
        );
        expect(appearsFor(x, "low shots"), x.title).toBe(pace === "Low shots");
        expect(appearsFor(x, "slow-feed goaltender"), x.title).toBe(
          pace === "Slow feeds",
        );
      }
    }
    expect(appearsFor(activity(7, 1, false), "no shots")).toBe(false);
    expect(appearsFor(activity(46, 2, true), "wraparound")).toBe(true);
    expect(appearsFor(activity(51, 3, true), "rebound reset")).toBe(true);
    expect(goalieSessionPace([29, 45, 44])).toBe("Slow feeds");
    expect(goalieSessionPace([44, 30, 7])).toBe("Low shots");
    expect(goalieSessionPace([40, 28, 41])).toBe("No shots");
    expect(goalieSessionPace([40, 0])).toBeUndefined();
    expect(goalieSessionPace([])).toBeUndefined();
  });

  it("covers solo, partner and team goalie skills without changing the original session IDs", () => {
    expect(quickSessions[9]?.drills).toEqual([28, 29, 7]);
    expect(quickSessions[10]?.drills).toEqual([28, 30, 7]);
    expect(quickSessions[11]?.drills).toEqual([7, 29, 31]);
    const sessions = quickSessions.slice(16);
    expect(sessions.slice(0, 6).map(({ setup }) => setup.people)).toEqual([
      1, 1, 2, 2, 3, 3,
    ]);
    const featured = new Set(sessions.flatMap((s) => s.drills));
    for (const { setup, drills: ids } of sessions) {
      expect(setup.goalie).toBe(true);
      expect(goalieSessionPace(ids)).toBeDefined();
      expect(
        ids.some(
          (i) =>
            activity(i, setup.people, true).roles.length === setup.people - 1,
        ),
      ).toBe(true);
    }
    for (let i = 40; i < drills.length; i++) {
      const d = drillAt(i);
      expect(featured.has(i), d.title).toBe(true);
      expect(d.category).toBe("Goalie");
      expect(d.goalie).toBe(true);
      expect(
        d.setup && d.fix && d.why && d.target && d.progression,
        d.title,
      ).toBeTruthy();
      expect(validSetup(i, d.min - 1, true)).toBe(false);
      expect(validSetup(i, d.min, false)).toBe(false);
      expect(activity(i, d.min, true).roles).toHaveLength(d.min - 1);
    }
  });

  it("links every setup to a timed demonstration and one matching guide without fetching them", () => {
    for (const [i] of drills.entries()) {
      for (const key of [`d${i}`, ...variantsFor(i)]) {
        const links = resources(i, key);
        expect(links[0].seconds, key).toBeGreaterThan(0);
        expect(links.filter((l) => !l.video)).toHaveLength(1);
        expect(new Set(links.map((l) => l.url)).size).toBe(links.length);
        expect(technique(i, key)).toEqual({
          video: links[0].url,
          guide: links.at(-1)?.url,
        });
        for (const link of links) {
          const url = new URL(link.url);
          expect(url.protocol).toBe("https:");
          expect(link.source && link.topic && link.watch).toBeTruthy();
          if (!link.video) continue;
          expect(url.host).toBe("www.youtube.com");
          expect(url.searchParams.get("v")).toMatch(/^[a-zA-Z0-9_-]{11}$/);
          expect(url.searchParams.get("t")).toBe(
            link.seconds ? `${link.seconds}s` : null,
          );
        }
      }
    }
    expect(technique(7, "s7")).toEqual(technique(12));
    expect(technique(7, "c7")).toEqual(technique(12));
    expect(technique(6, "s6")).toEqual(technique(6, "g6"));
    expect(technique(6, "s6").video).not.toEqual(technique(6).video);
    expect(cueTime(2)).toBe("0:02");
    expect(cueTime(101)).toBe("1:41");
  });
});

const defaults: SessionOptions = {
  people: 1,
  goalie: false,
  minutes: 20,
  basics: false,
  small: false,
  group: false,
  priority: [],
};

describe("session selection", () => {
  it("uses the available partners in short goalie sessions while respecting review priorities", () => {
    for (const people of [1, 2, 3]) {
      const picks = selectSession({ ...defaults, people, goalie: true });
      expect(picks.length).toBeGreaterThan(0);
      for (const i of picks)
        expect(activity(i, people, true).roles).toHaveLength(people - 1);
    }
    const options = { ...defaults, goalie: true, people: 3, priority: [51] };
    expect(selectSession(options)[0]).toBe(51);
    expect(selectSession({ ...options, basics: true })).not.toContain(51);
    expect(selectSession({ ...options, people: 2 })).not.toContain(51);
  });
  it("reserves four minutes and respects area, people and Basics across the picker", () => {
    for (const { people, goalie } of groups)
      for (const basics of flags)
        for (const small of flags)
          for (const minutes of [20, 30, 45, 60])
            for (const group of flags) {
              const ids = selectSession({
                people,
                goalie,
                basics,
                small,
                minutes,
                group,
                priority: [],
              });
              expect(ids).toEqual(
                planIDs({
                  n: people,
                  g: goalie,
                  basics,
                  area: small ? "Small area" : "Any space",
                  minutes,
                  group,
                }),
              );
              expect(ids.length).toBeGreaterThan(0);
              expect(new Set(ids).size).toBe(ids.length);
              expect(
                ids.reduce((total, id) => total + drillAt(id).minutes, 0),
              ).toBeLessThanOrEqual(minutes - 4);
              for (const i of ids) {
                expect(validSetup(i, people, goalie)).toBe(true);
                if (small && !goalie) expect(smallArea(i)).toBe(true);
                if (basics)
                  expect(ratingFor(activity(i, people, goalie))).toMatchObject({
                    basic: true,
                    difficulty: 1,
                  });
              }
            }
    expect(selectSession({ ...defaults, basics: true })).toEqual([8, 12, 14]);
  });

  it("applies area and skill limits to individual changes in a session", () => {
    const small = { ...defaults, small: true };
    expect(fitsSession(8, small)).toBe(true);
    expect(fitsSession(0, small)).toBe(false);
    expect(fitsSession(28, { ...small, goalie: true })).toBe(true);
    const basic = { ...defaults, basics: true };
    expect(fitsSession(6, basic)).toBe(true);
    expect(fitsSession(6, { ...basic, people: 2 })).toBe(false);
    expect(fitsSession(6, { ...basic, people: 2, goalie: true })).toBe(true);
  });

  it("filters the selected version before ranking priorities and treats effort separately from difficulty", () => {
    const priority = [-1, 31, 21, 21, 20, 6];
    expect(selectSession({ ...defaults, priority })).toEqual([21, 20]);
    expect(selectSession({ ...defaults, priority, maxDifficulty: 1 })).toEqual([
      21, 6,
    ]);
    expect(selectSession({ ...defaults, priority, maxIntensity: 2 })).toEqual([
      20, 6,
    ]);
    expect(selectSession({ ...defaults, priority: [6], basics: true })[0]).toBe(
      6,
    );
    expect(
      selectSession({ ...defaults, people: 2, priority: [6], basics: true }),
    ).not.toContain(6);
    expect(
      selectSession({ ...defaults, priority: [6], minutes: 11 }),
    ).not.toContain(6);
    expect(selectSession({ ...defaults, priority: [6], minutes: 12 })).toEqual([
      6,
    ]);
  });

  it("rejects invalid IDs and infeasible setups before reading a lesson", () => {
    for (const id of [-1, 0.5, summaries.length, Number.NaN]) {
      expect(validSetup(id, 2, false)).toBe(false);
      expect(previewDrill(id)).toBeNull();
      expect(() => technique(id)).toThrow(TrainingError);
    }
    for (const people of [0, 1.5, 4])
      expect(selectSession({ ...defaults, people })).toEqual([]);
    expect(selectSession({ ...defaults, minutes: 8 })).toEqual([]);
    expect(selectSession({ ...defaults, minutes: Infinity })).toEqual([]);
    expect(selectSession({ ...defaults, maxIntensity: 0 })).toEqual([]);
    expect(() => activity(6, 1, true)).toThrow(TrainingError);
    expect(() => ratingFor({ idKey: "s404" })).toThrow(TrainingError);
  });
});
