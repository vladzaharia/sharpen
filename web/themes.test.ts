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

describe("a name somebody typed", () => {
  const typed = 'Owls <img src=x onerror="1">';
  const themes = import.meta.glob<{ moves: Moves }>("./themes/*/moves.ts", {
    eager: true,
  });

  it("stays text in every theme that shows it", () => {
    const shows: string[] = [];
    for (const [file, { moves }] of Object.entries(themes)) {
      const markup: string[] = [];
      const made: { textContent: string }[] = [];
      const element = (): never => {
        const node = {
          textContent: "",
          offsetLeft: 0,
          get firstElementChild() {
            return element();
          },
          get lastElementChild() {
            return element();
          },
          get children() {
            return [element(), element(), element(), element()];
          },
          animate() {},
          offsetTop: 0,
          get parentElement() {
            return element();
          },
          get firstChild() {
            return { length: 0 };
          },
          style: { setProperty() {} },
          dataset: {},
          offsetWidth: 10,
          offsetHeight: 10,
          append() {},
          appendChild: <T>(child: T) => child,
          insertBefore: <T>(child: T) => child,
          setAttribute() {},
          remove() {},
          querySelector: () => element(),
          querySelectorAll: () => [],
          getBoundingClientRect: () => ({ width: 10, height: 10 }),
          insertAdjacentHTML: (_: string, html: string) => markup.push(html),
          set innerHTML(html: string) {
            markup.push(html);
          },
        };
        made.push(node);
        return node as never;
      };
      vi.stubGlobal("document", {
        documentElement: element(),
        fonts: { ready: Promise.resolve() },
        querySelector: () => null,
        querySelectorAll: () => [],
        createElementNS: element,
        createElement: element,
        createRange: () => ({
          selectNodeContents() {},
          setStart() {},
          setEnd() {},
          getClientRects: () => [],
          getBoundingClientRect: () => ({ width: 10, height: 10 }),
        }),
      });
      vi.stubGlobal("getComputedStyle", () => ({
        getPropertyValue: () => "",
      }));
      for (const occasion of ["on", "in", "goal", "win", "change"] as const)
        moves[occasion]({
          width: 390,
          height: 844,
          tan: 0.09,
          from: { x: 0, y: 0, width: 100, height: 40 },
          middle: () => 0,
          wide: false,
          working: false,
          settle: "ease",
          club: typed,
          final: `Won 5-3 ${typed}`,
          part: element,
          draw: (svg) => {
            markup.push(svg);
            return element();
          },
          play() {},
        });
      expect(markup.join(""), file).not.toContain("<img");
      if (made.some(({ textContent }) => textContent.includes(typed)))
        shows.push(file);
    }
    expect(shows).toContain("./themes/cup/moves.ts");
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
