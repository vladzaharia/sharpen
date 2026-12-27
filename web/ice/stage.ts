import { Color, Group, PerspectiveCamera, Scene, Vector3 } from "three";
import { loadAssets } from "./assets";
import { type Actor, cast } from "./cast";
import type { Point } from "./contact";
import { pixelRatio, rendererFor } from "./renderer";
import { practiceRink, sheet } from "./rink";

export type LessonActor = Pick<
  Actor,
  "role" | "xy" | "kit" | "label" | "pose" | "heading"
> & { key: string };
export type LessonFrame = {
  actors: readonly LessonActor[];
  puck?: Point;
  focus?: string;
};
export type LessonAnchor = { xy: Point; height: number };
type Options = {
  anchors: readonly LessonAnchor[];
  bearing: number;
  cut: boolean;
  fail(): void;
  invalidate(): void;
};
export type LessonStage = {
  draw(frame: LessonFrame): void;
  project(at: Point, heightFt?: number): [number, number] | null;
  resize(width: number, height: number): void;
  orbit(dx: number, dy: number): void;
  zoom(factor: number): void;
  reset(): void;
  dispose(): void;
};

// Fit the whole authored exercise, including both decisions, in one view.
// The lesson owns its clock. A camera change can never advance the drill.
export async function openLesson(
  canvas: HTMLCanvasElement,
  options: Options,
  signal: AbortSignal,
): Promise<LessonStage> {
  const models = await loadAssets("playbook", "base", signal);
  signal.throwIfAborted();
  const renderer = rendererFor(canvas);
  const scene = new Scene();
  const camera = new PerspectiveCamera(34, 1, 0.35, 650);
  scene.background = new Color("#d2e1e7");
  const world = new Group();
  const { anchors, bearing, invalidate } = options;
  // Put the exercise near the origin. Zoom then scales the camera's
  // distance from the play, independently of its end of the rink.
  for (const {
    xy: [x, y],
  } of anchors) {
    world.position.x -= x / anchors.length;
    world.position.z += y / anchors.length;
  }
  const ground = sheet(practiceRink);
  const team = cast("playbook", models, invalidate);
  world.add(ground.group, team.group);
  scene.add(world);
  const focus = new Vector3(0, 1.8, 0);
  const scratch = new Vector3();
  const centre = new Vector3();
  let selected: Point | undefined;
  const yaw0 = (bearing * Math.PI) / 180;
  let yaw = yaw0,
    tilt = 0,
    slope = 0,
    zoom = 1,
    w = 1,
    h = 1,
    disposed = false;
  function frameCamera() {
    // Fit the actual paths in camera space. Each point constrains the
    // distance to four edges. Subtract the drill's cut from the projected
    // vertical coordinate so even the near side clears the sloped ruler.
    const sx = Math.sin(yaw);
    const sz = Math.cos(yaw);
    const pitch = Math.min(
      1.51,
      Math.max(0.16, tilt + Math.min(0.67, 0.37 + 0.36 / camera.aspect)),
    );
    const down = Math.sin(pitch);
    const back = Math.cos(pitch);
    const spread = Math.tan((camera.fov * Math.PI) / 360);
    const limitX = spread * Math.max(0.2, (w - 28) / h);
    const limitY = spread * Math.max(0.25, (h - w * slope - 50) / h);
    let left = Infinity,
      right = -Infinity;
    let low = Infinity,
      high = -Infinity;
    for (const {
      xy: [x, y],
      height,
    } of anchors) {
      const px = x + world.position.x;
      const pz = -y + world.position.z;
      const along = px * sx + pz * sz;
      const across = px * sz - pz * sx;
      const pad = height > 2 ? 1.65 : 0.65;
      const nearest = along * back + height * down + pad;
      const floor = -along * down - across * slope;
      left = Math.min(left, across - pad - nearest * limitX);
      right = Math.max(right, across + pad + nearest * limitX);
      low = Math.min(low, floor - pad * down - nearest * limitY);
      high = Math.max(
        high,
        floor + height * back + pad * down + nearest * limitY,
      );
    }
    const distance = Math.max(
      10,
      Math.max((right - left) / limitX, (high - low) / limitY) / (2 * zoom),
    );
    const center = (left + right) * 0.5;
    const rise = (high + low) * 0.5 + center * slope;
    focus.set(
      center * sz - rise * down * sx,
      rise * back,
      -center * sx - rise * down * sz,
    );
    if (zoom > 1) focus.lerp(centre, Math.min(1, (zoom - 1) * 1.5));
    camera.position
      .set(distance * sx * back, distance * down, distance * sz * back)
      .add(focus);
    camera.lookAt(focus);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    canvas.removeEventListener("webglcontextlost", lost);
    team.dispose();
    ground.dispose();
    renderer.dispose();
    if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
  }
  function lost() {
    dispose();
    options.fail();
  }
  canvas.addEventListener("webglcontextlost", lost);
  signal.addEventListener("abort", dispose, { once: true });
  return {
    draw(frame) {
      if (disposed) return;
      selected = frame.actors.find((actor) => actor.key === frame.focus)?.xy;
      team.draw(
        {
          actors: frame.actors.map((one) =>
            one.key === frame.focus ? { ...one, chosen: true } : one,
          ),
          puck: frame.puck,
        },
        camera,
        h,
      );
      renderer.render(scene, camera);
    },
    project([x, y], heightFt = 0) {
      scratch
        .set(x + world.position.x, heightFt, -y + world.position.z)
        .project(camera);
      if (disposed || Math.abs(scratch.z) > 1) return null;
      return [(scratch.x + 1) * 0.5 * w, (1 - scratch.y) * 0.5 * h];
    },
    resize(width, height) {
      if (disposed) return;
      w = Math.max(1, width);
      h = Math.max(1, height);
      renderer.setDrawingBufferSize(
        w,
        h,
        pixelRatio(w, h, devicePixelRatio || 1),
      );
      slope = options.cut
        ? Number.parseFloat(
            getComputedStyle(canvas).getPropertyValue("--tan"),
          ) || 0
        : 0;
      camera.aspect = w / h;
      frameCamera();
    },
    orbit(dx, dy) {
      yaw -= dx * 0.009;
      tilt = Math.min(1.1, Math.max(-0.51, tilt + dy * 0.007));
      frameCamera();
    },
    zoom(factor) {
      // Pin the skater once when moving closer. The camera stays fixed
      // through a seek or a comparison, even if the play has moved on.
      if (zoom <= 1 && zoom * factor > 1) {
        if (selected)
          centre.set(
            selected[0] + world.position.x,
            2.6,
            -selected[1] + world.position.z,
          );
        else centre.copy(focus);
      }
      zoom = Math.min(6, Math.max(0.75, zoom * factor));
      frameCamera();
    },
    reset() {
      yaw = yaw0;
      tilt = 0;
      zoom = 1;
      frameCamera();
    },
    dispose,
  };
}
