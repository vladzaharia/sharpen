import type { Product } from "./app-names.ts";
import paths from "./mark-paths.json" with { type: "json" };

export function markPaths(app: Product, ink: string, accent: string) {
  return paths[app]
    .map(
      (path) =>
        `<path fill="${path.accent ? accent : ink}" fill-rule="evenodd" d="${path.d}"/>`,
    )
    .join("");
}

/** A transparent mark uses the whole drawing area, including on a jersey. */
export function cleanMark(app: Product, ink: string, accent: string) {
  const drawing = markPaths(app, ink, accent);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="256" height="256">${drawing}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
