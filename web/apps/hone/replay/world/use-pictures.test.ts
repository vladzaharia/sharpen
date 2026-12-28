import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Head,
  sentHead,
} from "../../../../../src/team/coaching/record/form";
import madeUp from "../../../../../test/fixtures/record/made-up.json";
import { Above } from "./above";
import { type Picture, putBack, usePictures } from "./pictures";
import { onFilm } from "./puck";

// No DOM here: just enough of React's hooks to run `usePictures`.
const hooks = vi.hoisted(() => ({
  slots: [] as { value?: unknown; deps?: unknown[] }[],
  next: 0,
  changed: false,
}));
vi.mock("react", async (original) => {
  const slot = () => {
    const at = hooks.next++;
    hooks.slots[at] ??= {};
    return hooks.slots[at] as (typeof hooks.slots)[number];
  };
  return {
    ...(await original<typeof import("react")>()),
    useState: (first: unknown) => {
      const one = slot();
      if (!("value" in one))
        one.value = typeof first === "function" ? first() : first;
      return [
        one.value,
        (given: unknown) => {
          const next = typeof given === "function" ? given(one.value) : given;
          if (Object.is(one.value, next)) return;
          one.value = next;
          hooks.changed = true;
        },
      ];
    },
    useRef: (current: unknown) => {
      const one = slot();
      one.value ??= { current };
      return one.value;
    },
    useMemo: (make: () => unknown) => make(),
    useEffect: (run: () => void, deps: unknown[]) => {
      const one = slot();
      if (one.deps?.every((v, i) => Object.is(v, deps[i]))) return;
      one.deps = deps;
      run();
    },
  };
});

const found = vi.hoisted(() => ({
  here: true,
  known: true,
  failed: false,
  until: undefined as number | undefined,
  /** The words of a refusal that left no record. */
  refused: undefined as string | undefined,
  /** The record is still read. */
  read: false,
  retry: vi.fn(),
  /** What a picture that follows somebody reads. */
  head: undefined as object | undefined,
  layers: undefined as object | undefined,
}));
vi.mock("./load", async (original) => ({
  ...(await original<typeof import("./load")>()),
  useRecord: () => ({
    record:
      found.refused || found.read
        ? undefined
        : { present: () => ({ ids: found.here ? [1] : [] }) },
    head: found.head ?? { sides: { a: 14, b: 11 } },
    layers: found.layers,
    look: () => ({ side: "a", number: 18 }),
    figures: "all",
    known: found.known,
    failed: found.failed,
    refused: found.refused,
    waiting: !!found.refused,
    retry: found.retry,
  }),
}));
vi.mock("./seen", () => ({
  nextSeen: () => found.until,
  scene: () => ({ skaters: [] }),
}));
const Space = vi.hoisted(() => () => null);
vi.mock("./space", () => ({ Space, load3d: async () => {} }));

const leave = vi.fn();
function render(
  recorded = false,
  more: Partial<Parameters<typeof usePictures>[0]> = {},
) {
  let out: ReturnType<typeof usePictures> | undefined;
  for (let turn = 0; turn < 5; turn++) {
    hooks.next = 0;
    hooks.changed = false;
    // biome-ignore lint/correctness/useHookAtTopLevel: one call a render
    out = usePictures({
      id: "r",
      recorded,
      now: 1,
      playing: false,
      away: false,
      leave,
      toggle: () => {},
      ...more,
    });
    if (!hooks.changed) break;
  }
  if (!out) throw new Error("Nothing rendered.");
  return out;
}
type Row = {
  shown: Picture;
  gap: boolean;
  line?: string;
  pick(next: Picture): void;
};
const row = () => (render().switch as ReactElement<Row>).props;
const over = () =>
  render().over as ReactElement<{ high?: boolean; ready?(): void }> | null;

async function into3d() {
  row().pick("space");
  await vi.waitFor(() => expect(over()?.type).toBe(Space));
  over()?.props.ready?.();
}

beforeEach(() => {
  hooks.slots = [];
  Object.assign(found, {
    here: true,
    known: true,
    failed: false,
    until: undefined,
    refused: undefined,
    read: false,
    head: undefined,
    layers: undefined,
  });
  vi.clearAllMocks();
});

describe("the picture a film shows", () => {
  it("is only the film where nobody is known", () => {
    row().pick("above");
    expect(over()?.type).toBe(Above);
    found.here = false;
    found.until = 37;
    expect(over()).toBeNull();
    expect(row()).toMatchObject({
      shown: "film",
      gap: true,
      line: "Only film until 0:37",
    });
    found.until = undefined;
    expect(row().line).toBe("No positions for this part");
  });

  it("says why and shuts Try again when refused as the game opens", () => {
    found.refused = "Try again in 30 min.";
    found.known = false;
    found.failed = true;
    expect(row()).toMatchObject({
      shown: "film",
      gap: true,
      line: "Try again in 30 min.",
      again: { waiting: true, press: found.retry },
    });
  });

  it("closes what is open on the film when a way is pressed", () => {
    row().pick("above");
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("stays on the film after a gap: nothing opens unasked", async () => {
    await into3d();
    found.here = false;
    expect(over()).toBeNull();
    found.here = true;
    expect(over()).toBeNull();
    expect(row().shown).toBe("film");
  });

  it("stays on the film where the record ends as the camera climbs", async () => {
    await into3d();
    // From above is pressed, and the record ends while the camera climbs.
    row().pick("above");
    expect(over()?.props.high).toBe(true);
    found.here = false;
    render();
    found.here = true;
    expect(over()).toBeNull();
  });

  it("says why and asks again while a part has failed", () => {
    row().pick("above");
    found.known = false;
    found.failed = true;
    expect(row()).toMatchObject({
      shown: "film",
      gap: false,
      line: "No positions for this part",
    });
    row().pick("above");
    expect(found.retry).toHaveBeenCalledTimes(1);
    found.known = true;
    found.failed = false;
    expect(over()?.type).toBe(Above);
  });

  it("asks for nothing again while a part is still on its way", () => {
    found.known = false;
    row().pick("above");
    expect(found.retry).not.toHaveBeenCalled();
    expect(row().line).toBeUndefined();
  });
});

describe("the skater a question is about", () => {
  it("is followed by their path, where the film's own span puts them", () => {
    const head = sentHead(madeUp.head as unknown as Head);
    const trail = vi.fn(() => [{ ice: [10, 5], as: "seen" }]);
    Object.assign(found, { head, layers: { trail } });
    const { chase } = render(false, {
      asked: { shift: "7.0", path: 7 },
      span: [180, 45],
    });
    expect(chase?.key).toBe("path-7");
    const at = chase?.at(1);
    expect(trail).toHaveBeenCalledWith({ path: 7 }, 1, 1.1);
    const mark = onFilm(head, [10, 5], [180, 45]);
    expect(at).toMatchObject({ x: mark?.x, y: mark?.y });
    expect(at?.y).not.toBe(onFilm(head, [10, 5])?.y);
    expect(at?.tall).toBeGreaterThan(0);
  });
});

describe("the room of a record that is on its way", () => {
  const props = (recorded: boolean) =>
    (render(recorded).switch as ReactElement<Row> | null)?.props;

  it("is held only where the film says it has one", () => {
    Object.assign(found, { read: true, known: false });
    expect(render(false)).toMatchObject({ held: false, switch: null });
    expect(render(true).held).toBe(true);
    // The film is the picture, and the others cannot be pressed yet.
    expect(props(true)).toMatchObject({ shown: "film", gap: true });
    expect(props(true)?.line).toBeUndefined();
    Object.assign(found, { read: false, known: true });
    expect(render(true)).toMatchObject({ held: false, offered: true });
    expect(props(true)?.gap).toBeFalsy();
  });

  it("is let go when none comes, and not taken again by the next try", () => {
    Object.assign(found, { read: true, known: false });
    expect(render(true).held).toBe(true);
    found.failed = true;
    expect(render(true)).toMatchObject({ held: false, switch: null });
    found.failed = false;
    expect(render(true)).toMatchObject({ held: false, switch: null });
  });
});

describe("putting everybody back", () => {
  /** A picture that holds these, by selector. */
  function press(detail: number, holds: Record<string, string>) {
    const focused: string[] = [];
    const back = vi.fn();
    const find = (query: string) => {
      const key = Object.keys(holds).find((one) => query.includes(one));
      return key ? { focus: () => focused.push(holds[key] as string) } : null;
    };
    const ownerDocument = {
      querySelector: () => ({ querySelector: find }),
    } as unknown as Document;
    putBack({ detail, currentTarget: { ownerDocument } }, 3, back);
    expect(back).toHaveBeenCalledTimes(1);
    return focused;
  }

  it("hands the focus to the moved player, else to the picture", () => {
    const both = { 'data-id="3"': "player", ".hone-world,": "picture" };
    expect(press(0, both)).toEqual(["player"]);
    expect(press(0, { ".hone-world,": "picture" })).toEqual(["picture"]);
    // A finger or a mouse leaves the focus alone.
    expect(press(1, both)).toEqual([]);
  });
});
