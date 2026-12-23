// What publishing a post needs to know about its picture. A picture never stops
// a post: without one, the message goes in words.
import {
  botChannelPermissions,
  hasPostPermissions,
} from "../channel-permissions";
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
export function orWords<Spec extends PictureSpec>(
  build: () => Spec | undefined,
): Spec | undefined {
  try {
    return build();
  } catch (error) {
    failed("announced", error);
  }
}

/** Discord names one code for a missing right, whether to attach files or to post at all. */
const MISSING_RIGHT = 50013;
/** The channel name of private answers, which have no channel rights of their own. */
export const REPLIES = "replies";
/** The same for direct messages. */
export const NOTICES = "notices";

/** Whether the bot may post in the channel, so that the right it lacks is the one to attach files. */
async function mayPost(core: Core, channel: string): Promise<boolean> {
  const guildId = core.storage.kv.get<string>("guild-id");
  // Private answers and direct messages have no channel to ask about.
  if (channel === REPLIES || channel === NOTICES || !core.env || !guildId)
    return true;
  try {
    const { granted } = await botChannelPermissions(core.env, guildId, channel);
    return hasPostPermissions(granted);
  } catch (error) {
    // A channel the bot cannot read takes no words either; when Discord cannot say, the words are tried.
    return !(
      error instanceof DiscordError && [403, 404].includes(error.status)
    );
  }
}

/**
 * Whether a request with a file failed for the file, so the words go alone.
 * A channel the bot may not post in is no such failure: words would be refused too.
 * After a refusal of files the channel gets words for a day.
 */
export async function refusesFile(
  core: Core,
  channel: string,
  error: unknown,
): Promise<boolean> {
  if (!(error instanceof DiscordError)) return false;
  const code = error.code ?? 0;
  const right = error.status === 403 && code === MISSING_RIGHT;
  const file = FILE_CODES.includes(code);
  if (
    right
      ? !(await mayPost(core, channel))
      : !file && ![400, 413].includes(error.status)
  )
    return false;
  if (right || file)
    core.storage.kv.put(`${REFUSED}${channel}`, Date.now() + REFUSED_MS);
  console.error(
    JSON.stringify({
      event: "picture_refused",
      status: error.status,
      code,
    }),
  );
  return true;
}
