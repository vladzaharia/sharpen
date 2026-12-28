import { describe, expect, it } from "vitest";
import drawn from "../../../../../scripts/fixtures/replay-rink.json";
import {
  type Head,
  sentHead,
  type XY,
} from "../../../../../src/team/coaching/record/form";
import madeUp from "../../../../../test/fixtures/record/made-up.json";
import { camera } from "../lens";
import { filmView, ofRink, project } from "./camera";
import { loadGame, loadMinutes, open } from "./load";
import { filmPuck, onFilm, puckAt } from "./puck";

const head = sentHead(madeUp.head as unknown as Head);
const files = madeUp.files as unknown as Record<string, Record<string, string>>;
const read = async (_id: string, asset: unknown) => {
  const { record, minute = 0 } = asset as { record: string; minute?: number };
  if (record === "head") return Response.json(head);
  if (record === "numbers") return Response.json([]);
  const text = files[record]?.[String(minute)] ?? "";
  return new Response(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
};
const signal = new AbortController().signal;
const record = async () => {
  const game = await loadGame(read, "r", signal);
  return open(game, await loadMinutes(read, "r", game, 0, new Map(), signal));
};

describe("the puck of a record", () => {
  it("is nowhere when the record has none at that moment", async () => {
    const game = await record();
    expect(puckAt(game, 5)).toBeNull();
    expect(puckAt(game, 30)).toBeNull();
  });

  it("is solid with a short tail when it is there, faint with none when not", async () => {
    const game = await record();
    const there = puckAt(game, 12);
    expect(there?.solid).toBe(1);
    expect(there?.tail).toHaveLength(5);
    const faint = puckAt(game, 41);
    expect(faint?.solid).toBe(0);
    expect(faint?.tail).toEqual([]);
  });

  it("starts its tail where it was first seen", async () => {
    const game = await record();
    expect(puckAt(game, 10)?.tail).toEqual([]);
    expect(puckAt(game, 10.2)?.tail).toHaveLength(2);
  });

  it("lies between two moments of the record", async () => {
    const game = await record();
    const [a, b] = [game.puck(21), game.puck(21.1)];
    const between = puckAt(game, 21.05);
    expect(between?.at[0]).toBeCloseTo(((a?.x ?? 0) + (b?.x ?? 0)) / 2);
    expect(between?.at[1]).toBeCloseTo(((a?.y ?? 0) + (b?.y ?? 0)) / 2);
  });

  it("changes over a moment, or at once for less motion", () => {
    const made = {
      puck: (at: number) => ({
        x: 1,
        y: 1,
        as: at < 1 ? ("worked" as const) : ("seen" as const),
      }),
    };
    expect(puckAt(made, 1)?.solid).toBe(0.5);
    expect(puckAt(made, 1, true)?.solid).toBe(1);
  });

  it("falls on the film where the drawing over the film has the place", () => {
    const film = camera([0, 18, 0], [0, 20, 60]);
    if (!film) throw new Error("no camera");
    const view = filmView(head, film, 16 / 9);
    for (const place of [
      [100, 42],
      [70, 20],
      [130, 60],
    ] as XY[]) {
      const mark = onFilm(head, place);
      const seen = project(view, 16 / 9, ofRink(place, head.rink));
      const shown = mark && film.project(mark.x, mark.y);
      expect(shown?.[0]).toBeCloseTo(seen?.[0] ?? Number.NaN, 3);
      expect(shown?.[1]).toBeCloseTo(seen?.[1] ?? Number.NaN, 3);
    }
  });

  it.each([45, 72])("does so on a picture %i degrees high", (high) => {
    const film = camera([0, 18, 0, 180, high], [0, 18, 40]);
    if (!film) throw new Error("no camera");
    const view = filmView(head, film, 16 / 9);
    let found = 0;
    for (let x = 40; x <= 160; x += 10)
      for (let y = 10; y <= 80; y += 10) {
        const mark = onFilm(head, [x, y], [180, high]);
        if (!mark) continue;
        found++;
        const seen = project(view, 16 / 9, ofRink([x, y], head.rink));
        const shown = film.project(mark.x, mark.y);
        expect(shown?.[0]).toBeCloseTo(seen?.[0] ?? Number.NaN, 3);
        expect(shown?.[1]).toBeCloseTo(seen?.[1] ?? Number.NaN, 3);
      }
    expect(found).toBeGreaterThan(3);
  });

  it("hands the film the puck in the panorama's pixels", async () => {
    const game = await record();
    const found = filmPuck(game, head)(12, false);
    expect(found?.at.x).toBeGreaterThan(0);
    expect(filmPuck(game, head)(5, false)).toBeNull();
  });

  // A record and a film that agree: the camera is the drawn film's, found from
  // its own map. A skater's rink place, sent the way the puck goes, must land
  // on that skater's spot, so what is true of it is true of the puck.
  it("falls where the replay map has a skater at the same rink place", () => {
    const own: typeof head = {
      ...head,
      rink: { ...head.rink, length: 200, width: 85 },
      cam: {
        ...head.cam,
        at: [100, -28.57, 32.01],
        yaw: -0.0004,
        pitch: -0.4941,
        roll: 0.0001,
      },
    };
    const spots = drawn.parts.flatMap((part) =>
      part.flatMap((tick) =>
        ((tick[4] ?? []) as number[][]).map((spot) => {
          const [, x = 0, y = 0, , , rinkX = 0, rinkY = 0] = spot;
          const place: XY = [rinkX / 10 + 100, rinkY / 10 + 42.5];
          return { spot: { x, y }, place };
        }),
      ),
    );
    const across = spots.map((one) => one.place[1]);
    expect(Math.min(...across)).toBeLessThan(15);
    expect(Math.max(...across)).toBeGreaterThan(70);
    const turned = camera([5, 28, 3], [-30, 18, 55]);
    if (!turned) throw new Error("no camera");
    const worst = { panorama: 0, turned: 0 };
    let seen = 0;
    for (const { spot, place } of spots) {
      const mark = onFilm(own, place);
      if (!mark) throw new Error("off the film");
      worst.panorama = Math.max(
        worst.panorama,
        Math.hypot(mark.x - spot.x, mark.y - spot.y),
      );
      const [a, b] = [
        turned.project(mark.x, mark.y),
        turned.project(spot.x, spot.y),
      ];
      // Only what the turned lens shows, in the pixels of a 1280 by 720 view.
      if (!a || !b || b.some((n) => n < 0 || n > 1)) continue;
      seen++;
      worst.turned = Math.max(
        worst.turned,
        Math.hypot((a[0] - b[0]) * 1280, (a[1] - b[1]) * 720),
      );
    }
    console.log(spots.length, seen, worst);
    expect(worst.panorama).toBeLessThan(3);
    expect(seen).toBeGreaterThan(100);
    expect(worst.turned).toBeLessThan(3);
  });
});
