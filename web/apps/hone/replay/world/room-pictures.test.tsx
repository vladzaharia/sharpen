import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Knobs } from "../knobs";
import { angleName } from "../picture-row";
import { Player } from "../player";
import type { Desk } from "../use-desk";

const seen = vi.hoisted(() => ({
  covered: true,
  aside: false,
  turn: vi.fn(),
  press: undefined as ((event: unknown) => void) | undefined,
  /** Handlers on whatever wraps the row of ways. */
  wrapped: [] as string[],
}));
// Static markup keeps no handlers: take them as the elements are made.
vi.mock("react/jsx-dev-runtime", async (original) => {
  const real = await original<typeof import("react/jsx-dev-runtime")>();
  return {
    ...real,
    jsxDEV: (...args: Parameters<typeof real.jsxDEV>) => {
      const props = args[1] as Record<string, unknown> | null;
      if ((args[0] as { name?: string }).name === "Frame")
        seen.press = props?.onKeyDown as typeof seen.press;
      const child = props?.children as { key?: string } | undefined;
      if (child?.key === "ways")
        seen.wrapped.push(
          ...Object.keys(props ?? {}).filter((name) => /^on[A-Z]/.test(name)),
        );
      return real.jsxDEV(...args);
    },
  };
});
vi.mock("./pictures", () => ({
  usePictures: () => ({
    offered: true,
    covered: seen.covered,
    over: seen.covered ? <p>over</p> : null,
    field: undefined,
    switch: <p key="ways">ways</p>,
    trails: {
      shown: { me: true, puck: true },
      mine: true,
      turn: seen.turn,
    },
    beside: () => null,
  }),
}));
vi.mock("../use-wide", () => ({
  useWide: () => seen.aside,
  useLow: () => false,
}));
vi.mock("../surface.css?url", () => ({ default: "/surface.css" }));
vi.mock("../../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));
vi.mock("../../../../shell/styles", () => ({ Styles: () => null }));

const page = (flat = false) =>
  renderToStaticMarkup(
    <Player
      id="game-example"
      at={2}
      playerView
      index={{
        version: 1,
        ...(!flat && { lens: [0, 18, 0] as [number, number, number] }),
        seconds: 10,
        parts: [{ index: 0, start: 0, seconds: 10 }],
      }}
      plays={[]}
      jumps={[]}
      load={async () => {
        throw Error("Unexpected film request");
      }}
      unavailable={vi.fn()}
    />,
  );

class Target {
  closest() {
    return null;
  }
}
/** Whether the room took the key. */
function takes(key: string) {
  const preventDefault = vi.fn();
  seen.press?.({
    key,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    defaultPrevented: false,
    repeat: true,
    target: new Target(),
    preventDefault,
  });
  return preventDefault.mock.calls.length > 0;
}

beforeEach(() => {
  seen.covered = true;
  seen.aside = false;
  seen.press = undefined;
  seen.wrapped = [];
  vi.stubGlobal("Element", Target);
});

describe("the room under another picture", () => {
  it("cannot be reached: the film and the keys that move it", () => {
    const html = page();
    expect(html).toContain('<div inert="">');
    expect(html).toMatch(/data-angle="true" disabled=""/);
  });

  it("rests the keys that move or mark the film", () => {
    page();
    for (const key of ["+", "=", "-", "0"]) expect(takes(key)).toBe(false);
    expect(takes("k")).toBe(true);
    seen.covered = false;
    page();
    for (const key of ["+", "=", "-", "0"]) expect(takes(key)).toBe(true);
  });

  it("does nothing for a press on the blank of the row of ways", () => {
    page();
    expect(seen.wrapped).toEqual([]);
  });
});

describe("a film with no lens", () => {
  const rested = /data-trails="true"[^>]*disabled=""/;

  it("rests the trails switch and its keys while no rink is on screen", () => {
    seen.covered = false;
    expect(page(true)).toMatch(rested);
    for (const key of ["p", "t"]) expect(takes(key)).toBe(false);
    // Following still picks whose shifts and whose line.
    expect(page(true)).toContain("data-follow");
    expect(page(true)).not.toContain("data-angle");
    expect(page()).not.toMatch(rested);
    for (const key of ["p", "t"]) expect(takes(key)).toBe(true);
  });

  it("keeps the switch where a rink is seen", () => {
    expect(page(true)).not.toMatch(rested);
    expect(takes("p")).toBe(true);
    // The small rink beside the film.
    seen.covered = false;
    seen.aside = true;
    expect(page(true)).not.toMatch(rested);
  });

  it("offers no camera that follows the play", () => {
    const desk = (lens?: number[]) =>
      ({
        state: { seconds: 1 },
        image: { current: null },
        index: { lens },
        view: "auto",
        fixed: false,
        rate: "1",
      }) as unknown as Desk;
    const settings = (lens?: number[]) =>
      renderToStaticMarkup(
        <Knobs desk={desk(lens)} covered={false} close={vi.fn()} />,
      );
    expect(settings()).not.toContain("Rink camera");
    expect(settings([0, 18, 0])).toContain("Rink camera");
    // Beside a goalie clip the key still names what is shown.
    expect(angleName(desk())).toBe("Pano");
    expect(angleName(desk([0, 18, 0]))).toBe("Auto");
  });
});
