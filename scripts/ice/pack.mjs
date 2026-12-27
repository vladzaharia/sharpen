// node scripts/ice/pack.mjs <directory of the four bound player GLBs>
// GLB loading and simplification live here so the viewer needs no model loader,
// meshopt WASM or runtime processing of the source art.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { MeshoptSimplifier } from "three/addons/libs/meshopt_simplifier.module.js";
import { JOINTS, meshHeader, ZONES } from "../../web/ice/assets.ts";

const input = process.argv[2];
assert(
  input,
  "Supply the directory containing skater- and goalie-{pro,playbook}.glb",
);
const destination = new URL("../../web/ice/assets/", import.meta.url);

function load(look, role) {
  const bytes = readFileSync(join(input, `${role}-${look}.glb`));
  assert.equal(bytes.toString("ascii", 0, 4), "glTF");
  assert.equal(bytes.readUInt32LE(4), 2);
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  const end = 20 + bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.toString("utf8", 20, end));
  const bin = bytes.subarray(end + 8);
  const meta = gltf.scenes[0].extras;
  assert.equal(meta.role, role);
  assert.equal(meta.style, look);
  assert.equal(meta.basis, "metres, Y up, Z forward");
  assert.equal(gltf.skins.length, 1);
  const skin = gltf.skins[0];
  const rig = JOINTS.slice(0, role === "skater" ? 38 : 42);
  assert.deepEqual(
    skin.joints.map((i) => gltf.nodes[i].name),
    rig,
  );

  // The source skins have one uncompressed, tightly packed accessor per view.
  const accessor = (id, type, allowed) => {
    const a = gltf.accessors[id];
    const v = gltf.bufferViews[a.bufferView];
    const T = {
      5121: Uint8Array,
      5123: Uint16Array,
      5125: Uint32Array,
      5126: Float32Array,
    }[a.componentType];
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    assert(
      a.type === type && allowed.includes(T) && !a.sparse && !a.byteOffset,
    );
    assert(
      !v.buffer &&
        (!v.byteStride || v.byteStride === width * T.BYTES_PER_ELEMENT),
    );
    assert.equal(v.byteLength, a.count * width * T.BYTES_PER_ELEMENT);
    return new T(
      bin.buffer,
      bin.byteOffset + (v.byteOffset ?? 0),
      a.count * width,
    );
  };
  const inverse = accessor(skin.inverseBindMatrices, "MAT4", [Float32Array]);
  assert(inverse.length === rig.length * 16 && inverse.every(Number.isFinite));
  const vertices = [];
  const groups = {
    body: [],
    stickFinish: [],
    visor: [],
    shell: [],
    steel: [],
    equipment: [],
  };
  for (const mesh of gltf.meshes) {
    for (const { attributes: a, indices, material, mode } of mesh.primitives) {
      const name = gltf.materials[material].name;
      const zone = ZONES.indexOf(name);
      assert(mode === 4 && zone >= 0);
      const position = accessor(a.POSITION, "VEC3", [Float32Array]);
      const normal = accessor(a.NORMAL, "VEC3", [Float32Array]);
      const color =
        a.COLOR_0 === undefined
          ? null
          : accessor(a.COLOR_0, "VEC4", [Uint8Array]);
      const uv =
        zone === 0 ? accessor(a.TEXCOORD_0, "VEC2", [Uint16Array]) : null;
      const joints = accessor(a.JOINTS_0, "VEC4", [Uint16Array]);
      const weights = accessor(a.WEIGHTS_0, "VEC4", [Uint8Array, Float32Array]);
      const offset = vertices.length;
      for (let i = 0; i < position.length / 3; i++) {
        const w = Array.from(weights.subarray(i * 4, i * 4 + 4), (v) =>
          weights instanceof Float32Array ? Math.round(255 * v) : v,
        );
        const j = joints.subarray(i * 4, i * 4 + 4);
        assert.equal(
          w.reduce((a, b) => a + b),
          255,
        );
        assert(j.every((id) => id < rig.length));
        vertices.push({
          zone,
          p: position.subarray(i * 3, i * 3 + 3),
          n: normal.subarray(i * 3, i * 3 + 3),
          uv: uv?.subarray(i * 2, i * 2 + 2) ?? [0, 0],
          color: color?.subarray(i * 4, i * 4 + 3) ?? [255, 255, 255],
          j,
          w,
        });
      }
      const ids = accessor(indices, "SCALAR", [Uint16Array, Uint32Array]);
      assert(
        ids.every((id) => id < position.length / 3) && ids.length % 3 === 0,
      );
      for (let i = 0; i < ids.length; i += 3) {
        const head = joints[ids[i] * 4] === 19;
        const group =
          head || name === "stickFinish"
            ? (groups[name] ?? groups.body)
            : groups.body;
        group.push(ids[i] + offset, ids[i + 1] + offset, ids[i + 2] + offset);
      }
    }
  }

  // Preserve atlas islands and sharp normals. Keep an independent budget for
  // the face, helmet, cage, visor and stick. Whole-body pruning can otherwise
  // leave a pointed helmet or drop all the wires from a goalie mask.
  const P = new Float32Array(vertices.length * 3);
  const A = new Float32Array(vertices.length * 8);
  for (const [i, v] of vertices.entries()) {
    P.set(v.p, 3 * i);
    A.set(v.n, 8 * i);
    A[8 * i + 3] = v.uv[0] / 65535;
    A[8 * i + 4] = v.uv[1] / 65535;
    for (let c = 0; c < 3; c++) A[8 * i + 5 + c] = v.color[c] / 255;
  }

  // At rink scale, the face and helmet should keep their silhouettes even
  // when their small seams and trim cannot be resolved. Keep the largest
  // contiguous surface of each, then reduce it without component pruning.
  function surfaces(indices) {
    const parents = new Uint32Array(vertices.length).map((_, i) => i);
    function root(i) {
      while (parents[i] !== i) i = parents[i] = parents[parents[i]];
      return i;
    }
    for (let i = 0; i < indices.length; i += 3) {
      parents[root(indices[i])] = root(indices[i + 1]);
      parents[root(indices[i + 1])] = root(indices[i + 2]);
    }
    const parts = Object.values(Object.groupBy(indices, root));
    return parts.sort((a, b) => b.length - a.length);
  }
  function simplify(indices, target, main = false) {
    if (main)
      return MeshoptSimplifier.simplify(
        Uint32Array.from(surfaces(indices)[0]),
        P,
        3,
        target * 3,
        1,
        ["Sparse", "RegularizeLight", "Permissive"],
      )[0];
    if (indices.length <= target * 3) return indices;
    const [out] = MeshoptSimplifier.simplifyWithAttributes(
      Uint32Array.from(indices),
      P,
      3,
      A,
      8,
      [0.3, 0.3, 0.3, 1, 1, 0.35, 0.35, 0.35],
      null,
      target * 3,
      1,
      ["Prune"],
    );
    return out;
  }
  // The eyes, lids, brows and lips are separate surfaces in the Pro master.
  // Small parts are normally pruned. Budget these on their own so the skin
  // can lose thousands of triangles without losing its expression.
  function face() {
    const [skin, ...parts] = surfaces(groups.equipment);
    const detail = [];
    const rest = [];
    for (const surface of parts) {
      if (
        surface.length < 120 ||
        !surface.every((id) => {
          const [x, y, z] = vertices[id].p;
          return Math.abs(x) < 0.063 && y > 1.59 && y < 1.704 && z > 0.056;
        })
      ) {
        rest.push(...surface);
        continue;
      }
      const triangles = Math.min(
        155,
        Math.max(28, Math.round(surface.length / 32)),
      );
      detail.push(
        ...MeshoptSimplifier.simplifyWithAttributes(
          Uint32Array.from(surface),
          P,
          3,
          A,
          8,
          [0.02, 0.02, 0.02, 0, 0, 0.08, 0.08, 0.08],
          null,
          triangles * 3,
          1,
          ["Sparse", "Permissive", "RegularizeLight"],
        )[0],
      );
    }
    const face = MeshoptSimplifier.simplifyWithAttributes(
      Uint32Array.from(skin),
      P,
      3,
      A,
      8,
      [0.08, 0.08, 0.08, 0, 0, 0.09, 0.09, 0.09],
      null,
      1050 * 3,
      1,
      ["Sparse", "Permissive", "RegularizeLight"],
    )[0];
    return [...face, ...detail, ...simplify(rest, 385)];
  }
  function level(target) {
    const close = look === "pro" && target > 3500;
    const jersey = [],
      bodyIndices = [];
    if (close) {
      for (let i = 0; i < groups.body.length; i += 3) {
        const id = groups.body[i];
        const { zone, j } = vertices[id];
        const collar = (j[0] === 0 || j[0] === 18) && zone >= 1 && zone <= 3;
        const result = collar ? jersey : bodyIndices;
        result.push(id, groups.body[i + 1], groups.body[i + 2]);
      }
    }

    const budget =
      target === 1200
        ? [90, 30, 92, 0, 80]
        : target === 3500
          ? [170, 70, 180, 0, 230]
          : close
            ? [390, 210, 720, 620, 0]
            : [350, 180, 450, 450, 650];
    const features = [
      "stickFinish",
      "visor",
      "shell",
      "steel",
      "equipment",
    ].flatMap((name, i) =>
      budget[i]
        ? [
            ...simplify(
              groups[name],
              budget[i],
              target === 1200 && (name === "equipment" || name === "shell"),
            ),
          ]
        : [],
    );
    if (close) features.push(...face(), ...simplify(jersey, 680));
    const body = simplify(
      close ? bodyIndices : groups.body,
      target + (target === 1200 ? 80 : 0) - features.length / 3,
    );
    const ids = [...body, ...features];
    const map = new Map(),
      list = [];
    const index = Uint16Array.from(ids, (id) => {
      if (!map.has(id)) map.set(id, list.push(vertices[id]) - 1);
      return map.get(id);
    });
    const counts = ZONES.map((_, z) => list.filter((v) => v.zone === z).length);
    console.log(
      look,
      role,
      target,
      "→",
      ids.length / 3,
      "triangles,",
      list.length,
      "vertices",
      counts.join("/"),
    );
    return pack(list, index);
  }
  return { inverse, level };
}

function pack(list, index) {
  const n = list.length;
  assert(n <= 16000 && index.length <= 48000);
  const bounds = new Float32Array([
    Infinity,
    Infinity,
    Infinity,
    -Infinity,
    -Infinity,
    -Infinity,
  ]);
  const smooth = new Map();
  // One outline normal per physical corner closes the ink shell at UV seams.
  for (const v of list) {
    v.key = [v.j[0], ...Array.from(v.p, (x) => Math.round(x * 10000))].join();
    if (!smooth.has(v.key)) smooth.set(v.key, [0, 0, 0]);
    for (let k = 0; k < 3; k++) {
      bounds[k] = Math.min(bounds[k], v.p[k]);
      bounds[k + 3] = Math.max(bounds[k + 3], v.p[k]);
      smooth.get(v.key)[k] += v.n[k];
    }
  }
  const position = new Uint16Array(n * 3);
  const uv = new Uint16Array(n * 2);
  const normal = new Int8Array(n * 3);
  const outline = new Int8Array(n * 3);
  const color = new Uint8Array(n * 3);
  const zone = new Uint8Array(n);
  const joints = new Uint8Array(n * 4),
    weights = new Uint8Array(n * 4);
  for (const [i, v] of list.entries()) {
    const shell = smooth.get(v.key);
    const length = Math.hypot(...shell);
    for (let k = 0; k < 3; k++) {
      const c = i * 3 + k;
      position[c] = Math.round(
        (65535 * (v.p[k] - bounds[k])) / (bounds[k + 3] - bounds[k]),
      );
      normal[c] = Math.round(127 * v.n[k]);
      // Byte differences are zero on uninterrupted surfaces. Decode modulo 256.
      outline[c] =
        length > 1e-6 ? Math.round((127 * shell[k]) / length) - normal[c] : 0;
    }
    uv.set(v.uv, i * 2);
    color.set(v.color, i * 3);
    zone[i] = v.zone;
    joints.set(v.j, i * 4);
    weights.set(v.w, i * 4);
  }
  // First-use vertex ordering leaves many unit steps in the index stream.
  for (let i = index.length - 1; i > 0; i--) index[i] -= index[i - 1];
  return [
    new Uint16Array([n, index.length / 3]),
    bounds,
    position,
    uv,
    normal,
    outline,
    color,
    zone,
    joints,
    weights,
    index,
  ];
}

await MeshoptSimplifier.ready;
mkdirSync(destination, { recursive: true });
for (const look of ["pro", "playbook"]) {
  const models = ["skater", "goalie"].map((role) => load(look, role));
  for (const [detail, targets] of Object.entries({
    base: [1200, 3500],
    near: [look === "pro" ? 15000 : 10000],
  })) {
    const chunks = [meshHeader(look, detail)];
    for (const model of models)
      chunks.push(model.inverse, ...targets.flatMap(model.level));
    const raw = Buffer.concat(
      chunks.flatMap((a) => [
        Buffer.from(a.buffer, a.byteOffset, a.byteLength),
        Buffer.alloc(-a.byteLength & 3),
      ]),
    );
    const zip = gzipSync(raw, { level: 9 });
    const file = `${look}-${detail}.bin`;
    console.log(file, raw.length, "→", zip.length, "bytes");
    writeFileSync(new URL(file, destination), zip);
  }
}
