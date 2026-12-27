// Cross sections run from the bottom up. Split the UV seam, but keep its normals continuous.
import { BufferGeometry, Float32BufferAttribute, Vector3 } from "three";

export const clamp = (t, min = 0, max = 1) => Math.min(max, Math.max(min, t));
export const smooth = (lo, hi, t) => {
  const x = clamp((t - lo) / (hi - lo));
  return x * x * (3 - 2 * x);
};
export const pow = (x, p) => Math.sign(x) * Math.abs(x) ** p;

export function loft(sections, steps, point) {
  const pos = [],
    uv = [],
    color = [],
    triangles = [];
  for (const [i, row] of sections.entries()) {
    for (let j = 0; j <= steps; j++) {
      const t = j / steps;
      const { xyz, st = [0, 0], shade = 1 } = point(row, t, i);
      pos.push(...xyz);
      uv.push(...st);
      color.push(shade, shade, shade);
      if (!i || !j) continue;
      const d = i * (steps + 1) + j;
      const b = d - steps - 1;
      triangles.push(b - 1, b, d, b - 1, d, d - 1);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  geo.setAttribute("color", new Float32BufferAttribute(color, 3));
  geo.setIndex(triangles);
  geo.computeVertexNormals();
  const n = geo.attributes.normal;
  for (let i = 0; i < sections.length; i++) {
    const a = i * (steps + 1),
      b = a + steps;
    const mean = new Vector3()
      .fromBufferAttribute(n, a)
      .add(new Vector3().fromBufferAttribute(n, b))
      .normalize();
    for (const k of [a, b]) n.setXYZ(k, mean.x, mean.y, mean.z);
  }
  return geo;
}

/** Smooth intermediate sections through the landmarks of a garment. */
export function refine(rows, divisions) {
  const sections = [];
  for (let i = 0; i < rows.length - 1; i++) {
    const b = rows[i],
      c = rows[i + 1],
      a = rows[i - 1] ?? b,
      d = rows[i + 2] ?? c;
    sections.push(b);
    const count = c[0] - b[0] > 0.023 ? divisions : 1;
    for (let j = 1; j < count; j++) {
      const u = j / count;
      sections.push(
        b.map((v, n) => {
          const end = c[n];
          if (!n) return v + (end - v) * u;
          const span = c[0] - b[0];
          const m1 = (span * (end - a[n])) / (c[0] - a[0]),
            m2 = (span * (d[n] - v)) / (d[0] - b[0]);
          return (
            v +
            (end - v) * u * u * (3 - 2 * u) +
            u * (1 - u) * ((1 - u) * m1 - u * m2)
          );
        }),
      );
    }
  }
  return [...sections, rows.at(-1)];
}
