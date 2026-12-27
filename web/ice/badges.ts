import {
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NoColorSpace,
  OrthographicCamera,
  type PerspectiveCamera,
  Scene,
  Vector2,
  Vector4,
  type WebGLRenderer,
} from "three";
import { ICE, sweaterKit } from "../../packages/ui/src/ice";
import { cuts } from "../../packages/ui/src/numerals";
import { contrastingInk, isColor } from "../../packages/ui/src/palette";
import type { Rink } from "../apps/hone/rig/rink";
import { paint } from "../apps/hone/rig/rink-paint";
import type { Magnet } from "./magnets";
import type { Body, Disc } from "./world";

const paper = new Color(0xffffff);
const ink = new Color(0x071827);
const black = new Color(0x000000);
const highlight = new Color(ICE.open);
const selected = new Color(0x00bdaa);
const round = 10,
  pill = 11,
  solid = 12;

// A single alpha atlas holds the jersey's actual ten digit cuts plus three
// shapes. No player's number, team or position is cached in a texture.
function masks() {
  const atlas = paint("Playbook numerals", 512, 512, (ctx) => {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = "#fff";
    for (let i = 0; i <= solid; i++) {
      ctx.save();
      ctx.translate((i % 4) * 128 + 64, Math.floor(i / 4) * 128 + 64);
      if (i < 10) {
        ctx.scale(0.69, 0.69);
        ctx.translate(i === 1 ? -40 : -45, -73);
        ctx.fill(new Path2D(cuts[i]), "evenodd");
      } else {
        ctx.beginPath();
        if (i === solid) ctx.rect(-64, -64, 128, 128);
        else {
          const h = i === pill ? 42 : 58;
          ctx.roundRect(-58, -h, 116, h * 2, h);
        }
        ctx.fill();
      }
      ctx.restore();
    }
  });
  atlas.colorSpace = NoColorSpace;
  return atlas;
}

type Point = { x: number; y: number };
type Circle = Point & { r: number };
type Actor = Circle & {
  id: string;
  number: string;
  fill: Color;
  light: boolean;
  official: boolean;
  selected: boolean;
  alpha: number;
};
type Label = Circle & { actor: Actor; angle: number; radius: number };
type Anchor = Circle & { alpha: number };

const directions = [0, -2, 2, -1, 1, -3, 3, -4, 4, -6, 6, -5, 5, -7, 7, 8].map(
  (i) => ({
    x: Math.sin((i * Math.PI) / 8),
    y: -Math.cos((i * Math.PI) / 8),
  }),
);

const side = (a: Point, b: Point, p: Point) =>
  (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y);
function crosses(a: Point, b: Point, c: Point, d: Point) {
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

// Avoid running a leader through a different player, badge or the puck.
function distanceToLine(a: Point, b: Point, p: Point) {
  const x = b.x - a.x,
    y = b.y - a.y;
  const f = MathUtils.clamp(
    ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y),
    0,
    1,
  );
  return (a.x + x * f - p.x) ** 2 + (a.y + y * f - p.y) ** 2;
}

function layout(
  actors: Actor[],
  puck: Anchor | null,
  size: Vector2,
  previous: Map<string, number>,
) {
  const base = MathUtils.clamp(8.5 + size.x * 0.0045, 10, 13);
  const labels: Label[] = [];
  const occupied: Circle[] = [...actors];
  if (puck) occupied.push(puck);
  // Selected and known skaters get first choice. The id only orders ties.
  actors.sort(
    (a, b) =>
      Number(b.selected) - Number(a.selected) ||
      Number(!!b.number) - Number(!!a.number) ||
      a.id.localeCompare(b.id),
  );
  for (const actor of actors) {
    if (!actor.alpha) continue;
    const radius = actor.number ? base : actor.official ? 5.5 : 4.5;
    const r =
      radius * (actor.number.length === 3 ? 58 / 42 : 1) +
      (actor.selected ? 3 : 1.5);
    const prior = previous.get(actor.id);
    let best: Label | undefined;
    let cost = Infinity;
    for (let ring = 0; ring < 5; ring++) {
      const distance =
        actor.r + r + (actor.number ? 4 : 2) + ring * (1.15 * base + 3);
      for (const [angle, dir] of directions.entries()) {
        let score = ring * 10 + angle * 0.4 + (angle === prior ? -3 : 0);
        if (score >= cost) continue;
        const x = actor.x + distance * dir.x,
          y = actor.y + distance * dir.y;
        if (x - r < 1 || x + r > size.x - 1 || y - r < 1 || y + r > size.y - 1)
          continue;
        const spot = { x, y, r };
        for (const obstacle of occupied) {
          if (obstacle === actor) continue;
          if (
            (obstacle.x - x) ** 2 + (obstacle.y - y) ** 2 <
            (obstacle.r + r + 1.5) ** 2
          ) {
            score = Infinity;
            break;
          }
          if (distanceToLine(actor, spot, obstacle) < (obstacle.r + 1) ** 2)
            // A leader across another label makes identification ambiguous.
            score += obstacle === puck || "actor" in obstacle ? 100 : 10;
        }
        if (score >= cost) continue;
        for (const other of labels) {
          if (crosses(actor, spot, other.actor, other)) score += 24;
          if (distanceToLine(other.actor, other, spot) < (r + 1) ** 2)
            score += 100;
        }
        if (score < cost) {
          cost = score;
          best = { ...spot, actor, angle, radius };
        }
      }
      if (cost < ring * 10 + 7) break;
    }
    if (best) {
      labels.push(best);
      occupied.push(best);
    }
  }
  previous.clear();
  for (const label of labels) previous.set(label.actor.id, label.angle);
  return labels;
}

const stride = 9;
function quads(count: number) {
  const geometry = new BufferGeometry();
  const data = new InterleavedBuffer(
    new Float32Array(count * 4 * stride),
    stride,
  );
  data.setUsage(DynamicDrawUsage);
  geometry.setAttribute("position", new InterleavedBufferAttribute(data, 3, 0));
  geometry.setAttribute("uv", new InterleavedBufferAttribute(data, 2, 3));
  geometry.setAttribute("color", new InterleavedBufferAttribute(data, 4, 5));
  const indices: number[] = [];
  for (let i = 0; i < count * 4; i += 4)
    indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
  geometry.setIndex(indices);
  return { geometry, data };
}

function overlay(size: Vector2) {
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 2);
  camera.position.z = 1;
  const atlas = masks();
  const material = new MeshBasicMaterial({
    alphaMap: atlas,
    vertexColors: true,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  let batch = quads(128);
  const mesh = new Mesh(batch.geometry, material);
  mesh.name = "Skater numbers";
  mesh.frustumCulled = false;
  scene.add(mesh);

  let index = 0;
  function stamp(
    tile: number,
    x: number,
    y: number,
    rx: number,
    ry: number,
    c: Color,
    alpha: number,
    cos = 1,
    sin = 0,
  ) {
    const data = batch.data.array;
    const originX = ((tile % 4) + 0.5) / 4,
      originY = 1 - (Math.floor(tile / 4) + 0.5) / 4;
    const range = tile === solid ? 0 : 0.125;
    for (let i = 0; i < 4; i++) {
      const u = (i & 1) * 2 - 1,
        v = (i & 2) - 1;
      data[index++] = ((x + rx * cos * u - ry * sin * v) * 2) / size.x - 1;
      data[index++] = 1 - ((y + rx * sin * u + ry * cos * v) * 2) / size.y;
      data[index++] = 0;
      data[index++] = originX + u * range;
      data[index++] = originY - v * range;
      data[index++] = c.r;
      data[index++] = c.g;
      data[index++] = c.b;
      data[index++] = alpha;
    }
  }

  function leader({ x, y, radius, actor }: Label) {
    const dx = x - actor.x,
      dy = y - actor.y;
    const dist = Math.hypot(dx, dy);
    const cos = dx / dist,
      sin = dy / dist;
    // End the line at the rim so it never shows through fading numerals.
    const trim =
      radius * (1 + (actor.number.length === 3 ? 0.38 * Math.abs(cos) : 0));
    const length = dist - actor.r * 0.8 - trim;
    const cx = x - cos * (length / 2 + trim),
      cy = y - sin * (length / 2 + trim);
    stamp(solid, cx, cy, length / 2, 1.43, paper, actor.alpha, cos, sin);
    stamp(solid, cx, cy, length / 2, 0.62, ink, actor.alpha, cos, sin);
  }
  function medal({ x, y, radius: r, actor }: Label) {
    const { number, fill, alpha } = actor;
    const tile = number.length === 3 ? pill : round;
    const scale = tile === pill ? 64 / 42 : 64 / 58;
    const back = (radius: number, color: Color) =>
      stamp(tile, x, y, radius * scale, radius * scale, color, alpha);
    back(r + (actor.selected ? 3 : 1.4), paper);
    if (actor.selected) back(r + 1.7, selected);
    // Grow the dark rim outward to leave space for the corners of an 8.
    back(r + (actor.light && number ? 0.48 : 0), ink);
    back(r - (actor.light ? Math.min(r * 0.28, 1.4) : 1.1), fill);
    if (actor.official && !number) {
      for (const offset of [-2.65, 0, 2.65])
        stamp(solid, x + offset, y, 0.64, offset ? 2.65 : 3.65, paper, alpha);
    }
    const step = r * (actor.light ? 0.746 : 0.772);
    const width = r * (actor.light ? 0.64 : 0.665);
    for (let j = 0; j < number.length; j++) {
      const px = x + (j - (number.length - 1) / 2) * step;
      stamp(
        Number(number[j]),
        px,
        y,
        width,
        width,
        actor.light ? black : paper,
        alpha,
      );
    }
  }

  return {
    draw(renderer: WebGLRenderer, labels: Label[], puck: Anchor | null) {
      index = 0;
      const needed = labels.length * 9 + 4;
      if (needed > batch.data.count / 4) {
        batch.geometry.dispose();
        batch = quads(needed * 2);
        mesh.geometry = batch.geometry;
      }
      for (const label of labels) leader(label);
      for (const label of labels) medal(label);
      if (puck) {
        const { x, y, r, alpha } = puck;
        const disc = (radius: number, c: Color) =>
          stamp(round, x, y, radius, radius, c, alpha);
        disc(r + 1.6, paper);
        disc(r + 0.45, ink);
        disc(r - 0.65, highlight);
        disc(r - 2.35, ink);
      }
      batch.data.clearUpdateRanges();
      batch.data.addUpdateRange(0, index);
      batch.data.needsUpdate = true;
      batch.geometry.setDrawRange(0, (index / (stride * 4)) * 6);
      const clear = renderer.autoClear;
      try {
        renderer.autoClear = false;
        renderer.render(scene, camera);
      } finally {
        renderer.autoClear = clear;
      }
    },
    dispose() {
      mesh.removeFromParent();
      batch.geometry.dispose();
      atlas.dispose();
      material.dispose();
    },
  };
}

/** After the world pass, in CSS pixels. Skip the film lens and close views. */
export function badges() {
  const size = new Vector2(),
    matrix = new Matrix4(),
    clip = new Vector4();
  const previous = new Map<string, number>();
  let layer: ReturnType<typeof overlay> | undefined;

  return {
    draw(
      renderer: WebGLRenderer,
      camera: PerspectiveCamera,
      rink: Rink,
      people: Body[],
      dot?: Disc | null,
      spots?: Magnet[],
    ) {
      renderer.getSize(size);
      if (size.x <= 0 || size.y <= 0) return;
      matrix.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      );
      const scale = size.y * camera.projectionMatrix.elements[5] * 0.5;
      const zoom = MathUtils.clamp(size.x / 760, 0.75, 1);
      function project(x: number, y: number, h: number) {
        clip
          .set(x - rink.length / 2, h, rink.width / 2 - y, 1)
          .applyMatrix4(matrix);
        if (
          !(
            clip.w > 0 &&
            Math.abs(clip.z) <= clip.w &&
            Math.abs(clip.x) <= clip.w &&
            Math.abs(clip.y) <= clip.w
          )
        )
          return;
        const pixels = scale / clip.w;
        return {
          x: size.x * 0.5 * (1 + clip.x / clip.w),
          y: size.y * 0.5 * (1 - clip.y / clip.w),
          r: pixels,
          alpha: 1 - MathUtils.smoothstep(pixels, 14 * zoom, 20 * zoom),
        };
      }
      let puck: Anchor | null = null;
      if (dot) {
        const p = project(dot.x, dot.y, (dot.z ?? 0) + 1 / 24);
        const alpha = MathUtils.clamp(dot.alpha ?? 1, 0, 1);
        if (p && p.alpha * alpha > 0)
          puck = { ...p, r: 5.7, alpha: p.alpha * alpha };
      }
      const actors: Actor[] = [];
      function add(
        id: string,
        who: Pick<Body, "kit" | "selected">,
        anchor: Anchor,
      ) {
        const { number, official, primary } = who.kit;
        const fill = official
          ? "#151c26"
          : isColor(primary)
            ? primary
            : sweaterKit(who.kit).body;
        actors.push({
          ...anchor,
          id,
          fill: new Color(fill),
          light: contrastingInk(fill) === "#000",
          official: !!official,
          selected: !!who.selected,
          number: number && /^\d{1,3}$/.test(number) ? number : "",
        });
      }
      const seen = new Set<string>();
      for (const body of people) {
        if (body.coach || seen.has(body.id)) continue;
        const { points, as } = body.stance;
        if (as[2] === 3 || as[3] === 3) continue;
        const axis = (i: number) =>
          ((points[6 + i] as number) + (points[9 + i] as number)) * 0.5;
        const hip = project(axis(0), axis(1), axis(2));
        if (!hip) continue;
        seen.add(body.id);
        const neck =
          as[6] === 3
            ? undefined
            : project(
                points[18] as number,
                points[19] as number,
                points[20] as number,
              );
        const x = (hip.x + (neck?.x ?? hip.x)) / 2,
          y = (hip.y + (neck?.y ?? hip.y)) / 2;
        add(`skater:${body.id}`, body, {
          x,
          y,
          alpha: hip.alpha,
          r: Math.max(3, hip.r * (body.goalie ? 2.5 : 2.12)),
        });
      }
      for (const [i, spot] of (spots ?? []).entries()) {
        if (spot.coach) continue;
        const p = project(spot.x, spot.y, 0.5);
        if (p) add(`magnet:${i}`, spot, { ...p, r: Math.max(3, p.r * 1.27) });
      }
      const labels = layout(actors, puck, size, previous);
      if (!labels.length && !puck) return;
      layer ??= overlay(size);
      layer.draw(renderer, labels, puck);
      // Same CSS-pixel space as canvas-relative pointer events. Never leave
      // a hit area for an off-screen or omitted skater.
      return labels.map(({ x, y, r, actor }) => ({ x, y, r, id: actor.id }));
    },
    dispose() {
      previous.clear();
      layer?.dispose();
      layer = undefined;
    },
  };
}
