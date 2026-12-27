import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

// Three writes the same inverse bind matrices and key times for each
// primitive or channel. Give importers one armature per player and a
// single input accessor per time series.
export function pack(input) {
  const size = input.readUInt32LE(12);
  const gltf = JSON.parse(input.toString("utf8", 20, 20 + size));
  if (!gltf.skins?.length) return input;
  const bin = input.subarray(28 + size);
  const views = [],
    chunks = [],
    accessors = [];
  const byData = new Map(),
    byShape = new Map();
  let offset = 0;
  const indices = gltf.bufferViews.map((view) => {
    const bytes = bin.subarray(
      view.byteOffset ?? 0,
      (view.byteOffset ?? 0) + view.byteLength,
    );
    const hash = createHash("sha256").update(bytes).digest("hex");
    const key = JSON.stringify([{ ...view, byteOffset: 0 }, hash]);
    if (byData.has(key)) return byData.get(key);
    const index = views.length;
    byData.set(key, index);
    views.push({ ...view, byteOffset: offset });
    const pad = (4 - (bytes.length % 4)) % 4;
    chunks.push(bytes, Buffer.alloc(pad));
    offset += bytes.length + pad;
    return index;
  });
  const mapped = gltf.accessors.map((item) => {
    const a = { ...item, bufferView: indices[item.bufferView] };
    const key = JSON.stringify(a);
    if (!byShape.has(key)) {
      byShape.set(key, accessors.length);
      accessors.push(a);
    }
    return byShape.get(key);
  });
  for (const item of gltf.images ?? [])
    item.bufferView = indices[item.bufferView];
  for (const mesh of gltf.meshes)
    for (const p of mesh.primitives) {
      for (const [k, i] of Object.entries(p.attributes))
        p.attributes[k] = mapped[i];
      if (p.indices !== undefined) p.indices = mapped[p.indices];
    }
  for (const a of gltf.animations ?? [])
    for (const sampler of a.samplers) {
      sampler.input = mapped[sampler.input];
      sampler.output = mapped[sampler.output];
    }
  for (const s of gltf.skins)
    s.inverseBindMatrices = mapped[s.inverseBindMatrices];
  if (new Set(gltf.skins.map((s) => JSON.stringify(s))).size !== 1)
    throw Error("The skinned parts must share one rig");
  gltf.skins = [{ ...gltf.skins[0], name: "Hockey rig" }];
  for (const node of gltf.nodes) if (node.skin !== undefined) node.skin = 0;
  gltf.bufferViews = views;
  gltf.accessors = accessors;
  gltf.buffers[0].byteLength = offset;
  const json = Buffer.from(JSON.stringify(gltf));
  const jsonBytes = (json.length + 3) & ~3;
  const header = Buffer.alloc(28 + jsonBytes, 0x20);
  header.write("glTF");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(header.length + offset, 8);
  header.writeUInt32LE(jsonBytes, 12);
  header.write("JSON", 16);
  json.copy(header, 20);
  header.writeUInt32LE(offset, 20 + jsonBytes);
  header.write("BIN\0", 24 + jsonBytes);
  return Buffer.concat([header, ...chunks]);
}
