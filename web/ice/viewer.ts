import { MathUtils, Plane, Raycaster, Vector2, Vector3 } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Rink } from "../apps/hone/rig/rink";
import type { Crop, Lens } from "./lens";
import { makeWorld, overview, type Picture } from "./world";

export type CameraMode = "free" | "top" | "lens" | "pair" | "blend";
type Film = {
  video: HTMLVideoElement;
  width: number;
  height: number;
  start: number;
};

const clamp = MathUtils.clamp;
export function viewer(
  layer: HTMLElement,
  rink: Rink,
  lens: Lens | null,
  film: Film,
  invalidate: () => void,
) {
  const { length: L, width: W } = rink;
  const stage = document.createElement("canvas");
  const clip = document.createElement("canvas");
  stage.setAttribute("aria-label", "3D reconstruction");
  clip.setAttribute("aria-label", "Original film");
  layer.appendChild(stage);
  layer.appendChild(clip);
  const ctx = clip.getContext("2d", { alpha: false });
  const world = makeWorld(stage, rink, lens);
  const { camera, shot } = world;
  const controls = new OrbitControls(camera, stage);
  controls.minDistance = 3;
  controls.maxDistance = 1400;
  controls.maxPolarAngle = Math.PI * 0.499;
  controls.screenSpacePanning = false;
  controls.addEventListener("change", invalidate);
  const { video } = film;
  let w = 1,
    h = 1,
    width = 1,
    height = 1,
    top = 0,
    left = 0;
  let mode: CameraMode = "free";
  const orbit = () => mode === "free" || mode === "top";
  let fade = 0.5;
  let frozen = false,
    zoomed = false;
  let zoom = 1;
  const pan = new Vector2(),
    anchor = new Vector2(film.width * 0.5, film.height * 0.5);
  let crop: Crop = { x: 0, y: 0, width: film.width, height: film.height };
  const origin = new Vector3(),
    target = new Vector3();
  const centre = new Vector3();
  const pointer = new Vector2();
  const ray = new Raycaster(),
    plane = new Plane(new Vector3(0, 1, 0));
  const onSheet = (x: number, y: number, z: number) =>
    origin.set(x - L * 0.5, z, W * 0.5 - y);
  function setFree() {
    camera.fov = 33;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const yaw = camera.aspect < 0.95 ? Math.PI / 2 : 0;
    const angle = mode === "top" ? Math.PI / 2 - 0.0001 : 0.93;
    const distance = overview(camera, L, W, yaw, angle);
    controls.target.set(0, 0, 0);
    camera.position.setFromSphericalCoords(distance, Math.PI / 2 - angle, yaw);
    controls.update();
  }
  function size(x: number, y: number, reset = false) {
    if (!x || !y) return;
    width = x;
    height = y;
    const pair = mode === "pair";
    const stack = pair && width < height * 1.25;
    layer.dataset.narrow = String(stack);
    left = pair && !stack ? Math.floor(x / 2) : 0;
    top = pair && stack ? Math.floor(y / 2) : 0;
    w = x - left;
    h = y - top;
    const dims = { width: `${w}px`, height: `${h}px` };
    Object.assign(stage.style, dims, { left: `${left}px`, top: `${top}px` });
    Object.assign(clip.style, dims);
    const dpr = Math.min(window.devicePixelRatio, 2);
    clip.width = Math.round(w * dpr);
    clip.height = Math.round(h * dpr);
    world.resize(w, h);
    if (orbit() && (reset || !zoomed)) setFree();
    invalidate();
  }
  function set(next: CameraMode) {
    mode = shot || next === "top" ? next : "free";
    controls.enabled = orbit() && !frozen;
    clip.hidden = mode === "lens" || orbit();
    clip.style.opacity = mode === "blend" ? String(fade) : "1";
    stage.style.pointerEvents = orbit() ? "auto" : "none";
    layer.dataset.camera = mode;
    pan.set(0, 0);
    zoom = 1;
    zoomed = false;
    size(width, height, true);
  }
  function reframe(point: Vector3, selected: boolean, follow: boolean) {
    if (!shot || !lens) return;
    const aspect = w / h;
    const vertical = lens.pixelY ?? lens.pixel;
    const normal = Math.min(
      2.1 / lens.pixel,
      (1.28 * aspect) / vertical,
      film.width,
      film.height * aspect,
    );
    if (!frozen) {
      if (selected) {
        const px = shot.project(point);
        anchor.copy(px);
      } else anchor.copy(shot.project(centre.set(0, 1.85, 0)));
    }
    let windowWidth = normal;
    if (selected) {
      const distance = Math.max(3, shot.eye.distanceTo(point));
      windowWidth = clamp(
        ((follow ? 11.4 : 32) * aspect) / (distance * vertical),
        Math.min(100, normal),
        normal,
      );
    }
    const cw = clamp(windowWidth * zoom, Math.min(100, normal), normal);
    const ch = cw / aspect;
    const middleX = clamp(anchor.x + pan.x, cw / 2, film.width - cw / 2);
    const middleY = clamp(anchor.y + pan.y, ch / 2, film.height - ch / 2);
    crop = { x: middleX - cw / 2, y: middleY - ch / 2, width: cw, height: ch };
  }
  function original(time: number) {
    if (!ctx || clip.hidden) return;
    if (
      video.readyState < 2 ||
      video.seeking ||
      Math.abs(video.currentTime - time - film.start) > 0.12
    ) {
      ctx.clearRect(0, 0, clip.width, clip.height);
      return;
    }
    const sx = video.videoWidth / film.width,
      sy = video.videoHeight / film.height;
    ctx.drawImage(
      video,
      crop.x * sx,
      crop.y * sy,
      crop.width * sx,
      crop.height * sy,
      0,
      0,
      clip.width,
      clip.height,
    );
  }
  function screen(x: number, y: number, z = 0) {
    const p = onSheet(x, y, z);
    if (!orbit() && shot) {
      const pixel = shot.project(p);
      return {
        x: left + (w * (pixel.x - crop.x)) / crop.width,
        y: top + (h * (pixel.y - crop.y)) / crop.height,
        seen: true,
      };
    }
    const s = p.project(camera);
    return {
      x: ((s.x + 1) * w) / 2,
      y: ((1 - s.y) * h) / 2,
      seen: s.z < 1 && s.z > -1,
    };
  }
  function toRink(x: number, y: number, z = 0) {
    if (!orbit() && shot) {
      const u = crop.x + ((x - left) / w) * crop.width,
        v = crop.y + ((y - top) / h) * crop.height;
      ray.set(shot.eye, shot.ray(u, v));
    } else
      ray.setFromCamera(pointer.set((2 * x) / w - 1, 1 - (2 * y) / h), camera);
    plane.constant = -z;
    const at = ray.ray.intersectPlane(plane, origin);
    return at ? { x: at.x + L / 2, y: W / 2 - at.z } : null;
  }
  set("free");
  return {
    world,
    size,
    get mode() {
      return mode;
    },
    set,
    orbit,
    screen,
    toRink,
    fade(value: number) {
      fade = value;
      clip.style.opacity = String(value);
    },
    drag(on: boolean) {
      frozen = on;
      controls.enabled = orbit() && !on;
    },
    look(x: number, y: number) {
      if (orbit()) return;
      pan.x = clamp(pan.x - (x * crop.width) / w, -film.width, film.width);
      pan.y = clamp(pan.y - (y * crop.height) / h, -film.height, film.height);
      invalidate();
    },
    widen(k: number) {
      zoom = clamp(zoom * k, 0.035, 5);
      invalidate();
    },
    render(
      frame: Picture,
      time: number,
      point: { x: number; y: number } | null,
      follow: boolean,
    ) {
      if (point && !frozen) target.copy(onSheet(point.x, point.y, 2.6));
      let labels: ReturnType<typeof world.draw>;
      if (!orbit()) {
        if (zoomed !== follow) {
          pan.set(0, 0);
          zoom = 1;
        }
        reframe(target, !!point, follow);
        world.draw(frame, target, crop);
        original(time);
      } else {
        if (follow && !frozen) {
          if (!zoomed)
            camera.position
              .set(
                mode === "top" ? 0 : 9,
                mode === "top" ? 46 : 4.9,
                mode === "top" ? 0.01 : 12,
              )
              .multiplyScalar(Math.max(1, (0.91 * h) / w))
              .add(target);
          else camera.position.add(target).sub(controls.target);
          controls.target.copy(target);
          controls.update();
        } else if (!follow && zoomed) setFree();
        labels = world.draw(frame, controls.target);
      }
      zoomed = follow;
      return labels;
    },
    dispose() {
      controls.dispose();
      world.dispose();
    },
  };
}
