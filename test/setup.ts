import { applyD1Migrations, env, reset } from "cloudflare:test";
import { afterEach, beforeEach, expect, vi } from "vitest";
import {
  discordRequestMessages,
  interactionMessages,
  messageViolations,
} from "./message-rules";
import { holdPastAlarms } from "./past-alarms";
import { brokenMode, registerStubs, STUB_EVENTS } from "./team-stub";

// The fault-isolation run registers throwing Teams and Stick and Puck modules.
// Its isolation events are expected alongside each test's own declaration.
if (brokenMode) registerStubs();
const stubEvents = brokenMode ? new Set(STUB_EVENTS) : new Set<string>();

const logged: string[] = [];
let expectedLogs: string[] = [];
/** Declares the log events the running test provokes on purpose; any other log output fails the test. A `request_failed` is `request_failed:input` for an expected input error and `request_failed:internal` for an internal one. */
export function expectLogs(...events: string[]) {
  expectedLogs = events;
}
/** The error and warning lines logged so far in the running test. */
export const loggedLines = () => [...logged];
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
/** The running test builds a draft that gets its controls later, or probes a builder. */
export function allowNoControl() {
  controlless = true;
}
/** Every new channel message that was given its ring, as JSON. */
const rung = new Set<string>();
const withoutFiles = (message: object) =>
  JSON.stringify({ ...message, attachments: undefined });
globalThis.__messageRung = (message) => rung.add(withoutFiles(message));
/** Every distinct message of the running test; the reporter gathers them across the suite. */
const collected = new Set<string>();
const check = (message: unknown, allowDraft = false) => {
  const json = JSON.stringify(message);
  if (collected.has(json)) return;
  let draft = false;
  for (const violation of messageViolations(message)) {
    if (allowDraft && violation.startsWith("no control:")) draft = true;
    else broken.add(violation);
  }
  if (!draft && message && typeof message === "object") collected.add(json);
};
// Every message the two message builders return, also those that are never sent in a test and those built inside a Durable Object.
globalThis.__messageBuilt = (message) => check(message, controlless);

export function checkInteraction<T>(value: T): T {
  for (const message of interactionMessages(value)) check(message);
  return value;
}
const realJson = Response.prototype.json;
Response.prototype.json = async function <T>(this: Response): Promise<T> {
  const value = (await realJson.call(this)) as T;
  return checkInteraction(value);
};
beforeEach(async () => {
  await holdPastAlarms();
  broken.clear();
  collected.clear();
  rung.clear();
  controlless = false;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2030-01-01T12:00:00Z"));
  await applyD1Migrations(
    env.ACCOUNTS,
    (
      env as unknown as {
        ACCOUNTS_MIGRATIONS: Parameters<typeof applyD1Migrations>[1];
      }
    ).ACCOUNTS_MIGRATIONS,
  );
  outbound
    .mockReset()
    .mockRejectedValue(new Error("Unexpected network request in test"));
  vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
    const method = args[1]?.method ?? "GET";
    for (const message of await discordRequestMessages(...args)) {
      check(message);
      const { flags = 0 } = message as { flags?: number };
      if (method === "PATCH" && flags & 4096)
        broken.add("an edit is marked silent");
      if (
        method === "POST" &&
        /\/channels\/\d+\/messages$/.test(String(args[0])) &&
        !rung.has(withoutFiles(message as object))
      )
        broken.add("a new message without a ring");
    }
    return outbound(...args);
  });
  // A send no test expects fails, like an unexpected network request.
  vi.spyOn(env.EMAIL, "send").mockRejectedValue(
    Object.assign(new Error("Unexpected email send in test"), {
      code: "E_UNEXPECTED_TEST_SEND",
    }),
  );
  logged.length = 0;
  expectedLogs = [];
  for (const level of ["error", "warn"] as const)
    vi.spyOn(console, level).mockImplementation((line) => {
      logged.push(String(line));
    });
});
afterEach(async ({ task }) => {
  // Hostile typed names are not copy: the message rules do not read them.
  const { typedNames } = task.meta as { typedNames?: boolean };
  if (!brokenMode && !typedNames && collected.size)
    task.meta.messages = [...collected];
  try {
    await reset();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
  expect(typedNames ? [] : [...broken].sort(), "Discord message rules").toEqual(
    [],
  );
  expect(
    [...new Set(logged.splice(0).map(eventOf))]
      .filter((event) => !stubEvents.has(event))
      .sort(),
    "log output",
  ).toEqual([...expectedLogs].filter((e) => !stubEvents.has(e)).sort());
});

declare module "vitest" {
  interface TaskMeta {
    /** Every distinct message the test built, as JSON. */
    messages?: string[];
  }
}
