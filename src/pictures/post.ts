// What publishing a post needs to know about its picture. A picture never stops
// a post: without one, the message goes in words.
import type { Core } from "../core/module";
import { DiscordError, type DiscordFile } from "../discord";
import { PICTURE_FILE, type PictureSpec } from "./spec";
import { hasPicture, type Painter, picture } from "./store";

const REFUSED = "picture-refused:";
const REFUSED_MS = 86_400_000;
/** Discord's codes for a file it will not take. */
const FILE_CODES = [400001, 40005, 50045, 50046, 50110, 50123];

export type Drawn = { key: string; file: DiscordFile };

/**
 * The file for a post about to be sent or edited. Nothing when the message goes
 * in words; "later" when the pass has no drawings left.
 */
export async function postPicture(
  core: Core,
  channel: string,
  spec: PictureSpec | undefined,
  budget: { left: number },
  painter: Painter,
): Promise<Drawn | null | "later"> {
  if (!spec) return null;
  const refused = core.storage.kv.get<number>(`${REFUSED}${channel}`);
  if (refused && refused > Date.now()) return null;
  try {
    if (!(await hasPicture(core, spec))) {
      if (budget.left <= 0) return "later";
      budget.left--;
    }
    const { key, bytes, cached } = await picture(core, spec, painter);
    console.log(
      JSON.stringify({
        event: "picture_drawn",
        face: spec.face,
        width: new DataView(bytes.buffer, bytes.byteOffset).getUint32(16),
        bytes: bytes.length,
        cached,
      }),
    );
    return {
      key,
      file: { name: PICTURE_FILE, description: spec.alt.slice(0, 1024), bytes },
    };
  } catch (error) {
    failed(spec.face, error);
    return null;
  }
}

const failed = (face: PictureSpec["face"], error: unknown) =>
  console.error(
    JSON.stringify({
      event: "picture_failed",
      face,
      error: error instanceof Error ? error.message : String(error),
    }),
  );

/** A spec that cannot be built leaves the message in words, as a failed drawing does. */
export function orWords(
  build: () => PictureSpec | undefined,
): PictureSpec | undefined {
  try {
    return build();
  } catch (error) {
    failed("announced", error);
  }
}

/**
 * Whether a request with a file may have failed for the file, so the words go
 * alone. After a refusal of files the channel gets words for a day.
 */
export function refusesFile(
  core: Core,
  channel: string,
  error: unknown,
): boolean {
  if (
    !(error instanceof DiscordError) ||
    ![400, 403, 413].includes(error.status)
  )
    return false;
  if (
    (error.status === 403 && error.code === 50013) ||
    FILE_CODES.includes(error.code ?? 0)
  )
    core.storage.kv.put(`${REFUSED}${channel}`, Date.now() + REFUSED_MS);
  console.error(
    JSON.stringify({
      event: "picture_refused",
      status: error.status,
      code: error.code ?? 0,
    }),
  );
  return true;
}
