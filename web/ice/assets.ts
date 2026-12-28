export type Appearance = "pro" | "playbook";
export type Role = "skater" | "goalie";
type Detail = "base" | "near";

// glTF skin order. The final four joints are driven only on the goalie.
export const JOINTS = [
  "root",
  "hips",
  "leftUpperLeg",
  "leftLowerLeg",
  "leftFoot",
  "rightUpperLeg",
  "rightLowerLeg",
  "rightFoot",
  "spine",
  "chest",
  "upperChest",
  "leftShoulder",
  "leftUpperArm",
  "leftLowerArm",
  "leftHand",
  "leftFingers1",
  "leftFingers2",
  "leftThumb",
  "neck",
  "head",
  "rightShoulder",
  "rightUpperArm",
  "rightLowerArm",
  "rightHand",
  "rightFingers1",
  "rightFingers2",
  "rightThumb",
  "hemBack",
  "hemBackLeft",
  "hemBackRight",
  "hemFront",
  "hemFrontLeft",
  "hemFrontRight",
  "hemLeft",
  "hemRight",
  "stick",
  "stickLower",
  "stickBlade",
  "leftPad",
  "leftToeCap",
  "rightPad",
  "rightToeCap",
] as const;

export const ZONES = [
  "sweater",
  "stripe",
  "trim",
  "equipment",
  "steel",
  "shell",
  "visor",
  "team",
  "stickFinish",
  "InnerCuff",
] as const;

export type PackedMesh = {
  position: Float32Array;
  normal: Int8Array;
  outline: Int8Array;
  uv: Uint16Array;
  color: Uint8Array;
  zone: Uint8Array;
  joints: Uint8Array;
  weights: Uint8Array;
  index: Uint16Array;
};

export type MeshPack = {
  /** Consecutive, column-major glTF inverse bind matrices in metres. */
  inverse: Float32Array;
  /** Base loads [far, mid]. Close views add [near] independently. */
  levels: PackedMesh[];
};

// The exporter writes this exact header. Verify the schema, role order and
// complete rig before using any offsets from the downloaded body.
export function meshHeader(look: Appearance, detail: Detail) {
  return new TextEncoder().encode(
    [
      "Ice/1",
      look,
      detail,
      "metres, Y up, Z forward",
      "skater,goalie",
      JOINTS.join(","),
      ZONES.join(","),
    ].join("\n"),
  );
}

function check(ok: boolean): asserts ok {
  if (!ok) throw new Error("Invalid ice model");
}

function read(data: ArrayLike<number>, i: number) {
  const v = data[i];
  check(v !== undefined);
  return v;
}

function unpack(
  data: ArrayBuffer,
  look: Appearance,
  detail: Detail,
): Record<Role, MeshPack> {
  let offset = 0;
  function section<T extends ArrayBufferView>(
    Type: {
      new (data: ArrayBuffer, offset: number, count: number): T;
      BYTES_PER_ELEMENT: number;
    },
    count: number,
  ) {
    const start = offset;
    offset = (start + count * Type.BYTES_PER_ELEMENT + 3) & ~3;
    check(offset <= data.byteLength);
    return new Type(data, start, count);
  }
  const expected = meshHeader(look, detail);
  const header = section(Uint8Array, expected.length);
  check(expected.every((value, i) => value === header[i]));

  function level(jointCount: number): PackedMesh {
    const counts = section(Uint16Array, 2);
    const n = read(counts, 0),
      triangles = read(counts, 1);
    check(n >= 3 && n <= 16000 && triangles > 0 && triangles <= 16000);
    const bounds = section(Float32Array, 6);
    check(bounds.every((v) => Math.abs(v) <= 4));
    const quantized = section(Uint16Array, n * 3);
    const uv = section(Uint16Array, n * 2);
    const normal = section(Int8Array, n * 3);
    const outline = section(Int8Array, n * 3);
    const color = section(Uint8Array, n * 3);
    const zone = section(Uint8Array, n);
    const joints = section(Uint8Array, n * 4);
    const weights = section(Uint8Array, n * 4);
    const index = section(Uint16Array, triangles * 3);
    let last = 0;
    for (let i = 0; i < index.length; i++) {
      last = (last + read(index, i)) & 65535;
      check(last < n);
      index[i] = last;
    }
    check(
      zone.every((id) => id < ZONES.length) &&
        joints.every((id) => id < jointCount),
    );
    for (let i = 0; i < weights.length; i += 4) {
      check(
        read(weights, i) +
          read(weights, i + 1) +
          read(weights, i + 2) +
          read(weights, i + 3) ===
          255,
      );
    }
    const position = new Float32Array(n * 3);
    for (let c = 0; c < 3; c++) {
      const lo = read(bounds, c),
        hi = read(bounds, c + 3);
      check(hi > lo);
      const step = (hi - lo) / 65535;
      for (let j = c; j < position.length; j += 3) {
        position[j] = lo + read(quantized, j) * step;
        outline[j] = read(outline, j) + read(normal, j);
      }
    }
    return {
      position,
      uv,
      normal,
      outline,
      color,
      zone,
      joints,
      weights,
      index,
    };
  }

  function body(count: number): MeshPack {
    const inverse = section(Float32Array, count * 16);
    check(inverse.every(Number.isFinite));
    const levels = [level(count)];
    if (detail === "base") levels.push(level(count));
    return { inverse, levels };
  }
  const skater = body(38);
  const goalie = body(JOINTS.length);
  check(offset === data.byteLength);
  return { skater, goalie };
}

function file(look: Appearance, detail: Detail) {
  if (look === "pro")
    return detail === "base"
      ? new URL("./assets/pro-base.bin", import.meta.url)
      : new URL("./assets/pro-near.bin", import.meta.url);
  return detail === "base"
    ? new URL("./assets/playbook-base.bin", import.meta.url)
    : new URL("./assets/playbook-near.bin", import.meta.url);
}

// Only immutable public geometry is shared. The four possible keys never
// include shirts, camera state, motion or anything from a replay.
const publicModels = new Map<string, Promise<Record<Role, MeshPack>>>();
export async function loadAssets(
  look: Appearance,
  detail: Detail,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const key = `${look}-${detail}`;
  let pending = publicModels.get(key);
  if (!pending) {
    pending = download(look, detail);
    publicModels.set(key, pending);
    pending.catch(() => publicModels.delete(key));
  }
  const models = await pending;
  signal?.throwIfAborted();
  return models;
}

async function download(
  look: Appearance,
  detail: Detail,
): Promise<Record<Role, MeshPack>> {
  const response = await fetch(file(look, detail), {
    signal: AbortSignal.timeout(15000),
    mode: "same-origin",
  });
  if (!response.ok || !response.body) throw new Error("Ice model unavailable");
  // These .bin files have their own gzip member. Bound the expanded data
  // independently of Content-Length and of the host's HTTP compression.
  const reader = response.body
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const buffer = new Uint8Array(detail === "base" ? 384 * 1024 : 768 * 1024);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      check(length + value.byteLength <= buffer.length);
      buffer.set(value, length);
      length += value.byteLength;
    }
  } finally {
    await reader.cancel();
  }
  return unpack(buffer.buffer.slice(0, length), look, detail);
}
