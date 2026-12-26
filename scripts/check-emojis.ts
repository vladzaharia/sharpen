// Fails a deploy while any emoji artwork has no id, so no message ever shows a name where its emoji belongs,
// and while an emoji key is named nowhere in src. That second test reads quoted names, so a key that is also an
// ordinary word passes by the word alone.
import fs from "node:fs/promises";
import { URL } from "node:url";
import { pendingEmojis } from "../src/emoji-register.ts";
import { emojiFiles } from "./emoji-files.ts";

const ids = JSON.parse(
  await fs.readFile(
    new URL("../src/discord-emoji-ids.json", import.meta.url),
    "utf8",
  ),
);
const pending = await pendingEmojis(await emojiFiles(), ids);
if (pending.length) {
  console.error(
    `${pending.length} emoji are not uploaded yet (${pending.slice(0, 5).join(", ")}…). Run npm run register:emojis and commit src/discord-emoji-ids.json.`,
  );
  process.exit(1);
}

// Families whose keys are built from parts.
const BUILT =
  /^(number|hollow|line|pair|pos|pen|roll|result|answer|duty|jersey)_/;
const table = "emojis.ts";
const sources = new URL("../src/", import.meta.url);
const code = await Promise.all(
  (await fs.readdir(sources, { recursive: true }))
    .filter((name) => /\.tsx?$/.test(name) && name !== table)
    .map((name) => fs.readFile(new URL(name, sources), "utf8")),
);
const named = new Set(
  code.flatMap((text) =>
    Array.from(text.matchAll(/["']([a-z0-9_]+)["']/g), (match) => match[1]),
  ),
);
const tableText = await fs.readFile(new URL(table, sources), "utf8");
const declared =
  /export const EMOJI_MEANING = \{(.*?)\} as const;/s.exec(tableText)?.[1] ??
  "";
const unused = Array.from(
  declared.matchAll(/^ {2}(\w+):/gm),
  (match) => match[1] ?? "",
).filter((key) => !BUILT.test(key) && !named.has(key));
if (unused.length) {
  console.error(
    `${unused.length} emoji are used by nothing (${unused.join(", ")}). Remove them from src/emojis.ts with their drawings.`,
  );
  process.exit(1);
}
