// How the artwork in assets/emojis/ becomes application emoji. Pure apart from the `request` it is given.
// Discord keeps the artwork of an emoji for good and messages already in channels name it by id, so new artwork
// goes up under a new name (`<file name>_<hash of the PNG>`) beside the old, and nothing is deleted unless asked.

// What Discord takes: emoji per application, characters in a name, bytes in a file.
const PLACES = 2000;
const NAME_LENGTH = 32;
const FILE_BYTES = 256 * 1024;

export type EmojiFile = { file: string; bytes: Uint8Array<ArrayBuffer> };
export type EmojiEntry = {
  id: string;
  name: string;
  animated: boolean;
  /** Hash of the artwork uploaded under this id. Missing or different: the file has not been uploaded. */
  art?: string;
};
export type EmojiIds = {
  applicationId: string;
  emojis: Record<string, EmojiEntry>;
};
type Remote = { id: string; name: string; animated?: boolean };
export type EmojiRequest = (
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
) => Promise<unknown>;

// Runtime team logos (`t<10 hex>_...`) belong to servers, not to this set.
const TEAM_LOGO = /^(team_|t[a-f\d]{10}_)/;
const ART_SUFFIX = /_[a-f\d]{6}$/;

/** The name the code uses for a file: `sharpen_clock.png` is `clock`, `number_07.png` is `number_07`. */
export const emojiKey = (file: string) =>
  file.replace(/\.(png|gif)$/, "").replace(/^sharpen_/, "");

async function artHash(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest).slice(0, 3), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** The names whose artwork has no id yet. A deploy waits for this to be empty. */
export async function pendingEmojis(files: EmojiFile[], ids: EmojiIds) {
  const pending: string[] = [];
  for (const { file, bytes } of files) {
    const entry = ids.emojis[emojiKey(file)];
    if (!entry?.id || entry.art !== (await artHash(bytes)))
      pending.push(emojiKey(file));
  }
  return pending;
}

function dataUrl({ file, bytes }: EmojiFile) {
  const gif = file.endsWith(".gif");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = String.fromCharCode(...bytes.subarray(0, 6));
  const valid =
    bytes.length >= 24 &&
    (gif
      ? /^GIF8[79]a$/.test(header) &&
        view.getUint16(6, true) === 128 &&
        view.getUint16(8, true) === 128
      : header === "\x89PNG\r\n" &&
        view.getUint32(16) === 128 &&
        view.getUint32(20) === 128);
  if (!valid) throw new Error(`Invalid emoji image: ${file}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/${gif ? "gif" : "png"};base64,${btoa(binary)}`;
}

/**
 * Uploads every file whose artwork the application does not have, and returns the ids of the set. A rerun
 * uploads nothing. `deleteOld` removes the earlier artwork of these files, never anything else, and messages
 * already posted lose it. It is refused unless every file is already uploaded and `live`, the committed ids of
 * the deployed app, are the ones it would keep. Every refusal comes before anything is sent.
 */
export async function registerEmojis({
  applicationId,
  files,
  request,
  deleteOld = false,
  live,
}: {
  applicationId: string;
  files: EmojiFile[];
  request: EmojiRequest;
  deleteOld?: boolean;
  live?: EmojiIds;
}): Promise<{ ids: EmojiIds; uploaded: string[]; deleted: string[] }> {
  const base = `/applications/${applicationId}/emojis`;
  const planned = await Promise.all(
    files.map(async (file) => {
      const art = await artHash(file.bytes);
      const name = `${file.file.replace(/\.(png|gif)$/, "")}_${art}`;
      if (name.length > NAME_LENGTH)
        throw new Error(
          `${name} cannot be uploaded: its name is ${name.length} characters long and Discord allows ${NAME_LENGTH}.`,
        );
      if (file.bytes.length > FILE_BYTES)
        throw new Error(
          `${name} cannot be uploaded: its file is ${file.bytes.length} bytes and Discord allows ${FILE_BYTES}.`,
        );
      return { key: emojiKey(file.file), art, name, image: dataUrl(file) };
    }),
  );
  const existing =
    ((await request("GET", base)) as { items?: Remote[] } | null)?.items ?? [];
  const missing = planned.filter(
    ({ name }) => !existing.some((item) => item.name === name),
  );
  const free = Math.max(0, PLACES - existing.length);
  if (missing.length > free)
    throw new Error(
      `${missing[free]!.name} cannot be uploaded: the application has ${free} free places of ${PLACES} and ${missing.length} emoji are new.`,
    );
  if (deleteOld) {
    if (missing.length)
      throw new Error(
        `Nothing was deleted: ${missing.length} emoji are not uploaded yet (${missing[0]!.name} first). Upload without --delete-old, commit the ids and deploy.`,
      );
    const differs = planned.find(
      ({ key, name }) =>
        live?.applicationId !== applicationId ||
        live.emojis[key]?.id !==
          existing.find((item) => item.name === name)!.id,
    );
    if (differs)
      throw new Error(
        `Nothing was deleted: the id of ${differs.name} is not the one committed at origin/main. Merge and deploy the ids first.`,
      );
  }
  const ids: EmojiIds = { applicationId, emojis: {} };
  const uploaded: string[] = [];
  for (const { key, art, name, image } of planned) {
    let emoji = existing.find((item) => item.name === name);
    if (!emoji) {
      const made = await request("POST", base, { name, image });
      emoji = (made ?? undefined) as Remote | undefined;
      if (!emoji) throw new Error(`Discord did not create ${name}`);
      uploaded.push(name);
    }
    ids.emojis[key] = {
      id: emoji.id,
      name: emoji.name,
      animated: Boolean(emoji.animated),
      art,
    };
  }
  const deleted: string[] = [];
  if (deleteOld)
    for (const item of existing) {
      if (TEAM_LOGO.test(item.name)) continue;
      const current =
        ids.emojis[emojiKey(item.name.replace(ART_SUFFIX, ""))] ??
        ids.emojis[emojiKey(item.name)];
      if (!current || current.id === item.id) continue;
      await request("DELETE", `${base}/${item.id}`);
      deleted.push(item.name);
    }
  return { ids, uploaded, deleted };
}
