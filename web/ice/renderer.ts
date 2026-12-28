import { WebGLRenderer } from "three";
export function rendererFor(canvas: HTMLCanvasElement) {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    stencil: false,
  });
  // Querying shader logs immediately after linking stalls the GPU pipeline.
  // Leave these checks enabled throughout local development.
  renderer.debug.checkShaderErrors = import.meta.env.DEV;
  return renderer;
}

export function pixelRatio(w: number, h: number, ratio: number) {
  // Cap the backing store on a 4K screen, independently of CSS hit targets.
  return Math.min(ratio, 2, Math.sqrt(2_400_000 / Math.max(1, w * h)));
}
