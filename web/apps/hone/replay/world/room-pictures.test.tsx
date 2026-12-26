import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Player } from "../player";

const seen = vi.hoisted(() => ({
  covered: true,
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
          ...Object.keys(props ?? {}).filter((name) => name.startsWith("on")),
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
  }),
}));
vi.mock("../surface.css?url", () => ({ default: "/surface.css" }));
vi.mock("../../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));
vi.mock("../../../../shell/styles", () => ({ Styles: () => null }));

const page = () =>
  renderToStaticMarkup(
    <Player
      id="game-example"
      at={2}
      playerView
      index={{
        version: 1,
        lens: [0, 18, 0],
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
  seen.press = undefined;
  seen.wrapped = [];
  vi.stubGlobal("Element", Target);
});

describe("the room under another picture", () => {
  it("cannot be reached: the film and the keys that move it", () => {
    const html = page();
    expect(html).toContain('<div inert="">');
    expect(html).toMatch(/data-angle="true" disabled=""/);
    expect(html).toMatch(/data-playerview="true" disabled=""/);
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
