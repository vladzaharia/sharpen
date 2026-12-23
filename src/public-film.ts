import type { Env } from "./env.ts";
import { byteRange } from "./replay-route.ts";

export const PUBLIC_FILM = /^\/hone\/[\w-]+\.mp4$/;

/** A film on a public page. Static files answer every request whole, and Safari
 * plays a film only when it gets the ranges it asks for. */
export async function publicFilm(
  request: Request,
  assets: Env["ASSETS"],
): Promise<Response> {
  const file = await assets.fetch(new Request(request.url));
  if (!file.ok) return file;
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=3600",
    "Content-Type": "video/mp4",
    "X-Robots-Tag": "noindex",
  });
  const tag = file.headers.get("ETag");
  if (tag) headers.set("ETag", tag);
  const range = request.headers.get("Range");
  const film = await file.arrayBuffer();
  const since = request.headers.get("If-Range");
  // A part of another version would not fit what the player has.
  if (range === null || (since !== null && since !== tag))
    return new Response(film, { headers });
  const slice = byteRange(range, film.byteLength);
  if (!slice) {
    headers.set("Content-Range", `bytes */${film.byteLength}`);
    return new Response(null, { status: 416, headers });
  }
  const end = slice.offset + slice.length;
  headers.set(
    "Content-Range",
    `bytes ${slice.offset}-${end - 1}/${film.byteLength}`,
  );
  return new Response(film.slice(slice.offset, end), { status: 206, headers });
}
