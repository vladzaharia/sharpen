import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Clip } from "./clip";
import { Playhead, troubleOf, Undecodable } from "./playhead";

vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));
vi.mock("./plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("./reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("./ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("../replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));

const film = () => new Playhead({ id: "a", start: 10, end: 20 }, 12);
const draw = (props: Partial<Parameters<typeof Clip>[0]> = {}) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <Clip film={film()} label="Sunday, Falcons" {...props} />
    </QueryClientProvider>,
  );

describe("a clip", () => {
  it("names every control and has none of the browser's own", () => {
    const html = draw({ step: { index: 0, count: 3, go: vi.fn() } });
    for (const name of ["Play", "Previous clip", "Next clip", "More"])
      expect(html).toContain(`aria-label="${name}"`);
    expect(html).toContain("Full screen");
    expect(html).toContain('aria-label="Time of the clip"');
    expect(html).toMatch(/<span>Clip <\/span>1 of 3/);
    expect(html).not.toMatch(/<select|controls=/);
  });

  it("keeps the arrow at either end in its place, disabled", () => {
    const at = (index: number) =>
      draw({ step: { index, count: 2, go: vi.fn() } });
    const off = (name: string) =>
      new RegExp(`aria-label="${name}" aria-disabled="true"`);
    expect(at(0)).toMatch(off("Previous clip"));
    expect(at(0)).not.toMatch(off("Next clip"));
    expect(at(1)).toMatch(off("Next clip"));
  });

  it("has no arrows and no count when it is alone", () => {
    const html = draw({ step: { index: 0, count: 1, go: vi.fn() } });
    expect(html).not.toMatch(/Next clip|1 of 1/);
  });

  it("says that the film is gone and offers nothing that needs it", () => {
    const gone = film();
    gone.fail("gone");
    const html = draw({ film: gone });
    expect(html).toContain("Film no longer available");
    expect(html).not.toMatch(/Full screen|aria-label="More"|Try again/);
  });

  it("tells a clip the device cannot play from one that did not load", () => {
    expect(troubleOf(new Undecodable(), true)).toBe("format");
    expect(troubleOf(new Error("x"), true)).toBe("failed");
    expect(troubleOf(new Error("x"), false)).toBe("signal");
    const html = (() => {
      const strange = film();
      strange.fail("format");
      return draw({ film: strange });
    })();
    expect(html).toContain("This clip can’t play on this device");
    expect(html).not.toContain("Try again");
  });

  it("leaves the stage to a drawing", () => {
    const html = draw({ hidden: true });
    expect(html).toContain("inert");
    expect(html).not.toMatch(/Time of the clip|Full screen/);
  });

  it("puts the drawing's time where its own stood", () => {
    const bar = <p>Time of the play</p>;
    const html = draw({ hidden: true, bar });
    expect(html).toMatch(/<\/section><p>Time of the play/);
    expect(draw({ bar })).not.toContain("Time of the play");
  });
});
