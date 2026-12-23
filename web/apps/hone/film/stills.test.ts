import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../client";
import { clipStill, highlightStill, momentStills, StillBook } from "./stills";

type Answer = Record<string, string> | Error;
let start = Date.UTC(2030, 0, 1);
beforeEach(() => {
  // Each test starts after any wait another one was told to keep.
  start += 86_400_000;
  vi.useFakeTimers({ now: start });
  vi.stubGlobal("window", new EventTarget());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A book whose requests are answered by hand. */
function open(person = "one") {
  const asked: {
    ids: string[];
    signal: AbortSignal;
    answer(with_: Answer): Promise<void>;
  }[] = [];
  const book = new StillBook(
    (ids, signal) =>
      new Promise((resolve, reject) => {
        asked.push({
          ids,
          signal,
          answer: async (value) => {
            if (value instanceof Error) reject(value);
            else resolve(value);
            await vi.advanceTimersByTimeAsync(0);
          },
        });
      }),
    person,
  );
  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  return { book, asked, tick, ids: () => asked.map((a) => a.ids) };
}
const all = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, "AA"]));

describe("The pictures of a screen", () => {
  it("asks once for everything that comes near in one tick", async () => {
    const { book, ids, tick, asked } = open();
    book.want(["a.0.s"]);
    book.want(["b.0.s", "a.0.s"]);
    expect(ids()).toEqual([]);
    await tick();
    expect(ids()).toEqual([["a.0.s", "b.0.s"]]);
    await asked[0]?.answer(all(["a.0.s", "b.0.s"]));
    expect(book.picture("a.0.s")).toBe("data:image/jpeg;base64,AA");
    expect(book.picture(undefined)).toBeUndefined();
  });

  it("has one request on its way at a time and asks for the rest after it", async () => {
    const { book, ids, tick, asked } = open();
    book.want(["a.0.s"]);
    await tick();
    book.want(["b.0.s"]);
    await tick(10_000);
    expect(ids()).toEqual([["a.0.s"]]);
    await asked[0]?.answer(all(["a.0.s"]));
    expect(ids()).toEqual([["a.0.s"], ["b.0.s"]]);
  });

  it("asks for no more than the server takes", async () => {
    const { book, asked, tick, ids } = open();
    const small = Array.from({ length: 30 }, (_, i) => `c${i}.0.s`);
    const large = Array.from({ length: 5 }, (_, i) => `d${i}.0.l`);
    const games = Array.from({ length: 5 }, (_, i) => `game-${i}.0.s`);
    book.want([...large, ...games, ...small]);
    await tick();
    for (let i = 0; i < asked.length; i++)
      await asked[i]?.answer(all(asked[i]?.ids ?? []));
    expect(ids().map((list) => list.length)).toEqual([24, 16]);
    for (const list of ids()) {
      expect(list.filter((id) => id.endsWith(".l")).length).toBeLessThan(5);
      expect(list.filter((id) => id.startsWith("game-")).length).toBeLessThan(
        5,
      );
    }
    expect(new Set(ids().flat()).size).toBe(40);
  });

  it("never asks again for what it holds or what was left out", async () => {
    const { book, ids, tick, asked } = open();
    const release = book.want(["a.0.s", "b.0.s"]);
    await tick();
    await asked[0]?.answer(all(["a.0.s"]));
    release();
    book.want(["a.0.s", "b.0.s"]);
    await tick(600_000);
    expect(ids()).toHaveLength(1);
    expect(book.picture("a.0.s")).toBeDefined();
    expect(book.picture("b.0.s")).toBeUndefined();
  });

  it("drops what was scrolled past before it was asked for", async () => {
    const { book, ids, tick } = open();
    book.want(["a.0.s"])();
    book.want(["b.0.s"]);
    await tick();
    expect(ids()).toEqual([["b.0.s"]]);
  });

  it("waits as long as it is told, on the next screen too", async () => {
    const { book, ids, tick, asked } = open();
    book.want(["a.0.s"]);
    await tick();
    await asked[0]?.answer(new ApiError("Slow down.", 429, 90_000));
    book.want(["b.0.s"]);
    const next = open();
    next.book.want(["c.0.s"]);
    await tick(89_000);
    expect(ids()).toHaveLength(1);
    expect(next.ids()).toEqual([]);
    await tick(1_000);
    expect(ids()[1]).toEqual(["a.0.s", "b.0.s"]);
    expect(next.ids()).toEqual([["c.0.s"]]);
  });

  it("does not repeat a refused request, and lets a failed one rest", async () => {
    const { book, ids, tick, asked } = open();
    book.want(["a.0.s"]);
    await tick();
    await asked[0]?.answer(new ApiError("Unavailable.", 404));
    await tick(600_000);
    expect(ids()).toHaveLength(1);
    book.want(["b.0.s"]);
    await tick();
    await asked[1]?.answer(new TypeError("Failed to fetch"));
    await tick(59_000);
    expect(ids()).toHaveLength(2);
    await tick(1_000);
    expect(ids()[2]).toEqual(["b.0.s"]);
  });

  it("asks when the signal is back", async () => {
    const { book, ids, tick } = open();
    vi.stubGlobal("navigator", { onLine: false });
    book.want(["a.0.s"]);
    await tick(600_000);
    expect(ids()).toEqual([]);
    vi.stubGlobal("navigator", { onLine: true });
    window.dispatchEvent(new Event("online"));
    await tick();
    expect(ids()).toEqual([["a.0.s"]]);
  });

  it("forgets every picture when it closes, and one still on its way", async () => {
    const { book, tick, asked } = open();
    const told = vi.fn();
    book.subscribe(told);
    book.want(["a.0.s"]);
    await tick();
    await asked[0]?.answer(all(["a.0.s"]));
    const release = book.want(["b.0.s"]);
    await tick();
    release();
    told.mockClear();
    book.clear();
    expect(told).toHaveBeenCalledOnce();
    expect(asked[1]?.signal.aborted).toBe(true);
    await asked[1]?.answer(all(["b.0.s"]));
    expect(book.picture("a.0.s")).toBeUndefined();
    expect(book.picture("b.0.s")).toBeUndefined();
  });
});

it("names pictures by their place and leaves out what a clip does not have", () => {
  const stills = { at: 3, before: 7, after: 8 };
  expect(clipStill({ id: "a", stills })).toEqual({ picture: "a.3.s" });
  expect(clipStill({ id: "a" })).toEqual({ picture: undefined });
  expect(momentStills({ id: "a", stills })).toEqual({
    before: "a.7.l",
    decision: "a.3.l",
    after: "a.8.l",
  });
  expect(momentStills({ id: "a", stills: { at: 0 } })).toEqual({
    before: undefined,
    decision: "a.0.l",
    after: undefined,
  });
  expect(highlightStill("game-b", 2, "l")).toEqual({ picture: "game-b.2.l" });
});

describe("A drop of the signal", () => {
  it("asks again as soon as it returns", async () => {
    const { book, ids, tick, asked } = open("drop");
    book.want(["a.0.s"]);
    await tick();
    vi.stubGlobal("navigator", { onLine: false });
    await asked[0]?.answer(new TypeError("Failed to fetch"));
    vi.stubGlobal("navigator", { onLine: true });
    window.dispatchEvent(new Event("online"));
    await tick();
    expect(ids()).toEqual([["a.0.s"], ["a.0.s"]]);
  });
});
