import fs from "node:fs/promises";
import { URL } from "node:url";

/** The uploadable files of the emoji set. */
export async function emojiFiles() {
  const directory = new URL("../assets/emojis/", import.meta.url);
  const names = (await fs.readdir(directory))
    .filter((name) => /\.(png|gif)$/.test(name))
    .sort();
  return Promise.all(
    names.map(async (file) => ({
      file,
      bytes: new Uint8Array(await fs.readFile(new URL(file, directory))),
    })),
  );
}
