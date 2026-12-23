import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** As much of a banner as `wait.ts` asks for. */
function banner(name: string, { pane = false } = {}) {
  const attributes = new Map<string, string>();
  const move = { startTime: null as number | null };
  const element = {
    move,
    style: {},
    live: () => attributes.get("aria-live"),
    setAttribute: (key: string, value: string) => attributes.set(key, value),
    removeAttribute: (key: string) => attributes.delete(key),
    getAnimations: () => [move],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, bottom: 90 }),
    querySelector: (selector: string) =>
      selector === ".sr-only"
        ? { textContent: `Loading ${name}` }
        : selector === ".pending__slab"
          ? {
              getClientRects: () => (pane ? [] : [{}]),
              getBoundingClientRect: () => ({ bottom: 90 }),
            }
          : null,
    cloneNode: () => banner(name),
  };
  return element;
}
type Banner = ReturnType<typeof banner>;

let time = 0;
/** What was laid over the page, for the banner that nobody followed. */
let covers: unknown[] = [];
let wait: typeof import("../packages/ui/src/wait");
const join = (on: Banner) => wait.joinWait(on as unknown as HTMLElement);
const adopt = (first: Banner) => {
  first.move.startTime = 5;
  wait.adoptWait({ querySelector: () => first } as unknown as Element);
};
const settled = () => new Promise<void>((done) => queueMicrotask(done));

beforeEach(async () => {
  time = 100;
  covers = [];
  vi.stubGlobal("document", {
    hidden: false,
    timeline: {
      get currentTime() {
        return time;
      },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    createElement: () => ({
      style: {},
      classList: { add: () => {} },
      setAttribute: () => {},
      appendChild: () => {},
      querySelector: () => null,
      getAnimations: () => [],
      animate: () => ({
        finished: new Promise<void>(() => {}),
        cancel: () => {},
      }),
      remove: () => {},
    }),
    body: { appendChild: (cover: unknown) => covers.push(cover) },
  });
  vi.stubGlobal("getComputedStyle", () => ({ clipPath: "none" }));
  vi.resetModules();
  wait = await import("../packages/ui/src/wait");
});
afterEach(() => vi.unstubAllGlobals());

describe("one wait through several banners", () => {
  it("goes on at the time of the server's page", () => {
    adopt(banner("Games"));
    const next = banner("Games");
    join(next);
    expect(next.move.startTime).toBe(5);
    expect(next.live()).toBeUndefined();
  });

  it("says a place once, and a second place by its name", () => {
    const first = banner("Games");
    join(first);
    const again = banner("Games");
    join(again);
    const other = banner("Calendar");
    join(other);
    expect([first.live(), again.live(), other.live()]).toEqual([
      undefined,
      "off",
      undefined,
    ]);
    expect(other.move.startTime).toBe(100);
  });

  it("stays while one of two banners stands", async () => {
    const leaveFirst = join(banner("Games"));
    join(banner("Games"));
    time = 900;
    leaveFirst?.();
    await settled();
    expect(covers).toEqual([]);
    const third = banner("Games");
    join(third);
    expect(third.move.startTime).toBe(100);
  });

  it("leaves when the one that was seen is taken away", async () => {
    const leave = join(banner("Games"));
    time = 900;
    leave?.();
    await settled();
    expect(covers).toHaveLength(1);
    // One that comes while it leaves goes on from it, and says its own name.
    const next = banner("Calendar");
    join(next);
    expect(next.move.startTime).toBe(100);
    expect(next.live()).toBeUndefined();
  });

  it("is over without a leaving for one that was never seen", async () => {
    const leave = join(banner("Games"));
    time = 150;
    leave?.();
    await settled();
    expect(covers).toEqual([]);
    const next = banner("Games");
    join(next);
    expect(next.move.startTime).toBe(150);
  });

  it("does not count the line of a pane", () => {
    expect(join(banner("Games", { pane: true }))).toBeUndefined();
  });

  it("ends the server's wait when nobody joined", () => {
    adopt(banner("Games"));
    wait.settleWait();
    const later = banner("Games");
    join(later);
    expect(later.move.startTime).toBe(100);
  });

  it("keeps the wait that a banner joined", () => {
    adopt(banner("Games"));
    join(banner("Games"));
    wait.settleWait();
    const later = banner("Games");
    join(later);
    expect(later.move.startTime).toBe(5);
  });
});
