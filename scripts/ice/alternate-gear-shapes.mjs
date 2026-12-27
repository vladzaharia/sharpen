import { loft, mix, ring, round, samples, sweep } from "./gear-geometry.mjs";

export const tau = 2 * Math.PI;

/** A soft leather roll or vinyl cushion, with a flattened contact underneath. */
export function cushion([x, y, z], [w, h, d], n, power = 0.87) {
  const divisions = Math.max(4, 2 * Math.round(n / 4));
  return loft(
    samples(divisions + 1, (i) => {
      const a = (i / divisions - 0.5) * 3.05;
      const r = Math.cos(a) ** power;
      return ring(n, (b) => [
        x + r * w * round(Math.sin(b), power),
        y + h * round(Math.sin(a), power),
        z + r * d * round(Math.cos(b), power),
        0.84 + 0.16 * Math.sin(a),
      ]);
    }),
    true,
    true,
  );
}

// Short raised dashes along the traced leather seam. The pitch does not
// depend on how densely the seam has been sampled.
export function stitching(
  put,
  path,
  pitch = 10,
  width = 0.95,
  paint = "cream",
) {
  let offset = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i];
    const length = Math.hypot(...b.map((x, j) => x - a[j]));
    const point = (d) => a.map((x, j) => mix(x, b[j], d / length));
    while (offset < length) {
      const end = Math.min(length, offset + 0.57 * pitch);
      if (end - offset > width)
        put(paint, sweep([point(offset), point(end)], width, 4));
      offset += pitch;
    }
    offset -= length;
  }
}
