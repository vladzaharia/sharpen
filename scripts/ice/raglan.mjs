import { Float32BufferAttribute, Vector3 } from "three";
import { clamp, smooth } from "./loft.mjs";

const mix = (a, b, t) => a + t * (b - a);
const position = (geo, i) =>
  new Vector3().fromBufferAttribute(geo.attributes.position, i);
const blend = (arm, w) => ({ [arm]: w, chest: 1 - w });

// Each UV island is indexed separately. Shared edge positions, normals and
// weights keep the sleeve seam closed while the arm swings forward.
function joinNormals(a, i, b, j) {
  const n = new Vector3().fromBufferAttribute(a, i);
  n.add(new Vector3().fromBufferAttribute(b, j)).normalize();
  a.setXYZ(i, n.x, n.y, n.z);
  b.setXYZ(j, n.x, n.y, n.z);
}
function closeIsland(g, width) {
  g.computeVertexNormals();
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i += width + 1) joinNormals(n, i, n, i + width);
}

// Discard unused vertices from the two cutouts before batching the garment.
function compact(g) {
  const used = [...new Set(g.index.array)];
  const indices = new Map(used.map((i, k) => [i, k]));
  for (const [name, a] of Object.entries(g.attributes)) {
    const next = new Float32BufferAttribute(
      new Float32Array(used.length * a.itemSize),
      a.itemSize,
    );
    for (const [k, i] of used.entries()) next.copyAt(k, a, i);
    g.setAttribute(name, next);
  }
  g.setIndex(Array.from(g.index.array, (i) => indices.get(i)));
  return used;
}

export function cutRaglan(body, levels, width, bodyWeights, goalie) {
  const lower = levels.findIndex(([y]) => y === 1.297);
  const upper = levels.findIndex(([y]) => y === 1.531);
  const radius = width === 24 ? 2 : 6;
  const steps = 4 * radius + 2 * (upper - lower);
  const row = width + 1,
    mid = width / 2;
  const idx = (r, i) => r * row + i;
  const { position: p, color: c } = body.attributes;
  const quads = [];
  // Open two armholes. Bias their outermost columns toward the collar while
  // preserving the atlas centre, where the crest and back number sit.
  for (let r = 0; r < levels.length; r++) {
    const [y, , depth, z0] = levels[r];
    for (let i = 0; i <= width; i++) {
      const k = idx(r, i),
        d = Math.min(i, Math.abs(mid - i), width - i);
      if (i < width && r + 1 < levels.length) {
        const cut =
          r >= lower &&
          r < upper &&
          (i < radius ||
            i >= width - radius ||
            (i >= mid - radius && i < mid + radius));
        if (!cut) quads.push(k, k + 1, k + row + 1, k, k + row + 1, k + row);
      }
      if (y < 1.16 || y > 1.535) continue;
      const t = Math.max(0, (d - radius) / (width / 4 - radius));
      const curve =
        (1 - smooth(0, 0.98, t)) *
        smooth(1.24, 1.46, y) *
        (1 - 0.75 * smooth(1.469, 1.532, y));
      const side = smooth(1.16, 1.28, y) * (1 - smooth(1.34, 1.45, y));
      const reduction = 0.033 * curve + 0.019 * side * (1 - t) ** 2;
      const x = p.getX(k) - Math.sign(p.getX(k)) * reduction;
      const z = p.getZ(k) - z0;
      const sag = r === lower ? 0.009 * (1 - clamp(d / radius) ** 2) : 0;
      const collar =
        0.008 *
        smooth(0.048, 0.105, Math.abs(x)) *
        (1 - smooth(0.113, 0.167, Math.abs(x))) *
        smooth(1.417, 1.51, y) *
        smooth(0.045, 0.101, z);
      p.setXYZ(
        k,
        x,
        p.getY(k) - sag,
        z0 +
          z +
          Math.sign(z) * curve * depth * 0.16 * clamp(d / radius) -
          collar,
      );
    }
    p.copyAt(r * row + width, p, r * row);
  }
  body.setIndex(quads);
  // Finish the spine-to-chest blend lower at the ribs. The remaining
  // influence can then follow the upper arm without a third joint.
  const torso = (x, y, z, fitted) => {
    if (y < 1.19 || Math.abs(x) < 0.072) return bodyWeights(x, y, z);
    const arm = x < 0 ? "upperR" : "upperL";
    const end = mix(1.354, 1.245, smooth(0.072, 0.147, Math.abs(x)));
    if (y < end) {
      const t = smooth(1.19, end, y);
      return { spine: 1 - t, chest: t };
    }
    const w =
      smooth(end, end + 0.085, y) *
      smooth(0.094, 0.247, Math.abs(x)) *
      (0.61 - 0.47 * smooth(1.425, 1.527, y));
    return blend(arm, fitted ?? w);
  };
  const shoulders = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const w = torso(...position(body, i).toArray());
    shoulders[i] = w.upperL ?? w.upperR ?? 0;
  }
  const arms = [];
  function sleeve(g, rows, arm, sign, original) {
    const center = sign > 0 ? mid : width;
    const seam = [];
    // The first and last stations meet under the arm, the midpoint sits on
    // the padded shoulder. Both ends use the same winding as the arm tube.
    for (let i = 0; i < radius; i++) seam.push(idx(lower, center - i));
    for (let j = lower; j < upper; j++) seam.push(idx(j, center - radius));
    for (let i = -radius; i < radius; i++)
      seam.push(idx(upper, i >= 0 ? (center % width) + i : center + i));
    for (let j = upper; j > lower; j--)
      seam.push(idx(j, (center % width) + radius));
    for (let i = radius; i >= 0; i--)
      seam.push(idx(lower, (center % width) + i));
    // Fold the cloth under the arm, keeping the printed outer panel broad.
    const start = rows.findIndex(([y]) => y === 1.232),
      last = rows.length - 1;
    const at = (r, i) => r * (steps + 1) + i;
    const { position: v, color, uv } = g.attributes;
    const influence = new Float32Array(v.count).fill(1);
    for (const [i, j] of seam.entries()) {
      const target = position(body, j);
      const outer = 1 - Math.abs((i / steps) * 2 - 1);
      const top = smooth(0.35, 0.685, outer);
      const span = 1.554 - rows[start][0];
      const reach = clamp((target.y - rows[start][0]) / span);
      const armWeight = shoulders[j];
      let length = 0;
      const gusset = 1 - smooth(0.02, 0.51, outer);
      for (let r = 0; r <= start; r++) {
        const k = at(r, i);
        const offset =
          sign *
          (goalie ? 0.106 : 0.083) *
          smooth(1.087, 1.232, rows[r][0]) *
          gusset;
        v.setX(k, v.getX(k) + offset);
      }
      const anchor = position(g, at(start, i));
      for (let r = start + 1; r <= last; r++) {
        const k = at(r, i),
          y = rows[r][0],
          orig = position(g, k);
        const s = clamp((y - rows[start][0]) / span);
        const high = clamp((y - 1.447) / 0.107);
        const wrap = mix(
          s,
          smooth(0, 1, high) * 0.64 + high * high * 0.36,
          top,
        );
        const elevation = s ** Math.min(8, 0.97 / (1 - reach));
        const arch =
          top *
          (0.022 * smooth(1.318, 1.45, y) +
            0.02 * Math.exp(-(((y - 1.51) / 0.056) ** 2))) *
          (1 - smooth(1.513, 1.554, y));
        const now = orig.clone().lerp(target, wrap);
        now.y =
          y + (target.y - 1.554) * elevation + arch + (orig.y - y) * (1 - s);
        const under = anchor.clone().lerp(target, s);
        under.x += sign * 0.029 * Math.sin(Math.PI * s);
        under.z +=
          Math.sign(anchor.z) *
          0.015 *
          Math.sin(Math.PI * s) *
          smooth(0.12, 0.48, outer);
        now.lerp(under, 1 - smooth(0.32, 0.56, outer));
        if (r === last) now.copy(target);
        v.setXYZ(k, now.x, now.y, now.z);
        length += now.distanceTo(position(g, at(r - 1, i)));
        influence[k] = length;
        const shade = mix(color.getX(k), c.getX(j), smooth(0.65, 1, s));
        color.setXYZ(k, shade, shade, shade);
        // The shoulder stripe ends at the yoke. Keep the numbers below it.
        const tuck =
          (1 - smooth(1.386, 1.49, target.y)) * smooth(1.31, 1.554, y);
        uv.setY(k, uv.getY(k) + 0.11 * tuck);
      }
      for (let r = start + 1; r <= last; r++) {
        const k = at(r, i);
        // Blend by distance along the cloth and replace volume lost to
        // linear skinning over the convex shoulder pad.
        const armShare = mix(
          1,
          armWeight,
          smooth(0.09 + 0.24 * top, 1, influence[k] / length),
        );
        const inflate =
          r === last
            ? 0
            : 0.095 *
              top *
              4 *
              armShare *
              (1 - armShare) *
              smooth(0, 0.27, 1 - influence[k] / length);
        influence[k] = armShare;
        v.setX(k, v.getX(k) + (v.getX(k) - sign * 0.2) * inflate);
        v.setY(k, v.getY(k) + (v.getY(k) - 1.46) * inflate);
        v.setZ(k, v.getZ(k) * (1 + inflate));
      }
    }
    fair(
      body,
      shoulders,
      width,
      g,
      influence,
      at(start + 1, 0),
      sign,
      seam,
      at(last, 0),
    );
    closeIsland(g, steps);
    arms.push({
      g,
      weights: (x, y, _z, i) =>
        i < at(start + 1, 0) ? original(x, y) : blend(arm, influence[i]),
      seam,
      offset: at(last, 0),
      sign,
    });
  }
  function finish(add) {
    closeIsland(body, width);
    for (const { g, seam, offset, sign } of arms) {
      for (let i = 0; i < steps; i++) {
        const j = seam[i],
          k = offset + i;
        joinNormals(body.attributes.normal, j, g.attributes.normal, k);
        if (sign < 0 && i === 0)
          body.attributes.normal.copyAt(
            idx(lower, 0),
            body.attributes.normal,
            j,
          );
        if (sign < 0 && i === steps / 2)
          body.attributes.normal.copyAt(
            idx(upper, width),
            body.attributes.normal,
            j,
          );
        if (!i)
          g.attributes.normal.copyAt(offset + steps, g.attributes.normal, k);
      }
    }
    const used = compact(body);
    add(null, "sweater", body, (x, y, z, i) =>
      torso(x, y, z, shoulders[used[i]]),
    );
    for (const { g, weights } of arms) add(null, "sweater", g, weights);
  }
  return { steps, sleeve, finish };
}

// Relax the upper panels across the seam. Work on a shared graph while
// retaining separate UV coordinates at each cut. Pin the collar and elbow.
function fair(
  body,
  shoulders,
  width,
  sleeve,
  influence,
  start,
  sign,
  seam,
  offset,
) {
  const points = [],
    low = width === 24,
    steps = seam.length - 1;
  const torsoIndex = (i) => (i % (width + 1) === width ? i - width : i);
  function vertex(g, i) {
    if (g === body) return torsoIndex(i);
    const j = i % (steps + 1) === steps ? i - steps : i;
    return j >= offset
      ? torsoIndex(seam[j - offset])
      : body.attributes.position.count + j;
  }
  for (const [g, weights] of [
    [body, shoulders],
    [sleeve, influence],
  ]) {
    const p = g.attributes.position;
    const ids = Array.from({ length: p.count }, (_, i) => {
      const q = position(g, i);
      const x = sign * q.x;
      if (x < 0.057 || q.y < 1.195) return null;
      const key = vertex(g, i);
      if (!points[key]) {
        const fit =
          smooth(0.071, 0.156, x) *
          smooth(1.225, 1.278, q.y) *
          (1 - 0.75 * smooth(0.238, 0.3, x));
        points[key] = {
          q,
          rate: fit,
          w: weights[i],
          copy: [],
          links: new Set(),
          sum: new Vector3(),
        };
      }
      const v = points[key];
      if (g === sleeve && i < start) v.rate = 0;
      v.copy.push({ p, i, weights });
      return v;
    });
    const index = g.index.array;
    for (let i = 0; i < index.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const a = ids[index[i + j]],
          b = ids[index[i + ((j + 1) % 3)]];
        if (a && b) {
          a.links.add(b);
          b.links.add(a);
        }
      }
    }
  }
  const active = points.filter((v) => v.rate && v.links.size);
  for (let cycle = 0; cycle < (low ? 3 : 13); cycle++) {
    for (const v of active) {
      v.sum.set(0, 0, 0);
      v.sumW = 0;
      for (const q of v.links) {
        v.sum.add(q.q);
        v.sumW += q.w;
      }
    }
    for (const v of active) {
      v.q.lerp(
        v.sum.multiplyScalar(1 / v.links.size),
        v.rate * (low ? 0.31 : 0.47),
      );
      v.w = mix(v.w, v.sumW / v.links.size, v.rate * 0.54);
    }
  }
  for (const v of active)
    for (const { p, i, weights } of v.copy) {
      p.setXYZ(i, v.q.x, v.q.y, v.q.z);
      weights[i] = v.w;
    }
}
