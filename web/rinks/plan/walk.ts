import type { Point } from "../maps/model";

/** A number that goes the way in, and what is walked of it as a solid line. */
export class Walk {
  at = 0;
  private frame = 0;

  constructor(private readonly map: HTMLElement) {}

  /** Another place in the picture: the next walk starts at its start. */
  reset() {
    this.stop();
    this.at = 0;
    const walker = this.map.querySelector<HTMLElement>(".rinks-plan__walker");
    if (walker) walker.hidden = true;
    const done = this.map.querySelector<SVGPathElement>(".rinks-plan__done");
    done?.style.removeProperty("visibility");
    done?.style.removeProperty("stroke-dasharray");
  }

  stop() {
    cancelAnimationFrame(this.frame);
  }

  private stand(part: number, tell?: (part: number) => void) {
    const { map } = this;
    const way = map.querySelector<SVGPathElement>(".rinks-plan__way");
    const done = map.querySelector<SVGPathElement>(".rinks-plan__done");
    const walker = map.querySelector<HTMLElement>(".rinks-plan__walker");
    const matrix = way?.getCTM();
    if (!way || !done || !walker || !matrix) return;
    const { x, y } = way.getPointAtLength(way.getTotalLength() * part);
    const spot = new DOMPoint(x, y).matrixTransform(matrix);
    const [left, top]: Point = [
      (100 * spot.x) / map.offsetWidth,
      (100 * spot.y) / map.offsetHeight,
    ];
    walker.hidden = false;
    walker.style.left = `${left}%`;
    walker.style.top = `${top}%`;
    done.style.strokeDasharray = `${part} 2`;
    done.style.visibility = part < 0.01 ? "hidden" : "visible";
    this.at = part;
    tell?.(part);
  }

  /** Goes on from where it stands. False where the drawing knows no way. */
  to(
    end: number,
    still: boolean,
    { from = this.at, tell }: WalkOptions = {},
  ): boolean {
    const way = this.map.querySelector<SVGPathElement>(".rinks-plan__way");
    if (!way) return false;
    this.stop();
    if (still) {
      this.stand(end, tell);
      return true;
    }
    const ms = Math.min(
      2600,
      420 + way.getTotalLength() * Math.abs(end - from) * 3.2,
    );
    const start = performance.now();
    const go = (now: number) => {
      if (!this.map.isConnected) return;
      const part = Math.min(1, Math.max(0, (now - start) / ms));
      const eased = part < 0.5 ? 2 * part * part : 1 - (-2 * part + 2) ** 2 / 2;
      this.stand(from + (end - from) * eased, tell);
      if (part < 1) this.frame = requestAnimationFrame(go);
    };
    this.stand(from, tell);
    this.frame = requestAnimationFrame(go);
    return true;
  }
}
export type WalkOptions = { from?: number; tell?: (part: number) => void };
