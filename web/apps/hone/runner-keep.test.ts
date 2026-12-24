import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { activity } from "../../../src/training/practice";
import { hold, leftOf, skate } from "./runner-clock";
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
const kept: Kept = {
  id: "session-1",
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
  at(2);
  const back = keptSession("a");
  // The same id, so that its log is the same one however often it is sent.
  expect(back).toMatchObject({
    id: kept.id,
    skate: kept.skate,
    offset: 2,
    started: start,
  });
  expect(back?.run).toMatchObject({ step: 0, rest: false });
  expect(leftOf(back?.run ?? kept.run, Date.now())).toBe((first - 2) * minute);
});

test("a paused session is still paused", () => {
  const run = hold(kept.run, start + minute);
  keepSession({ ...kept, run }, "a");
  at(20);
  expect(keptSession("a")?.run).toEqual({ ...run, end: undefined });
});

test("a session whose time is long over is still there to be logged", () => {
  keepSession(kept, "a");
  at(first + 61);
  expect(keptSession("a")?.run).toMatchObject({ step: 0, left: 0 });
  keepSession({ ...kept, run: hold(kept.run, Date.now()) }, "a");
  vi.advanceTimersByTime(61 * minute);
  expect(keptSession("a")).toBeDefined();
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
