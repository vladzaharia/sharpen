import { readBody } from "./body-stream.ts";

export const GUIDE_MEDIA = [
  "/sharpen-ui-media/breakout.mp4",
  "/sharpen-ui-media/breakout.webm",
  "/sharpen-ui-media/cues.mp3",
];

function matchesVersion(validator: string | null, headers: Headers) {
  if (validator === null) return true;
  if (validator.startsWith('"')) return validator === headers.get("ETag");
  return (
    validator === headers.get("Last-Modified") &&
    Number.isFinite(Date.parse(validator))
  );
}

/** Static assets can return 200 even for a media element's initial bytes=0- probe. */
export async function guideMedia(request: Request, assets: Fetcher) {
  // Fetch the whole representation, leaving ordinary cache preconditions to ASSETS.
  const source = new Request(request.url);
  for (const name of [
    "If-Match",
    "If-None-Match",
    "If-Modified-Since",
    "If-Unmodified-Since",
  ]) {
    const value = request.headers.get(name);
    if (value !== null) source.headers.set(name, value);
  }
  const asset = await assets.fetch(source);
  if (asset.status !== 200) return asset;
  // Only the three short Guide recordings (currently all under 86 kB).
  const bytes = await readBody(asset, 128 * 1024);
  if (!bytes) return new Response(null, { status: 502 });
  const size = bytes.byteLength;
  const headers = new Headers(asset.headers);
  headers.set("Accept-Ranges", "bytes");
  const range = /^bytes=\s*(\d*)-(\d*)$/i.exec(
    request.headers.get("Range") ?? "",
  );
  if (
    request.method !== "GET" ||
    !range ||
    !(range[1] || range[2]) ||
    !matchesVersion(request.headers.get("If-Range"), headers)
  ) {
    headers.set("Content-Length", String(size));
    return new Response(bytes, { headers });
  }

  const [, first, last] = range;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(size - 1, Number(last)) : size - 1;
  if (start > end) {
    headers.set("Content-Range", `bytes */${size}`);
    headers.set("Content-Length", "0");
    return new Response(null, { status: 416, headers });
  }
  headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(bytes.subarray(start, end + 1), { status: 206, headers });
}
