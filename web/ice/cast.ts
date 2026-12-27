import {
  Box3,
  BufferAttribute,
  Color,
  CylinderGeometry,
  DataTexture,
  DynamicDrawUsage,
  FloatType,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicMaterial,
  type PerspectiveCamera,
  Quaternion,
  RGBAFormat,
  type ShaderMaterial,
  Vector3,
} from "three";
import { type SweaterColors, sweaterKit } from "../../packages/ui/src/ice";
import {
  type Appearance,
  JOINTS,
  loadAssets,
  type MeshPack,
  type PackedMesh,
  type Role,
} from "./assets";
import { contacts, type Point } from "./contact";
import { createMotion, createPlayback } from "./motion";
import { FOOT, type RawTrack, type Stance } from "./motion/stance";
import { COLUMNS, sweater } from "./shirt";
import { numerals, panel } from "./thread";

type Models = Record<Role, MeshPack>;
export type MotionRows = { id: number; goalie: boolean; track: RawTrack }[];
export type Actor = {
  role: Role;
  xy: Point;
  kit: SweaterColors;
  label: string;
  heading?: number;
  pose?: Stance;
  chosen?: boolean;
  moved?: boolean;
  blocked?: boolean;
  hollow?: boolean;
  worked?: boolean;
  faint?: boolean;
  official?: boolean;
  noStick?: boolean;
  // Only a replay actor can ask for a measured body. A moved actor keeps
  // its original pose relative to the original, unedited anchor.
  path?: { id: number; at: Point };
};
type Frame = {
  actors: readonly Actor[];
  ghosts?: readonly Point[];
  puck?: Point;
  time?: number;
  tracks?: MotionRows;
};
// A checked minute holds at most 40 people at once. Ghosts are decals.
const CAPACITY = 40;

function batch(
  mesh: PackedMesh,
  cloth: ShaderMaterial,
  pen?: ShaderMaterial,
  visor?: ShaderMaterial,
) {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(new BufferAttribute(mesh.index, 1));
  geometry.setAttribute("position", new BufferAttribute(mesh.position, 3));
  geometry.setAttribute("normal", new BufferAttribute(mesh.normal, 3, true));
  geometry.setAttribute("ink", new BufferAttribute(mesh.outline, 3, true));
  geometry.setAttribute("thread", new BufferAttribute(mesh.color, 3, true));
  geometry.setAttribute("uv", new BufferAttribute(mesh.uv, 2, true));
  geometry.setAttribute("zone", new BufferAttribute(mesh.zone, 1));
  geometry.setAttribute("joints", new BufferAttribute(mesh.joints, 4));
  geometry.setAttribute("weights", new BufferAttribute(mesh.weights, 4, true));
  const slots = new InstancedBufferAttribute(
    new Float32Array(CAPACITY),
    1,
  ).setUsage(DynamicDrawUsage);
  geometry.setAttribute("actor", slots);
  const group = new Group();
  // The exporter keeps the clear face shield in one contiguous group.
  // Draw it after the opaque kit, using the same vertices and skin rows.
  const first = visor ? mesh.index.findIndex((i) => mesh.zone[i] === 6) : -1;
  if (visor && first >= 0) {
    const last = mesh.index.findLastIndex((i) => mesh.zone[i] === 6) + 1;
    if (first) geometry.addGroup(0, first, 0);
    geometry.addGroup(first, last - first, 1);
    if (last < mesh.index.length)
      geometry.addGroup(last, mesh.index.length - last, 0);
  }
  for (const material of pen ? [cloth, pen] : [cloth]) {
    const draw = new Mesh(
      geometry,
      visor && first >= 0 ? [material, visor] : material,
    );
    draw.frustumCulled = false;
    draw.renderOrder = material === pen ? 1 : 0;
    group.add(draw);
  }
  let active = 0;
  return {
    group,
    triangles: (mesh.index.length / 3) * (pen ? 2 : 1),
    add(slot: number) {
      slots.setX(active++, slot);
    },
    finish() {
      group.visible = active !== 0;
      geometry.instanceCount = active;
      slots.needsUpdate = active !== 0;
      active = 0;
    },
    dispose() {
      geometry.dispose();
    },
  };
}

// Use the same bone and deformed helmet as the shader, including when
// someone is crouching or the goalie drops to the ice. This point is in
// model space until we apply the current head row of the skin palette.
const head = JOINTS.indexOf("head");
function crown(model: MeshPack) {
  const mesh = model.levels[0] as PackedMesh;
  const box = new Box3();
  const vertex = new Vector3();
  for (let i = 0; i < mesh.zone.length; i++)
    if (mesh.joints[i * 4] === head)
      box.expandByPoint(vertex.fromArray(mesh.position, i * 3));
  const point = box.getCenter(vertex);
  point.y = box.max.y;
  return point;
}

function colors(kit: SweaterColors) {
  const parts = sweaterKit(kit);
  return {
    body: new Color(parts.body),
    trim: new Color(parts.stripe),
    number: new Color(parts.number),
    light: parts.rim === "#ffffff" ? 1 : 0,
  };
}

export function cast(look: Appearance, models: Models, invalidate: () => void) {
  const book = look === "playbook";
  const group = new Group();
  const shadows = contacts(CAPACITY * 2);
  const rubber = new CylinderGeometry(0.125, 0.125, 1 / 12, 28);
  rubber.deleteAttribute("uv");
  rubber.deleteAttribute("normal");
  const ink = new Color("#131822");
  const count = rubber.attributes.position?.count ?? 0;
  const surface = new Float32Array(count * 3);
  for (let j = 0; j < count; j++) ink.toArray(surface, 3 * j);
  rubber.setAttribute("color", new BufferAttribute(surface, 3));
  const puck = new Mesh(rubber, new MeshBasicMaterial({ vertexColors: true }));
  group.add(shadows.mesh, puck);
  const buffer = new Float32Array(CAPACITY * COLUMNS * 4);
  const palette = new DataTexture(
    buffer,
    COLUMNS,
    CAPACITY,
    RGBAFormat,
    FloatType,
  );
  const panels = panel(book),
    digits = numerals();
  const cloth = sweater(book, false, palette, panels, digits);
  const pen = book ? sweater(book, true, palette, panels, digits) : undefined;
  const glass = book
    ? undefined
    : sweater(false, false, palette, panels, digits);
  if (glass) {
    glass.transparent = true;
    glass.depthWrite = false;
    glass.forceSinglePass = true;
  }
  const kits = new Map<string, ReturnType<typeof colors>>();
  type Batch = ReturnType<typeof batch>;
  const levels: Record<Role, Batch[]> = { skater: [], goalie: [] };
  function include(set: Models) {
    for (const role of ["skater", "goalie"] as const) {
      for (const mesh of set[role].levels) {
        const item = batch(mesh, cloth, pen, glass);
        levels[role].push(item);
        group.add(item.group);
      }
    }
  }
  include(models);
  const binds = {
    skater: models.skater.inverse,
    goalie: models.goalie.inverse,
  };
  const motion = {
    skater: createMotion(binds.skater, false),
    goalie: createMotion(binds.goalie, true),
  };
  let playback: ReturnType<typeof createPlayback> | undefined;
  let previous: MotionRows | undefined;
  const controller = new AbortController();
  let requested = false;
  function detail() {
    if (requested) return;
    requested = true;
    const { signal } = controller;
    loadAssets(look, "near", signal).then(
      (data) => {
        if (signal.aborted) return;
        include(data);
        invalidate();
      },
      () => {},
    ); // The complete medium model stays usable offline.
  }
  const rest = { skater: crown(models.skater), goalie: crown(models.goalie) };
  const helmets = new Map<number, Vector3>();
  const turn = new Quaternion();
  const translation = new Vector3();
  const eye = new Vector3();
  const rows = new Map<number, number>();
  const next = new Map<number, number>();
  function draw(frame: Frame, camera: PerspectiveCamera, height: number) {
    const { actors, ghosts, tracks, time = 0 } = frame;
    if (previous !== tracks) {
      previous = tracks;
      if (tracks?.length) {
        playback ??= createPlayback(binds, invalidate);
        playback.set(tracks, time, actors.find((a) => a.chosen)?.path?.id);
      } else {
        playback?.close();
        playback = undefined;
      }
    }
    const origin = group.parent?.position ?? group.position;
    const zoom = (height * 0.5) / Math.tan((camera.fov * Math.PI) / 360);
    let budget = actors.length > 17 ? 280000 : 185000;
    let slot = 0;
    next.clear();
    for (const actor of actors) {
      if (slot === CAPACITY) break;
      const { role, xy, pose, path, kit, label } = actor;
      const [x, y] = xy;
      // Do not fit or submit someone entirely outside the frustum. Leave
      // room for an extended stick at either edge.
      eye
        .set(x + origin.x, 2.6, -y + origin.z)
        .applyMatrix4(camera.matrixWorldInverse);
      const depth = -eye.z;
      if (depth < -9) continue;
      const half = (depth * height) / (2 * zoom);
      if (
        Math.abs(eye.x) > half * camera.aspect + 10 ||
        Math.abs(eye.y) > half + 10
      )
        continue;
      const px = zoom / Math.max(1, depth),
        tall = px * 5.4;
      const options = levels[role];
      const last = path && rows.get(path.id);
      let level =
        tall > (last === 2 ? 150 : 185)
          ? 2
          : tall > (last === 1 ? 37 : 48)
            ? 1
            : 0;
      if (level === 2) detail();
      level = Math.min(level, options.length - 1);
      const reserve = (actors.length - slot - 1) * (options[0]?.triangles ?? 0);
      while (level > 0 && (options[level]?.triangles ?? 0) > budget - reserve)
        level--;
      const lane = options[level] as Batch;
      lane.add(slot);
      budget -= lane.triangles;
      if (path) next.set(path.id, level);
      const offset = slot * COLUMNS * 4;
      const recorded =
        path &&
        playback?.write(
          buffer,
          offset,
          path.id,
          time,
          path.at[0],
          path.at[1],
          role === "goalie",
        );
      if (!recorded)
        motion[role].write(buffer, offset, pose ?? null, actor.heading);
      if (path) {
        const row = offset + head * 8;
        const helmet = helmets.get(path.id) ?? new Vector3();
        helmet
          .copy(rest[role])
          .applyQuaternion(turn.fromArray(buffer, row))
          .add(translation.fromArray(buffer, row + 4))
          .divideScalar(FOOT);
        helmet.x += x;
        helmet.z -= y;
        helmets.set(path.id, helmet);
      }
      const stick =
        !actor.noStick && (recorded?.stick ?? (pose ? !!pose.stick : true));
      const key = kit.primary + kit.secondary;
      let team = kits.get(key);
      if (!team) {
        if (kits.size >= 64) kits.clear();
        team = colors(kit);
        kits.set(key, team);
      }
      const meta = offset + 84 * 4;
      buffer[meta] = x;
      buffer[meta + 1] = y;
      buffer[meta + 2] = actor.hollow
        ? 1
        : !recorded && !pose
          ? 0.84
          : actor.worked
            ? 0.25
            : 0;
      buffer[meta + 3] = Math.min(0.049, 1.16 / px);
      const numbered = /^\d{1,3}$/.test(label);
      team.body.toArray(buffer, meta + 4);
      buffer[meta + 7] = numbered ? Number(label) : 0;
      team.trim.toArray(buffer, meta + 8);
      buffer[meta + 11] = team.light;
      team.number.toArray(buffer, meta + 12);
      buffer[meta + 15] = numbered ? label.length : 0;
      buffer[meta + 16] = stick ? 1 : 0;
      buffer[meta + 17] = actor.official ? 1 : 0;
      buffer[meta + 18] = actor.faint ? 1 : 0;
      buffer[meta + 19] = actor.hollow ? 1 : 0;
      shadows.add(
        xy,
        (actor.chosen ? 1 : 0) |
          (actor.hollow ? 2 : 0) |
          (actor.moved ? 8 : 0) |
          (actor.blocked ? 16 : 0),
        Math.max(2.55, Math.min(4.4, 13 / px)),
      );
      slot++;
    }
    for (const id of rows.keys()) if (!next.has(id)) helmets.delete(id);
    rows.clear();
    for (const [id, level] of next) rows.set(id, level);
    if (ghosts) for (const at of ghosts) shadows.add(at, 4, 2.55);
    shadows.finish();
    puck.visible = !!frame.puck;
    if (frame.puck) puck.position.set(frame.puck[0], 0.046, -frame.puck[1]);
    for (const role of [levels.skater, levels.goalie])
      for (const item of role) item.finish();
    if (slot) palette.needsUpdate = true;
    return rows;
  }
  function dispose() {
    controller.abort();
    playback?.close();
    previous = undefined;
    for (const item of [...levels.skater, ...levels.goalie]) item.dispose();
    for (const owned of [
      shadows,
      puck.geometry,
      puck.material,
      cloth,
      pen,
      glass,
      palette,
      panels,
      digits,
    ])
      owned?.dispose();
    buffer.fill(0);
    group.removeFromParent();
    group.clear();
  }
  return { group, draw, dispose, helmets };
}
