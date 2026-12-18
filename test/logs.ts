// Every console line a test writes, at every level, with every argument.
// test/setup.ts already spies on `error` and `warn`; the other levels are
// spied here, calling through, for each test of a file that imports this one.
import { beforeEach, expect, type MockInstance, vi } from "vitest";

const LEVELS = ["debug", "info", "log", "trace", "warn", "error"] as const;

beforeEach(() => {
  for (const level of LEVELS)
    if (!vi.isMockFunction(console[level])) vi.spyOn(console, level);
});

const text = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (value instanceof Error)
    return `${value.name}: ${value.message}\n${value.stack ?? ""}`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

/** Every console line written so far in the running test. */
export function consoleLines(): string[] {
  return LEVELS.flatMap((level) => {
    const spy = console[level] as unknown as MockInstance;
    return vi.isMockFunction(spy)
      ? spy.mock.calls.map((args) => args.map(text).join(" "))
      : [];
  });
}

/** Fails the test if any console line written so far in it contains any of the values. */
export function expectNoSecrets(...values: string[]): void {
  expect(values.length, "secrets to look for").toBeGreaterThan(0);
  const lines = consoleLines();
  for (const value of values) {
    expect(value.length, "a secret to look for is empty").toBeGreaterThan(0);
    const carrying = lines.filter((line) => line.includes(value)).length;
    expect(carrying, "log lines carrying a secret").toBe(0);
  }
}
