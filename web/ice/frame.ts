import type { PerspectiveCamera } from "three";

/** The controls float over the ice. Fit the play between them, then extend
 * that same perspective to the edges of the screen behind the controls. */
export type IceFrame = { x: number; y: number; w: number; h: number };

export function available(guide: HTMLElement | null): IceFrame | undefined {
  if (!guide || guide.clientHeight < 50 || guide.clientWidth < 50) return;
  return {
    x: guide.offsetLeft,
    y: guide.offsetTop,
    w: guide.clientWidth,
    h: guide.clientHeight,
  };
}

export function fillScreen(
  camera: PerspectiveCamera,
  width: number,
  height: number,
  frame?: IceFrame,
) {
  if (frame) {
    camera.setViewOffset(frame.w, frame.h, -frame.x, -frame.y, width, height);
  } else {
    camera.aspect = width / height;
    camera.clearViewOffset();
  }
}

/** Fit every anchor and helmet inside the four edges of a perspective
 * camera. Solve for the nearest possible camera distance in one pass.
 * Inline drills also need room for the sloped edge of their ruler. */
export function fitPlay(
  points: readonly { x: number; z: number; height: number }[],
  { w, h }: { w: number; h: number },
  yaw: number,
  pitch: number,
  fov: number,
  slope = 0,
) {
  const sx = Math.sin(yaw);
  const sz = Math.cos(yaw);
  const down = Math.sin(pitch);
  const back = Math.cos(pitch);
  const spread = Math.tan((fov * Math.PI) / 360);
  const limitX = spread * Math.max(0.2, (w - 28) / h);
  const limitY = spread * Math.max(0.25, (h - w * slope - 50) / h);
  let left = Infinity,
    right = -Infinity;
  let low = Infinity,
    high = -Infinity;
  for (const { x: px, z: pz, height } of points) {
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
  const distance = Math.max((right - left) / limitX, (high - low) / limitY) / 2;
  const center = (left + right) * 0.5;
  const rise = (high + low) * 0.5 + center * slope;
  const target: [number, number, number] = [
    center * sz - rise * down * sx,
    rise * back,
    -center * sx - rise * down * sz,
  ];
  const direction: [number, number, number] = [sx * back, down, sz * back];
  return { target, direction, distance };
}
