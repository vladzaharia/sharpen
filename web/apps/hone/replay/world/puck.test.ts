import { describe, expect, it } from "vitest";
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

  it("hands the film the puck and its tail in the panorama's pixels", async () => {
    const game = await record();
    const found = filmPuck(game, head)(12, false);
    expect(found?.tail.length).toBeGreaterThan(0);
    expect(found?.at.x).toBeGreaterThan(0);
    expect(filmPuck(game, head)(5, false)).toBeNull();
  });
});
