import { Color } from "three";
import { type Finish, modelKey } from "../apps/hone/rig/looks";
import {
  clubColours,
  type Uniform,
  uniformCanvas,
} from "../apps/hone/rig/uniform";
import { bytes, folder } from "./library";

type FileModel = {
  materials: {
    name: string;
    pbrMetallicRoughness: {
      baseColorFactor?: number[];
      baseColorTexture?: { index: number };
    };
  }[];
  textures: { source: number }[];
  images: { bufferView: number; mimeType: string }[];
  buffers: { byteLength: number }[];
  bufferViews: { byteOffset?: number; byteLength: number }[];
};
function portion(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error("Couldn't draw the sweater")),
      "image/png",
    );
  });
}

const align = (n: number) => Math.ceil(n / 4) * 4;

/** The input is always a compiled, synthetic practice GLB. Only the uniform
 * image and its material colors change. Never serialize a replay scene. */
export async function dress(source: ArrayBuffer, kit: Uniform, style: Finish) {
  const view = new DataView(source);
  const length = view.getUint32(12, true);
  const json = JSON.parse(
    new TextDecoder().decode(new Uint8Array(source, 20, length)),
  ) as FileModel;
  const colors: Record<string, string> = clubColours(kit, style);
  let slot: number | undefined;
  for (const entry of json.materials) {
    const data = entry.pbrMetallicRoughness;
    const paint = colors[entry.name];
    if (paint) {
      const alpha = data.baseColorFactor?.[3] ?? 1;
      data.baseColorFactor = [...new Color(paint).toArray(), alpha];
    }
    if (entry.name === "sweater") slot = data.baseColorTexture?.index;
  }
  const texture = slot === undefined ? undefined : json.textures[slot];
  const image = texture && json.images[texture.source];
  const buffer = json.buffers[0];
  const region = image && json.bufferViews[image.bufferView];
  if (!region || !image || !buffer) throw new Error("Missing sweater");
  const png = await portion(uniformCanvas(kit, 2048, style));
  const oldLength = align(region.byteLength);
  const pad = align(png.size) - png.size;
  const diff = png.size + pad - oldLength;
  image.mimeType = "image/png";
  const start = region.byteOffset ?? 0;
  region.byteLength = png.size;
  for (const part of json.bufferViews)
    if (part.byteOffset && part.byteOffset > start) part.byteOffset += diff;
  buffer.byteLength += diff;
  const text = new TextEncoder().encode(JSON.stringify(json));
  const head = new Uint8Array(28 + align(text.length));
  const writer = new DataView(head.buffer);
  head.fill(32);
  head.set(new Uint8Array(source, 0, 20));
  head.set(text, 20);
  writer.setUint32(8, head.byteLength + buffer.byteLength, true);
  writer.setUint32(12, align(text.length), true);
  writer.setUint32(head.length - 8, buffer.byteLength, true);
  writer.setUint32(head.length - 4, 0x004e4942, true);
  const binary = 28 + length;
  return new Blob(
    [
      head,
      source.slice(binary, binary + start),
      png,
      new Uint8Array(pad),
      source.slice(binary + start + oldLength),
    ],
    { type: "model/gltf-binary" },
  );
}

export async function save(
  look: Finish,
  kind: "skater" | "goalie" | "rink" | "puck" | "stick",
  kit: Uniform,
) {
  const link = document.createElement("a");
  let file: string | undefined;
  if (kind === "skater" || kind === "goalie") {
    const name = modelKey(look, kind === "goalie");
    file = URL.createObjectURL(await dress(await bytes(name), kit, look));
    link.href = file;
    link.download = `${name}.glb`;
  } else {
    link.href = folder(`models/${kind}.glb`);
    link.download = `${kind}.glb`;
  }
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (file) window.setTimeout(() => URL.revokeObjectURL(file), 30_000);
}
