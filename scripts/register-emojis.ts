// Uploads the artwork in assets/emojis/ to the Discord application and writes src/discord-emoji-ids.json:
//   npm run register:emojis                  uploads what is new; deletes nothing
//   npm run register:emojis -- --delete-old  deletes the earlier artwork of the same names, and messages already
//                                            posted lose their old emoji. Only after origin/main has the new ids.
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { URL } from "node:url";
import { type EmojiIds, registerEmojis } from "../src/emoji-register.ts";
import { setupDiscordRequest } from "../src/registration.ts";
import { emojiFiles } from "./emoji-files.ts";

const applicationId = process.env.DISCORD_APPLICATION_ID;
const token = process.env.DISCORD_BOT_TOKEN;
if (!applicationId || !/^\d{17,20}$/.test(applicationId) || !token)
  throw new Error("Set Discord application credentials in .env.");
const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8" });
const deleteOld = process.argv.includes("--delete-old");
let live: EmojiIds | undefined;
if (deleteOld) {
  git("fetch", "--quiet", "origin", "main");
  live = JSON.parse(git("show", "origin/main:src/discord-emoji-ids.json"));
}
const { ids, uploaded, deleted } = await registerEmojis({
  applicationId,
  files: await emojiFiles(),
  deleteOld,
  live,
  request: (method, path, body) =>
    setupDiscordRequest(path, token, {
      method,
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
});
await fs.writeFile(
  new URL("../src/discord-emoji-ids.json", import.meta.url),
  `${JSON.stringify(ids, null, 2)}\n`,
);
console.log(
  `${uploaded.length} uploaded, ${deleted.length} deleted, ${Object.keys(ids.emojis).length} ids written.`,
);
