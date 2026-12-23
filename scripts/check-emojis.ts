// Fails a deploy while any emoji artwork has no id, so no message ever shows a name where its emoji belongs.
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
