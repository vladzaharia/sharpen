import type { Core } from "../core/module";
import { dataUrl } from "../core/team-logos";
import { imageProblem, imageSize } from "../team/league/util";
import { logoBytes, within } from "./club";
import type { LogoImage, Pictures } from "./render";
import {
  type PictureClub,
  type PictureLogo,
  type PictureSpec,
  pictureKey,
} from "./spec";

const KEEP_MS = 3 * 86_400_000;
export const KEEP_BYTES = 8 * 1024 * 1024;
const MIMES = ["image/png", "image/jpeg", "image/gif"];
const DRAW_MS = 5000;
const DRAWING = "picture-drawing:";
/** A channel that refused files, until this time. */
export const REFUSED = "picture-refused:";
const DAY_MS = 86_400_000;
const RETRY_MS = 600_000;
const UNFINISHED_MS = 86_400_000;

/** A drawing whose end was not seen: when it began, and how many in a row. */
type Mark = { at: number; count: number };

export type Painter = Pick<Pictures, "draw" | "move">;

/** The moving picture of a spec is kept beside its still one. */
const keyOf = async (spec: PictureSpec, moving: boolean) =>
  `${await pictureKey(spec)}${moving ? ":move" : ""}`;

export const hasPicture = async (
  core: Core,
  spec: PictureSpec,
  moving = false,
) =>
  core.storage.sql
    .exec("SELECT 1 FROM pictures WHERE key = ?", await keyOf(spec, moving))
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

/** A still of the film ready to draw. Without it there is no picture at all. */
async function readyStill(
  core: Core,
  { key, offset, bytes }: { key: string; offset: number; bytes: number },
) {
  const file = await core.env?.HONE_FILM?.get(key, {
    range: { offset, length: bytes },
  });
  const data = file && new Uint8Array(await file.arrayBuffer());
  if (data?.byteLength !== bytes || data[0] !== 0xff || !imageSize(data))
    throw new Error("The still could not be read");
  return dataUrl(data.buffer, "image/jpeg");
}

/** Each kept refusal and unfinished drawing, with the time it is too old to keep. */
const marks = (kv: SyncKvStorage) => [
  ...[...kv.list<number>({ prefix: REFUSED })].map(
    ([key, until]) => [key, until] as const,
  ),
  ...[...kv.list<Mark>({ prefix: DRAWING })].map(
    ([key, mark]) => [key, mark.at + KEEP_MS] as const,
  ),
];

/** Removes old refusals and drawing marks; run by the alarm. */
export function forgetOldMarks(kv: SyncKvStorage, now: number) {
  for (const [key, until] of marks(kv)) if (until <= now) kv.delete(key);
}

/** When the alarm next removes one: the day boundary after the first grows old, epoch milliseconds. */
export function oldMarksWake(kv: SyncKvStorage) {
  const all = marks(kv);
  return all.length
    ? Math.ceil(Math.min(...all.map(([, until]) => until)) / DAY_MS) * DAY_MS
    : null;
}

function forget(sql: SqlStorage, now: number) {
  sql.exec("DELETE FROM pictures WHERE used_at < ?", now - KEEP_MS);
  sql.exec(
    "DELETE FROM pictures WHERE key IN (SELECT key FROM (SELECT key, SUM(length(bytes)) OVER (ORDER BY used_at DESC, rowid DESC) AS total FROM pictures) WHERE total > ?)",
    KEEP_BYTES,
  );
}

/** The spec as it can be drawn now, with the logos of its clubs that can be read. */
async function ready(core: Core, spec: PictureSpec) {
  const logos = new Map<string, LogoImage>();
  if (spec.face === "clip") {
    const href = await readyStill(core, spec.data.still);
    return {
      drawing: { ...spec, data: { ...spec.data, href } } as PictureSpec,
      logos,
    };
  }
  if (!("us" in spec.data)) return { drawing: spec, logos };
  const data: { us: PictureClub; them?: PictureClub } = { ...spec.data };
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
  return { drawing: { ...spec, data } as PictureSpec, logos };
}

/**
 * One drawing under its limit. Written to disk first: a drawing whose end is
 * never seen, because it takes this object down or outlasts its time, is tried
 * once more after ten minutes, and from then on once a day.
 */
async function guarded(
  core: Core,
  key: string,
  now: number,
  draw: () => ReturnType<Painter["draw"]>,
): Promise<Uint8Array> {
  const mark = `${DRAWING}${key}`;
  const left = core.storage.kv.get<Mark>(mark);
  if (left && left.at > now - (left.count > 1 ? UNFINISHED_MS : RETRY_MS))
    throw new Error("An earlier drawing did not finish");
  core.storage.kv.put<Mark>(mark, { at: now, count: (left?.count ?? 0) + 1 });
  await core.storage.sync();
  let ended = false;
  try {
    return await within(
      Promise.resolve(draw()).finally(() => {
        ended = true;
      }),
      DRAW_MS,
    );
  } finally {
    if (ended) core.storage.kv.delete(mark);
  }
}

/** The picture of a spec for a look before it is sent: the kept one, else drawn and not kept. */
export async function previewPicture(
  core: Core,
  spec: PictureSpec,
  painter: Painter,
): Promise<Uint8Array> {
  const kept = async (of: PictureSpec) =>
    core.storage.sql
      .exec<{ bytes: ArrayBuffer }>(
        "SELECT bytes FROM pictures WHERE key = ?",
        await pictureKey(of),
      )
      .toArray()[0];
  const whole = await kept(spec);
  if (whole) return new Uint8Array(whole.bytes);
  const { drawing, logos } = await ready(core, spec);
  const plain = await kept(drawing);
  if (plain) return new Uint8Array(plain.bytes);
  // A mark of its own: a look that does not finish never holds back the send.
  return guarded(core, `look:${await pictureKey(drawing)}`, Date.now(), () =>
    painter.draw(drawing, logos),
  );
}

/**
 * The picture of a spec: from the table by its key, else drawn and kept, except
 * a clip's. A club
 * whose logo cannot be read is drawn without one, under the key of that picture,
 * so the logo appears once it can be read.
 */
export async function picture(
  core: Core,
  spec: PictureSpec,
  painter: Painter,
  moving = false,
) {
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
  const whole = kept(await keyOf(spec, moving));
  if (whole) return whole;
  const { drawing, logos } = await ready(core, spec);
  const key = await keyOf(drawing, moving);
  const plain = kept(key);
  if (plain) return plain;
  const bytes = await guarded(core, key, now, () =>
    moving ? painter.move(drawing, logos) : painter.draw(drawing, logos),
  );
  // A clip shows people on film: nothing of it outlives the film.
  if (drawing.face !== "clip")
    sql.exec(
      "INSERT OR REPLACE INTO pictures (key, bytes, used_at) VALUES (?, ?, ?)",
      key,
      bytes,
      now,
    );
  forget(sql, now);
  return { key, bytes, cached: false };
}
