import { describe, expect, it } from "vitest";
import type { HoneData } from "../../../../src/team/coaching/view";
import {
  activeCut,
  fixtureOf,
  nextCut,
  playableCuts,
  privateAngles,
  rinkFor,
} from "./paired";

const rink = {
  id: "replay",
  game: "fixture",
  opponent: "Hawks",
  startsAt: 4000,
  seconds: 60,
};
const ice = {
  ...rink,
  id: "ice-rink-replay",
  game: "ice-job",
  sessionId: "b".repeat(32),
};
const cut = { id: "private", start: 9.8, end: 16.2 };
const marker = {
  id: cut.id,
  net: { start: cut.start, end: cut.end },
  angle: "goalie",
  at: 11.2,
};
const match = { id: rink.game, at: rink.startsAt, clips: [marker, marker] };
const open = {
  ...match,
  id: fixtureOf(ice),
  clips: [{ ...marker, id: "other" }],
};
function viewer(games: unknown[], staff = false) {
  const findings = [{ games }];
  return {
    plus: true,
    hone: true,
    replays: [rink, ice],
    evidence: {
      personal: staff ? [] : findings,
      team: findings,
      players: staff ? [{ id: "goalie", findings }] : [],
    },
  } as unknown as HoneData;
}

describe("Private replay angles", () => {
  it("uses only an exact authorized fixture or sheet and its original clock", () => {
    expect(rinkFor([rink, ice], rink.game, 4000, 60)).toBe(rink);
    expect(rinkFor([rink, ice], fixtureOf(ice), 4000)).toBe(ice);
    expect(rinkFor([rink, ice], ice.game, 4000)).toBeUndefined();
    expect(rinkFor([rink, ice], rink.game, 4001)).toBeUndefined();
    expect(rinkFor([rink, ice], rink.game, 4000, 59)).toBeUndefined();
    expect(
      rinkFor([rink, { ...rink, id: "also" }], rink.game, 4000),
    ).toBeUndefined();
  });
  it("deduplicates private readings and never projects from team or opposing feeds", () => {
    for (const staff of [false, true]) {
      const data = viewer(
        [
          match,
          open,
          { ...match, at: 4001, clips: [{ ...marker, id: "late" }] },
        ],
        staff,
      );
      const tracks = privateAngles(data, staff);
      expect(tracks.get(rink.id)).toEqual([cut]);
      expect(tracks.get(ice.id)).toEqual([{ ...cut, id: "other" }]);
      expect(privateAngles(data, !staff).size).toBe(0);
      expect(privateAngles({ ...data, plus: false }, staff).size).toBe(0);
      expect(privateAngles({ ...data, replays: [] }, staff).size).toBe(0);
    }
  });
  it("links the same clock to an existing rink example while preserving the example's own ID", () => {
    const example = {
      id: "example",
      angle: "rink",
      replay: { start: 9, end: 16 },
      reel: rink.id,
    };
    const data = viewer([
      match,
      {
        ...match,
        clips: [example, { ...example, id: "other-reel", reel: ice.id }],
      },
      { ...match, at: 4001, clips: [{ ...example, id: "different-date" }] },
      open,
      {
        ...open,
        id: ice.game,
        clips: [{ ...example, reel: ice.id, id: "open-example" }],
      },
    ]);
    const tracks = privateAngles(data, false);
    expect(tracks.get("example")).toEqual([cut]);
    expect(tracks.get("open-example")).toEqual([{ ...cut, id: "other" }]);
    expect(tracks.has("other-reel")).toBe(false);
    expect(tracks.has("different-date")).toBe(false);
    expect(privateAngles(data, true).size).toBe(0);
  });
  it("withholds malformed and unrelated angles", () => {
    for (const patch of [
      { angle: "rink" },
      { net: undefined },
      { at: 50 },
      { net: { start: 11, end: 9 } },
      { net: { start: 0, end: 90 } },
      { net: { start: NaN, end: 16 } },
    ]) {
      const data = viewer([{ ...match, clips: [{ ...marker, ...patch }] }]);
      expect(privateAngles(data, false).size).toBe(0);
    }
  });
  it("never holds the last frame through a gap or selects a different goalie during overlap", () => {
    const later = { ...cut, start: 14, end: 19, id: "other" };
    const spans = [{ start: 10, end: 20 }];
    const windows = playableCuts([cut, later], spans);
    expect(windows).toEqual([
      { cut, start: 10, end: 14 },
      { cut: later, start: 16.2, end: 19 },
    ]);
    expect(activeCut(windows, 10)).toBe(cut);
    expect(activeCut(windows, 14)).toBeUndefined();
    expect(activeCut(windows, 15)).toBeUndefined();
    const own = playableCuts([cut, later], spans, "private");
    expect(activeCut(own, 15)).toBe(cut);
    expect(activeCut(own, 17)).toBeUndefined();
    expect(nextCut(windows, 12)).toBe(16.2);
    expect(nextCut(windows, 17)).toBe(10);
    expect(nextCut([], 20)).toBeUndefined();
    const parts = playableCuts(
      [cut],
      [
        { start: 9, end: 11 },
        { start: 13, end: 15 },
      ],
    );
    expect(activeCut(parts, 11.1)).toBeUndefined();
    expect(nextCut(parts, 10)).toBe(13);
    expect(activeCut(parts, 14)?.start).toBe(9.8);
    expect(playableCuts([cut, { ...cut, id: "other" }], spans)).toEqual([]);
  });
});
