// Cross-sections in millimetres. Each point can also carry baked contact shade.
// Keep the seams indexed and smooth, except where an end cap meets a side.
import { BufferGeometry, Float32BufferAttribute, Vector3 } from "three";

export const samples = (n, at) => Array.from({ length: n }, (_, i) => at(i));
export const ring = (n, at) => samples(n, (i) => at((2 * Math.PI * i) / n));
export const mix = (a, b, t) => a + t * (b - a);
export const round = (x, power) => Math.sign(x) * Math.abs(x) ** power;

export function loft(rows, wrap = true, cap = false) {
  const vertices = [];
  const colors = [];
  const indices = [];
  const length = rows[0].length;
  const point = ([x, y, z, shade = 1]) => {
    colors.push(shade, shade, shade);
    vertices.push(x / 1000, y / 1000, z / 1000);
  };
  for (const [j, row] of rows.entries()) {
    row.forEach(point);
    if (!j) continue;
    for (let i = 0; i < length - (wrap ? 0 : 1); i++) {
      const a = (j - 1) * length + i;
      const b = (j - 1) * length + ((i + 1) % length);
      indices.push(a, b, a + length, b, b + length, a + length);
    }
  }
  if (cap) {
    for (const end of cap === "end"
      ? [rows.at(-1)]
      : [rows[0].toReversed(), rows.at(-1)]) {
      const start = vertices.length / 3;
      end.forEach(point);
      for (let i = 1; i < length - 1; i++)
        indices.push(start, start + i, start + i + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute("position", new Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** A vertical loft. A section gives y, half-width, toe and heel depths, and shade. */
export function shell(rows, sides, power = 1, cap = true) {
  return loft(
    rows.map(([y, radius, front, back, shade]) =>
      ring(sides, (a) => [
        radius * round(Math.sin(a), power),
        y,
        (front + back + (front - back) * round(Math.cos(a), power)) / 2,
        shade,
      ]),
    ),
    true,
    cap,
  );
}

// Pass the first cross-section's main axis down the line with no sudden roll.
// Round cables, flat straps and padded fingers share this construction.
export function sweep(
  path,
  width,
  sides = 5,
  axis = [0, 1, 0],
  depth = width,
  power = 1,
  cap = false,
) {
  const across = new Vector3(...axis);
  const rows = path.map(([x, y, z, scale = 1, shade], i) => {
    const center = new Vector3(x, y, z);
    const next = new Vector3(...path[Math.min(i + 1, path.length - 1)]);
    const prev = new Vector3(...path[Math.max(0, i - 1)]);
    const direction = next.sub(prev).normalize();
    if (Math.abs(direction.dot(across)) > 0.999) {
      if (Math.abs(direction.z) < 0.9) across.set(0, 0, 1);
      else across.set(1, 0, 0);
    }
    const up = new Vector3().crossVectors(direction, across).normalize();
    across.crossVectors(up, direction);
    return ring(sides, (a) => [
      ...center
        .clone()
        .addScaledVector(across, scale * width * round(Math.cos(a), power))
        .addScaledVector(up, scale * depth * round(Math.sin(a), power))
        .toArray(),
      shade,
    ]);
  });
  return loft(rows, true, cap);
}

/** A rounded, edge-bound block between two ends. */
export function pad(start, end, width, depth, axis, sides = 12, bevel = 4) {
  const delta = new Vector3(...end).sub(new Vector3(...start));
  const t = Math.min(0.35, bevel / delta.length());
  const at = (f) => start.map((x, i) => mix(x, end[i], f));
  return sweep(
    [[...start, 0.81, 0.75], at(t), at(1 - t), [...end, 0.81, 0.8]],
    width,
    sides,
    axis,
    depth,
    0.42,
    true,
  );
}

/** The same left-hand piece also serves its opposite, with outward winding. */
export function reflect(geometry) {
  geometry.scale(-1, 1, 1);
  const order = geometry.index.array;
  for (let i = 0; i < order.length; i += 3) {
    const a = order[i];
    order[i] = order[i + 1];
    order[i + 1] = a;
  }
  return geometry;
}
