import { Color, Group, PerspectiveCamera, Scene, Vector3 } from "three";
import { loadAssets } from "./assets";
import { type Actor, cast } from "./cast";
import type { Point } from "./contact";
import { fillScreen, fitPlay, type IceFrame } from "./frame";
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
  resize(width: number, height: number, frame?: IceFrame): void;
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
  const points = anchors.map(({ xy: [x, y], height }) => ({
    x: x + world.position.x,
    z: -y + world.position.z,
    height,
  }));
  let home = yaw0;
  let yaw = home,
    tilt = 0,
    slope = 0,
    zoom = 1,
    w = 1,
    h = 1,
    paneWidth = 1,
    paneHeight = 1,
    disposed = false;
  function frameCamera() {
    const pitch = Math.min(
      1.51,
      Math.max(0.16, tilt + Math.min(0.67, 0.37 + 0.36 / camera.aspect)),
    );
    const { target, direction, distance } = fitPlay(
      points,
      { w, h },
      yaw,
      pitch,
      camera.fov,
      slope,
    );
    focus.set(...target);
    if (zoom > 1) focus.lerp(centre, Math.min(1, (zoom - 1) * 1.5));
    camera.position
      .set(...direction)
      .multiplyScalar(Math.max(10, distance / zoom))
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
      return [
        (scratch.x + 1) * 0.5 * paneWidth,
        (1 - scratch.y) * 0.5 * paneHeight,
      ];
    },
    resize(width, height, frame) {
      if (disposed) return;
      paneWidth = Math.max(1, width);
      paneHeight = Math.max(1, height);
      w = frame?.w ?? paneWidth;
      h = frame?.h ?? paneHeight;
      renderer.setDrawingBufferSize(
        paneWidth,
        paneHeight,
        pixelRatio(paneWidth, paneHeight, devicePixelRatio || 1),
      );
      slope =
        options.cut && !frame
          ? Number.parseFloat(
              getComputedStyle(canvas).getPropertyValue("--tan"),
            ) || 0
          : 0;
      fillScreen(camera, paneWidth, paneHeight, frame);
      const automatic = yaw === home && tilt === 0 && zoom === 1;
      home = yaw0;
      if (frame && paneHeight > paneWidth) {
        // Turn a long route down the phone's long side. Keep the chosen
        // angle when the viewer has orbited or zoomed by hand.
        const distanceAt = (angle: number) =>
          fitPlay(points, { w, h }, angle, 0.67, camera.fov).distance;
        let distance = distanceAt(yaw0);
        for (const angle of [
          yaw0 - Math.PI / 2,
          yaw0 + Math.PI / 2,
          Math.PI / 2,
          -Math.PI / 2,
        ]) {
          const need = distanceAt(angle);
          if (need < distance * 0.88) {
            home = angle;
            distance = need;
          }
        }
      }
      if (automatic) yaw = home;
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
      yaw = home;
      tilt = 0;
      zoom = 1;
      frameCamera();
    },
    dispose,
  };
}
