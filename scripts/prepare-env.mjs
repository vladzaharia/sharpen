import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";

const path = new URL("../.env", import.meta.url);
let contents;
try {
  contents = await fs.readFile(path, "utf8");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  contents = await fs.readFile(
    new URL("../.env.example", import.meta.url),
    "utf8",
  );
}
if (!/^SESSION_SECRET=.+$/m.test(contents)) {
  const line = `SESSION_SECRET=${randomBytes(32).toString("hex")}`;
  contents = /^SESSION_SECRET=.*$/m.test(contents)
    ? contents.replace(/^SESSION_SECRET=.*$/m, line)
    : `${contents.trimEnd()}\n${line}\n`;
}
await fs.writeFile(path, contents, { mode: 0o600 });
await fs.chmod(path, 0o600);
const missing = [
  "DISCORD_APPLICATION_ID",
  "DISCORD_PUBLIC_KEY",
  "DISCORD_BOT_TOKEN",
  "DISCORD_CLIENT_SECRET",
].filter((name) => !new RegExp(`^${name}=.+$`, "m").test(contents));
console.log(
  missing.length
    ? `.env prepared. Add: ${missing.join(", ")}.`
    : ".env prepared. All Discord variable names have values.",
);
// Optional: each provider turns on only when every value of its group is set.
const optional = {
  Apple: [
    "APPLE_CLIENT_ID",
    "APPLE_TEAM_ID",
    "APPLE_KEY_ID",
    "APPLE_PRIVATE_KEY",
  ],
  Google: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
};
for (const [provider, names] of Object.entries(optional))
  console.log(
    `Optional for ${provider} sign-in, all or none: ${names.join(", ")}.`,
  );
