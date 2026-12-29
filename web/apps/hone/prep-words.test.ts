import { describe, expect, it } from "vitest";
import {
  calls,
  callsFor,
  goalieCounters,
  places,
} from "../../../src/team/coaching/reads";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import type { HoneData } from "../../../src/team/coaching/view";
import { play, drawn as staged } from "./prep-play";
import {
  filmless,
  gameDay,
  jobs,
  keeperOf,
  linesOf,
  out,
  picks,
  place,
  plates,
  type Read,
  role,
} from "./prep-words";
import { answerWords } from "./replay/answer-words";

const roster = [
  { id: "a", name: "Hollander", number: "24" },
  { id: "b", name: "Dunlop", number: "7" },
  { id: "c", name: "Wu" },
  { id: "d", name: "Wu Day", number: "16" },
  { id: "e", name: "Upton Ray", number: "12" },
];
const drawn = (labels?: [string, string][]) =>
  ({
    team: "t",
    next: { id: "g" },
    practice: { roster },
    ...(labels && {
      draft: { revision: 1, evidenceVersion: "v" },
      draftRoster: { team: "t", game: "g", revision: 1, version: "v", labels },
    }),
  }) as unknown as HoneData;
const at = (line: ReturnType<typeof out>) =>
  Object.fromEntries(line.at.map((p) => [p.player.id, p.spot]));

describe("who is out", () => {
  const first: [string, string][] = [
    ["L1C", "Dunlop"],
    ["L1W1", "Wu"],
    ["L1W2", "Hollander"],
    ["P1L", "Upton Ray"],
    ["P1R", "Wu Day"],
  ];
  it("stands and is called as the lineup says", () => {
    const line = out(drawn(first), ["a", "b", "c"]);
    expect(line.name).toBe("Line 1");
    expect(at(line)).toEqual({ a: "RW", b: "C", c: "LW" });
    const pair = out(drawn(first), ["d", "e"]);
    expect(pair.name).toBe("Pair 1");
    expect(at(pair)).toEqual({ d: "RD", e: "LD" });
  });
  it("is called by names when it is not one whole line", () => {
    const five = out(drawn(first), ["a", "b", "c", "d", "e"]);
    expect(five.name).toBe("Hollander, Dunlop, Wu, Wu Day, Upton");
    expect(at(five)).toEqual({ a: "RW", b: "C", c: "LW", d: "RD", e: "LD" });
    expect(out(drawn(first), ["a", "b"]).name).toBe("Hollander, Dunlop");
  });
  it("fills the places in turn without a lineup", () => {
    const line = out(drawn(), ["a", "b", "c"]);
    expect(line.name).toBe("Hollander, Dunlop, Wu");
    expect(at(line)).toEqual({ a: "C", b: "LW", c: "RW" });
    expect(at(out(drawn(), ["a", "b"]))).toEqual({ a: "LD", b: "RD" });
  });
});

describe("all lines for one habit", () => {
  const found = (key: Metric, hits: number, seen: number, id = "one") => ({
    key,
    hits,
    seen,
    unclear: 0,
    games: [{ id, title: "Seals", at: 10, hits, seen, unclear: 0, clips: [] }],
  });
  const key = "entry" as Metric;
  const data = {
    ...drawn(),
    evidence: {
      matchups: [
        {
          id: "s",
          findings: [],
          units: [
            { players: ["a", "b"], findings: [found(key, 2, 3)] },
            { players: ["d", "e"], findings: [] },
            { players: ["a", "gone"], findings: [found(key, 1, 1)] },
          ],
        },
      ],
    },
  } as unknown as HoneData;
  const open = (subject: Read["subject"], game?: string) =>
    linesOf(data, {
      subject,
      game,
      finding: found(key, 4, 7),
    } as unknown as Read).map((l) => [l.name, l.found?.hits, l.subject]);

  it("counts every line that has a name, also one without the habit", () => {
    const line = (...unit: string[]) => ({ kind: "matchup", id: "s", unit });
    expect(open({ kind: "matchup", id: "s" }, "one")).toEqual([
      ["Hollander, Dunlop", 2, line("a", "b")],
      ["Wu Day, Upton", undefined, line("d", "e")],
    ]);
    expect(open({ kind: "matchup", id: "s" }, "two")[0]?.[1]).toBeUndefined();
  });
  it("says nothing of our lines for a habit of theirs", () => {
    expect(open({ kind: "scout", id: "s" })).toEqual([]);
  });
});

describe("the day a game is on", () => {
  // Wednesday Dec 9, 2026, noon in Los Angeles.
  const now = 1_796_846_400;
  const zone = "America/Los_Angeles";

  it("is the weekday within six days", () => {
    expect(gameDay(now + 6 * 86400, now, zone)).toBe("Tue");
  });

  it("carries the date past six days", () => {
    expect(gameDay(now + 7 * 86400, now, zone)).toBe("Wed Dec 16");
  });
});

describe("the bench", () => {
  const keys = Object.keys(topics) as Metric[];
  const read = (key: Metric) => ({ finding: { key } }) as unknown as Read;

  it("has a goalie's part only for a habit of theirs that was seen", () => {
    const [key] = keys.filter(
      (k) => topics[k].kind === "scout" && k in goalieCounters,
    );
    if (!key) throw new Error("No habit with a part for the goalie");
    const of = (kind: string, hits: number) =>
      ({ finding: { key, hits }, subject: { kind } }) as unknown as Read;
    expect(keeperOf(of("scout", 2))).toBe(goalieCounters[key]);
    expect(keeperOf(of("scout", 0))).toBeUndefined();
    expect(keeperOf(of("team", 2))).toBeUndefined();
  });

  it("has someone to name for every habit", () => {
    expect(keys.filter((key) => !(role(key) ?? place(key)))).toEqual([]);
  });

  it("numbers only two calls for one place", () => {
    const wings = keys.filter((key) => place(key) === "Wing").slice(0, 2);
    const back = keys.find((key) => place(key) === "Defense");
    if (!back) throw new Error("No call for the defense");
    expect(picks([...wings, back].map(read))).toEqual([
      "Wing 1",
      "Wing 2",
      "Defense",
    ]);
  });

  it("draws the answer to their habit and everyone in it", () => {
    for (const key of keys.filter((k) => topics[k].kind === "scout")) {
      const answer = answerWords({ key, matched: true }, false).play;
      const shown = play(key);
      expect(!!shown, key).toBe(!!answer);
      if (!answer || !shown) continue;
      expect(shown, key).toEqual(staged(answer.scene));
      expect(shown.skaters.map((s) => s.id).toSorted()).toEqual(
        Object.keys(answer.scene.tracks)
          .filter((id) => id !== "p")
          .toSorted(),
      );
      const [x, y, w, h] = shown.view;
      for (const { at: spot } of shown.skaters) {
        expect(spot[0]).toBeGreaterThan(x);
        expect(spot[0]).toBeLessThan(x + w);
        expect(spot[1]).toBeGreaterThan(y);
        expect(spot[1]).toBeLessThan(y + h);
      }
    }
  });

  it("lights those a call is for, and shows no line without a lineup", () => {
    const wing = keys.find((key) => place(key) === "Wing");
    if (!wing) throw new Error("No call for a wing");
    expect(plates(drawn(), wing)).toEqual([]);
    const [line] = plates(
      drawn([
        ["L1C", "Dunlop"],
        ["L1W1", "Wu"],
        ["L1W2", "Hollander"],
        ["P1L", "Upton Ray"],
      ]),
      wing,
    );
    expect(line?.rows.flat().map(({ who, on }) => [who, on])).toEqual([
      ["Wu", true],
      ["Dunlop", false],
      ["Hollander", true],
      ["Upton Ray", false],
    ]);
  });
});

describe("what every place does about a habit of theirs", () => {
  const scouts = (Object.keys(topics) as Metric[]).filter(
    (key) => topics[key].kind === "scout",
  );
  const lines = Object.values(calls).flatMap((own) =>
    places.map((at) => own[at]),
  );
  const read = (key: Metric) =>
    ({
      finding: { key, hits: 1 },
      subject: { kind: "scout", id: "s" },
    }) as Read;

  it("has a short line of its own for each place", () => {
    expect(Object.keys(calls).toSorted()).toEqual(scouts.toSorted());
    expect(lines).toHaveLength(scouts.length * places.length);
    for (const line of lines) {
      expect(line).toMatch(/\S\.$/);
      expect(line.split(/\s+/).length, line).toBeLessThanOrEqual(14);
    }
    const said = lines.flatMap((line) => line.split(/(?<=[.?]) /));
    expect(said.filter((one, i) => said.indexOf(one) !== i)).toEqual([]);
  });

  it("gives the play to the one it is drawn for", () => {
    for (const key of scouts)
      expect(callsFor(key)?.lead === "defense", key).toBe(
        place(key) === "Defense",
      );
  });

  it("lists all three for the open habit, whatever else is called", () => {
    for (const key of scouts) {
      const all = jobs(drawn(), [], scouts.map(read), read(key));
      expect(
        all.map((job) => job.say),
        key,
      ).toEqual(places.map((at) => callsFor(key)?.[at]));
      expect(all.map((job) => job.place)).toContain(place(key));
    }
  });

  it("names the skaters of the line at each place", () => {
    const data = drawn([
      ["L1C", "Dunlop"],
      ["L1W1", "Wu"],
      ["P1L", "Upton Ray"],
    ]);
    const who = (key: Metric) =>
      jobs(data, [], [], read(key)).map((job) => job.who.map((p) => p.name));
    expect(who("scout1")).toEqual([["Wu", "Dunlop"], ["Upton Ray"], []]);
    expect(who("scout4")).toEqual([["Wu"], ["Upton Ray"], []]);
    expect(who("scout17")).toEqual([["Wu", "Dunlop"], ["Upton Ray"], []]);
  });
});

it("offers no practice from film of a club's habit that has none", () => {
  const read = (kind: "scout" | "matchup", hits: number) =>
    ({
      finding: { key: "support", hits, seen: 3 },
      subject: { kind, id: "club" },
    }) as unknown as Parameters<typeof filmless>[0];
  expect(filmless(read("scout", 0))).toBe(true);
  expect(filmless(read("scout", 1))).toBe(false);
  expect(filmless(read("matchup", 0))).toBe(false);
});
