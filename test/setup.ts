import { reset } from "cloudflare:test";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { messagesIn, messageViolations } from "./message-rules";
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
// Every Discord message a test builds, whether it is answered or sent, follows the UI rules.
const broken = new Set<string>();
let controlless = false;
/** The running test builds a message without controls on purpose (a builder probe or a card that gets its controls later). */
export function allowNoControl() {
  controlless = true;
}
/** Every distinct message of the running test; the reporter gathers them across the suite. */
const collected = new Set<string>();
const check = (value: unknown) => {
  for (const message of messagesIn(value)) {
    collected.add(JSON.stringify(message));
    for (const violation of messageViolations(message))
      if (!(controlless && violation.startsWith("no control")))
        broken.add(violation);
  }
};
// Every message the two message builders return, also those that are never sent in a test and those built inside a Durable Object.
globalThis.__messageBuilt = check;
const realJson = Response.prototype.json;
Response.prototype.json = async function <T>(this: Response): Promise<T> {
  const value = (await realJson.call(this)) as T;
  check(value);
  return value;
};
beforeEach(() => {
  broken.clear();
  collected.clear();
  controlless = false;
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
afterEach(async ({ task }) => {
  for (const [, init] of outbound.mock.calls)
    if (typeof init?.body === "string")
      try {
        check(JSON.parse(init.body));
      } catch {}
  task.meta.messages = controlless ? [] : [...collected];
  task.meta.violations = [...broken];
  expect([...broken].sort(), "Discord message rules").toEqual([]);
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

declare module "vitest" {
  interface TaskMeta {
    /** Every distinct message the test built, as JSON, and what the rules found in them. */
    messages?: string[];
    violations?: string[];
  }
}
