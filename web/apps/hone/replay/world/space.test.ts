import { Group, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import type {
  SentHead,
  XY,
} from "../../../../../src/team/coaching/record/form";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";
import madeUp from "../../../../../test/fixtures/record/made-up.json";
import { camera as filmCamera } from "../lens";
import { filmView, ofRink, project } from "./camera";
import { type Env, lanes, open3d, type SpaceProps } from "./floor";
import source from "./space.tsx?raw";

const head = madeUp.head as unknown as SentHead;

// Two skaters going right at 10 feet a second.
const record: GameRecord = {
  judge: () => null,
  movement: () => ({
    speed: 10,
    speedOff: 1,
    accel: 0,
    accelOff: 0,
    as: "seen",
  }),
  show: (id, at) => ({
    x: 80 + id * 10 + at * 10,
    y: 40,
    off: 0.5,
    as: "seen",
  }),
  present: () => ({ ids: [1, 2], seen: 2 }),
};

function world(over: Partial<SpaceProps> = {}, reduced = false) {
  const said = {
    chosen: [] as (number | undefined)[],
    moved: [] as { id: number; at: XY }[],
    failed: 0,
    settled: [] as boolean[],
    drawn: 0,
    freed: [] as string[],
    tags: [] as string[],
  };
  const frames = new Map<number, (at: number) => void>();
  let last = 0;
  const env: Env = {
    renderer: () => ({
      render: () => void said.drawn++,
      setSize() {},
      setPixelRatio() {},
      dispose: () => void said.freed.push("renderer"),
      forceContextLoss: () => void said.freed.push("context"),
    }),
    frame: (run) => {
      frames.set(++last, run);
      return last;
    },
    cancel: (id) => void frames.delete(id),
    clock: () => 0,
    observe: () => () => void said.freed.push("observer"),
    reduced: () => reduced,
    ratio: () => 1,
  };
  const canvas = Object.assign(new EventTarget(), {
    style: {} as CSSStyleDeclaration,
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
    setPointerCapture() {},
  }) as unknown as HTMLCanvasElement;
  const box = { clientWidth: 1600, clientHeight: 900 } as HTMLElement;
  const props: SpaceProps = {
    record,
    head,
    now: 1,
    playing: false,
    choose: (id) => void said.chosen.push(id),
    look: (id) => ({
      side: id === 1 ? "a" : "b",
      kind: "skater",
      color: 1,
      number: id,
      sure: 100,
    }),
    figures: "all",
    moved: [],
    move: (one) => void (one && said.moved.push(one)),
    failed: () => void said.failed++,
    ...over,
  };
  const stage = open3d(
    box,
    canvas,
    props,
    {
      tags: (tags) => {
        said.tags = tags.map((t) => t.text);
      },
      turned() {},
      settled: (high) => void said.settled.push(high),
      fail: () => void said.failed++,
    },
    env,
  );
  const run = (at = 0) => {
    const due = [...frames.values()];
    frames.clear();
    for (const frame of due) frame(at);
  };
  const send = (type: string, more: object = {}) =>
    canvas.dispatchEvent(Object.assign(new Event(type), more));
  // The pixel where somebody's sweater is drawn.
  const where = (id: number) => {
    const spot = record.show(id, props.now) as { x: number; y: number };
    const p = new Vector3(...ofRink([spot.x, spot.y], head.rink, 2.3)).project(
      (stage as NonNullable<typeof stage>).camera,
    );
    return { clientX: ((p.x + 1) / 2) * 1600, clientY: ((1 - p.y) / 2) * 900 };
  };
  return { stage, said, frames, props, run, send, where };
}

describe("3D view", () => {
  it("opens where the film's camera is, a mark within a degree", () => {
    const film = filmCamera([0, 0, 0], [8, 20, 60]);
    if (!film) throw new Error("no film camera");
    const { at, yaw, pitch } = head.cam;
    const { stage, run } = world({ film });
    run();
    if (!stage) throw new Error("no stage");
    for (const mark of head.rink.dots) {
      // The camera of the rink map, the other way round: where a mark falls in
      // the panorama.
      const [x, down, depth] = [mark[0] - at[0], at[2], mark[1] - at[1]];
      const a = Math.cos(yaw) * x - Math.sin(yaw) * depth;
      const z = Math.sin(yaw) * x + Math.cos(yaw) * depth;
      const b = Math.cos(pitch) * down + Math.sin(pitch) * z;
      const c = -Math.sin(pitch) * down + Math.cos(pitch) * z;
      const onFilm = film.project(
        (Math.atan2(a, c) / Math.PI) * 3840 + 1919.5,
        (Math.atan2(b, Math.hypot(a, c)) / Math.PI) * 3840 + 959.5,
      );
      const place = ofRink(mark, head.rink);
      const ours = project(filmView(head, film, 16 / 9), 16 / 9, place);
      if (!onFilm || !ours) continue;
      const across =
        (2 * Math.tan((film.pose[2] * Math.PI) / 360) * 180) / Math.PI;
      expect(
        Math.hypot(ours[0] - onFilm[0], (ours[1] - onFilm[1]) / (16 / 9)) *
          across,
      ).toBeLessThan(1);
      const drawn = new Vector3(...place).project(stage.camera);
      expect((drawn.x + 1) / 2).toBeCloseTo(ours[0], 6);
      expect((1 - drawn.y) / 2).toBeCloseTo(ours[1], 6);
    }
  });

  it("draws only when something changes", () => {
    const { stage, said, frames, props, run, send } = world();
    run();
    expect(said.drawn).toBe(1);
    expect(frames.size).toBe(0);
    stage?.update({ ...props, now: 1.1 });
    stage?.update({ ...props, now: 1.2 });
    expect(frames.size).toBe(1);
    run();
    send("pointerdown", { pointerId: 1, clientX: 20, clientY: 20 });
    send("pointermove", { pointerId: 1, clientX: 80, clientY: 20 });
    run();
    expect(said.drawn).toBe(3);
    expect(frames.size).toBe(0);
  });

  it("gives everything back", () => {
    const { stage, said, frames, send, where, run } = world();
    run();
    const at = where(1);
    stage?.update(world().props);
    stage?.close();
    expect(frames.size).toBe(0);
    expect(said.freed).toEqual(["observer", "renderer", "context"]);
    send("pointerdown", { pointerId: 1, ...at });
    send("pointerup", { pointerId: 1, ...at });
    send("webglcontextlost");
    expect(said.chosen).toEqual([]);
    expect(said.failed).toBe(0);
    expect(frames.size).toBe(0);
  });

  it("says once that there is no 3D", () => {
    const lost = world();
    lost.run();
    lost.send("webglcontextlost");
    lost.send("webglcontextlost");
    lost.stage?.update(lost.props);
    expect(lost.said.failed).toBe(1);
    expect(lost.frames.size).toBe(0);

    let failed = 0;
    const none = open3d(
      {} as HTMLElement,
      {} as HTMLCanvasElement,
      world().props,
      { tags() {}, turned() {}, fail: () => void failed++ },
      {
        renderer: () => {
          throw new Error("no graphics");
        },
      } as unknown as Env,
    );
    expect(none).toBeNull();
    expect(failed).toBe(1);
  });

  it("chooses with a tap on a sweater and lets go with one beside", () => {
    const { said, send, where, run } = world();
    run();
    for (const at of [where(2), { clientX: 3, clientY: 3 }]) {
      send("pointerdown", { pointerId: 1, ...at });
      send("pointerup", { pointerId: 1, ...at });
    }
    expect(said.chosen).toEqual([2, undefined]);
  });

  it("moves a player by dragging, only while paused", () => {
    for (const playing of [false, true]) {
      const { said, send, where, run } = world({ playing });
      run();
      const at = where(1);
      send("pointerdown", { pointerId: 1, ...at });
      send("pointermove", { pointerId: 1, ...at, clientX: at.clientX + 40 });
      expect(said.moved.length).toBe(playing ? 0 : 1);
    }
  });

  it("moves the chosen player a foot with the arrows, five with shift", () => {
    const { said, send, run } = world({ chosen: 1 });
    run();
    send("keydown", { key: "ArrowRight" });
    send("keydown", { key: "ArrowUp", shiftKey: true });
    expect(said.moved).toEqual([
      { id: 1, at: [101, 40] },
      { id: 1, at: [100, 45] },
    ]);
  });

  it("writes the speed of the chosen one and the distances it is given", () => {
    const speed = world({ chosen: 1 });
    speed.run();
    expect(speed.said.tags).toEqual(["7 mph"]);
    const moved = world({
      moved: [{ id: 1, at: [150, 40] }],
      around: { net: 39, near: [{ id: 2, feet: 40 }], lanes: [] },
    });
    moved.run();
    expect(moved.said.tags).toEqual(["40 ft", "39 ft"]);
  });

  it("draws open lanes whole and closed ones short of the opponent", () => {
    const far = (open: boolean) => {
      const marks = new Group();
      lanes(
        marks,
        [20, 40],
        { net: 0, near: [], lanes: [{ to: 2, feet: 40, open }] },
        () => [60, 40],
        [[40, 41]],
      );
      let x = 0;
      for (const mesh of marks.children) {
        const place = (
          mesh as unknown as {
            geometry: { attributes: { position: { array: number[] } } };
          }
        ).geometry.attributes.position.array;
        for (let i = 0; i < place.length; i += 3)
          x = Math.max(x, place[i] as number);
      }
      return x;
    };
    expect(far(true)).toBeGreaterThan(55);
    expect(far(false)).toBeLessThan(40);
  });

  it("lays the sweaters down, at once with reduced motion", () => {
    const calm = world({}, true);
    calm.stage?.update({ ...calm.props, high: true });
    expect(calm.said.settled).toEqual([true]);

    const rising = world();
    rising.run();
    rising.stage?.update({ ...rising.props, high: true });
    rising.run(1000);
    rising.run(1300);
    expect(rising.said.settled).toEqual([]);
    rising.run(1620);
    expect(rising.said.settled).toEqual([true]);
    expect(rising.frames.size).toBe(0);
    expect(rising.stage?.camera.position.x).toBeCloseTo(0);
    expect(rising.stage?.camera.position.z).toBeCloseTo(0);
  });

  it("loads the drawing code only when it is opened", () => {
    expect(source).not.toMatch(/from "three/);
    expect(source).not.toMatch(
      /^import (?!type).*"\.\/(floor|player|sweater)"/m,
    );
    expect(source).toContain('import("./floor")');
  });
});
