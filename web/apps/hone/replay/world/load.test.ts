import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Head,
  sentHead,
} from "../../../../../src/team/coaching/record/form";
import type { ReplayView } from "../../../../../src/team/coaching/replay-format";
import madeUp from "../../../../../test/fixtures/record/made-up.json";
import { ApiError } from "../../../../client";
import {
  loadGame,
  loadMinutes,
  looks,
  type Minutes,
  open,
  useRecord,
} from "./load";
import { onFilm } from "./puck";
import { trail } from "./seen";

// No DOM here: just enough of React's hooks to run `useRecord`.
const hooks = vi.hoisted(() => ({
  slots: [] as { value?: unknown; deps?: unknown[]; stop?: () => void }[],
  next: 0,
  read: undefined as unknown,
}));
vi.mock("react", async (original) => {
  const slot = () => {
    const at = hooks.next++;
    hooks.slots[at] ??= {};
    return hooks.slots[at] as (typeof hooks.slots)[number];
  };
  const same = (a?: unknown[], b?: unknown[]) =>
    !!a && !!b && a.every((v, i) => Object.is(v, b[i]));
  return {
    ...(await original<typeof import("react")>()),
    useContext: () => hooks.read,
    useState: (first: unknown) => {
      const one = slot();
      if (!("value" in one)) one.value = first;
      return [
        one.value,
        (next: unknown) => {
          one.value = typeof next === "function" ? next(one.value) : next;
        },
      ];
    },
    useRef: (current: unknown) => {
      const one = slot();
      one.value ??= { current };
      return one.value;
    },
    useMemo: (make: () => unknown) => make(),
    useEffect: (run: () => (() => void) | undefined, deps: unknown[]) => {
      const one = slot();
      if (same(one.deps, deps)) return;
      one.stop?.();
      one.deps = deps;
      one.stop = run();
    },
  };
});

const head = sentHead(madeUp.head as unknown as Head);
const bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
// A minute's rows are cut to that minute, and the other side's numbers (paths
// 3, 4, 6 and 11 of the made-up record) are not sent at all.
const numbers: Record<number, number[][]> = {
  0: [
    [1, 18, 1, 50, 300, 99],
    [1, 81, 1, 310, 599, 60],
  ],
  1: [[1, 81, 1, 600, 690, 60]],
};
type Query = { record: string; minute?: number };

/** The route, made up: it is not built yet. */
function route(change: Partial<Record<string, unknown>> = {}) {
  const asked: string[] = [];
  const files = madeUp.files as unknown as Record<
    string,
    Record<string, string>
  >;
  const read = async (_id: string, asset: unknown) => {
    const { record, minute = 0 } = asset as Query;
    asked.push(
      record === "head" || record === "paths" ? record : `${record}${minute}`,
    );
    if (record in change) return new Response(change[record] as string);
    // Path 1 is the viewer's: the shifts with it go out marked.
    if (record === "shifts") {
      const zip = (data: Uint8Array, way: GenericTransformStream) =>
        new Response(new Blob([data as BlobPart]).stream().pipeThrough(way));
      const stored = bytes(files[record]?.["0"] ?? "");
      const all: { parts: number[][] }[] = await zip(
        stored,
        new DecompressionStream("gzip"),
      ).json();
      const sent = all.map((s) =>
        s.parts.some(([path]) => path === 1) ? { ...s, mine: true } : s,
      );
      return zip(
        new TextEncoder().encode(JSON.stringify(sent)),
        new CompressionStream("gzip"),
      );
    }
    if (record === "head")
      return Response.json({ ...head, figures: [1], own: [1], today: "all" });
    if (record === "numbers") return Response.json(numbers[minute] ?? []);
    return new Response(bytes(files[record]?.[String(minute)] ?? ""));
  };
  return { read, asked };
}
const signal = new AbortController().signal;

describe("the record in the page", () => {
  it("asks for the head, the paths, the numbers and two minutes", async () => {
    const { read, asked } = route();
    const game = await loadGame(read, "r", signal);
    const held = await loadMinutes(read, "r", game, 0, new Map(), signal);
    expect(asked.sort()).toEqual(
      [
        "head",
        "paths",
        "shifts0",
        "numbers0",
        "numbers1",
        "places0",
        "places1",
        "movement0",
        "movement1",
        "puck0",
        "puck1",
      ].sort(),
    );
    expect(game.figures).toEqual([1]);
    expect(game.head).toEqual(head);
    const record = open(game, held);
    expect(record.present(10).ids).toContain(1);
  });

  it("reads the shifts once, whatever paths are the viewer's own", async () => {
    const mine = route();
    const game = await loadGame(mine.read, "r", signal);
    expect(game.shifts.length).toBeGreaterThan(0);
    expect(mine.asked.filter((name) => name === "shifts0")).toHaveLength(1);
    const other = route({ head: JSON.stringify({ ...head, figures: [] }) });
    await loadGame(other.read, "r", signal);
    expect(other.asked).toEqual(["head", "paths", "shifts0"]);
  });

  it("is a record without shifts when they fail", async () => {
    const { read } = route({ shifts: "not a file of shifts" });
    const game = await loadGame(read, "r", signal);
    expect(game.shifts).toEqual([]);
  });

  it("asks for no movement when the reader has no figures", async () => {
    const { read, asked } = route({
      head: JSON.stringify(head),
    });
    const game = await loadGame(read, "r", signal);
    const held = await loadMinutes(read, "r", game, 0, new Map(), signal);
    expect(game.figures).toEqual([]);
    expect(asked.filter((name) => name.startsWith("movement"))).toEqual([]);
    expect(open(game, held).movement(1, 10)).toBeNull();
  });

  it("holds the minute before and does not ask twice for one it has", async () => {
    const { read, asked } = route();
    const game = await loadGame(read, "r", signal);
    const first = await loadMinutes(read, "r", game, 0, new Map(), signal);
    asked.length = 0;
    const next: Minutes = await loadMinutes(read, "r", game, 1, first, signal);
    expect([...next.keys()]).toEqual([0, 1]);
    expect(asked).toEqual([]);
  });

  it("asks for the minute before a place gone to, and lets older ones go", async () => {
    const { read, asked } = route();
    const game = await loadGame(read, "r", signal);
    asked.length = 0;
    await loadMinutes(read, "r", game, 1, new Map(), signal);
    expect(asked).toContain("places0");
    const long = structuredClone(game);
    long.head.parts.places.files = 4;
    const held: Minutes = new Map(
      [0, 1, 2].map((m) => [m, { places: m, movement: m }]),
    );
    // The fourth minute is not in the made-up file: left out, the rest stay.
    const next = await loadMinutes(read, "r", long, 2, held, signal);
    expect([...next.keys()]).toEqual([1, 2]);
    await expect(
      loadMinutes(read, "r", long, 3, held, signal),
    ).rejects.toThrow();
    held.set(3, { places: 3, movement: 3 });
    expect([
      ...(await loadMinutes(read, "r", long, 2, held, signal)).keys(),
    ]).toEqual([1, 2, 3]);
  });

  it.each([59, 61])(
    "shows everything at %i s, either side of the edge of a minute",
    async (now) => {
      const { read } = route();
      const game = await loadGame(read, "r", signal);
      const all = open(
        game,
        await loadMinutes(read, "r", game, 0, new Map(), signal),
      );
      const minute = Math.floor(now / 60);
      const early = await loadMinutes(read, "r", game, 0, new Map(), signal);
      const held = await loadMinutes(read, "r", game, minute, early, signal);
      const record = open(game, held);
      // The trail, a player lost over the edge, and going back a few seconds.
      for (const away of [-25, -12, -6, -3, -1, 0, 1, 3, 6])
        expect(record.present(now + away)).toEqual(all.present(now + away));
      for (const id of all.present(now).ids)
        expect(trail(record, game.head, id, now)).toEqual(
          trail(all, game.head, id, now),
        );
      expect(all.present(now - 2).ids.length).toBeGreaterThan(0);
    },
  );

  it.each([
    ["head", "{}"],
    ["head", "not json"],
    ["head", JSON.stringify({ ...head, prior: {} })],
    ["paths", "not gzip, not a file of paths"],
  ])("is no record when %s is out of form", async (part, body) => {
    const { read } = route({ [part]: body });
    await expect(loadGame(read, "r", signal)).rejects.toThrow();
  });

  it("is no record when a minute is out of form or refused", async () => {
    const game = await loadGame(route().read, "r", signal);
    const broken = route({ places: "not a file of places at all" });
    await expect(
      loadMinutes(broken.read, "r", game, 0, new Map(), signal),
    ).rejects.toThrow();
    await expect(
      loadGame(async () => new Response("", { status: 403 }), "r", signal),
    ).rejects.toThrow();
  });

  it.each([
    ["a number past 99", JSON.stringify([[1, 100, 1, 0, 1, 1]])],
    ["ends before it starts", JSON.stringify([[1, 1, 1, 5, 4, 1]])],
    ["ends after its minute", JSON.stringify([[1, 1, 1, 590, 600, 1]])],
    ["a path past the limit", JSON.stringify([[2 ** 31, 1, 1, 0, 1, 1]])],
    ["not a list", JSON.stringify({ rows: [] })],
    ["not json", "not json"],
  ])("draws a minute's places without numbers: %s", async (_, body) => {
    const { read } = route({ numbers: body });
    const game = await loadGame(read, "r", signal);
    const held = await loadMinutes(read, "r", game, 0, new Map(), signal);
    expect(held.get(0)?.numbers).toBeUndefined();
    expect(open(game, held).present(10).ids).toContain(1);
  });

  it("refuses a row that starts before its minute", async () => {
    const { read } = route({
      numbers: JSON.stringify([[1, 1, 1, 599, 610, 1]]),
    });
    const game = await loadGame(read, "r", signal);
    const held = await loadMinutes(read, "r", game, 1, new Map(), signal);
    expect(held.get(1)?.numbers).toBeUndefined();
  });

  it("counts the game's last moment to the last minute", async () => {
    const { read } = route({
      numbers: JSON.stringify([[1, 1, 1, 700, 700, 1]]),
    });
    const game = await loadGame(read, "r", signal);
    const held = await loadMinutes(read, "r", game, 1, new Map(), signal);
    expect(held.get(1)?.numbers).toHaveLength(1);
    expect(held.get(0)?.numbers).toBeUndefined();
    const past = route({
      numbers: JSON.stringify([[1, 1, 1, 700, 701, 1]]),
    });
    const more = await loadMinutes(past.read, "r", game, 1, new Map(), signal);
    expect(more.get(1)?.numbers).toBeUndefined();
  });

  it("takes every path number the record itself may hold", async () => {
    const { read } = route({
      numbers: JSON.stringify([[2 ** 31 - 1, 1, 1, 0, 1, 1]]),
    });
    const game = await loadGame(read, "r", signal);
    const held = await loadMinutes(read, "r", game, 0, new Map(), signal);
    expect(held.get(0)?.numbers).toHaveLength(1);
  });

  it("asks a held minute for its missing numbers and nothing else", async () => {
    const bad = route({ numbers: "not json" });
    const game = await loadGame(bad.read, "r", signal);
    const first = await loadMinutes(bad.read, "r", game, 0, new Map(), signal);
    const { read, asked } = route();
    const next = await loadMinutes(read, "r", game, 0, first, signal);
    expect(asked.sort()).toEqual(["numbers0", "numbers1"]);
    expect(next.get(0)?.numbers).toEqual(numbers[0]);
  });

  it("holds the puck by minute, and asks again for one that failed", async () => {
    const bad = route({ puck: "not a file of a puck" });
    const game = await loadGame(bad.read, "r", signal);
    const first = await loadMinutes(bad.read, "r", game, 0, new Map(), signal);
    expect(open(game, first).present(10).ids).toContain(1);
    expect(open(game, first).puck(12)).toBeNull();
    const { read, asked } = route();
    const next = await loadMinutes(read, "r", game, 0, first, signal);
    expect(asked.sort()).toEqual(["puck0", "puck1"]);
    expect(open(game, next).puck(12)).toMatchObject({ as: "seen" });
  });

  it("gives a path its number for a stretch and none between two", async () => {
    const { read } = route();
    const game = await loadGame(read, "r", signal);
    const held = await loadMinutes(read, "r", game, 0, new Map(), signal);
    const look = looks(
      game,
      [...held.values()].flatMap((one) => one.numbers ?? []),
    );
    expect(look(1, 10)).toEqual({
      side: "a",
      kind: "skater",
      kindSure: 97,
      color: 1,
      number: 18,
      sure: 99,
    });
    expect(look(1, 30).number).toBe(18);
    expect(look(1, 30.5)).toMatchObject({ number: null, color: 1 });
    expect(look(1, 31)).toMatchObject({ number: 81, sure: 60 });
    expect(look(1, 60).number).toBe(81);
    // The other side: its colour, and a blank sweater.
    expect(look(3, 10)).toMatchObject({ side: "b", color: 6, number: null });
    expect(look(7, 1)).toMatchObject({ kind: "official", color: null });
    expect(look(999, 1)).toMatchObject({ kind: "unknown", side: null });
  });

  it("gives a sweater the film's true color of its color code", async () => {
    const { read } = route();
    const game = await loadGame(read, "r", signal);
    const held = await loadMinutes(read, "r", game, 0, new Map(), signal);
    const rows = [...held.values()].flatMap((one) => one.numbers ?? []);
    const worn = { ...game.head, kits: { a: "#4d8bba" } };
    const look = looks({ ...game, head: worn }, rows);
    expect(look(1, 10)).toMatchObject({ color: 1, kit: "#4d8bba" });
    expect(look(3, 10).kit).toBeUndefined();
    expect(look(7, 1).kit).toBeUndefined();
  });
});

describe("a minute that fails", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    for (const one of hooks.slots) one.stop?.();
    hooks.slots = [];
  });

  /** Runs the hook as renders would, keeping each wait before a new try. */
  function mount(bad: string, spoil: () => Response) {
    const made = route();
    const state = { broken: true };
    hooks.read = async (id: string, asset: unknown) => {
      const { record, minute = 0 } = asset as Query;
      if (state.broken && `${record}${minute}` === bad) return spoil();
      return made.read(id, asset);
    };
    const waits: { run: () => void; wait: number }[] = [];
    const later = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      run: (...args: unknown[]) => void,
      wait = 0,
      ...args: unknown[]
    ) => {
      if (wait < 2_000 || wait > 30_000) return later(run, wait, ...args);
      waits.push({ run: () => run(...args), wait });
      return 0;
    }) as typeof setTimeout);
    const render = (at: number, id = "r", span?: ReplayView) => {
      hooks.next = 0;
      return useRecord(id, at, false, false, undefined, 0, span);
    };
    return { render, waits, state, asked: made.asked };
  }

  it.each([
    ["is refused", () => new Response(null, { status: 500 })],
    ["is out of form", () => new Response("not a part")],
  ])(
    "leaves the minute at hand working when its neighbour %s",
    async (_, spoil) => {
      const { render, waits, state } = mount("places1", spoil);
      await vi.waitFor(() => {
        expect(render(0).record?.present(10).ids).toContain(1);
      });
      expect(waits.map((one) => one.wait)).toEqual([2_000]);
      waits[0]?.run();
      await vi.waitFor(() => expect(waits).toHaveLength(2));
      expect(waits[1]?.wait).toBe(8_000);
      expect(render(0).record).toBeDefined();
      state.broken = false;
      waits[1]?.run();
      await vi.waitFor(() => {
        expect(render(0).record?.present(65).ids.length).toBeGreaterThan(0);
      });
      expect(waits).toHaveLength(2);
    },
  );

  it("hands the player its layers, with my shifts from one read", async () => {
    const { render, asked } = mount("", () => new Response());
    await vi.waitFor(() => expect(render(0).layers).toBeDefined());
    const drawn = render(0).layers;
    expect(drawn?.myShifts().length).toBeGreaterThan(0);
    expect(drawn?.on(10).map((p) => p.number)).toContain(18);
    expect(asked.filter((name) => name === "shifts0")).toHaveLength(1);
  });

  it("lays its places on a film of another span", async () => {
    const { render } = mount("", () => new Response());
    const span: ReplayView = [180, 45];
    await vi.waitFor(() => expect(render(0, "r", span).layers).toBeDefined());
    const { layers, head } = render(0, "r", span);
    const [shift] = layers?.myShifts() ?? [];
    if (!head || !shift) throw new Error("no shift");
    const points =
      layers?.trail({ shift: shift.shift }, shift.from, shift.to) ?? [];
    expect(points.some((point) => point.film)).toBe(true);
    for (const { ice, film } of points) {
      const mark = ice && onFilm(head, ice, span);
      expect(film).toEqual(mark ? [mark.x, mark.y] : null);
    }
  });

  it("leaves my shifts empty when they are refused, and keeps the page", async () => {
    const { render } = mount(
      "shifts0",
      () => new Response(null, { status: 429 }),
    );
    await vi.waitFor(() => expect(render(0).layers).toBeDefined());
    expect(render(0).layers?.myShifts()).toEqual([]);
    expect(render(0)).toMatchObject({ failed: false, known: true });
  });

  it("shows blank sweaters until a minute's numbers come", async () => {
    const { render, waits, state, asked } = mount(
      "numbers0",
      () => new Response(null, { status: 500 }),
    );
    await vi.waitFor(() => {
      expect(render(0).record?.present(10).ids).toContain(1);
    });
    expect(render(0)).toMatchObject({ known: true, failed: false });
    expect(render(0).look(1, 10).number).toBeNull();
    expect(waits.map((one) => one.wait)).toEqual([2_000]);
    state.broken = false;
    asked.length = 0;
    waits[0]?.run();
    await vi.waitFor(() => expect(render(0).look(1, 10).number).toBe(18));
    expect(asked).toEqual(["numbers0"]);
    expect(waits).toHaveLength(1);
  });

  it("does not keep a minute whose parts do not fit, and recovers", async () => {
    // Movement of the other minute: in form by itself, wrong for these places.
    const other = (
      madeUp.files as unknown as Record<string, Record<string, string>>
    ).movement?.["1"];
    const { render, waits, state } = mount(
      "movement0",
      () => new Response(bytes(other ?? "")),
    );
    await vi.waitFor(() => {
      render(0);
      expect(waits).toHaveLength(1);
    });
    expect(render(0).record).toBeUndefined();
    state.broken = false;
    waits[0]?.run();
    await vi.waitFor(() => {
      expect(render(0).record?.present(10).ids).toContain(1);
    });
  });

  it("asks for nothing for a film without a record", () => {
    const { render, asked } = mount("", () => new Response());
    render(0, "");
    expect(asked).toEqual([]);
  });

  it.each([
    ["the connection is back", "window", "online"],
    ["the page comes to the front", "document", "visibilitychange"],
  ])("asks for a failed game again when %s", async (_, on, name) => {
    const page = {
      window: new EventTarget(),
      document: Object.assign(new EventTarget(), {
        visibilityState: "visible",
      }),
    };
    vi.stubGlobal("window", page.window);
    vi.stubGlobal("document", page.document);
    const { render, state } = mount(
      "head0",
      () => new Response(null, { status: 500 }),
    );
    await vi.waitFor(() => expect(render(0).failed).toBe(true));
    expect(render(0).record).toBeUndefined();
    state.broken = false;
    page[on as keyof typeof page].dispatchEvent(new Event(name));
    await vi.waitFor(() => {
      expect(render(0).record?.present(10).ids).toContain(1);
    });
    expect(render(0)).toMatchObject({ known: true, failed: false });
  });

  it("asks for a failed minute again when asked to", async () => {
    const { render, state } = mount(
      "places0",
      () => new Response(null, { status: 500 }),
    );
    await vi.waitFor(() => expect(render(0).failed).toBe(true));
    expect(render(0).known).toBe(false);
    state.broken = false;
    render(0).retry();
    await vi.waitFor(() => expect(render(0).known).toBe(true));
  });

  /** A game of 90 minutes, of which only the first two have files. */
  function long() {
    const sent = structuredClone(head);
    sent.seconds = 5400;
    sent.parts.places.files = 90;
    if (sent.parts.movement) sent.parts.movement.files = 90;
    if (sent.parts.puck) sent.parts.puck.files = 90;
    const made = route({
      head: JSON.stringify({ ...sent, figures: [1], own: [1], today: "all" }),
    });
    hooks.read = made.read;
    const render = (at: number, playing = false) => {
      hooks.next = 0;
      return useRecord("r", at, playing);
    };
    const minutes = () => [
      ...new Set(made.asked.map((one) => Number(one.replace(/\D/g, "")))),
    ];
    return { render, asked: made.asked, minutes };
  }

  it("asks for the last place only of 200 seeks in a drag", async () => {
    const { render, asked, minutes } = long();
    await vi.waitFor(() => expect(render(0).known).toBe(true));
    asked.length = 0;
    vi.useFakeTimers();
    try {
      // To the far end and back, a move every frame.
      for (let i = 0; i < 200; i++) {
        render((i < 100 ? i * 53 : (199 - i) * 53) + (i === 199 ? 2400 : 0));
        await vi.advanceTimersByTimeAsync(16);
      }
      expect(asked).toEqual([]);
      render(2400);
      await vi.advanceTimersByTimeAsync(250);
      render(2400);
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(() => expect(minutes().sort()).toEqual([39, 40, 41]));
  });

  it("asks at once for the next minute of film that plays on", async () => {
    const { render, asked, minutes } = long();
    await vi.waitFor(() => expect(render(0, true).known).toBe(true));
    asked.length = 0;
    render(60, true);
    expect(minutes()).toContain(2);
  });

  it("says how long to wait when told it asked too often", async () => {
    hooks.read = async (id: string, asset: unknown) => {
      if ((asset as Query).record === "places")
        throw new ApiError("Wait", 429, 1_800_000);
      return route().read(id, asset);
    };
    const render = () => {
      hooks.next = 0;
      // biome-ignore lint/correctness/useHookAtTopLevel: one call a render
      return useRecord("r", 0);
    };
    vi.useFakeTimers();
    try {
      await vi.waitFor(() =>
        expect(render()).toMatchObject({
          failed: true,
          refused: "Try again in 30 min.",
        }),
      );
      expect(render().waiting).toBe(true);
      // The page asks again by itself, and each answer says the wait anew.
      for (const wait of [2_000, 8_000, 30_000]) {
        await vi.advanceTimersByTimeAsync(wait);
        render();
      }
      await vi.advanceTimersByTimeAsync(1_800_000);
      expect(render().waiting).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("knows only the minutes it holds", async () => {
    const { render } = mount("", () => new Response());
    await vi.waitFor(() => expect(render(0).known).toBe(true));
    // The next minute is held already; one far on is not yet asked for.
    expect(render(61).known).toBe(true);
  });
});
