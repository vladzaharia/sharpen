// The place where figures stand: one renderer, the rink, its light and the eye
// one looks through. The eye always goes smoothly from where it was to where a
// view wants it, or where a hand has turned it.
import { Color, Fog, Mesh, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, Quaternion, Scene, Vector3, WebGLRenderer } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { type Drawing, openFigures, openInk, STYLES, type StyleName } from "../../src";
import type { Style } from "../../src/styles";
import { arenaLight, lights } from "../../src/stage";
import { openRink, type Setting } from "../../src/rink";
import { get, has } from "./files";
import { finer } from "./finer";
import type { Crop, Lens } from "./lens";
import { paint, theme } from "./theme";

/** The rink of a style: drawn with the same pen, or the ice of an arena. */
function settingOf(style: StyleName): Setting {
  const { drawing }: Style = STYLES[style];
  return drawing
    ? { ice: "#ffffff", boards: "#ffffff", lines: 1, mirror: 0, hall: false, drawing }
    : { ice: "#eef4f8", boards: "#f3f6f8", lines: 1, mirror: 0.34, hall: true };
}
/** A part of the picture, in CSS pixels from its top left. */
export type Box = { x: number; y: number; wide: number; high: number };

export type Pose = { at: Vector3; to: Vector3; fov: number };
const phone = matchMedia("(max-width: 720px), (pointer: coarse)").matches;

/** `page`: what takes on the colors of the style. */
export async function openWorld(host: HTMLElement, page: HTMLElement) {
  const canvas = document.createElement("canvas");
  canvas.className = "gl";
  host.append(canvas);
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.setClearColor(0, 0);
  const scene = new Scene();
  scene.environment = arenaLight(renderer);
  scene.environmentIntensity = 0.75;
  const light = lights({ shadow: phone ? 1024 : 2048 });
  scene.add(light.group);
  const rink = await openRink({ get, reflection: 1024 });
  // Through the film's lens a straight edge is a bow: large faces are divided until each piece is nearly flat.
  rink.group.traverse((one) => {
    if (!(one instanceof Mesh)) return;
    one.geometry.computeBoundingSphere();
    if ((one.geometry.boundingSphere?.radius ?? 0) > 1.2) one.geometry = finer(one.geometry, 1.1);
  });
  scene.add(rink.group);
  const netting = rink.group.getObjectByName("netting");
  const nearPosts = rink.group.getObjectByName("postsNear");
  const background = new Color();
  const fog = new Fog(background, 45, 130);
  const figures = openFigures({ get, sweater: phone ? 512 : 1024 });

  // `goal` is where the eye should be; `eye` is on its way there.
  const goal = new PerspectiveCamera(28, 1, 0.08, 260);
  const eye = new PerspectiveCamera(28, 1, 0.08, 260);
  const hands = new OrbitControls(goal, canvas);
  hands.enableDamping = true;
  hands.dampingFactor = 0.09;
  hands.minDistance = 0.7;
  hands.maxDistance = 70;
  hands.maxPolarAngle = 1.62;
  hands.zoomSpeed = 0.8;
  hands.rotateSpeed = 0.75;
  let way = { from: { at: new Vector3(), turn: new Quaternion(), fov: 28 }, left: 0, long: 1 };
  let anchor: (() => Vector3 | null) | null = null;
  const held = new Vector3();
  let holding = false;
  let through: { lens: Lens; crop: Crop } | null = null;
  let setting = settingOf("playbook");
  const ink = openInk(renderer);
  let solid = 1;

  const world = {
    canvas, renderer, scene, figures, rink, light, hands, eye, goal, phone,
    size: { wide: 1, high: 1 },
    theme: theme("playbook"),
    /** Draws the picture instead of the world itself: several styles beside one another. */
    sheet: null as (() => void) | null,
    /** Pictures a second, and milliseconds of work for one. */
    speed: { fps: 0, work: 0, triangles: 0 },
    /** Before every picture. dt in seconds. */
    update: (_dt: number) => {},
    after: () => {},
    /** Something changed: the next pictures are drawn. */
    wake: 3,
    /** The place for a style; `filmed`: with the pictures of the film's own rink. */
    dress(style: StyleName, filmed: boolean) {
      world.theme = theme(style);
      paint(page, world.theme);
      chosen = style;
      put(style);
      void skin(filmed && setting.hall);
      world.wake = 3;
    },
    /** How much of the rink there is; below 1 the film shows through. */
    solid(amount: number) {
      solid = amount;
      rink.fade(amount);
      ground();
      world.wake = 3;
    },
    /** The eye goes there: at once, or in so many seconds. */
    look(pose: Pose, seconds = 0) {
      if (seconds > 0) way = { from: { at: eye.position.clone(), turn: eye.quaternion.clone(), fov: eye.fov }, left: seconds, long: seconds };
      else way.left = 0;
      world.aim(pose);
    },
    /** Follows a moving pose, without a start of its own. */
    aim(pose: Pose) {
      goal.position.copy(pose.at);
      hands.target.copy(pose.to);
      goal.fov = pose.fov;
      goal.lookAt(pose.to);
      world.wake = 3;
    },
    /** What the free eye moves along with. */
    follow(point: (() => Vector3 | null) | null) {
      anchor = point;
      holding = false;
    },
    /** Looks through the film's lens at a part of the film, or no longer. */
    film(lens: Lens | null, crop?: Crop) {
      if (!lens && through) {
        // Leaves from the film's own place, looking at what was in the middle.
        const at = through.lens.at.clone();
        eye.position.copy(at);
        eye.up.set(0, 1, 0);
        eye.lookAt(at.clone().add(through.lens.ray(through.crop.x, through.crop.y)));
        eye.fov = Math.min(100, through.lens.angle(through.crop, world.size.wide / world.size.high));
      }
      through = lens && crop ? { lens, crop } : null;
      hands.enabled = !through && byHand;
      world.wake = 3;
    },
    byHand(on: boolean) {
      byHand = on;
      hands.enabled = on && !through;
    },
    /** Where a place on the rink lies in the picture, in CSS pixels; null behind the eye. */
    spot(place: Vector3): { x: number; y: number; far: number } | null {
      const { wide, high } = world.size;
      const far = place.distanceTo(eye.position);
      if (through) {
        const [x, y] = through.lens.pixel(place);
        const k = wide / through.crop.wide;
        return { x: (x - through.crop.x) * k + wide / 2, y: (y - through.crop.y) * k + high / 2, far };
      }
      const p = place.clone().project(eye);
      return p.z > 1 ? null : { x: ((p.x + 1) / 2) * wide, y: ((1 - p.y) / 2) * high, far };
    },
    /** CSS pixels a meter takes at a place. */
    scale(place: Vector3) {
      const far = place.distanceTo(eye.position);
      if (through) return world.size.wide / (through.crop.wide * 1) / (0.000817 * far);
      return world.size.high / (2 * Math.tan((eye.fov * Math.PI) / 360) * far);
    },
    moving: () => way.left > 0,
    draw() {
      if (world.sheet) return world.sheet();
      put(chosen);
      if (through) through.lens.aim(eye, through.crop, world.size.wide / world.size.high);
      else straight(world.size.wide / world.size.high);
      const mirror = rink.ice.strength.value;
      if (through) rink.ice.strength.value = 0;
      take(setting.drawing);
      rink.ice.strength.value = mirror;
    },
    /** Builds what a style needs with all that is in the scene, seen or not. */
    async prepare(style: StyleName) {
      put(style);
      const done = renderer.compileAsync(scene, eye);
      put(chosen);
      await done;
    },
    /** One style in one part of the picture, seen by the eye or by another. The caller shows whom it wants. */
    shot(style: StyleName, box: Box, by = eye) {
      put(style);
      renderer.setScissorTest(true);
      for (const set of ["setViewport", "setScissor"] as const) renderer[set](box.x, world.size.high - box.y - box.high, box.wide, box.high);
      straight(box.wide / box.high, by);
      take(setting.drawing, by);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, world.size.wide, world.size.high);
    },
    dispose() {
      dead = true;
      ink.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
  // Programs are built beside the page, not in its way: until they are there, the last picture stays.
  renderer.debug.checkShaderErrors = false;
  let seen = "";
  let building = false;
  function built() {
    const now = `${worn} ${scene.children.filter((one) => one.visible).map((one) => one.id)}`;
    if (now === seen) return !building;
    seen = now;
    const before = renderer.info.programs?.length;
    const done = renderer.compileAsync(scene, eye);
    if (renderer.info.programs?.length === before) return !building;
    building = true;
    host.classList.add("building");
    void done.catch(() => {}).then(() => {
      building = false;
      host.classList.remove("building");
      world.wake = 3;
    });
    return false;
  }
  /** The rink, the ground and the light of a style. */
  let chosen: StyleName = "playbook";
  let worn: StyleName | null = null;
  function put(style: StyleName) {
    if (style !== worn) {
      worn = style;
      setting = settingOf(style);
      rink.dress(setting);
      light.soft(!setting.drawing);
      background.set(theme(style).back);
      if (phone) rink.ice.strength.value = 0;
    }
    ground();
  }
  function ground() {
    scene.background = solid >= 0.999 ? background : null;
    scene.fog = setting.hall && solid >= 0.999 ? fog : null;
  }
  function straight(aspect: number, by = eye) {
    by.aspect = aspect;
    by.updateProjectionMatrix();
    by.updateMatrixWorld();
    rink.open(by.position);
    // A post of the near glass would stand across the picture from the stands.
    if (nearPosts) nearPosts.visible = by.position.z < 12.9;
    // Looking in from outside, the net above the glass would hang before everything.
    if (netting) netting.visible = setting.hall && solid > 0.999 && Math.abs(by.position.x) < 30.4 && Math.abs(by.position.z) < 12.9;
    rink.ice.reflect(renderer, scene, by, rink.floor);
  }
  function take(drawing: Drawing | undefined, by = eye) {
    ink.ready();
    renderer.render(scene, by);
    if (drawing) ink.draw(scene, by, drawing);
  }
  let byHand = true;
  let dead = false;
  eye.position.set(0, 2, 6);

  // Lines of a pen need the points between two pixels too: a plain screen gets twice its own.
  let ratio = phone ? Math.min(2, devicePixelRatio || 1) : 2;
  const most = ratio;
  function fit() {
    const box = host.getBoundingClientRect();
    if (!box.width || !box.height) return;
    world.size = { wide: box.width, high: box.height };
    renderer.setPixelRatio(ratio);
    renderer.setSize(box.width, box.height, false);
    // Reflections and picture always go together. The first picture waits for its programs.
    if (seen && built()) world.draw();
    world.wake = 3;
  }
  new ResizeObserver(fit).observe(host);
  hands.addEventListener("change", () => (world.wake = 3));
  canvas.addEventListener("pointerdown", () => {
    // A hand on the picture ends a flight where it is.
    if (way.left > 0 && hands.enabled) {
      goal.position.copy(eye.position);
      way.left = 0;
    }
  });

  let last = performance.now();
  let slow = 0;
  const times: number[] = [];
  function each(now: number) {
    if (dead) return;
    requestAnimationFrame(each);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!world.size.wide || document.hidden) return;
    const begin = performance.now();
    world.update(dt);
    if (anchor) {
      const spot = anchor();
      if (spot) {
        if (holding) {
          const by = spot.clone().sub(held);
          goal.position.add(by);
          hands.target.add(by);
        }
        held.copy(spot);
        holding = true;
      }
    }
    if (hands.enabled) hands.update(dt);
    // Never under the ice.
    if (goal.position.y < 0.06) goal.position.y = 0.06;
    if (way.left > 0) {
      way.left = Math.max(0, way.left - dt);
      const u = 1 - way.left / way.long;
      const t = u * u * u * (u * (6 * u - 15) + 10);
      eye.position.lerpVectors(way.from.at, goal.position, t);
      eye.quaternion.slerpQuaternions(way.from.turn, goal.quaternion, t);
      eye.fov = way.from.fov + (goal.fov - way.from.fov) * t;
      world.wake = 3;
    } else if (!through) {
      eye.position.copy(goal.position);
      eye.quaternion.copy(goal.quaternion);
      eye.fov = goal.fov;
    }
    if (world.wake > 0 && built()) {
      world.wake--;
      world.draw();
      world.after();
      times.push(now);
      while (times.length > 60) times.shift();
      if (times.length > 10) world.speed.fps = (1000 * (times.length - 1)) / (now - (times[0] as number));
      // Too slow for a while: a little coarser, rather than jerky.
      slow = dt > 0.024 ? slow + 1 : Math.max(0, slow - 0.5);
      if (slow > 40 && ratio > 1) {
        ratio = Math.max(1, ratio - 0.25);
        slow = 0;
        fit();
      }
    } else {
      times.length = 0;
      slow = 0;
    }
    world.speed.work = world.speed.work * 0.95 + 0.05 * (performance.now() - begin);
    world.speed.triangles = renderer.info.render.triangles;
    Object.assign(world.speed, { ratio, most });
  }
  let skinned = false;
  async function skin(on: boolean) {
    if (on === skinned) return;
    skinned = on;
    const names = ["ice", "boards", "arena"] as const;
    if (on && !names.every((one) => has(`film/${one}.webp`))) return;
    const files = on ? Object.fromEntries(await Promise.all(names.map(async (one) => [one, await get(`film/${one}.webp`)]))) : null;
    if (on !== skinned) return;
    await rink.skin(files);
    world.wake = 3;
  }
  world.dress("playbook", false);
  fit();
  requestAnimationFrame(each);
  return world;
}
export type World = Awaited<ReturnType<typeof openWorld>>;
