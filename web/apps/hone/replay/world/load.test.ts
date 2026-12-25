import { describe, expect, it } from "vitest";
import {
  type Head,
  sentHead,
} from "../../../../../src/team/coaching/record/form";
import madeUp from "../../../../../test/fixtures/record/made-up.json";
import { loadGame, loadMinutes, looks, type Minutes, open } from "./load";

const head = sentHead(madeUp.head as unknown as Head);
const bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const numbers = [
  [1, 18, 1, 50, 300, 99],
  [1, 81, 1, 310, 690, 60],
  [3, 44, 6, 0, 500, 100],
];
type Query = { record: string; minute?: number };

/** The route, made up: it is not built yet. */
function route(change: Partial<Record<string, unknown>> = {}) {
  const asked: string[] = [];
  const files = madeUp.files as unknown as Record<
    string,
    Record<string, string>
  >;
  const read = async (_id: string, asset: unknown) => {
    const { record, minute = 0 } = asset as Query;
    asked.push(
      record === "places" || record === "movement"
        ? `${record}${minute}`
        : record,
    );
    if (record in change) return new Response(change[record] as string);
    if (record === "head")
      return Response.json({ ...head, figures: [1], today: "all" });
    if (record === "numbers") return Response.json(numbers);
    return new Response(bytes(files[record]?.[String(minute)] ?? ""));
  };
  return { read, asked };
}
const signal = new AbortController().signal;

describe("the record in the page", () => {
  it("asks for the head, the paths, the numbers and two minutes", async () => {
    const { read, asked } = route();
    const game = await loadGame(read, "r", signal);
    const held = await loadMinutes(read, "r", game, 0, new Map(), signal);
    expect(asked.sort()).toEqual(
      [
        "head",
        "paths",
        "numbers",
        "places0",
        "places1",
        "movement0",
        "movement1",
      ].sort(),
    );
    expect(game.figures).toEqual([1]);
    expect(game.head).toEqual(head);
    const record = open(game, held);
    expect(record.present(10).ids).toContain(1);
  });

  it("asks for no movement when the reader has no figures", async () => {
    const { read, asked } = route({
      head: JSON.stringify(head),
    });
    const game = await loadGame(read, "r", signal);
    const held = await loadMinutes(read, "r", game, 0, new Map(), signal);
    expect(game.figures).toEqual([]);
    expect(asked.filter((name) => name.startsWith("movement"))).toEqual([]);
    expect(open(game, held).movement(1, 10)).toBeNull();
  });

  it("lets old minutes go and does not ask twice for one it holds", async () => {
    const { read, asked } = route();
    const game = await loadGame(read, "r", signal);
    const first = await loadMinutes(read, "r", game, 0, new Map(), signal);
    asked.length = 0;
    const next: Minutes = await loadMinutes(read, "r", game, 1, first, signal);
    expect([...next.keys()]).toEqual([1]);
    expect(asked).toEqual([]);
  });

  it.each([
    ["head", "{}"],
    ["head", "not json"],
    ["head", JSON.stringify({ ...head, prior: {} })],
    ["paths", "not gzip, not a file of paths"],
    ["numbers", JSON.stringify([[1, 100, 1, 0, 1, 1]])],
    ["numbers", JSON.stringify([[1, 1, 1, 5, 4, 1]])],
    ["numbers", JSON.stringify({ rows: [] })],
  ])("is no record when %s is out of form", async (part, body) => {
    const { read } = route({ [part]: body });
    await expect(loadGame(read, "r", signal)).rejects.toThrow();
  });

  it("is no record when a minute is out of form or refused", async () => {
    const game = await loadGame(route().read, "r", signal);
    const broken = route({ places: "not a file of places at all" });
    await expect(
      loadMinutes(broken.read, "r", game, 0, new Map(), signal),
    ).rejects.toThrow();
    await expect(
      loadGame(async () => new Response("", { status: 403 }), "r", signal),
    ).rejects.toThrow();
  });

  it("gives a path its number for a stretch and none between two", async () => {
    const look = looks(await loadGame(route().read, "r", signal));
    expect(look(1, 10)).toEqual({
      side: "a",
      kind: "skater",
      color: 1,
      number: 18,
      sure: 99,
    });
    expect(look(1, 30).number).toBe(18);
    expect(look(1, 30.5)).toMatchObject({ number: null, color: 1 });
    expect(look(1, 31)).toMatchObject({ number: 81, sure: 60 });
    expect(look(7, 1)).toMatchObject({ kind: "official", color: null });
    expect(look(999, 1)).toMatchObject({ kind: "unknown", side: null });
  });
});
