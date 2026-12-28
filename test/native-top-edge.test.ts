import { afterEach, describe, expect, it, vi } from "vitest";

const MENU = "rgb(0, 0, 0)";
const PAGE = "rgb(255, 250, 250)";
const SIDE = "rgb(246, 228, 230)";

type Column = [color: string, width: number];

/** The script on a page of columns under the clock, with the inset of an iPad. */
async function show(columns: Column[]) {
  // The narrow menu of an upright iPad is a column of its own, not a card in the page.
  const node = (color: string, left: number, right: number) => {
    const it = {
      color,
      matches: () => false,
      closest: (selector: string) => {
        if (selector.startsWith("button")) return null;
        // Only a menu that the script names as a column is one; else it lies in the body.
        return right - left > 84 || selector.includes(".shell-bar") ? it : null;
      },
      getBoundingClientRect: () => ({ left, right, width: right - left }),
    };
    return it;
  };
  let left = 0;
  const nodes = columns.map(([color, width]) => {
    const column = node(color, left, left + width);
    left += width;
    return column;
  });
  const clear = "rgba(0, 0, 0, 0)";
  const root = node(clear, 0, left);
  const body = node(clear, 0, left);
  // A canvas of one pixel, for solid and fully clear colours.
  let pixel = [0, 0, 0, 0];
  const canvas = {
    fillStyle: "",
    clearRect: () => {
      pixel = [0, 0, 0, 0];
    },
    fillRect: () => {
      const parts = canvas.fillStyle.match(/\d+/g)?.map(Number) ?? [0, 0, 0];
      if (parts.length === 3) pixel = [...parts, 255];
    },
    getImageData: () => ({ data: pixel }),
  };
  const boxes: { id?: string; style: Record<string, string> }[] = [];
  const posted: string[] = [];
  let resized = (_: unknown) => {};
  const window: Record<string, unknown> = {
    sharpenTop: { postMessage: (tone: string) => posted.push(tone) },
  };
  window.top = window;
  vi.useFakeTimers();
  vi.stubGlobal("window", window);
  vi.stubGlobal("innerWidth", left);
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("matchMedia", () => ({ addEventListener: () => {} }));
  vi.stubGlobal("getComputedStyle", (it: { color: string }) => ({
    backgroundColor: it.color,
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: (entries: unknown) => void) {
        resized = callback;
      }
      observe() {}
    },
  );
  vi.stubGlobal(
    "MutationObserver",
    class {
      observe() {}
    },
  );
  vi.stubGlobal("document", {
    readyState: "complete",
    body,
    documentElement: Object.assign(root, {
      appendChild: (box: (typeof boxes)[number]) => box,
    }),
    createElement: (tag: string) => {
      if (tag === "canvas") return { getContext: () => canvas };
      const box = { style: {} as Record<string, string>, setAttribute() {} };
      boxes.push(box);
      return box;
    },
    addEventListener: () => {},
    elementsFromPoint: (x: number) =>
      nodes.filter((column) => {
        const box = column.getBoundingClientRect();
        return x >= box.left && x < box.right;
      }),
  });
  vi.resetModules();
  // @ts-expect-error a plain script that the apps add to a page, with no exports
  await import("../assets/native/top-edge.js");
  resized([{ contentRect: { height: 24 } }]);
  await vi.runAllTimersAsync();
  return { strip: boxes[1]?.style, posted };
}

describe("the strip under the clock", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("stands in the menu's black over light and dark columns", async () => {
    const { strip, posted } = await show([
      [MENU, 84],
      [PAGE, 400],
      [SIDE, 244],
    ]);
    expect(strip).toMatchObject({ display: "block", background: MENU });
    expect(posted).toEqual(["dark"]);
  });

  it("leaves a phone held upright as it was", async () => {
    const { strip, posted } = await show([
      [PAGE, 300],
      [MENU, 90],
    ]);
    expect(strip?.display).toBe("none");
    expect(posted).toEqual(["light"]);
  });

  it.each([
    [
      "light",
      [
        [PAGE, 500],
        [SIDE, 244],
      ] as Column[],
    ],
    ["dark", [[MENU, 390]] as Column[]],
    ["light", [[PAGE, 390]] as Column[]],
  ])("stays away where all grounds are %s", async (tone, columns) => {
    const { strip, posted } = await show(columns);
    expect(strip?.display).toBe("none");
    expect(posted).toEqual([tone]);
  });
});
