import { CanvasTexture, SRGBColorSpace } from "three";

/** All surface art is drawn here in memory. Nothing to fetch or cache by game. */
export function paint(
  name: string,
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not draw the rink");
  draw(ctx);
  const texture = new CanvasTexture(canvas);
  texture.name = name;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Deterministic marks, so that switching views doesn't resurface the ice.
export function marks() {
  let seed = 904;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
