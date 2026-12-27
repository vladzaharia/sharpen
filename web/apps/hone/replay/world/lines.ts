import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  type Group,
  Mesh,
  MeshBasicMaterial,
} from "three";
import { ICE } from "../../../../../packages/ui/src/ice";
import type { XY } from "../../../../../src/team/coaching/record/form";
import { TEAL } from "../../../../ice/contact";
import type { Laid, Shape, Shown } from "../trails";
import type { Lane, Scene } from "./seen";

type Lines = Pick<Scene, "lanes" | "trail"> & Partial<Pick<Scene, "skaters">>;
type Trails = { laid: Laid; shown: Shown };
type Snapshot = {
  found: Lines;
  width: number;
  pixel: number;
  at: number;
  laid?: Laid;
  mine: boolean;
  puck: boolean;
  still: boolean;
};
const ink = new Color("#0b1013");
const teal = new Color(TEAL);
const closed = new Color("#333f46");
const red = new Color(ICE.red);
const blue = new Color(ICE.blue);
const paint: Record<Shape["paint"], Color> = {
  me: teal,
  "me-edge": ink,
  puck: ink,
  "puck-edge": new Color("#f3f7f8"),
  guess: ink,
};
const fading = [0.15, 0.35, 0.6, 1] as const;

// Even a full rink of 40 people fits in one indexed draw. Limit the number
// of dashes on a long line when zoomed right in, retaining both endpoints.
const MAX_DASHES = 220;
const MAX_QUADS = 16000;
const buffers = new WeakMap<Group, ReturnType<typeof strips>>();

function storage(capacity: number) {
  const geometry = new BufferGeometry();
  const position = new BufferAttribute(
    new Float32Array(capacity * 12),
    3,
  ).setUsage(DynamicDrawUsage);
  const color = new BufferAttribute(
    new Uint16Array(capacity * 16),
    4,
    true,
  ).setUsage(DynamicDrawUsage);
  const index = new Uint16Array(capacity * 6);
  for (let i = 0; i < capacity; i++) {
    const a = 4 * i;
    index[6 * i] = a;
    index[6 * i + 1] = a + 1;
    index[6 * i + 2] = a + 2;
    index[6 * i + 3] = a;
    index[6 * i + 4] = a + 2;
    index[6 * i + 5] = a + 3;
  }
  geometry.setAttribute("position", position);
  geometry.setAttribute("color", color);
  geometry.setIndex(new BufferAttribute(index, 1));
  return { geometry, position, color };
}

function strips(group: Group) {
  let capacity = 256;
  let data = storage(capacity);
  const material = new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    forceSinglePass: true,
  });
  const mesh = new Mesh(data.geometry, material);
  mesh.name = "line";
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;
  group.add(mesh);
  let count = 0;
  // The lines are transparent and depth-tested against the players. Submit
  // all the bands first, then lane edges and centres in paint order.
  function quad(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    cx: number,
    cy: number,
    dx: number,
    dy: number,
    tone: Color,
    alpha: number,
  ) {
    if (count === capacity) {
      if (capacity === MAX_QUADS) return;
      capacity = Math.min(capacity * 2, MAX_QUADS);
      const next = storage(capacity);
      next.position.array.set(data.position.array);
      next.color.array.set(data.color.array);
      data.geometry.dispose();
      data = next;
      mesh.geometry = data.geometry;
    }
    const i = count * 4;
    data.position.setXYZ(i, ax, 0.03, -ay);
    data.position.setXYZ(i + 1, bx, 0.03, -by);
    data.position.setXYZ(i + 2, cx, 0.03, -cy);
    data.position.setXYZ(i + 3, dx, 0.03, -dy);
    for (let j = i; j < i + 4; j++)
      data.color.setXYZW(j, tone.r, tone.g, tone.b, alpha);
    count++;
  }

  function strip(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    half: number,
    tone: Color,
    alpha: number,
  ) {
    const long = Math.hypot(bx - ax, by - ay);
    if (long < 0.005) return;
    const nx = (-(by - ay) * half) / long,
      ny = ((bx - ax) * half) / long;
    quad(
      ax + nx,
      ay + ny,
      ax - nx,
      ay - ny,
      bx - nx,
      by - ny,
      bx + nx,
      by + ny,
      tone,
      alpha,
    );
  }

  function band({ outline, paint: as, alpha }: Shape) {
    // Each shape is one uninterrupted stretch. The opposite edge is stored
    // backwards, including on a tight turn or a nearly stationary puck.
    for (let i = 1, j = outline.length - 1; i < outline.length / 2; i++, j--) {
      const [ax, ay] = outline[i - 1] as XY;
      const [bx, by] = outline[j] as XY;
      const [cx, cy] = outline[j - 1] as XY;
      const [dx, dy] = outline[i] as XY;
      quad(ax, ay, bx, by, cx, cy, dx, dy, paint[as], alpha);
    }
  }

  function ring([x, y]: XY, radius: number, px: number) {
    for (const [half, color] of [
      [2.2 * px, ink],
      [1.2 * px, teal],
    ] as const) {
      const inside = radius - half,
        outside = radius + half;
      let c = 1,
        s = 0;
      for (let i = 1; i <= 48; i++) {
        const angle = (i * Math.PI) / 24;
        const u = Math.cos(angle),
          v = Math.sin(angle);
        quad(
          x + c * inside,
          y + s * inside,
          x + c * outside,
          y + s * outside,
          x + u * outside,
          y + v * outside,
          x + u * inside,
          y + v * inside,
          color,
          0.95,
        );
        c = u;
        s = v;
      }
    }
  }

  function lane(
    { from, end, open, inspected }: Lane,
    width: number,
    px: number,
    alpha: number,
  ) {
    // Lane endpoints come from the overhead scene, so flip y exactly once.
    const x = from[0],
      y = width - from[1];
    const long = Math.hypot(end[0] - x, from[1] - end[1]);
    if (long < 0.05) return;
    const ux = (end[0] - x) / long,
      uy = (from[1] - end[1]) / long;
    const trim = Math.min(1.6, long * 0.35);
    const start = trim,
      stop = long - trim;
    const segment = (a: number, b: number, half: number, tone: Color) =>
      strip(
        x + ux * a,
        y + uy * a,
        x + ux * b,
        y + uy * b,
        half * px,
        tone,
        alpha,
      );
    if (open) {
      segment(start, stop, inspected ? 5.2 : 4, ink);
      segment(start, stop, inspected ? 3.3 : 2.3, teal);
      return;
    }
    const step = Math.max(13 * px, (stop - start) / MAX_DASHES);
    for (let d = start; d < stop; d += step) {
      const to = Math.min(stop, d + (step * 7) / 13);
      segment(d, to, inspected ? 2.5 : 1.5, inspected ? red : closed);
    }
    const a = x + ux * stop,
      b = y + uy * stop,
      bar = px * (inspected ? 11 : 9);
    strip(
      a - uy * bar,
      b + ux * bar,
      a + uy * bar,
      b - ux * bar,
      px * (inspected ? 2.6 : 1.6),
      inspected ? red : ink,
      alpha,
    );
  }

  return {
    snapshot: undefined as Snapshot | undefined,
    strip,
    band,
    ring,
    lane,
    finish() {
      mesh.visible = count > 0;
      data.geometry.setDrawRange(0, count * 6);
      if (count)
        for (const attribute of [data.position, data.color]) {
          attribute.clearUpdateRanges();
          attribute.addUpdateRange(0, count * 4 * attribute.itemSize);
          attribute.needsUpdate = true;
        }
      count = 0;
    },
    dispose() {
      mesh.removeFromParent();
      data.geometry.dispose();
      material.dispose();
    },
  };
}

/** Lay the requested player and puck trails, then the already judged lanes.
 * px is feet per CSS pixel near the selected player. Motion never rejudges a pass. */
export function lanes(
  into: Group,
  found: Lines,
  width: number,
  px = 0.1,
  trails?: Trails,
  at = 0,
  still = false,
  moved = false,
) {
  const mine = !moved && (trails?.shown.me ?? true);
  const puck = trails?.shown.puck ?? false;
  let draw = buffers.get(into);
  if (
    !found.lanes.length &&
    !(mine && found.trail.length) &&
    !(trails && (mine || puck))
  ) {
    if (draw) {
      draw.snapshot = undefined;
      draw.finish();
    }
    return;
  }
  if (!draw) {
    draw = strips(into);
    buffers.set(into, draw);
  }
  const pixel = Number.isFinite(px) ? Math.min(0.55, Math.max(0.01, px)) : 0.1;
  // A loaded mesh, pose update or pointer highlight may ask for the same
  // paused picture again. The host's judgement and laid trails are immutable.
  const saved = draw.snapshot;
  if (
    saved &&
    saved.found === found &&
    saved.width === width &&
    saved.pixel === pixel &&
    saved.at === at &&
    saved.laid === trails?.laid &&
    saved.mine === mine &&
    saved.puck === puck &&
    saved.still === still
  )
    return;
  draw.snapshot = {
    found,
    width,
    pixel,
    at,
    laid: trails?.laid,
    mine,
    puck,
    still,
  };
  const me = mine ? trails?.laid.me(at, true) : undefined;
  const same =
    me &&
    found.skaters?.some(
      (one) =>
        one.chosen && Math.hypot(one.x - me[0], one.y - width + me[1]) < 2,
    );
  if (trails && (mine || puck)) {
    const radius = Math.max(2.1, pixel * 7);
    const shapes = trails.laid.lay({
      at,
      shown: { me: mine, puck },
      fine: () => pixel,
      still,
      above: radius,
    });
    for (const shape of shapes) draw.band(shape);
    if (me && !same) draw.ring(me, radius, pixel);
  }
  if (mine && !same) {
    for (const piece of found.trail) {
      const alpha = still ? 0.85 : (fading[piece.age - 1] ?? 1);
      for (let i = 1; i < piece.points.length; i++) {
        const [ax, ay] = piece.points[i - 1] as XY;
        const [bx, by] = piece.points[i] as XY;
        draw.strip(ax, width - ay, bx, width - by, pixel * 1.2, blue, alpha);
      }
    }
  }
  const focused = found.lanes.find((one) => one.inspected);
  for (const lane of found.lanes)
    if (lane !== focused) draw.lane(lane, width, pixel, focused ? 0.45 : 1);
  if (focused) draw.lane(focused, width, pixel, 1);
  draw.finish();
}

/** Release only this view's geometry and material on teardown. */
export function clearLines(into: Group) {
  buffers.get(into)?.dispose();
  buffers.delete(into);
}
