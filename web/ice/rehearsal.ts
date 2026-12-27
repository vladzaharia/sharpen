import { MathUtils, Vector3 } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  type Advice,
  centre,
  heading,
  moved,
  suggested,
} from "../apps/hone/rig/coach";
import {
  type Move,
  practice,
  practicePuck,
  release,
  sheet,
} from "../apps/hone/rig/demo/drill";
import {
  circuit,
  circuitSeconds,
  strideSeconds,
  turnSeconds,
} from "../apps/hone/rig/demo/skating";
import type { Finish } from "../apps/hone/rig/looks";
import type { Uniform } from "../apps/hone/rig/uniform";
import { example } from "./example";
import { makeWorld, overview, type Picture } from "./world";

export const actions = {
  rush: "Skating lap",
  stride: "Stride",
  crossover: "Crossover",
  shot: "Wrist shot",
  goalie: "Butterfly",
  team: "Full team",
  stick: "Stick",
  puck: "Puck",
  rink: "Rink",
};
export type Action = keyof typeof actions;
export const duration = {
  rush: circuitSeconds,
  stride: strideSeconds,
  crossover: turnSeconds,
  shot: 1.9,
  goalie: 2.6,
  team: 60,
  stick: 8,
  puck: 6,
  rink: 30,
};
const views = {
  angle: "Three-quarter",
  front: "Front",
  side: "Side",
  back: "Back",
  top: "Overhead",
  helmet: "Helmet",
  skates: "Skates",
  goal: "Follow shot",
  rink: "Whole rink",
};
export type Direction = keyof typeof views;
export function directions(action: Action) {
  return Object.entries(views).filter(([a]) =>
    a === "goal"
      ? action === "shot"
      : a === "rink"
        ? action === "rush" || action === "shot"
        : !["team", "rink", "puck", "stick"].includes(action) ||
          !["helmet", "skates"].includes(a),
  );
}
export type Settings = Advice & {
  action: Action;
  style: Finish;
  kit: Uniform;
  offset: number;
  turn: number;
  coach: boolean;
  compare?: "both" | "played" | "coached";
};
const playerId = "practice";
const baseX = 108;
const shotX = 156;
const shotY = 44;
function shoot(phase: number) {
  return practice("shot", phase, shotX, shotY, {
    x: shotX,
    y: shotY,
    yaw: Math.PI / 2,
    cycle: phase,
    turn: 0,
    change: 0,
  });
}
export function flight(phase: number) {
  const [x, y] = practicePuck(shoot(release));
  const t = Math.max(0, (phase - release) * duration.shot);
  const vx = 74;
  const stop = 190.8;
  const end = (stop - x) / vx;
  const z = (s: number) => Math.max(0, s * (11.12 - 16.09 * s));
  const netY = 43.87;
  if (t < end) return { x: x + vx * t, y: y + ((netY - y) * t) / end, z: z(t) };
  // The net takes the horizontal pace off the puck before it falls.
  const back = t - end;
  const travel = 1 - Math.exp(-back * 7);
  return {
    x: stop - 1.04 * travel,
    y: netY + 0.59 * travel,
    z: Math.max(0, z(end) - back * (1.18 + 16.09 * back)),
  };
}
export function inDrill(settings: Settings, phase: number): Picture {
  const { action, kit, offset, coach, compare } = settings;
  if (action === "rink") return { people: [] };
  if (action === "puck") return { people: [], puck: { x: baseX, y: 42.5 } };
  if (action === "team") return { people: [] };
  const goalie = action === "goalie";
  const stickOnly = action === "stick";
  const run = action === "rush" ? circuit(phase) : null;
  const move: Move = stickOnly || action === "rush" ? "stride" : action;
  const start = run
    ? practice(move, run.cycle, run.x, run.y, run)
    : action === "shot"
      ? shoot(phase)
      : practice(move, stickOnly ? 0.16 : phase, goalie ? 14.8 : baseX, 42.5);
  const stance = goalie ? moved(start, 0, 0, Math.PI / 2) : start;
  const actor = { id: playerId, kit, stance, goalie, selected: true };
  const frame: Picture = { people: [actor] };
  if (stickOnly) return { ...frame, stickOnly };
  if (coach || settings.style === "playbook") {
    frame.marks = { actual: centre(stance), facing: heading(stance) };
    if (run) {
      const points = (n: number, dir: number) =>
        Array.from({ length: n }, (_, i) =>
          circuit(phase + (i * dir * 0.1) / circuitSeconds),
        );
      frame.marks.history = [points(41, -1).reverse()];
      frame.marks.future = [points(21, 1)];
    }
  }
  if (coach && compare !== "played") {
    const yaw = run?.yaw ?? (goalie || action === "shot" ? Math.PI / 2 : 0);
    const next = suggested(
      stance,
      Math.cos(yaw) * offset,
      Math.sin(yaw) * offset,
      settings,
    );
    const overlay = compare !== "coached";
    if (!overlay) frame.people.length = 0;
    frame.people.push({
      ...actor,
      id: overlay ? "guide" : playerId,
      stance: next,
      coach: overlay,
      selected: !overlay,
    });
    if (frame.marks) {
      if (overlay && Math.abs(offset) > 0.05) frame.marks.target = centre(next);
      if (!overlay) {
        frame.marks.actual = centre(next);
        frame.marks.facing = heading(next);
      }
    }
  }
  if (action === "shot" && phase >= release) frame.puck = flight(phase);
  else frame.carry = playerId;
  return frame;
}

const homePoint = new Vector3(baseX - sheet.length / 2, 2.46, 0);
const vec = new Vector3();
function point(x: number, y: number, z: number) {
  return vec.set(x - sheet.length / 2, z, sheet.width / 2 - y);
}

export function rehearsal(
  canvas: HTMLCanvasElement,
  settings: Settings,
  update: (phase: number) => void,
  fail: (e: unknown) => void,
) {
  const world = makeWorld(canvas, sheet);
  const { camera } = world;
  camera.near = 0.095;
  const controls = new OrbitControls(camera, canvas);
  controls.maxPolarAngle = Math.PI * 0.501;
  controls.minDistance = 0.23;
  controls.maxDistance = 1450;
  controls.screenSpacePanning = true;
  controls.enableDamping = false;
  let raf = 0,
    playing = false,
    last = 0,
    phase = 0.16,
    speed = 0.5;
  let direction: Direction = "angle",
    custom = false,
    disposed = false;
  let active = settings,
    play: Awaited<ReturnType<typeof example>> | undefined;
  let revision = 0;
  let labels: ReturnType<typeof world.draw>;
  let target = new Vector3(),
    dist = 14.3;
  let focus: string | null = null;
  const spot = new Vector3();
  const lastOrigin = new Vector3();
  const up = new Vector3(0, 1, 0);
  let lastYaw = 0;
  function frameCamera() {
    custom = false;
    const { action } = active;
    const team = action === "team" || action === "rink" || direction === "rink";
    const keeper = action === "goalie";
    camera.near = action === "puck" ? 0.013 : team ? 0.4 : 0.095;
    camera.updateProjectionMatrix();
    target.copy(homePoint);
    lastOrigin.copy(homePoint);
    lastYaw = 0;
    // Fit the full reach of the stick throughout the cycle. Keep the lens
    // fixed while the skater loads and extends, including the corners.
    const shooting = action === "shot";
    dist = shooting ? 13.45 : 14.35;
    let yaw = 0.78,
      elevation = 0.19;
    const ratio = camera.aspect;
    if (team) {
      target.set(0, 0, 0);
      dist = 16;
      yaw = 0;
      elevation = focus ? 0.32 : 0.93;
    } else if (action === "puck") {
      target.y = 0.042;
      dist = 0.81;
      yaw = 0.51;
      elevation = 0.29;
    } else if (action === "stick") {
      target.add(new Vector3(-1.05, -0.76, 2.15));
      dist = 10.2;
      yaw = 1.1;
      elevation = 0.16;
    } else if (keeper) {
      target.set(14.8 - 100, 2.22, 0.29);
      dist = 12.5;
    } else
      target.add(
        shooting
          ? new Vector3(-1.31, -0.15, 1.94)
          : new Vector3(-0.97, -0.51, 1.63),
      );
    if (direction === "side") {
      yaw = -Math.PI / 2;
      elevation = 0.075;
    }
    if (direction === "back") {
      yaw = Math.PI;
      elevation = 0.19;
    }
    if (direction === "front") {
      yaw = 0;
      elevation = 0.06;
    }
    if (direction === "top") {
      yaw = 0;
      elevation = Math.PI / 2 - 0.001;
    }
    if (team && !focus && direction === "angle" && ratio < 0.94)
      yaw = Math.PI / 2;
    if (team && !focus) {
      if (direction !== "top") elevation = Math.max(elevation, 0.75);
      dist = overview(camera, sheet.length, sheet.width, yaw, elevation);
    }
    if (!team && action !== "puck" && action !== "stick") {
      if (direction === "back" || direction === "front") {
        const front = direction === "front";
        const x = shooting ? -1.1 : front ? -0.76 : -0.27;
        target.set(
          keeper ? 14.8 - 100 : baseX - 100 + x,
          keeper ? 2.25 : front ? 2.06 : 2.32,
          keeper ? 0 : 1.24,
        );
        dist = keeper ? 12.8 : front ? 14.35 : 13.35;
      }
      if (direction === "side") {
        target.z = keeper ? -0.72 : shooting ? 2.66 : 2.07;
        dist = keeper ? 13.1 : 14.15;
      }
      if (direction === "top") {
        target.set(
          keeper ? 14.8 - 100 + 0.84 : baseX - 100 - 0.61,
          2.36,
          keeper ? 0 : shooting ? 2.9 : 1.97,
        );
        dist = keeper ? 11.5 : 15.6;
      }
      if (direction === "helmet" || direction === "skates") {
        dist = direction === "helmet" ? 4.5 : 8.3;
        yaw = direction === "helmet" ? 0.72 : -1.06;
        elevation = 0.08;
      }
    }
    if (direction === "goal") {
      dist = 13.5;
      yaw = -2.42;
      elevation = 0.32;
    }
    if (keeper) yaw += Math.PI / 2;
    if (!team || focus)
      dist = Math.max(
        dist,
        (action === "puck"
          ? 0.7
          : direction === "helmet"
            ? 3.8
            : direction === "skates"
              ? 7
              : keeper
                ? 11.8
                : 16.4) / ratio,
      );
    if (
      active.coach &&
      active.compare === "both" &&
      ["front", "side", "angle", "back", "top"].includes(direction)
    ) {
      const across = keeper || shooting ? Math.PI / 2 : 0;
      target.x += (Math.cos(across) * active.offset) / 2;
      target.z -= (Math.sin(across) * active.offset) / 2;
      dist += Math.abs(active.offset) * Math.max(0.69, 1.45 / ratio);
    }
    controls.target.copy(target);
    camera.position
      .setFromSphericalCoords(dist, Math.PI / 2 - elevation, yaw)
      .add(target);
    controls.update();
    request();
  }
  function follow(frame: Picture) {
    if (direction === "rink") return;
    if (active.action === "rush" || active.action === "shot") {
      const path =
        active.action === "rush"
          ? circuit(phase)
          : { x: shotX, y: shotY, yaw: Math.PI / 2 };
      const yaw = path.yaw;
      spot.copy(point(path.x, path.y, homePoint.y));
      // Transport the orbit itself. A hand-set viewing angle or a pan
      // survives the corners and scrubbing backwards across the loop.
      for (const v of [controls.target, camera.position]) {
        v.sub(lastOrigin)
          .applyAxisAngle(up, yaw - lastYaw)
          .add(spot);
      }
      lastYaw = yaw;
      lastOrigin.copy(spot);
      controls.update();
    }
    if (
      !focus &&
      direction !== "helmet" &&
      direction !== "skates" &&
      direction !== "goal"
    )
      return;
    if (!focus && custom) return;
    const actor = focus
      ? frame.people.find((p) => p.id === focus)
      : frame.people[0];
    if (!actor) return;
    const p = actor.stance.points;
    if (focus) {
      spot.copy(
        point(
          ((p[6] as number) + (p[9] as number)) / 2,
          ((p[7] as number) + (p[10] as number)) / 2,
          2.55,
        ),
      );
      actor.selected = true;
    } else if (direction === "goal") {
      const [x, y] = practicePuck(actor.stance);
      const disc = frame.puck ?? { x, y };
      spot.copy(point(disc.x, disc.y, 1.35));
    } else if (direction === "helmet") {
      spot.copy(
        point(p[18] as number, p[19] as number, (p[20] as number) + 0.38),
      );
    } else {
      spot.copy(
        point(
          ((p[0] as number) + (p[15] as number)) / 2,
          ((p[1] as number) + (p[16] as number)) / 2,
          0.67,
        ),
      );
    }
    camera.position.add(spot).sub(controls.target);
    controls.target.copy(spot);
    controls.update();
  }
  function picture() {
    return active.action === "team" && play
      ? play(phase * duration.team)
      : inDrill(active, phase);
  }
  function draw(now: number) {
    raf = 0;
    if (disposed) return;
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    try {
      if (playing && dt) {
        const delta = (dt * speed) / duration[active.action];
        phase = (phase + delta) % 1;
        if (["puck", "stick", "rink"].includes(active.action)) {
          const offset = camera.position.sub(controls.target);
          offset
            .applyAxisAngle(vec.set(0, 1, 0), Math.PI * 2 * delta)
            .add(controls.target);
          controls.update();
        }
      }
      const frame = picture();
      follow(frame);
      labels = world.draw(frame, controls.target);
      update(phase);
      if (playing) request();
    } catch (e) {
      fail(e);
    }
  }
  function request() {
    if (!disposed && !raf) raf = requestAnimationFrame(draw);
  }
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    world.resize(w, h);
    if (!custom) frameCamera();
    request();
  };
  const watch = new ResizeObserver(resize);
  watch.observe(canvas);
  controls.addEventListener("change", request);
  controls.addEventListener("start", () => {
    custom = true;
  });
  let downX = 0,
    downY = 0;
  function down(event: PointerEvent) {
    downX = event.clientX;
    downY = event.clientY;
  }
  function choose(event: PointerEvent) {
    if (
      active.action !== "team" ||
      !play ||
      Math.hypot(downX - event.clientX, downY - event.clientY) > 5
    )
      return;
    const box = canvas.getBoundingClientRect();
    let best = 26,
      found = null;
    for (const body of picture().people) {
      const p = body.stance.points;
      const s = point(p[6] as number, p[7] as number, 2.55).project(camera);
      const d = Math.hypot(
        ((s.x + 1) * box.width) / 2 - event.clientX + box.left,
        ((1 - s.y) * box.height) / 2 - event.clientY + box.top,
      );
      if (d < best && s.z < 1) {
        best = d;
        found = body.id;
      }
    }
    const badge = labels?.find(
      (hit) =>
        Math.hypot(
          hit.x + box.left - event.clientX,
          hit.y + box.top - event.clientY,
        ) <= hit.r,
    );
    if (badge?.id.startsWith("skater:")) found = badge.id.slice(7);
    focus = focus === found ? null : found;
    frameCamera();
  }
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointerup", choose);
  async function show(next: Settings) {
    const id = ++revision;
    const { action, style } = next;
    const team = action === "team";
    const needs = team && !play ? example() : Promise.resolve(play);
    const [loaded, demo] = await Promise.all([
      world.select(style, {
        skater: !["goalie", "rink", "puck"].includes(action),
        goalie: action === "goalie" || team,
        team,
      }),
      needs,
    ]);
    if (id !== revision || disposed || !loaded) return;
    play = demo;
    const previous = active.action;
    active = next;
    if (action !== previous || !canvas.dataset.active) {
      phase =
        action === "team"
          ? 0
          : action === "rush"
            ? 0.134
            : action === "goalie"
              ? 0.12
              : 0.16;
      direction = "angle";
      focus = null;
      resize();
      frameCamera();
    }
    canvas.dataset.active = action;
    canvas.dataset.look = style;
    request();
  }
  return {
    show,
    update(next: Settings) {
      const reframe =
        active.coach !== next.coach ||
        active.offset !== next.offset ||
        active.compare !== next.compare;
      active = { ...next, action: active.action, style: active.style };
      if (reframe && !custom) frameCamera();
      request();
    },
    direction(next: Direction) {
      direction = next;
      focus = null;
      frameCamera();
    },
    scrub(t: number) {
      phase = MathUtils.clamp(t, 0, 1);
      request();
    },
    resume(on: boolean, rate: number) {
      playing = on;
      speed = rate;
      last = 0;
      request();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      watch.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointerup", choose);
      controls.dispose();
      world.dispose();
    },
  };
}
