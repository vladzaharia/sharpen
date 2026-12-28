import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  type Head,
  type Loaded,
  type PartName,
  sentHead,
  unpackPart,
} from "../../../../../src/team/coaching/record/form";
import { openRecord } from "../../../../../src/team/coaching/record/judge";
import madeUp from "../../../../../test/fixtures/record/made-up.json";
import { Above, type AboveProps } from "./above";
import { looks } from "./load";

// No DOM here: just enough of React's hooks to draw one frame after another.
const hooks = vi.hoisted(() => ({ slots: [] as { value?: unknown }[], at: 0 }));
vi.mock("react", async (original) => {
  const hold = (first: unknown) => {
    const at = hooks.at++;
    hooks.slots[at] ??= { value: first };
    return hooks.slots[at]?.value;
  };
  return {
    ...(await original<typeof import("react")>()),
    useState: (first: unknown) => [hold(first), () => {}],
    useRef: (current: unknown) => hold({ current }),
    useMemo: (make: () => unknown) => make(),
    useId: () => "id",
    useContext: (of: { _currentValue: unknown }) => of._currentValue,
    useEffect: () => {},
    useLayoutEffect: () => {},
  };
});

/** Seconds in which two skaters stand at opposite ends, so that only the whole
 * rink holds them: every other one. */
const apart = (now: number) =>
  now >= 10 && now < 20 && Math.floor(now) % 2 === 0;
vi.mock("./seen", async (original) => {
  const seen = await original<typeof import("./seen")>();
  return {
    ...seen,
    scene: (given: Parameters<typeof seen.scene>[0]) => {
      const found = seen.scene(given);
      if (!apart(given.now)) return found;
      const [first, second] = seen.followed(found.skaters).map((one) => one.id);
      return {
        ...found,
        skaters: found.skaters.map((one) =>
          one.id === first
            ? { ...one, x: 1, y: 42 }
            : one.id === second
              ? { ...one, x: 199, y: 42 }
              : one,
        ),
      };
    },
  };
});

const head = sentHead(madeUp.head as unknown as Head);
const loaded: Loaded = {};
for (const [name, files] of Object.entries(madeUp.files)) {
  if (name === "answers") continue; // The page is never sent them.
  const minutes: Record<number, unknown> = {};
  for (const [n, text] of Object.entries(files))
    minutes[Number(n)] = await unpackPart(
      name as PartName,
      Uint8Array.from(atob(text as string), (c) => c.charCodeAt(0)).buffer,
      head,
    );
  loaded[name as PartName] = minutes;
}
const props: Omit<AboveProps, "now"> = {
  record: openRecord(head, loaded),
  head,
  playing: true,
  choose: () => {},
  look: looks({ head, paths: loaded.paths?.[0] }, []),
  figures: "all",
  moved: [],
  move: () => {},
};

/** The scale of every frame of the film's first half minute, played. */
function played(size: { w: number; h: number }) {
  hooks.slots = [];
  return Array.from({ length: 301 }, (_, n) => {
    hooks.at = 0;
    const page = renderToStaticMarkup(Above({ ...props, size, now: n / 10 }));
    return Number(page.match(/scale\(([\d.]+)\)/)?.[1]);
  });
}

describe("the view while the film plays", () => {
  it("stands still on the whole rink where the stage is wide and low", () => {
    const size = { w: 600, h: 280 };
    const scales = new Set(played(size));
    expect(scales.size).toBe(1);
    const [scale = Number.NaN] = scales;
    expect(scale * head.rink.length).toBeLessThanOrEqual(size.w);
    expect(scale * head.rink.width).toBeLessThanOrEqual(size.h);
  });

  it("never rests on a thin rink where the stage is nearly square", () => {
    const size = { w: 532, h: 540 };
    for (const scale of played(size))
      expect(scale * (head.rink.width + 4)).toBeGreaterThanOrEqual(
        size.h - 0.5,
      );
  });
});
