import { expect, it, vi } from "vitest";
import { createSignal } from "./signal";

it("tells its listeners about a change, once", () => {
  const signal = createSignal();
  const listener = vi.fn();
  const stop = signal.subscribe(listener);
  signal.answered();
  expect(listener).not.toHaveBeenCalled();
  signal.lost();
  signal.lost();
  expect(listener).toHaveBeenCalledTimes(1);
  signal.waiting("game", 2);
  signal.waiting("subs", 1);
  signal.waiting("game", 1);
  expect(signal.get()).toEqual({ on: false, waiting: 2, savedAt: undefined });
  signal.forget();
  expect(signal.get().waiting).toBe(0);
  stop();
  signal.answered();
  expect(signal.get().on).toBe(true);
  expect(signal.heard()).toBe(2);
  expect(listener).toHaveBeenCalledTimes(5);
});
