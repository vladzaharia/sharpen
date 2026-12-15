import { describe, expect, it } from "vitest";
import { deviceScope } from "../../../src/mobile/model";
import { defaults, preferenceKey } from "../../../src/mobile/planner";
import { forgetCalendarChecks } from "./privacy";

const left = deviceScope("left", "alice");
const right = deviceScope("right", "alice");
const guest = deviceScope("left", "ben");
const pref = (scope: string) => preferenceKey("player", scope);
const before = {
  ...defaults("player"),
  check: true,
  protect: true,
  teamIds: ["t1"],
};
const after = { ...before, check: false, protect: false };
function setup() {
  const data = new Map(
    [
      pref(left),
      pref(right),
      pref(guest),
      preferenceKey("gameday", left),
      "unrelated",
    ].map((key) => [key, JSON.stringify(before)]),
  );
  return {
    length: data.size,
    key: (i: number) => [...data.keys()][i] ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    getItem: (key: string) => data.get(key) ?? null,
    read: (key: string) => JSON.parse(data.get(key) ?? "null"),
  };
}
describe("Private calendar consent", () => {
  it("forgets only the revoked club and user and preserves trip settings", () => {
    const store = setup();
    forgetCalendarChecks(store, left);
    expect(store.read(pref(left))).toEqual(after);
    for (const scope of [guest, right])
      expect(store.read(pref(scope))).toEqual(before);
  });
  it("turns off all automatic private checks and busy blocks on explicit sign-out without erasing unrelated data", () => {
    const store = setup();
    forgetCalendarChecks(store);
    forgetCalendarChecks(store);
    for (const scope of [guest, left, right])
      expect(store.read(pref(scope))).toEqual(after);
    expect(store.read(preferenceKey("gameday", left))).toEqual(before);
    expect(store.read("unrelated")).toEqual(before);
  });
});
