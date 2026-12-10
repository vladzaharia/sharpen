import { parseLogo } from "./sources/khl/khl.ts";
import { imageProblem } from "./util.ts";

/** League team logos, stored in `LeagueFeed` and served from our domain (5.4); never hot-linked. */
export const IMAGES_SCHEMA = `CREATE TABLE IF NOT EXISTS images (provider TEXT NOT NULL, league_team_ref TEXT, file TEXT NOT NULL, hash TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL, etag TEXT, fetched_at INTEGER NOT NULL)`;

export type ImageMime = "image/png" | "image/jpeg" | "image/gif";
export const IMAGE_EXTENSION: Record<ImageMime, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
};

export const binaryString = (bytes: Uint8Array): string => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return text;
};

/** Stores a fetched logo when its magic bytes are PNG, JPEG or GIF and it passes the same size checks the Workshop applies; returns its hash, or null for anything else. */
export function storeImage(
  sql: SqlStorage,
  provider: string,
  file: string,
  bytes: Uint8Array,
  etag: string | undefined,
  now: number,
): { hash: string; mime: ImageMime } | null {
  const logo = parseLogo(file, "", {
    key: "",
    status: 200,
    body: binaryString(bytes),
    fetchedAt: now,
    fromCache: false,
  }).logo;
  if (!logo || !("hash" in logo) || imageProblem(bytes)) return null;
  sql.exec(
    "INSERT INTO images(provider,league_team_ref,file,hash,mime,bytes,etag,fetched_at) VALUES (?,NULL,?,?,?,?,?,?) ON CONFLICT(hash) DO UPDATE SET file=excluded.file,etag=excluded.etag,fetched_at=excluded.fetched_at",
    provider,
    file,
    logo.hash,
    logo.mime,
    bytes.slice().buffer,
    etag ?? null,
    now,
  );
  return { hash: logo.hash, mime: logo.mime };
}

export function readImage(
  sql: SqlStorage,
  provider: string,
  hash: string,
): { mime: ImageMime; bytes: ArrayBuffer } | null {
  const row = sql
    .exec<{ mime: ImageMime; bytes: ArrayBuffer }>(
      "SELECT mime, bytes FROM images WHERE provider=? AND hash=?",
      provider,
      hash,
    )
    .toArray()[0];
  return row ?? null;
}
