import type { Drawing, Layout, Point } from "../maps/model";

/** Where the picture stands in its window. Everything here is measured, so none of it is state. */

export type SceneKind = "region" | "floor" | "aerial" | "streets";
type Size = { w: number; h: number };
export type Eye = { x: number; y: number };

const slope = (box: HTMLElement) =>
  Number.parseFloat(getComputedStyle(box).getPropertyValue("--tan")) || 0;

const inset = (box: HTMLElement) =>
  Number.parseFloat(getComputedStyle(box).getPropertyValue("--clear")) || 0;

/** An aerial picture covers its window: it is 1093 by 800, laid behind the drawing. */
export function shotOf({ width, height }: Drawing): Size {
  const k = Math.max(width / 1093, height / 800);
  return { w: 1093 * k, h: 800 * k };
}

/** The room above the cut. */
function room(box: HTMLElement): Size {
  return {
    w: box.clientWidth,
    h: Math.max(120, box.clientHeight - box.clientWidth * slope(box) * 0.86),
  };
}

export function scaleOf(box: HTMLElement, drawing: Drawing, kind: SceneKind) {
  const { w, h } = room(box);
  const { width, height } = drawing;
  if (kind === "region")
    // Every flag stands clear of the cut, and the water runs on to it.
    return Math.min(
      (w / width) * (w < 640 ? 1.03 : 1.09),
      w < 420 ? (h - 20) / 930 : box.clientHeight / 1005,
    );
  // A floor never starts at the very edge of its field.
  const high = kind === "floor" ? h - (w < 560 ? 8 : 36) : h;
  // Beside the pane the right end is cut as well.
  const clear = kind === "floor" ? inset(box) : 0;
  const k = Math.min((w - clear) / width, high / height);
  if (kind !== "aerial") return k;
  const shot = shotOf(drawing);
  const cover = Math.max(
    w / shot.w,
    (box.clientHeight + w * slope(box) * 0.9) / shot.h,
  );
  return Math.max(k, Math.min(k * 1.8, cover));
}

export const choose = (
  box: HTMLElement,
  pair: Layout<Drawing>,
  kind: SceneKind,
  tall?: boolean,
): keyof Layout<Drawing> =>
  scaleOf(box, pair.narrow, kind) * (tall ? 1.8 : 1) >=
  scaleOf(box, pair.wide, kind)
    ? "narrow"
    : "wide";

export class Camera {
  scale = 1;
  eye: Eye = { x: 0.5, y: 0.5 };
  private frame = 0;
  private whole = true;

  constructor(
    readonly box: HTMLElement,
    readonly view: HTMLElement,
    readonly map: HTMLElement,
    readonly drawing: Drawing,
    readonly kind: SceneKind,
    private readonly rested: (fitted: boolean) => void,
  ) {}

  get least() {
    return scaleOf(this.box, this.drawing, this.kind);
  }
  get most() {
    return this.least * 4;
  }
  get fitted() {
    return this.scale <= this.least * 1.02;
  }

  stop() {
    cancelAnimationFrame(this.frame);
  }

  put() {
    const { box, map, view, scale, eye, kind } = this;
    const { w, h } = room(box);
    const width = this.drawing.width * scale;
    const height = this.drawing.height * scale;
    const region = kind === "region";
    map.style.width = `${width}px`;
    map.style.height = `${height}px`;
    map.style.setProperty("--u", `${scale}px`);
    map.style.setProperty("--s", scale.toFixed(4));
    map.style.marginLeft = `${Math.max(0, (w - width) / 2)}px`;
    map.style.marginTop = region ? "" : `${Math.max(0, (h - height) / 2)}px`;
    map.style.marginBottom = region
      ? ""
      : `${Math.max(0, box.clientHeight - h)}px`;
    this.whole = this.fitted;
    view.scrollTo(
      region && width <= w ? 0 : eye.x * width - w / 2,
      eye.y * height - h / 2,
    );
    view.toggleAttribute(
      "data-loose",
      (!region && width > w + 2) || height > box.clientHeight + 2,
    );
  }

  /** What the eye rests on after a finger moved the picture. */
  read() {
    const { box, view, scale } = this;
    const { w, h } = room(box);
    const width = this.drawing.width * scale;
    const height = this.drawing.height * scale;
    this.eye = {
      x: width <= w ? 0.5 : (view.scrollLeft + w / 2) / width,
      y: height <= h ? 0.5 : (view.scrollTop + h / 2) / height,
    };
  }

  look(scale: number, eye: Eye, ms = 0) {
    this.stop();
    const from = { scale: this.scale, eye: this.eye };
    const go = (part: number) => {
      const e = 1 - (1 - part) ** 3;
      this.scale = from.scale + (scale - from.scale) * e;
      this.eye = {
        x: from.eye.x + (eye.x - from.eye.x) * e,
        y: from.eye.y + (eye.y - from.eye.y) * e,
      };
      this.put();
      if (part === 1) this.rested(this.fitted);
    };
    if (!ms) return go(1);
    const start = performance.now();
    const tick = (now: number) => {
      const part = Math.min(1, Math.max(0, (now - start) / ms));
      go(part);
      if (part < 1) this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  near(ms = 0) {
    const region = this.kind === "region";
    this.look(
      this.least,
      region
        ? { x: this.box.clientWidth < 640 ? 0 : 0.9, y: 0 }
        : { x: 0.5, y: 0.5 },
      ms,
    );
  }

  /** The window changed its size. A whole picture stays whole; a near one keeps
   * its scale and what is in its middle. */
  resize() {
    if (this.whole) return this.near();
    this.look(Math.min(this.most, Math.max(this.least, this.scale)), this.eye);
  }

  /** Closer or further off. The first step goes to what is chosen. */
  zoom(by: 1 | -1, chosen: Eye | null, ms: number) {
    this.read();
    const to = Math.min(
      this.most,
      Math.max(this.least, this.scale * (by > 0 ? 1.5 : 1 / 1.5)),
    );
    if (to <= this.least * 1.02) return this.near(ms);
    this.look(to, by > 0 && this.fitted && chosen ? chosen : this.eye, ms);
  }

  /** Two fingers. */
  pinch(scale: number) {
    this.read();
    this.scale = Math.min(this.most, Math.max(this.least, scale));
    this.put();
  }

  settle() {
    this.rested(this.fitted);
  }

  /** A point of the drawing, in pixels of the window. */
  spot([x, y]: Point): Point {
    const map = this.map.getBoundingClientRect();
    const box = this.box.getBoundingClientRect();
    return [
      map.left - box.left + x * this.scale,
      map.top - box.top + y * this.scale,
    ];
  }
}
