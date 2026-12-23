import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let registerWorker: typeof import("./register").registerWorker;
let removeWorker: typeof import("./register").removeWorker;
let workers: number;
/** How long the browser takes to register a worker. */
let slow: number;

const HOUR = 60 * 60_000;
let posted: string[];
let updates: number;
let visibility: DocumentVisibilityState;
let listeners: (() => void)[];
let arrived: () => void;
let online: () => void;
let unload: () => void;
const shown = () => {
  for (const on of listeners) on();
};

/** A page of Stride, loaded, on the line given; its worker is already active. */
async function open(
  connection?: { saveData?: boolean; type?: string },
  settle = 2000,
  fetching: () => number = () => 0,
) {
  const registration = {
    active: {
      state: "activated",
      postMessage: (message: string) => posted.push(message),
      addEventListener: () => {},
    },
    update: async () => void updates++,
    unregister: async () => void workers--,
  };
  const page = { requestIdleCallback: (run: () => void) => run(), top: null };
  page.top = page as never;
  vi.stubGlobal("window", page);
  vi.stubGlobal("requestIdleCallback", page.requestIdleCallback);
  vi.stubGlobal("location", new URL("https://stride.sharpen.here/"));
  vi.stubGlobal("navigator", {
    connection,
    serviceWorker: {
      register: async () => {
        if (slow) await new Promise((done) => setTimeout(done, slow));
        workers++;
        return registration;
      },
      getRegistrations: async () => (workers ? [registration] : []),
    },
  });
  vi.stubGlobal("document", {
    readyState: "complete",
    get visibilityState() {
      return visibility;
    },
    addEventListener: (_: string, on: () => void) => {
      listeners.push(on);
    },
  });
  vi.stubGlobal("addEventListener", (type: string, on: () => void) => {
    if (type === "online") online = on;
    if (type === "pagehide") unload = on;
  });
  vi.stubGlobal(
    "PerformanceObserver",
    class {
      constructor(on: () => void) {
        arrived = on;
      }
      observe() {}
      disconnect() {}
    },
  );
  registerWorker(fetching);
  await vi.advanceTimersByTimeAsync(settle);
}

beforeEach(async () => {
  // Signing out holds for the life of the page, so each test has a page of its own.
  vi.resetModules();
  ({ registerWorker, removeWorker } = await import("./register"));
  vi.useFakeTimers({ now: -2000 });
  workers = 0;
  slow = 0;
  posted = [];
  updates = 0;
  listeners = [];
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

  it("starts the wait again when something arrives", async () => {
    await open(undefined, 1500);
    arrived();
    await vi.advanceTimersByTimeAsync(1999);
    expect(posted).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(posted).toEqual(["media"]);
  });

  it("waits for an open question, but not past the longest wait", async () => {
    await open(undefined, 14_999, () => 1);
    expect(posted).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(posted).toEqual(["media"]);
  });

  it("does not wait on a page being left", async () => {
    await open(undefined, 100);
    visibility = "hidden";
    shown();
    await vi.advanceTimersByTimeAsync(0);
    expect(posted).toEqual(["media"]);
  });

  it("is not registered by a page that is unloading", async () => {
    await open(undefined, 0);
    unload();
    visibility = "hidden";
    shown();
    await vi.advanceTimersByTimeAsync(0);
    expect(posted).toEqual([]);
  });

  it("is registered when the signal comes back, and only once", async () => {
    await open(undefined, 100);
    online();
    await vi.advanceTimersByTimeAsync(5000);
    expect(posted).toEqual(["media"]);
  });
});

describe("signing out", () => {
  it.each([
    [100, 0],
    [1500, 0],
    [2500, 0],
    [2100, 500],
  ])("%i ms after the load leaves no worker behind", async (at, takes) => {
    vi.stubGlobal("caches", { keys: async () => [] });
    slow = takes;
    await open(undefined, at);
    await removeWorker();
    // A slow answer to the sign-out keeps the page standing.
    await vi.advanceTimersByTimeAsync(16_000);
    online();
    await vi.advanceTimersByTimeAsync(1000);
    expect(workers).toBe(0);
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
