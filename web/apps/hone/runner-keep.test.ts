import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { activity } from "../../../src/training/practice";
import { hold, leftOf, REST, skate } from "./runner-clock";
import {
  dropSession,
  type Kept,
  keepSession,
  keptSession,
} from "./runner-keep";

const minute = 60_000;
const start = Date.UTC(2026, 11, 23, 20);
const store = new Map<string, string>();
const first = activity(31, 3, true).minutes;
const second = activity(7, 3, true).minutes;
const kept: Kept = {
  skate: { drills: [31, 7], people: 3, goalie: true, participants: ["a", "b"] },
  run: skate(0, first, start),
  offset: 2,
  started: start,
};
const at = (minutes: number) => vi.setSystemTime(start + minutes * minute);

beforeEach(() => {
  vi.useFakeTimers();
  at(0);
  vi.stubGlobal("location", { pathname: "/team/hone", search: "?page=plan" });
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
});
afterEach(() => {
  store.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a page loaded again finds the drill, the round and the time by now", () => {
  keepSession(kept, "a");
  at(first + 2);
  const back = keptSession("a");
  expect(back).toMatchObject({ skate: kept.skate, offset: 2, started: start });
  expect(back?.run).toMatchObject({ step: 1, rest: false });
  expect(leftOf(back?.run ?? kept.run, Date.now())).toBe(
    second * minute - minute * 2 + REST,
  );
});

test("a paused session is still paused", () => {
  const run = hold(kept.run, start + minute);
  keepSession({ ...kept, run }, "a");
  at(20);
  expect(keptSession("a")?.run).toEqual({ ...run, end: undefined });
});

test("a session whose time is long over ends by itself", () => {
  keepSession(kept, "a");
  at(first + 1 + second + 59);
  expect(keptSession("a")?.run).toMatchObject({ step: 1, left: 0 });
  at(first + 1 + second + 61);
  expect(keptSession("a")).toBeUndefined();
  expect(store.size).toBe(0);
  keepSession({ ...kept, run: hold(kept.run, Date.now()) }, "a");
  vi.advanceTimersByTime(61 * minute);
  expect(keptSession("a")).toBeUndefined();
});

test("nobody else meets it, nor another page", () => {
  keepSession(kept, "a");
  expect(keptSession("b")).toBeUndefined();
  vi.stubGlobal("location", { pathname: "/other/hone", search: "?page=plan" });
  expect(keptSession("a")).toBeUndefined();
  vi.stubGlobal("location", { pathname: "/team/hone", search: "?page=plan" });
  expect(keptSession("a")).toBeDefined();
  dropSession();
  expect(keptSession("a")).toBeUndefined();
});

test("what cannot be read is no session", () => {
  store.set("sharpen:hone:session", "{");
  expect(keptSession("a")).toBeUndefined();
  keepSession({ ...kept, skate: { ...kept.skate, people: 1 } }, "a");
  expect(keptSession("a")).toBeUndefined();
  vi.stubGlobal("sessionStorage", undefined);
  expect(() => keepSession(kept, "a")).not.toThrow();
  expect(keptSession("a")).toBeUndefined();
});
