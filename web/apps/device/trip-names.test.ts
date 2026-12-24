import { afterEach, describe, expect, it, vi } from "vitest";
import type { Plan } from "../../../src/mobile/model";
import { forgetTripNames, TRIP_NAMES } from "./privacy";
import { keepNames, keptName } from "./trip-names";

const day = 86_400_000;
const plan = (id: string, over: Partial<Plan> = {}) => ({
  plan: {
    id,
    kind: "game",
    title: "Game",
    opponent: "Northshore",
    end: 100 * day,
    ...over,
  } as Plan,
});

function storage() {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  return data;
}

afterEach(() => vi.unstubAllGlobals());

describe("Names of trips seen", () => {
  it("names a trip that is gone, and never keeps a private appointment", () => {
    const data = storage();
    keepNames(
      "a",
      [plan("game-1"), plan("busy-1", { kind: "busy", title: "Dentist" })],
      90 * day,
    );
    keepNames("a", [], 101 * day);
    expect(keptName("a", "game-1")).toBe("vs Northshore");
    expect(keptName("b", "game-1")).toBeUndefined();
    expect(data.get(`${TRIP_NAMES}a`)).not.toContain("Dentist");
  });

  it("drops names two weeks after the trip", () => {
    storage();
    keepNames("a", [plan("game-1")], 90 * day);
    keepNames("a", [], 115 * day);
    expect(keptName("a", "game-1")).toBeUndefined();
  });

  it("removes another account's names before keeping its own", () => {
    const data = storage();
    data.set("other", "kept");
    keepNames("a", [plan("game-1")], 90 * day);
    keepNames("b", [plan("game-2")], 90 * day);
    expect([...data.keys()]).toEqual(["other", `${TRIP_NAMES}b`]);
    expect(keptName("a", "game-1")).toBeUndefined();
    expect(keptName("b", "game-2")).toBe("vs Northshore");
  });

  it("forgets one account's names, or everyone's", () => {
    const data = storage();
    keepNames("a", [plan("game-1")], 90 * day);
    data.set(`${TRIP_NAMES}b`, "{}");
    forgetTripNames(localStorage, "a");
    expect([...data.keys()]).toEqual([`${TRIP_NAMES}b`]);
    forgetTripNames(localStorage);
    expect(data.size).toBe(0);
  });
});
