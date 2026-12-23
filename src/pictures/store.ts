import type { Core } from "../core/module";
import { dataUrl } from "../core/team-logos";
import { imageProblem, imageSize } from "../team/league/util";
import { logoBytes } from "./club";
import type { Logo } from "./draw";
import { drawPicture, logoTones } from "./render";
import { type PictureLogo, type PictureSpec, pictureKey } from "./spec";

const KEEP_MS = 3 * 86_400_000;
export const KEEP_BYTES = 8 * 1024 * 1024;
const MIMES = ["image/png", "image/jpeg", "image/gif"];

export const hasPicture = async (core: Core, spec: PictureSpec) =>
  core.storage.sql
    .exec("SELECT 1 FROM pictures WHERE key = ?", await pictureKey(spec))
    .toArray().length > 0;

/** A logo ready to draw, or nothing for one that cannot be read: its club shows letters. A store that does not answer throws. */
async function readyLogo(
  core: Core,
  ref: PictureLogo,
): Promise<Logo | undefined> {
  const image = await logoBytes(core, ref);
  if (!image || !MIMES.includes(image.mime)) return;
  const bytes = new Uint8Array(image.bytes);
  const size = imageSize(bytes);
  if (imageProblem(bytes) || !size) return;
  const href = dataUrl(bytes, image.mime);
  const key = `logo-tones:${ref.hash}`;
  let tones = core.storage.kv.get<string[]>(key);
  if (!tones) {
    tones = await logoTones(href, size.width, size.height);
    core.storage.kv.put(key, tones);
  }
  if (!tones.length) return;
  return { href, w: size.width, h: size.height, tones };
}

function forget(sql: SqlStorage, now: number) {
  sql.exec("DELETE FROM pictures WHERE used_at < ?", now - KEEP_MS);
  sql.exec(
    "DELETE FROM pictures WHERE key IN (SELECT key FROM (SELECT key, SUM(length(bytes)) OVER (ORDER BY used_at DESC, rowid DESC) AS total FROM pictures) WHERE total > ?)",
    KEEP_BYTES,
  );
}

/** The picture of a spec: from the table by its key, else drawn and kept. */
export async function picture(core: Core, spec: PictureSpec) {
  const sql = core.storage.sql;
  const key = await pictureKey(spec);
  const now = Date.now();
  const kept = sql
    .exec<{ bytes: ArrayBuffer }>(
      "UPDATE pictures SET used_at = ? WHERE key = ? RETURNING bytes",
      now,
      key,
    )
    .toArray()[0];
  if (kept) return { key, bytes: new Uint8Array(kept.bytes), cached: true };
  const logos = new Map<string, Logo>();
  for (const club of [spec.data.us, spec.data.them]) {
    if (!club?.logo) continue;
    const logo = await readyLogo(core, club.logo);
    if (logo) logos.set(club.logo.hash, logo);
  }
  const bytes = await drawPicture(spec, logos);
  sql.exec(
    "INSERT OR REPLACE INTO pictures (key, bytes, used_at) VALUES (?, ?, ?)",
    key,
    bytes,
    now,
  );
  forget(sql, now);
  return { key, bytes, cached: false };
}
