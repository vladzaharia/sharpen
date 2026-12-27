// What publishing a post needs to know about its picture. A picture never stops
// a post: without one, the message goes in words.
import {
  botChannelPermissions,
  hasPostPermissions,
} from "../channel-permissions";
import type { Core } from "../core/module";
import { DiscordError, type DiscordFile } from "../discord";
import {
  described,
  MOVING_FILE,
  PICTURE_FILE,
  type PictureSpec,
  pictureFile,
} from "./spec";
import { hasPicture, type Painter, picture, REFUSED } from "./store";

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
  /** The first time this post shows its result: a win's ticket tears. */
  first = false,
): Promise<Drawn | null | "later"> {
  if (!spec) return null;
  const refused = core.storage.kv.get<number>(`${REFUSED}${channel}`);
  if (refused && refused > Date.now()) return null;
  const moving =
    first &&
    spec.face === "final" &&
    (spec.data.ours ?? 0) > (spec.data.theirs ?? 0);
  try {
    if (!(await hasPicture(core, spec, moving))) {
      if (budget.left <= 0) return "later";
      budget.left--;
    }
  } catch (error) {
    failed(spec.face, error);
    return null;
  }
  // The still one stands in for a moving picture that cannot be made or kept.
  return (
    (moving ? await drawnFile(core, spec, painter, true) : null) ??
    (await drawnFile(core, spec, painter, false))
  );
}

/** Discord takes this many files with a message. */
const FILES = 10;
/**
 * Every picture of a post, each under its own file name. One that cannot be made
 * is left out; "later" when the pass has no drawings left: those made are kept.
 */
export async function postPictures(
  core: Core,
  channel: string,
  specs: readonly PictureSpec[],
  budget: { left: number },
  painter: Painter,
  first = false,
): Promise<Drawn[] | "later"> {
  const drawn: Drawn[] = [];
  for (const [at, spec] of specs.slice(0, FILES).entries()) {
    const made = await postPicture(core, channel, spec, budget, painter, first);
    if (made === "later") return made;
    if (made)
      drawn.push(
        at ? { ...made, file: { ...made.file, name: pictureFile(at) } } : made,
      );
  }
  return drawn;
}

/** What the pictures of a message show, as `posts.picture_key` keeps it; null without one. */
export const picturesKey = (drawn: readonly Drawn[]) =>
  drawn
    .map(({ key, file }) =>
      [PICTURE_FILE, MOVING_FILE].includes(file.name)
        ? key
        : `${file.name}=${key}`,
    )
    .join(" ") || null;

async function drawnFile(
  core: Core,
  spec: PictureSpec,
  painter: Painter,
  moving: boolean,
): Promise<Drawn | null> {
  try {
    const { key, bytes, cached } = await picture(core, spec, painter, moving);
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    console.log(
      JSON.stringify({
        event: "picture_drawn",
        face: spec.face,
        width: moving ? view.getUint16(6, true) : view.getUint32(16),
        bytes: bytes.length,
        cached,
      }),
    );
    return {
      key,
      file: {
        name: moving ? MOVING_FILE : PICTURE_FILE,
        description: described(spec),
        bytes,
      },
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
