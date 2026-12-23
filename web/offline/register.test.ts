import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerWorker } from "./register";

const HOUR = 60 * 60_000;
let posted: string[];
let updates: number;
let visibility: DocumentVisibilityState;
let shown: () => void;

/** A page of Stride, loaded, on the line given; its worker is already active. */
async function open(
  connection?: { saveData?: boolean; type?: string },
  settle = 2000,
) {
  const registration = {
    active: {
      state: "activated",
      postMessage: (message: string) => posted.push(message),
      addEventListener: () => {},
    },
    update: async () => void updates++,
  };
  const page = { requestIdleCallback: (run: () => void) => run(), top: null };
  page.top = page as never;
  vi.stubGlobal("window", page);
  vi.stubGlobal("requestIdleCallback", page.requestIdleCallback);
  vi.stubGlobal("location", new URL("https://stride.sharpen.here/"));
  vi.stubGlobal("navigator", {
    connection,
    serviceWorker: { register: async () => registration },
  });
  vi.stubGlobal("document", {
    readyState: "complete",
    get visibilityState() {
      return visibility;
    },
    addEventListener: (_: string, on: () => void) => {
      shown = on;
    },
  });
  registerWorker();
  await vi.advanceTimersByTimeAsync(settle);
}

beforeEach(() => {
  vi.useFakeTimers({ now: -2000 });
  posted = [];
  updates = 0;
  visibility = "visible";
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the pictures", () => {
  it.each([undefined, { type: "wifi" }])(
    "are asked for on %o",
    async (line) => {
      await open(line);
      expect(posted).toEqual(["media"]);
    },
  );

  it.each([{ saveData: true }, { type: "cellular" }])(
    "are left out on %o",
    async (line) => {
      await open(line);
      expect(posted).toEqual(["files"]);
    },
  );
});

describe("the worker", () => {
  it("waits until the page has stopped asking for things", async () => {
    await open(undefined, 1999);
    expect(posted).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(posted).toEqual(["media"]);
  });
});

describe("a newer build", () => {
  it("is looked for on return, at most once an hour", async () => {
    await open();
    shown();
    expect(updates).toBe(0);
    vi.setSystemTime(HOUR);
    visibility = "hidden";
    shown();
    expect(updates).toBe(0);
    visibility = "visible";
    shown();
    shown();
    expect(updates).toBe(1);
    vi.setSystemTime(2 * HOUR);
    shown();
    expect(updates).toBe(2);
  });
});
