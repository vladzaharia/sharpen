import { describe, expect, it } from "vitest";
import {
  observationSource,
  type Position,
  type PositionObservation,
  parseObservations,
  positionEnd,
  type Scene,
} from "../src/team/coaching/observations";
import {
  spacingCues,
  spacingLesson,
  teamObservations,
  teamPattern,
} from "../src/team/coaching/position-review";
import type { Scrimmage } from "../src/team/coaching/scrimmage-types";
import { exerciseIds } from "../src/training/away/catalog";
import { exercise } from "../src/training/away/session";
import { previewDrill } from "../src/training/practice";

const source = observationSource("replays/example/", "edition");
const note = {
  kind: "draw" as const,
  at: 8,
  read: "A winger turns toward the far boards.",
};
const sheet = { version: 1, source, team: [note], positions: [] };
const parse = (obj: unknown) => parseObservations(obj, source, 20);
function travel(x: number, y: number, step = 24): PositionObservation["line"] {
  return Array.from({ length: 7 }, (_, i) => [x + i * step, y]);
}
const tests: Record<Position, [number, number, number, number, number?]> = {
  wall: [10, 315, 40, 280],
  slot: [700, 0, 740, 50],
  race: [-270, 50, -240, 100],
  wide: [20, -200, 80, 150],
  layers: [285, 10, 730, 100],
  close: [90, 70, 140, 70],
  trailer: [-215, 50, 15, 60],
  outlet: [80, 95, 200, 310],
};
function route(kind: Position): PositionObservation {
  const [x, y, a, b, step] = tests[kind];
  return {
    kind,
    number: 0,
    color: 14,
    at: 0,
    line: travel(x, y, step),
    peer: travel(a, b, step),
  };
}
function read(...positions: unknown[]) {
  return parse({ ...sheet, positions });
}

describe("Protected recording observations", () => {
  it("binds the data to one recording and its current map and chapter inventory", () => {
    expect(parse(sheet)?.team).toEqual([note]);
    for (const bad of [
      null,
      {},
      [],
      { ...sheet, source: observationSource("replays/other/", "edition") },
      { ...sheet, source: observationSource("replays/example/", "edit") },
      { ...sheet, version: 2 },
      { ...sheet, report: "extra" },
      { ...sheet, team: [] },
      { ...sheet, team: Array(193).fill(note) },
      { ...sheet, positions: Array(257).fill(route("wide")) },
    ]) {
      expect(parse(bad)).toBeUndefined();
    }
  });
  it("only accepts ordered, bounded and anonymous descriptions", () => {
    for (const entry of [
      null,
      {},
      { ...note, at: Infinity },
      { ...note, at: -1 },
      { ...note, at: 20 },
      { ...note, kind: "goal" },
      { ...note, number: 0 },
      ...[
        "Watch #17.",
        "Call @Alice.",
        "https://example.test",
        "<b>Watch the far side</b>.",
        "Pass\ninside.",
        `${"A".repeat(161)}.`,
      ].map((read) => ({ ...note, read })),
    ])
      expect(parse({ ...sheet, team: [entry] })).toBeUndefined();
    for (const at of [8, 7])
      expect(
        parse({ ...sheet, team: [note, { ...note, at }] }),
      ).toBeUndefined();
    expect(
      parse({
        ...sheet,
        team: [
          { ...note, at: 0 },
          { ...note, at: 19.9 },
        ],
      }),
    ).toBeDefined();
  });
  it.each(Object.keys(tests) as Position[])(
    "checks both paths at every tick of a %s example",
    (kind) => {
      const event = route(kind);
      expect(positionEnd(event)).toBe(1.2);
      expect(read(event)?.positions).toEqual([event]);
      const broken = structuredClone(event);
      broken.peer[3] = [900, 390];
      expect(read(broken)).toBeUndefined();
    },
  );
  it("excludes discontinuous paths, wrong durations, unsupported claims and stationary detections", () => {
    const p = route("close");
    for (const edit of [
      { at: 0.1 },
      { at: 18.8 },
      { at: -0.2 },
      { number: -1 },
      { number: 100 },
      { color: 0 },
      { color: 255 },
      { kind: "draw" },
      { kind: "goal" },
      { id: "opponent" },
      { line: p.line.slice(1) },
      { peer: p.peer.slice(1) },
      { line: travel(100, 80, 0), peer: travel(150, 80, 0) },
      { line: travel(100, 80, 70), peer: travel(150, 80, 70) },
      { line: travel(100, 80.1) },
      { peer: p.line },
      { line: [...p.line, [90, 70, 2]] },
      { line: Array(22).fill([100, 70]), peer: Array(22).fill([140, 70]) },
    ])
      expect(read({ ...p, ...edit })).toBeUndefined();
    expect(
      read({ ...route("wide"), peer: travel(130, 180, -24) }),
    ).toBeUndefined();
    expect(
      read({
        ...route("trailer"),
        line: travel(40, 45),
        peer: travel(-200, 50),
      }),
    ).toBeUndefined();
  });
  it("keeps zero, agrees on direction, and rejects overlapping or reversed examples only for that exact shirt", () => {
    const p = route("wide");
    expect(read(p, { ...p, at: 1.2 })).toBeUndefined();
    expect(read({ ...p, at: 5 }, p)).toBeUndefined();
    expect(
      read(p, { ...p, color: 11 }, { ...p, number: 99 }, { ...p, at: 1.4 })
        ?.positions,
    ).toHaveLength(4);
  });
  it.each(Object.keys(spacingCues) as Scene[])(
    "connects %s to a real on-ice setup and strength exercise",
    (kind) => {
      const lesson = spacingLesson(kind);
      expect.assert(lesson);
      const drill = previewDrill(lesson.ice.i, lesson.ice);
      expect.assert(drill);
      expect(drill.title).toBeTruthy();
      const id = exerciseIds[lesson.away];
      expect.assert(id);
      expect(exercise(id)?.title).toBeTruthy();
    },
  );
  it("compares distinct dates once and separates a team scene from a shift boundary", () => {
    const session = (day: number): Scrimmage => ({
      startsAt: Date.UTC(2030, 0, day, 18) / 1000,
      endsAt: Date.UTC(2030, 0, day, 18, 5) / 1000,
      date: `2030-01-${day}`,
      rink: "Rink",
      opponent: "Visitors",
      goals: [],
      offensive: 0,
      observations: [{ ...note, at: 7 }, note, { ...note, at: 9 }],
      skaters: [
        {
          number: 0,
          role: "skater",
          seconds: 1,
          shifts: 1,
          longest: 1,
          url: "",
          partners: [],
          goalsFor: 0,
          goalsAgainst: 0,
          shiftStarts: [8],
          shiftSeconds: [1],
        },
      ],
    });
    const a = session(12),
      b = session(19);
    expect(teamObservations(a, 0)).toEqual([{ session: a, note, shift: 1 }]);
    expect(teamObservations(a, 1)).toEqual([]);
    expect(teamObservations(a)).toHaveLength(3);
    expect(teamPattern([a, a])).toBeUndefined();
    const result = teamPattern([a, b, b]);
    expect(result?.dates).toBe(2);
    expect(result?.first.session).toBe(b);
    expect(result?.last.session).toBe(a);
  });
});
