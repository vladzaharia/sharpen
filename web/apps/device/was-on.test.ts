import { afterEach, describe, expect, it, vi } from "vitest";
import type { Snapshot } from "../../../src/mobile/model";
import { forgetForDeletion, forgetWasOn, markTurnedOff } from "./privacy";
import { noteOn, offerOf, offWords, readWasOn } from "./was-on";

const snapshot = {
  at: 10,
  plans: [{ id: "game-1", cancelled: false }],
} as unknown as Snapshot;
const alarm = { plan: "game-1", time: 20, reminder: false };
const on = { alerts: true, calendar: false, alarms: [alarm] };
const off = { alerts: false, calendar: false, alarms: [] };
type Status = Parameters<typeof noteOn>[1];
const status = (value: object) => ({ ok: true, ...value }) as Status;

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
const offer = (scope: string, now: Status) =>
  offerOf(readWasOn(scope), now, snapshot);

afterEach(() => vi.unstubAllGlobals());

describe("What was on before the phone was cleared", () => {
  it("offers exactly what was on, to the account that had it", () => {
    storage();
    noteOn("a", status(on), 10);
    expect(offer("a", status(off))).toBeUndefined();
    markTurnedOff(localStorage);
    noteOn("a", status(off), 10);
    const found = offer("a", status(off));
    expect(found).toEqual({
      alerts: true,
      calendar: false,
      alarms: [{ plan: "game-1", time: 20 }],
    });
    expect(found && offWords(found)).toBe(
      "Alerts and alarms are off since you signed in.",
    );
    expect(offer("b", status(off))).toBeUndefined();
  });

  it("is over once each thing has been on again", () => {
    storage();
    noteOn("a", status(on), 10);
    markTurnedOff(localStorage);
    noteOn("a", status({ ...off, alerts: true }), 10);
    noteOn("a", status(off), 10);
    expect(offer("a", status(off))?.alerts).toBe(false);
    noteOn("a", status({ ...off, alarms: [alarm] }), 10);
    expect(readWasOn("a")?.off).toBeUndefined();
    noteOn("a", status(off), 10);
    expect(readWasOn("a")).toBeUndefined();
  });

  it("leaves with lost access and with deleting the account", () => {
    const data = storage();
    noteOn("a", status(on), 10);
    noteOn("b", status(on), 10);
    forgetWasOn(localStorage, "a");
    expect(readWasOn("a")).toBeUndefined();
    expect(readWasOn("b")).toBeDefined();
    forgetForDeletion();
    expect(data.size).toBe(0);
  });
});
