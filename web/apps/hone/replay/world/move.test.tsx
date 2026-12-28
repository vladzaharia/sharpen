import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";
import { Above, type AboveProps } from "./above";
import { fingers, around as measure, moves, step } from "./move";
import type { Look, Moved } from "./view";

// No DOM here: the view is called as a function and its handlers pressed.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useId: () => "stripes",
  useMemo: <T,>(make: () => T) => make(),
  useRef: <T,>(current: T) => ({ current }),
  useState: <T,>(first: T | (() => T)) => [
    typeof first === "function" ? (first as () => T)() : first,
    () => {},
  ],
  useContext: (of: { _currentValue: unknown }) => of._currentValue,
  useEffect: () => {},
  useLayoutEffect: () => {},
}));
afterEach(() => vi.unstubAllGlobals());

/** Four players standing still: 1 and 2 on side a, 3 and 4 on side b. */
const places: Record<number, [number, number]> = {
  1: [50, 40],
  2: [90, 40],
  3: [70, 43],
  4: [50, 70],
};
const record: GameRecord = {
  judge: () => null,
  puck: () => null,
  movement: () => ({
    speed: 10,
    speedOff: 1,
    accel: 0,
    accelOff: 1,
    as: "seen",
  }),
  show: (id) => {
    const at = places[id];
    return at ? { x: at[0], y: at[1], off: 1, as: "seen" } : null;
  },
  present: () => ({ ids: [1, 2, 3, 4], seen: 4 }),
};
const look = (id: number): Look => ({
  side: id < 3 ? "a" : "b",
  kind: "skater",
  kindSure: 100,
  color: 1,
  number: id,
  sure: 100,
});
const goals: [number, number][] = [
  [11, 42.5],
  [189, 42.5],
];

function around(
  game: GameRecord,
  now: number,
  id: number,
  at: [number, number],
  moved: Moved[],
  read: (id: number) => Look,
  goals: [number, number][],
) {
  const skaters = game.present(now).ids.flatMap((path) => {
    const here = game.show(path, now);
    if (!here) return [];
    const put = moved.find((p) => p.id === path);
    const [x, y] = path === id ? at : (put?.at ?? [here.x, here.y]);
    return [
      {
        id: path,
        x,
        y,
        look: read(path),
        known: here.as,
        off: here.off,
        chosen: false,
        moved: !!put,
      },
    ];
  });
  const source = skaters.find((s) => s.id === id);
  if (!source) throw Error("No passer");
  return measure(skaters, source, goals);
}

describe("what is around a player", () => {
  it("gives whole feet to the three nearest, the net and each teammate", () => {
    const found = around(record, 0, 1, [50, 40], [], look, goals);
    expect(found.net).toBe(39);
    expect(found.near).toEqual([
      { id: 3, feet: 20 },
      { id: 4, feet: 30 },
      { id: 2, feet: 40 },
    ]);
    // An opponent three feet from the line closes it.
    expect(found.lanes).toEqual([
      { to: 2, feet: 40, open: false, block: [70, 40], blocker: 3 },
    ]);
    expect(around(record, 0, 1, [50, 10], [], look, goals).lanes[0]?.open).toBe(
      true,
    );
  });

  it("says nothing of a line with an unsure official on it", () => {
    // Surely an opponent stands elsewhere; the one on the line may be one.
    const unsure = (id: number): Look =>
      id === 3
        ? { ...look(id), side: null, kind: "official", kindSure: 60 }
        : look(id);
    const found = around(record, 0, 1, [50, 40], [], unsure, goals);
    expect(found.lanes).toEqual([{ to: 2, feet: 40, open: null }]);
    // A sure official is nobody's opponent, and the line is open.
    const sure = (id: number): Look => ({
      ...unsure(id),
      kindSure: 100,
    });
    expect(around(record, 0, 1, [50, 40], [], sure, goals).lanes[0]?.open).toBe(
      true,
    );
  });

  it("takes the others moved at their new places", () => {
    const moved = [{ id: 3, at: [90, 60] as [number, number] }];
    const found = around(record, 0, 1, [50, 40], moved, look, goals);
    expect(found.lanes[0]?.open).toBe(true);
    expect(found.near[0]?.id).toBe(4);
  });

  it("measures nothing that was not seen", () => {
    const hidden = (id: number): GameRecord => ({
      ...record,
      show: (one, t) => {
        const spot = record.show(one, t);
        return spot && one === id ? { ...spot, as: "hollow", off: 3 } : spot;
      },
    });
    const opponent = around(hidden(3), 0, 1, [50, 40], [], look, goals);
    expect(opponent.near.map((one) => one.id)).not.toContain(3);
    expect(opponent.lanes[0]?.open).toBeNull();
    const mate = around(hidden(2), 0, 1, [50, 10], [], look, goals);
    expect(mate.lanes[0]).toMatchObject({ feet: null, open: null });
  });

  it("forgets a moved player who is gone after a seek", () => {
    const gone: GameRecord = {
      ...record,
      present: () => ({ ids: [1, 2, 4], seen: 3 }),
    };
    const moved = [{ id: 3, at: [70, 40] as [number, number] }];
    const found = around(gone, 0, 1, [50, 40], moved, look, goals);
    expect(found.lanes[0]?.open).toBe(true);
    expect(found.near.map((one) => one.id)).not.toContain(3);
  });

  it("leaves officials out and keeps the last moved last", () => {
    const official = (id: number): Look =>
      id === 3 ? { ...look(id), kind: "official", side: null } : look(id);
    const found = around(record, 0, 1, [50, 40], [], official, goals);
    expect(found.near.map((one) => one.id)).toEqual([4, 2]);
    expect(found.lanes[0]?.open).toBe(true);
    const one = { id: 1, at: [1, 1] as [number, number] };
    const two = { id: 2, at: [2, 2] as [number, number] };
    expect(moves(moves([one], two), one)).toEqual([two, one]);
    expect(moves([one, two])).toEqual([]);
  });

  it("steps one foot by arrow and five with Shift", () => {
    expect(step("ArrowLeft", false)).toEqual([-1, 0]);
    expect(step("ArrowDown", true)).toEqual([0, 5]);
    expect(step("Enter", false)).toBeUndefined();
  });
});

describe("fingers", () => {
  const hand = () => {
    const to = { drag: vi.fn(), pan: vi.fn(), zoom: vi.fn(), tap: vi.fn() };
    return { to, on: fingers(to) };
  };

  it("tells a tap from a slide, and a slide from a drag", () => {
    const { to, on } = hand();
    on.down(1, 10, 10);
    on.move(1, 12, 11);
    on.up(1);
    expect(to.tap).toHaveBeenCalledWith(12, 11, undefined);
    on.down(1, 10, 10);
    on.move(1, 40, 10);
    on.up(1);
    expect(to.pan).toHaveBeenCalledWith(30, 0);
    on.down(1, 10, 10, 7);
    on.move(1, 10, 40);
    on.move(1, 20, 50);
    on.up(1);
    expect(to.drag.mock.calls).toEqual([
      [7, 0, 30],
      [7, 10, 40],
    ]);
    expect(to.tap).toHaveBeenCalledTimes(1);
  });

  it("zooms with two and never ends that in a tap", () => {
    const { to, on } = hand();
    on.down(1, 0, 0);
    on.down(2, 100, 0);
    on.move(2, 200, 0);
    on.up(2);
    on.up(1);
    expect(to.zoom).toHaveBeenCalledWith(2);
    expect(to.tap).not.toHaveBeenCalled();
  });
});

type Props = Record<string, unknown> & { children?: ReactNode };
function all(node: ReactNode, type: string): Props[] {
  if (Array.isArray(node)) return node.flatMap((one) => all(one, type));
  if (!isValidElement(node)) return [];
  const { props, type: is } = node as ReactElement<Props>;
  return [...(is === type ? [props] : []), ...all(props.children, type)];
}

describe("tapping, moving and measuring", () => {
  it("send no request and leave nothing behind", () => {
    const sent = vi.fn();
    const kept = { getItem: sent, setItem: sent, removeItem: sent };
    for (const name of ["localStorage", "sessionStorage", "history"])
      vi.stubGlobal(name, { ...kept, pushState: sent, replaceState: sent });
    for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "indexedDB"])
      vi.stubGlobal(name, sent);
    vi.stubGlobal("navigator", { sendBeacon: sent });
    const logs = (["log", "info", "warn", "error", "debug"] as const).map(
      (name) => vi.spyOn(console, name),
    );
    const move = vi.fn();
    const choose = vi.fn();
    const props: AboveProps = {
      record,
      head: {
        rink: { length: 200, width: 85, goals },
      } as unknown as AboveProps["head"],
      now: 5,
      playing: false,
      choose,
      look,
      figures: "all",
      moved: [{ id: 1, at: [50, 30] }],
      move,
    };
    const page = Above(props) as ReactElement<Props>;
    const grab = all(page, "button")[0] as Props;
    const press = (key: string, shiftKey = false) =>
      (grab.onKeyDown as (event: unknown) => void)({
        key,
        shiftKey,
        preventDefault: () => {},
      });
    press("ArrowRight", true);
    press("ArrowUp");
    (grab.onClick as (event: unknown) => void)({ detail: 0 });
    // Player 1 stood at 30 from the near boards, and up is away from them.
    expect(move.mock.calls[0]?.[0]).toEqual({ id: 1, at: [55, 30] });
    expect(move.mock.calls[1]?.[0]).toEqual({ id: 1, at: [50, 31] });
    expect(choose).toHaveBeenCalledWith(1);

    const root = page.props;
    const pointer = (x: number, y: number) => ({
      pointerId: 1,
      pointerType: "touch",
      clientX: x,
      clientY: y,
      target: { closest: () => ({ getAttribute: () => "2" }) },
      currentTarget: { setPointerCapture: () => {} },
    });
    const on = (name: string, x = 100, y = 100) =>
      (root[name] as (event: unknown) => void)(pointer(x, y));
    on("onPointerDown");
    on("onPointerMove", 140, 100);
    on("onPointerUp");
    expect(move.mock.calls.at(-1)?.[0]).toMatchObject({ id: 2 });
    expect(move.mock.calls.at(-1)?.[0].at[0]).toBeGreaterThan(90);
    on("onPointerDown");
    on("onPointerUp");
    expect(choose).toHaveBeenLastCalledWith(2);

    expect(sent).not.toHaveBeenCalled();
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
});
