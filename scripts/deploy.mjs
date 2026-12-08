import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const names = [
  "DISCORD_APPLICATION_ID",
  "DISCORD_PUBLIC_KEY",
  "DISCORD_BOT_TOKEN",
  "DISCORD_GUILD_ID",
  "SESSION_SECRET",
];
const missing = names.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Missing deployment values in .env: ${missing.join(", ")}.`);
  process.exitCode = 1;
} else if (
  process.env.SESSION_SECRET.length < 32 ||
  !/^[a-f\d]{64}$/i.test(process.env.DISCORD_PUBLIC_KEY) ||
  !/^\d{17,20}$/.test(process.env.DISCORD_APPLICATION_ID) ||
  !/^\d{17,20}$/.test(process.env.DISCORD_GUILD_ID)
) {
  console.error(
    "Check the Discord IDs, public key, and session secret format in .env.",
  );
  process.exitCode = 1;
} else {
  const temporary = await fs.mkdtemp(
    path.join(os.tmpdir(), "sharpen-secrets-"),
  );
  const file = path.join(temporary, "secrets.json");
  try {
    await fs.writeFile(
      file,
      JSON.stringify(
        Object.fromEntries(names.map((name) => [name, process.env[name]])),
      ),
      { mode: 0o600 },
    );
    const child = spawn("cf", ["deploy", "--secrets-file", file], {
      stdio: "inherit",
    });
    process.exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => resolve(code ?? 1));
    });
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
