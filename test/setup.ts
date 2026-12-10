import { reset } from "cloudflare:test";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { brokenMode, registerStubs, STUB_EVENTS } from "./team-stub";

// Second run of the whole suite (`vitest run --mode broken`): a team and a Stick and Puck module whose migrations and hooks throw is registered for every test, and its isolation events are expected on top of each test's own declaration.
if (brokenMode) registerStubs();
const stubEvents = brokenMode ? new Set(STUB_EVENTS) : new Set<string>();

const logged: string[] = [];
let expectedLogs: string[] = [];
/** Declares the log events the running test provokes on purpose; any other log output fails the test. A `request_failed` is `request_failed:input` for an expected input error and `request_failed:internal` for an internal one. */
export function expectLogs(...events: string[]) {
  expectedLogs = events;
}
const eventOf = (line: string) => {
  try {
    const { event, input } = JSON.parse(line) as {
      event?: string;
      input?: boolean;
    };
    if (!event) return line;
    return typeof input === "boolean"
      ? `${event}:${input ? "input" : "internal"}`
      : event;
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
    [...new Set(logged.splice(0).map(eventOf))]
      .filter((event) => !stubEvents.has(event))
      .sort(),
    "log output",
  ).toEqual([...expectedLogs].filter((e) => !stubEvents.has(e)).sort());
});
