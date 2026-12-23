import { afterEach, describe, expect, it, vi } from "vitest";
import { cross, crossing, leaveCrossing, takePresses } from "./answer-cut";

vi.mock("react-dom", () => ({ flushSync: (run: () => void) => run() }));
afterEach(() => vi.unstubAllGlobals());

describe("a press while the pictures cross", () => {
  it("swallows its own click only", () => {
    const heard = new Map<string, (event: object) => void>();
    takePresses(
      {
        addEventListener: (type: string, run: (event: object) => void) =>
          heard.set(type, run),
        removeEventListener: () => {},
      } as unknown as Document,
      () => true,
    );
    const click = () => {
      const preventDefault = vi.fn();
      heard.get("click")?.({
        isTrusted: true,
        preventDefault,
        stopPropagation: () => {},
      });
      return preventDefault.mock.calls.length;
    };
    heard.get("pointerdown")?.({});
    expect(click()).toBe(1);
    for (const gone of ["pointercancel", "keydown"]) {
      heard.get("pointerdown")?.({});
      heard.get(gone)?.({});
      expect(click(), gone).toBe(0);
    }
  });
});

describe("an answer that is gone", () => {
  it("is not turned back when its reversed crossing ends", async () => {
    let run: { onfinish: null | (() => void); reverse(): void } | undefined;
    let finish = () => {};
    const classList = { add: vi.fn(), remove: vi.fn() };
    vi.stubGlobal("innerWidth", 400);
    vi.stubGlobal("innerHeight", 800);
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "0" }));
    vi.stubGlobal("document", {
      documentElement: {
        classList,
        animate: () => {
          run = { onfinish: null, reverse: () => {} };
          return run;
        },
      },
      startViewTransition: () => ({
        ready: Promise.resolve(),
        finished: new Promise<void>((done) => {
          finish = done;
        }),
        skipTransition: () => {},
      }),
    });
    const undo = vi.fn();
    cross(
      { getBoundingClientRect: () => ({ left: 0, right: 400 }) } as Element,
      true,
      () => {},
      undo,
      false,
    );
    await Promise.resolve();
    crossing()?.turn();
    leaveCrossing();
    run?.onfinish?.();
    finish();
    await Promise.resolve();
    expect(undo).not.toHaveBeenCalled();
    expect(crossing()).toBeUndefined();
    expect(classList.remove).toHaveBeenCalled();
  });
});
