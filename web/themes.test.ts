import { afterEach, describe, expect, it, vi } from "vitest";
import { type Moves, perform } from "./themes/stage";
import { keepThemes } from "./themes/wear";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a move over the page", () => {
  it("is hurried once, however long a key is held", () => {
    vi.useFakeTimers();
    let press = () => {};
    const stage = {
      style: {},
      dataset: {},
      getAnimations: () => [],
      remove: vi.fn(),
    };
    const element = { closest: () => null, getBoundingClientRect: () => ({}) };
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    vi.stubGlobal("document", {
      hidden: false,
      documentElement: element,
      body: { appendChild() {} },
      createElement: () => stage,
      addEventListener() {},
      removeEventListener() {},
    });
    vi.stubGlobal("window", {
      innerWidth: 390,
      innerHeight: 800,
      setTimeout,
      clearTimeout,
    });
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => run());
    vi.stubGlobal("cancelAnimationFrame", () => {});
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
    vi.stubGlobal("addEventListener", (name: string, run: () => void) => {
      if (name === "keydown") press = run;
    });
    vi.stubGlobal("removeEventListener", () => {});
    perform({ on: () => {}, pose: {} } as unknown as Moves, "on");
    for (let held = 0; held < 10; held++) {
      press();
      vi.advanceTimersByTime(50);
    }
    expect(stage.remove).toHaveBeenCalled();
  });
});

describe("the files a theme needs without a signal", () => {
  it("are asked for again when a new worker takes over", async () => {
    const sent: unknown[] = [];
    let taken = () => {};
    const worker = {
      ready: Promise.resolve({
        active: { postMessage: (message: unknown) => sent.push(message) },
      }),
      addEventListener: (_: string, run: () => void) => {
        taken = run;
      },
    };
    vi.stubGlobal("navigator", { serviceWorker: worker });
    keepThemes(["pride"]);
    keepThemes(["pride"]);
    await worker.ready;
    taken();
    await worker.ready;
    expect(sent).toEqual([{ themes: ["pride"] }, { themes: ["pride"] }]);
  });
});
