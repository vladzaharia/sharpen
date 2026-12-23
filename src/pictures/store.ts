import type { Core } from "../core/module";
import { dataUrl } from "../core/team-logos";
import { imageProblem, imageSize } from "../team/league/util";
import { logoBytes, within } from "./club";
import type { LogoImage, Pictures } from "./render";
import { type PictureLogo, type PictureSpec, pictureKey } from "./spec";

const KEEP_MS = 3 * 86_400_000;
export const KEEP_BYTES = 8 * 1024 * 1024;
const MIMES = ["image/png", "image/jpeg", "image/gif"];
const DRAW_MS = 5000;
const DRAWING = "picture-drawing:";
const UNFINISHED_MS = 86_400_000;

export type Painter = Pick<Pictures, "draw">;

export const hasPicture = async (core: Core, spec: PictureSpec) =>
  core.storage.sql
    .exec("SELECT 1 FROM pictures WHERE key = ?", await pictureKey(spec))
    .toArray().length > 0;

/** A logo ready to draw, or nothing for one that cannot be read now: its club shows letters. */
async function readyLogo(
  core: Core,
  ref: PictureLogo,
): Promise<LogoImage | undefined> {
  let image: Awaited<ReturnType<typeof logoBytes>>;
  try {
    image = await logoBytes(core, ref);
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: "picture_logo_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return;
  }
  if (!image || !MIMES.includes(image.mime)) return;
  const bytes = new Uint8Array(image.bytes);
  const size = imageSize(bytes);
  if (imageProblem(bytes) || !size) return;
  return {
    href: dataUrl(bytes, image.mime),
    w: size.width,
    h: size.height,
  };
}

function forget(sql: SqlStorage, now: number) {
  sql.exec("DELETE FROM pictures WHERE used_at < ?", now - KEEP_MS);
  sql.exec(
    "DELETE FROM pictures WHERE key IN (SELECT key FROM (SELECT key, SUM(length(bytes)) OVER (ORDER BY used_at DESC, rowid DESC) AS total FROM pictures) WHERE total > ?)",
    KEEP_BYTES,
  );
}

/**
 * The picture of a spec: from the table by its key, else drawn and kept. A club
 * whose logo cannot be read is drawn without one, under the key of that picture,
 * so the logo appears once it can be read.
 */
export async function picture(core: Core, spec: PictureSpec, painter: Painter) {
  const sql = core.storage.sql;
  const now = Date.now();
  const kept = (key: string) => {
    const row = sql
      .exec<{ bytes: ArrayBuffer }>(
        "UPDATE pictures SET used_at = ? WHERE key = ? RETURNING bytes",
        now,
        key,
      )
      .toArray()[0];
    return row && { key, bytes: new Uint8Array(row.bytes), cached: true };
  };
  const whole = kept(await pictureKey(spec));
  if (whole) return whole;
  const logos = new Map<string, LogoImage>();
  const data = { ...spec.data };
  for (const side of ["us", "them"] as const) {
    const club = data[side];
    if (!club?.logo) continue;
    const logo = await readyLogo(core, club.logo);
    if (logo) logos.set(club.logo.hash, logo);
    else {
      const { logo: _, ...plain } = club;
      data[side] = plain;
    }
  }
  const drawing = { ...spec, data };
  const key = await pictureKey(drawing);
  const plain = kept(key);
  if (plain) return plain;
  // Written to disk first: a drawing that takes this object down with it is not
  // tried again for a day.
  const mark = `${DRAWING}${key}`;
  if ((core.storage.kv.get<number>(mark) ?? 0) > now - UNFINISHED_MS)
    throw new Error("An earlier drawing did not finish");
  core.storage.kv.put(mark, now);
  await core.storage.sync();
  let bytes: Uint8Array;
  try {
    bytes = await within(painter.draw(drawing, logos), DRAW_MS);
  } finally {
    core.storage.kv.delete(mark);
  }
  sql.exec(
    "INSERT OR REPLACE INTO pictures (key, bytes, used_at) VALUES (?, ?, ?)",
    key,
    bytes,
    now,
  );
  forget(sql, now);
  return { key, bytes, cached: false };
}
