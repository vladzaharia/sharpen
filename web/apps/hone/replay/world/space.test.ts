import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Group, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  type Head,
  type Loaded,
  type PartName,
  type SentHead,
  sentHead,
  unpackPart,
  type XY,
} from "../../../../../src/team/coaching/record/form";
import {
  type GameRecord,
  openRecord,
} from "../../../../../src/team/coaching/record/judge";
import madeUp from "../../../../../test/fixtures/record/made-up.json";
import { camera as filmCamera } from "../lens";
import {
  camPlace,
  filled,
  filmView,
  framed,
  ofRink,
  onSheet,
  project,
} from "./camera";
import { type Env, lanes, open3d, type SpaceProps } from "./floor";
import { netOf } from "./reached";
import { scene } from "./seen";
import { Words } from "./space";
import { whole } from "./visible";

const head = madeUp.head as unknown as SentHead;

// Two skaters going right at 10 feet a second.
const record: GameRecord = {
  judge: () => null,
  puck: () => null,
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

function world(
  over: Partial<SpaceProps> = {},
  reduced = false,
  covered = { x: 0, y: 0 },
  frame = { w: 1600, h: 900 },
) {
  const said = {
    chosen: [] as (number | undefined)[],
    moved: [] as { id: number; at: XY }[],
    failed: 0,
    settled: [] as boolean[],
    drawn: 0,
    freed: [] as string[],
    tags: [] as string[],
    places: [] as { x: number; y: number }[],
    kinds: [] as string[],
    toggled: 0,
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
    safe: () => covered,
  };
  const canvas = Object.assign(new EventTarget(), {
    style: {} as CSSStyleDeclaration,
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
    setPointerCapture() {},
  }) as unknown as HTMLCanvasElement;
  const box = {
    clientWidth: frame.w,
    clientHeight: frame.h,
  } as HTMLElement;
  const props: SpaceProps = {
    record,
    head,
    now: 1,
    playing: false,
    choose: (id) => void said.chosen.push(id),
    look: (id) => ({
      side: id === 1 ? "a" : "b",
      kind: "skater",
      kindSure: 100,
      color: 1,
      number: id,
      sure: 100,
    }),
    figures: "all",
    moved: [],
    move: (one) => void (one && said.moved.push(one)),
    failed: () => void said.failed++,
    toggle: () => void said.toggled++,
    ...over,
  };
  const stage = open3d(
    box,
    canvas,
    props,
    {
      tags: (tags) => {
        said.tags = tags.map((t) => t.text);
        said.places = tags.map(({ x, y }) => ({ x, y }));
        said.kinds = tags.map((t) => t.kind);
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
  // Frames until nothing is left to draw.
  const rest = () => {
    for (let i = 1; frames.size && i < 500; i++) run(i * 100);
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
  const tap = (at: object) => {
    send("pointerdown", { pointerId: 1, ...at });
    send("pointerup", { pointerId: 1, ...at });
  };
  return { stage, said, frames, props, run, rest, send, tap, where };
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
    for (let i = 1; frames.size && i < 500; i++) run(i * 100);
    const before = said.drawn;
    send("pointerdown", { pointerId: 1, clientX: 20, clientY: 20 });
    send("pointermove", { pointerId: 1, clientX: 80, clientY: 20 });
    run();
    expect(said.drawn).toBe(before + 1);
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

  it("chooses with a tap on a sweater, and lets go with a second", () => {
    const first = world();
    first.run();
    first.tap(first.where(2));
    first.tap({ clientX: 3, clientY: 3 });
    expect(first.said.chosen).toEqual([2]);
    expect(first.said.toggled).toBe(1);
    const again = world({ chosen: 2 });
    again.run();
    again.tap(again.where(2));
    expect(again.said.chosen).toEqual([undefined]);
  });

  it("takes nothing from the right mouse button", () => {
    const { said, send, where, run } = world();
    run();
    const at = { ...where(1), pointerType: "mouse", button: 2 };
    send("pointerdown", { pointerId: 1, ...at });
    send("pointermove", { pointerId: 1, ...at, clientX: at.clientX + 40 });
    send("pointerup", { pointerId: 1, ...at });
    expect(said.moved).toEqual([]);
    expect(said.chosen).toEqual([]);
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

  it("holds the view still under a player who is moved", () => {
    const { stage, said, props, run, rest, send, where } = world({
      chosen: 1,
    });
    run();
    send("pointerdown", { pointerId: 1, clientX: 20, clientY: 20 });
    send("pointermove", { pointerId: 1, clientX: 200, clientY: 20 });
    send("pointerup", { pointerId: 1, clientX: 200, clientY: 20 });
    rest();
    if (!stage) throw new Error("no stage");
    const before = stage.camera.position.clone();
    stage.update({ ...props, moved: [{ id: 1, at: [150, 60] }] });
    rest();
    expect(stage.camera.position.distanceTo(before)).toBeLessThan(1e-9);
    expect(said.moved).toEqual([]);
    expect(where(1)).toBeDefined();
  });

  it("steps a player a foot or five as the arrows say, only paused", () => {
    const paused = world({ chosen: 1 });
    paused.run();
    paused.stage?.nudge(1, [1, 0]);
    paused.stage?.nudge(1, [0, -5]);
    expect(paused.said.moved).toEqual([
      { id: 1, at: [101, 40] },
      { id: 1, at: [100, 45] },
    ]);
    const playing = world({ playing: true });
    playing.run();
    playing.stage?.nudge(1, [1, 0]);
    expect(playing.said.moved).toEqual([]);
  });

  it("shows a speed for our own side alone, and only where allowed", () => {
    const speeds = (over: Partial<SpaceProps>) => {
      const w = world(over);
      w.run();
      return [w.said.tags, w.said.kinds];
    };
    expect(speeds({ ours: "a", chosen: 1 })).toEqual([["7 mph"], ["speed"]]);
    // An opponent picked: his is not shown. Our teammate still has a speed.
    expect(speeds({ ours: "a", chosen: 2 })).toEqual([["7 mph"], ["speed"]]);
    expect(speeds({ ours: "a", figures: [2] })).toEqual([[], []]);
    expect(speeds({ ours: null, chosen: 1 })).toEqual([[], []]);
    expect(speeds({ chosen: 1 })).toEqual([[], []]);
  });

  it("gives no speed for somebody who was not seen", () => {
    for (const as of ["hollow", "worked"] as const) {
      const w = world({
        ours: "a",
        record: {
          ...record,
          show: (id, at) => {
            const spot = record.show(id, at);
            return spot && { ...spot, as: id === 1 ? as : "seen" };
          },
        },
      });
      w.run();
      expect(w.said.tags).toEqual([]);
    }
  });

  it("writes the same distances as the view from above", () => {
    const moved = [{ id: 1, at: [150, 40] as XY }];
    const w = world({ moved });
    w.run();
    const found = scene({ ...w.props });
    expect(found.tags.length).toBe(2);
    expect(w.said.tags.sort()).toEqual(
      found.tags.map((t) => `${t.text} ${t.unit}`).sort(),
    );
  });

  it("says that a team is not known under a resting pointer", () => {
    const w = world({
      look: () => ({
        side: null,
        kind: "skater",
        kindSure: 100,
        color: null,
        number: null,
        sure: 0,
      }),
    });
    w.run();
    w.send("pointermove", {
      pointerId: 9,
      pointerType: "mouse",
      ...w.where(1),
    });
    w.run();
    expect(w.said.tags).toContain("Team not known");
    w.send("pointerleave", { pointerType: "mouse" });
    w.run();
    expect(w.said.tags).not.toContain("Team not known");
  });

  it("fills every shape of picture with ice and boards", () => {
    const narrow: XY[] = [
      [130, 30],
      [150, 55],
    ];
    const wide: XY[] = [
      [25, 15],
      [100, 70],
      [175, 40],
    ];
    for (const [w, h] of [
      [390, 500],
      [390, 310],
      [820, 500],
      [1440, 700],
    ] as const)
      for (const play of [narrow, wide]) {
        const players = play.map((p) => ofRink(p, head.rink));
        const view = framed(camPlace(head), players, head.rink, w / h);
        const where = `${w}x${h} ${play.length}`;
        expect(filled(view, w / h, head.rink).share, where).toBeGreaterThan(
          0.9,
        );
        for (const p of players) {
          const spot = project(view, w / h, p);
          for (const part of spot ?? [-1, -1]) {
            expect(part, where).toBeGreaterThan(0);
            expect(part, where).toBeLessThan(1);
          }
        }
      }
  });

  it("goes behind the end for a long play in a tall picture only", () => {
    const players = [ofRink([25, 15], head.rink), ofRink([175, 40], head.rink)];
    // Along the rink, or across it.
    const along = (aspect: number) => {
      const [x, , z] = framed(camPlace(head), players, head.rink, aspect).back;
      return Math.abs(x) > Math.abs(z);
    };
    expect(along(390 / 500)).toBe(true);
    expect(along(2.4)).toBe(false);
  });

  it("brings whoever a moved player's line goes to into the picture", () => {
    const { stage, props, run, rest } = world({ chosen: 1 }, true);
    run();
    if (!stage) throw new Error("no stage");
    const far: XY = [10, 10];
    stage.update({ ...props, moved: [{ id: 2, at: far }] });
    rest();
    stage.camera.updateMatrixWorld();
    const spot = new Vector3(...ofRink(far, head.rink)).project(stage.camera);
    expect(Math.abs(spot.x)).toBeLessThan(1);
    expect(Math.abs(spot.y)).toBeLessThan(1);
  });

  it("starts at the film's camera, then as it did before", () => {
    const film = filmCamera([0, 0, 0], [8, 20, 60]);
    if (!film) throw new Error("no film camera");
    const facing = (over: Partial<SpaceProps>, reduced = false) => {
      const { stage, run, rest } = world(over, reduced);
      run();
      if (!stage) throw new Error("no stage");
      const first = stage.camera.getWorldDirection(new Vector3());
      rest();
      return {
        first,
        last: stage.camera.getWorldDirection(new Vector3()),
      };
    };
    const framed = facing({});
    const way = new Vector3(...filmView(head, film, 16 / 9).back).negate();
    const from = facing({ film });
    expect(from.first.angleTo(way)).toBeCloseTo(0);
    expect(from.last.angleTo(framed.last)).toBeCloseTo(0);
    expect(framed.first.angleTo(framed.last)).toBeCloseTo(0);
    const still = facing({ film }, true);
    expect(still.first.angleTo(framed.last)).toBeCloseTo(0);
    // A film with no lens has no such place: the play is framed at once.
    const flat = facing({ film: () => null });
    expect(flat.first.angleTo(framed.last)).toBeCloseTo(0);
  });

  it.each([
    ["phone", { w: 390, h: 300 }, { x: 0, y: 34 }],
    ["tablet", { w: 820, h: 540 }, { x: 0, y: 72 }],
    ["desktop", { w: 693, h: 520 }, { x: 46, y: 60 }],
  ])(
    "keeps everybody and every plate clear of the page's edges: %s",
    (_, frame, covered) => {
      const { stage, said, props, run, rest } = world(
        { chosen: 1 },
        true,
        covered,
        frame,
      );
      run();
      if (!stage) throw new Error("no stage");
      const moved: XY = [20, 70];
      stage.update({ ...props, moved: [{ id: 2, at: moved }] });
      rest();
      stage.camera.updateMatrixWorld();
      const seen = (x: number, y: number) => {
        const p = new Vector3(...ofRink([x, y], head.rink, 2)).project(
          stage.camera,
        );
        const [px, py] = [((p.x + 1) / 2) * frame.w, ((1 - p.y) / 2) * frame.h];
        return whole({ x: px, y: py, w: 0, h: 0 }, frame, covered);
      };
      expect(seen(...moved)).toBe(true);
      expect(seen(...(netOf(head.rink.goals, moved) as XY))).toBe(true);
      expect(said.places.length).toBeGreaterThan(0);
      for (const plate of said.places)
        expect(
          whole(
            { x: plate.x - 8, y: plate.y - 11, w: 16, h: 22 },
            frame,
            covered,
          ),
        ).toBe(true);
    },
  );

  it("follows the play calmly, and in steps with reduced motion", () => {
    for (const reduced of [false, true]) {
      const { stage, props, run, rest, frames } = world({}, reduced);
      run();
      if (!stage) throw new Error("no stage");
      const facing = () => stage.camera.getWorldDirection(new Vector3());
      const start = facing();
      if (reduced) {
        // Under a second of film later the view has not moved.
        stage.update({ ...props, playing: true, now: props.now + 0.5 });
        run(50);
        expect(facing().angleTo(start)).toBeCloseTo(0);
      }
      stage.update({ ...props, playing: true, now: 6 });
      run(100);
      const first = facing().angleTo(start);
      rest();
      const whole = facing().angleTo(start);
      expect(frames.size).toBe(0);
      expect(whole).toBeGreaterThan(0.05);
      // There at once with reduced motion, on the way otherwise.
      if (reduced) expect(first).toBeCloseTo(whole);
      else expect(first).toBeLessThan(whole / 2);
    }
  });

  it("draws open lanes whole and closed ones short of the opponent", () => {
    const far = (open: boolean) => {
      const marks = new Group();
      const width = head.rink.width;
      lanes(
        marks,
        {
          trail: [],
          lanes: [
            {
              to: 2,
              from: [20, width - 40],
              end: [open ? 60 : 38, width - 40],
              open,
            },
          ],
        },
        width,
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
});

describe("3D view's words", () => {
  const words = (over: Partial<SpaceProps>) =>
    renderToStaticMarkup(
      createElement(Words, {
        props: { ...world().props, ...over },
        places: [
          { id: 1, x: 10, y: 20 },
          { id: 2, x: 30, y: 40 },
        ],
        nudge() {},
      }),
    );

  it("offers each player to the keyboard while paused", () => {
    const paused = words({ ours: "a", chosen: 1 });
    expect(paused).toContain('aria-label="1, ours, 7 mph. Move"');
    expect(paused).toContain('aria-label="2, theirs. Move"');
    expect(paused).toContain('aria-pressed="true"');
    expect(words({ playing: true })).not.toContain("<button");
  });

  it("counts the hidden", () => {
    const some: GameRecord = {
      ...record,
      present: (at) => ({ ids: at === 1 ? [1] : [1, 2], seen: 2 }),
    };
    expect(words({ record: some })).toContain("1 hidden");
    expect(words({})).not.toContain("hidden</div>");
  });

  it("says the distances after a move as the view from above does", () => {
    expect(words({ moved: [{ id: 1, at: [150, 40] }] })).toContain(
      "Distance to the net: ",
    );
  });
});

const parts: Loaded = {};
for (const [name, files] of Object.entries(madeUp.files)) {
  if (name === "answers") continue; // The page is never sent them.
  const minutes: Record<number, unknown> = {};
  for (const [n, text] of Object.entries(files))
    minutes[Number(n)] = await unpackPart(
      name as PartName,
      Uint8Array.from(atob(text as string), (c) => c.charCodeAt(0)).buffer,
      sentHead(madeUp.head as unknown as Head),
    );
  parts[name as PartName] = minutes;
}
const made = openRecord(sentHead(madeUp.head as unknown as Head), parts);

describe("3D keeps them in the picture", () => {
  const frames = [
    { w: 390, h: 270 },
    { w: 620, h: 560 },
    { w: 430, h: 330 },
    { w: 1200, h: 500 },
  ];
  const { rink } = head;

  it("has a goalie and whoever a line goes to wholly inside", () => {
    let goalies = 0;
    let lines = 0;
    for (const frame of frames)
      for (const moved of [
        [],
        [{ id: 1, at: [12, 1] as XY }],
        [{ id: 1, at: [190, 80] as XY }],
      ]) {
        const look: SpaceProps["look"] = (id) => ({
          side: id % 2 ? "a" : "b",
          kind: made.present(20).ids.indexOf(id) > 4 ? "goalie" : "skater",
          kindSure: 100,
          color: 1,
          number: id,
          sure: 100,
        });
        const over = { record: made, now: 20, moved, look };
        const { stage, rest, run } = world(over, true, undefined, frame);
        run();
        rest();
        if (!stage) throw new Error("no stage");
        const found = scene({ ...over, head, playing: false, figures: "all" });
        const linked = new Set(found.lanes.map((lane) => lane.to));
        for (const one of found.skaters) {
          const goalie = one.look.kind === "goalie";
          if (!goalie && !linked.has(one.id)) continue;
          const corners = [-2.4, 2.4].flatMap((side) =>
            [0.6, 4.5].map((up) => {
              const at = new Vector3(
                ...ofRink([one.x, rink.width - one.y], rink, up),
              );
              const across = new Vector3().setFromMatrixColumn(
                stage.camera.matrixWorld,
                0,
              );
              return at.addScaledVector(across, side).project(stage.camera);
            }),
          );
          const inside = (n: Vector3) =>
            Math.abs(n.x) <= 1 && Math.abs(n.y) <= 1;
          if (goalie && !corners.some(inside)) continue;
          if (goalie) goalies++;
          else lines++;
          for (const n of corners)
            expect(inside(n), `${frame.w}x${frame.h} ${one.id}`).toBe(true);
        }
      }
    expect(goalies).toBeGreaterThan(0);
    expect(lines).toBeGreaterThan(0);
  });
});

describe("3D on a phone stays inside the boards", () => {
  it("shows no hall beside the play in the lower corners", () => {
    let checked = 0;
    for (const frame of [
      { w: 390, h: 650 },
      { w: 390, h: 430 },
      { w: 390, h: 270 },
    ])
      for (let now = 0; now <= 30; now += 2) {
        if (!made.present(now).ids.length) continue;
        const { stage, rest, run } = world(
          { record: made, now, moved: [] },
          true,
          undefined,
          frame,
        );
        run();
        rest();
        if (!stage) throw new Error("no stage");
        for (const x of [-0.98, 0.98]) {
          const from = stage.camera.position;
          const way = new Vector3(x, -0.98, 0.5)
            .unproject(stage.camera)
            .sub(from);
          expect(
            onSheet([from.x, from.y, from.z], [way.x, way.y, way.z], head.rink),
            `${frame.w}x${frame.h} at ${now}, ${x}`,
          ).toBe(true);
          checked++;
        }
      }
    expect(checked).toBeGreaterThan(0);
  });
});
