import {
  Frustum,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  PerspectiveCamera,
  RingGeometry,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
} from "three";
import { arena } from "../apps/hone/rig/demo/arena";
import { type BoardMarks, board } from "../apps/hone/rig/demo/board";
import { lighting } from "../apps/hone/rig/demo/lighting";
import type { Finish } from "../apps/hone/rig/looks";
import type { Player } from "../apps/hone/rig/player";
import type { Stance } from "../apps/hone/rig/pose";
import { makePuck } from "../apps/hone/rig/puck";
import { makeRink, type Rink } from "../apps/hone/rig/rink";
import type { Uniform } from "../apps/hone/rig/uniform";
import { badges } from "./badges";
import { type Crop, filmCamera, type Lens } from "./lens";
import { Library } from "./library";
import { type Magnet, magnets } from "./magnets";
import { playbook } from "./outline";
import { reflectedIce } from "./reflection";
import { shadows } from "./shadow";

export type Body = {
  id: string;
  kit: Uniform;
  stance: Stance;
  goalie?: boolean;
  selected?: boolean;
  coach?: boolean;
};
export type Disc = { x: number; y: number; z?: number; alpha?: number };
export type Picture = {
  people: Body[];
  puck?: Disc | null;
  carry?: string;
  stickOnly?: boolean;
  marks?: BoardMarks;
  places?: Magnet[];
};
type Template = Awaited<ReturnType<Library["get"]>>;
type Slot = {
  actor: Player;
  owner: string;
  jersey: string;
  template: Template;
  coach: boolean;
  used: boolean;
  last: number;
};
type Options = { skater?: boolean; goalie?: boolean; team?: boolean };

const fields = (u: Uniform) =>
  [
    u.primary,
    u.secondary,
    u.number,
    u.official,
    u.rehearsal ? JSON.stringify(u.rehearsal) : "",
  ].join("/");
const centre = new Vector3(),
  mark = new Sphere(new Vector3(), 7.8);

export function overview(
  camera: PerspectiveCamera,
  length: number,
  width: number,
  yaw: number,
  elevation: number,
) {
  const axis = new Vector3().setFromSphericalCoords(
    1,
    Math.PI / 2 - elevation,
    yaw,
  );
  const right = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const up = new Vector3().crossVectors(axis, right);
  const tan = Math.tan((camera.fov * Math.PI) / 360) * 0.94;
  let distance = 0;
  for (const x of [-length / 2, length / 2])
    for (const z of [-width / 2, width / 2])
      for (const y of [0, 12]) {
        const v = new Vector3(x, y, z);
        distance = Math.max(
          distance,
          v.dot(axis) +
            Math.max(
              Math.abs(v.dot(right)) / camera.aspect,
              Math.abs(v.dot(up)),
            ) /
              tan,
        );
      }
  return distance;
}

export function makeWorld(
  canvas: HTMLCanvasElement,
  rink: Rink,
  lens?: Lens | null,
) {
  const library = new Library();
  const scene = new Scene();
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(MathUtils.clamp(window.devicePixelRatio, 1.3, 2));
  const camera = new PerspectiveCamera(32, 1, 0.07, 1600);
  const light = lighting(scene, renderer);
  const ice = makeRink(rink);
  const reflection = reflectedIce(ice.group.getObjectByName("Sheet") as Mesh);
  const ink = playbook(ice.group.getObjectByName("Sheet") as Mesh);
  let coaching = false;
  const hall = arena(rink.length, rink.width);
  const puck = makePuck();
  const rubber = puck.group.getObjectByName("Rubber disc") as Mesh;
  const disc = rubber.material as MeshStandardMaterial;
  const shadow = puck.group.getObjectByName("Puck contact");
  const contact = shadows(scene);
  const numbers = badges();
  const pins = magnets(scene, rink);
  const tactics = board(scene, rink.length, rink.width);
  const ring = new Mesh(
    new RingGeometry(1.54, 1.68, 60),
    new MeshBasicMaterial({ color: 0x00b59d, depthWrite: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  scene.add(hall, ice.group, puck.group, ring);
  const frame = new Frustum(),
    transform = new Matrix4();
  const shot = lens ? filmCamera(lens, rink.length, rink.width) : null;
  const slots: Slot[] = [];
  let actors = new Map<string, Template>(),
    sequence = 0,
    draws = 0,
    closed = false;
  const kind = (goalie: boolean, far: boolean) =>
    `${Number(goalie)}/${Number(far)}`;
  const release = () => {
    for (const slot of slots) slot.actor.dispose();
    slots.length = 0;
  };

  async function select(
    style: Finish,
    { skater = true, goalie = false, team = false }: Options = {},
  ) {
    const serial = ++sequence;
    const next = new Map<string, Template>();
    const jobs: Promise<void>[] = [];
    for (const keeper of [false, true]) {
      if (keeper ? !goalie : !skater) continue;
      for (const far of team ? [false, true] : [false]) {
        jobs.push(
          library.get(style, keeper, far).then((template) => {
            next.set(kind(keeper, far), template);
          }),
        );
      }
    }
    await Promise.all(jobs);
    if (serial !== sequence || closed) return false;
    release();
    actors = next;
    coaching = style === "playbook";
    ink.set(coaching, scene);
    return true;
  }
  function place(slot: Slot, body: Body, resolution: number) {
    const { actor } = slot;
    const key = fields(body.kit) + resolution;
    if (slot.jersey !== key && !body.coach) {
      actor.wear(body.kit, resolution);
      slot.jersey = key;
    }
    slot.owner = body.id;
    slot.used = true;
    slot.last = draws;
    actor.show(body.stance);
    return actor;
  }
  function figure(body: Body, distant: boolean) {
    const goalie = !!body.goalie;
    const template =
      actors.get(kind(goalie, distant)) ?? actors.get(kind(goalie, false));
    if (!template) return null;
    const coach = !!body.coach;
    let slot = slots.find(
      (s) =>
        s.template === template &&
        s.coach === coach &&
        !s.used &&
        s.owner === body.id,
    );
    if (!slot)
      slot = slots.find(
        (s) =>
          s.template === template &&
          s.coach === coach &&
          !s.used &&
          s.last < draws - 1,
      );
    if (!slot) {
      const actor = template.create(coach).onIce(rink.length, rink.width);
      scene.add(actor.group);
      slot = {
        actor,
        template,
        owner: body.id,
        jersey: "",
        coach,
        used: false,
        last: draws,
      };
      slots.push(slot);
    }
    return place(slot, body, distant ? 384 : body.selected ? 2048 : 1024);
  }
  function draw(picture: Picture, at: Vector3, crop?: Crop) {
    if (closed) return;
    draws++;
    const wide = !!crop || camera.position.distanceTo(at) > 38;
    const inside =
      Math.abs(camera.position.z) < rink.width * 0.5 + 9 &&
      Math.abs(camera.position.x) < rink.length * 0.5 + 8;
    hall.visible = !coaching && inside && camera.position.y < 28;
    if (crop) shot?.aim(camera, crop);
    camera.updateMatrixWorld();
    frame.setFromProjectionMatrix(
      transform.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      ),
    );
    light.center(at, wide || coaching);
    pins.draw(camera, picture.places);
    tactics.draw(picture.marks);
    contact.start();
    ring.visible = false;
    for (const s of slots) {
      s.used = false;
      s.actor.group.visible = false;
    }
    let dot = picture.puck;
    for (const body of picture.people) {
      const p = body.stance.points;
      mark.center.set(
        ((p[6] as number) + (p[9] as number) - rink.length) / 2,
        2.65,
        (rink.width - (p[7] as number) - (p[10] as number)) / 2,
      );
      if (!frame.intersectsSphere(mark)) continue;
      const far =
        camera.position.distanceTo(mark.center) > 42 && !body.selected;
      const actor = figure(body, far);
      if (!actor) continue;
      for (const mesh of actor.group.children)
        if (mesh instanceof Mesh && mesh !== actor.stick)
          mesh.visible = !picture.stickOnly;
      if (!body.coach && !picture.stickOnly) contact.mark(actor, wide);
      if (
        body.selected &&
        picture.people.length + (picture.places?.length ?? 0) > 1 &&
        !body.coach &&
        !picture.stickOnly
      ) {
        ring.visible = true;
        ring.position.set(mark.center.x, 0.012, mark.center.z);
      }
      if (body.id === picture.carry && actor.stick.visible) {
        const blade = actor.group.getObjectByName("blade");
        if (blade) {
          blade.localToWorld(centre.set(0.061, 0, 0.18));
          dot = { x: centre.x + rink.length / 2, y: rink.width / 2 - centre.z };
        }
      }
    }
    for (let i = slots.length - 1; i >= 0; i--) {
      const s = slots[i];
      if (s && draws - s.last > 20) {
        s.actor.dispose();
        slots.splice(i, 1);
      }
    }
    contact.end();
    puck.group.visible = !!dot;
    if (dot) {
      const z = dot.z ?? 0;
      puck.group.position.set(
        dot.x - rink.length / 2,
        z,
        rink.width / 2 - dot.y,
      );
      disc.opacity = dot.alpha ?? 1;
      if (shadow) shadow.visible = z < 0.08 && disc.opacity > 0.85;
      if (disc.transparent !== disc.opacity < 1) {
        disc.transparent = disc.opacity < 1;
        disc.needsUpdate = true;
      }
    }
    reflection.render(
      renderer,
      scene,
      camera,
      !wide && !coaching && picture.people.length < 5,
    );
    if (crop && shot) shot.draw(renderer, scene, camera);
    else if (coaching) ink.draw(renderer, scene, camera, wide);
    else renderer.render(scene, camera);
    if (coaching && !crop && wide)
      return numbers.draw(
        renderer,
        camera,
        rink,
        picture.people,
        dot,
        picture.places,
      );
  }
  function resize(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  function dispose() {
    closed = true;
    release();
    library.dispose();
    puck.dispose();
    ink.dispose();
    ice.dispose();
    ring.geometry.dispose();
    ring.material.dispose();
    contact.dispose();
    numbers.dispose();
    pins.dispose();
    tactics.dispose();
    reflection.dispose();
    const resources = new Set<{ dispose: () => void }>();
    hall.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      if (object instanceof InstancedMesh) resources.add(object);
      resources.add(object.geometry);
      resources.add(object.material);
    });
    for (const resource of resources) resource.dispose();
    light.dispose();
    shot?.dispose();
    renderer.dispose();
  }
  return { camera, shot, select, resize, draw, dispose };
}
export type World = ReturnType<typeof makeWorld>;
