import { reset } from "cloudflare:test";
import { afterEach, beforeEach, expect, vi } from "vitest";

const logged: string[] = [];
let expectedLogs: string[] = [];
/** Declares the log events the running test provokes on purpose; any other log output fails the test. */
export function expectLogs(...events: string[]) {
  expectedLogs = events;
}
const eventOf = (line: string) => {
  try {
    return (JSON.parse(line) as { event?: string }).event ?? line;
  } catch {
    return line;
  }
};
export const outbound = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2030-01-01T12:00:00Z"));
  outbound
    .mockReset()
    .mockRejectedValue(new Error("Unexpected network request in test"));
  vi.stubGlobal("fetch", outbound);
  logged.length = 0;
  expectedLogs = [];
  for (const level of ["error", "warn"] as const)
    vi.spyOn(console, level).mockImplementation((line) => {
      logged.push(String(line));
    });
});
afterEach(async () => {
  await reset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  expect(
    [...new Set(logged.splice(0).map(eventOf))].sort(),
    "log output",
  ).toEqual([...expectedLogs].sort());
});
