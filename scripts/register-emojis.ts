import fs from "node:fs/promises";
import { URL } from "node:url";
import { setupDiscordRequest } from "../src/registration.ts";

const applicationId = process.env.DISCORD_APPLICATION_ID;
const token = process.env.DISCORD_BOT_TOKEN;
if (!applicationId || !/^\d{17,20}$/.test(applicationId) || !token)
  throw new Error("Set Discord application credentials in .env.");
// --replace <regex> re-uploads the registered emojis whose name matches.
const replaceAt = process.argv.indexOf("--replace");
const replacePattern = replaceAt < 0 ? undefined : process.argv[replaceAt + 1];
if (replaceAt >= 0 && !replacePattern)
  throw new Error("--replace needs a regular expression.");
const replace = replacePattern ? new RegExp(replacePattern) : undefined;
// Runtime team logos (`t<10 hex>_...`) belong to servers, not to this file.
const teamLogo = /^t[a-f\d]{10}_/;
const directory = new URL("../assets/emojis/", import.meta.url);
const existing = await setupDiscordRequest<{
  items: { id: string; name: string; animated?: boolean }[];
}>(`/applications/${applicationId}/emojis`, token, { method: "GET" });
const emojis: Record<string, { id: string; name: string; animated: boolean }> =
  {};
for (const item of existing?.items ?? []) {
  if (!/^sharpen_(hollow_|(?:fire|radius)_ring$)/.test(item.name)) continue;
  const name = item.name.replace(/^sharpen_/, "");
  await setupDiscordRequest(
    `/applications/${applicationId}/emojis/${item.id}`,
    token,
    { method: "PATCH", body: JSON.stringify({ name }) },
  );
  item.name = name;
}
for (const item of existing?.items ?? []) {
  if (teamLogo.test(item.name)) continue;
  const key =
    item.name === "sharpen" ? "sharpen" : item.name.replace(/^sharpen_/, "");
  emojis[key] = {
    id: item.id,
    name: item.name,
    animated: Boolean(item.animated),
  };
}
for (const file of (await fs.readdir(directory))
  .filter((name) => /\.(png|gif)$/.test(name))
  .sort()) {
  const name = file.slice(0, -4);
  const previous = replace?.test(name)
    ? existing?.items.find((item) => item.name === name)
    : undefined;
  const pendingName = `${name}__next`;
  let emoji = existing?.items.find(
    (item) => item.name === (previous ? pendingName : name),
  );
  if (!emoji) {
    const image = await fs.readFile(new URL(file, directory));
    const gif = file.endsWith(".gif");
    const validDimensions =
      image.length >= 24 &&
      (gif
        ? /^GIF8[79]a$/.test(image.subarray(0, 6).toString("ascii")) &&
          image.readUInt16LE(6) === 128 &&
          image.readUInt16LE(8) === 128
        : image
            .subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
          image.readUInt32BE(16) === 128 &&
          image.readUInt32BE(20) === 128);
    if (image.length > 256 * 1024 || !validDimensions)
      throw new Error(`Invalid emoji image: ${name}`);
    const created = await setupDiscordRequest<{
      id: string;
      name: string;
      animated?: boolean;
    }>(`/applications/${applicationId}/emojis`, token, {
      method: "POST",
      body: JSON.stringify({
        name: previous ? pendingName : name,
        image: `data:image/${gif ? "gif" : "png"};base64,${image.toString("base64")}`,
      }),
    });
    if (!created) throw new Error(`Discord did not create ${name}`);
    emoji = created;
  }
  if (previous && previous.id !== emoji.id) {
    // Upload first; keep the old artwork until a replacement exists.
    await setupDiscordRequest(
      `/applications/${applicationId}/emojis/${previous.id}`,
      token,
      { method: "DELETE" },
    );
    const renamed = await setupDiscordRequest<{
      id: string;
      name: string;
      animated?: boolean;
    }>(`/applications/${applicationId}/emojis/${emoji.id}`, token, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
    if (!renamed) throw new Error(`Discord did not rename ${name}`);
    emoji = renamed;
    delete emojis[pendingName];
  }
  const key = name === "sharpen" ? "sharpen" : name.replace(/^sharpen_/, "");
  emojis[key] = {
    id: emoji.id,
    name: emoji.name,
    animated: Boolean(emoji.animated),
  };
}
await fs.writeFile(
  new URL("../src/discord-emoji-ids.json", import.meta.url),
  `${JSON.stringify({ applicationId, emojis }, null, 2)}\n`,
);
console.log(`${Object.keys(emojis).length} application emojis registered.`);
