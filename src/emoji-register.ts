// How the artwork in assets/emojis/ becomes application emoji. Pure apart from the `request` it is given.
// Discord keeps the artwork of an emoji for good and messages already in channels name it by id, so new artwork
// goes up under a new name (`<file name>_<hash of the PNG>`) beside the old, and nothing is deleted unless asked.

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
    bytes.length <= 256 * 1024 &&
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
 * uploads nothing. `deleteOld` removes the earlier artwork of these files, never anything else: run it only once
 * the ids of the new artwork are live.
 */
export async function registerEmojis({
  applicationId,
  files,
  request,
  deleteOld = false,
}: {
  applicationId: string;
  files: EmojiFile[];
  request: EmojiRequest;
  deleteOld?: boolean;
}): Promise<{ ids: EmojiIds; uploaded: string[]; deleted: string[] }> {
  const base = `/applications/${applicationId}/emojis`;
  const images = files.map((file) => ({ file, image: dataUrl(file) }));
  const existing =
    ((await request("GET", base)) as { items?: Remote[] } | null)?.items ?? [];
  const ids: EmojiIds = { applicationId, emojis: {} };
  const uploaded: string[] = [];
  for (const { file, image } of images) {
    const art = await artHash(file.bytes);
    const name = `${file.file.replace(/\.(png|gif)$/, "")}_${art}`;
    let emoji = existing.find((item) => item.name === name);
    if (!emoji) {
      const made = await request("POST", base, { name, image });
      emoji = (made ?? undefined) as Remote | undefined;
      if (!emoji) throw new Error(`Discord did not create ${name}`);
      uploaded.push(name);
    }
    ids.emojis[emojiKey(file.file)] = {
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
