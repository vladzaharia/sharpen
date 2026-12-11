import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { deploymentSecrets, discordSecrets } from "./deploy-secrets.ts";

const missing = discordSecrets.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Missing deployment values in .env: ${missing.join(", ")}.`);
  process.exitCode = 1;
} else if (
  !/^[a-f\d]{64}$/i.test(process.env.DISCORD_PUBLIC_KEY) ||
  !/^\d{17,20}$/.test(process.env.DISCORD_APPLICATION_ID)
) {
  console.error(
    "Check the Discord IDs, public key, and session secret format in .env.",
  );
  process.exitCode = 1;
} else {
  let existing = [];
  try {
    const { stdout } = await promisify(execFile)("cf", [
      "workers",
      "secrets",
      "list",
      "--worker",
      "sharpen",
      "--quiet",
    ]);
    existing = JSON.parse(stdout);
  } catch (error) {
    if (!/404|not found/i.test(String(error.stderr ?? "")))
      throw new Error("Unable to inspect deployed secret names.");
  }
  const secrets = deploymentSecrets(process.env, existing);
  const temporary = await fs.mkdtemp(
    path.join(os.tmpdir(), "sharpen-secrets-"),
  );
  const file = path.join(temporary, "secrets.json");
  try {
    await fs.writeFile(file, JSON.stringify(secrets), { mode: 0o600 });
    // The checked-out commit; a manual redeploy checks out an older commit than GITHUB_SHA.
    const commit = await promisify(execFile)("git", ["rev-parse", "HEAD"])
      .then(({ stdout }) => stdout.trim())
      .catch(() => process.env.GITHUB_SHA || "dev");
    const env = { ...process.env, SHARPEN_COMMIT: commit };
    const run = (command, args, childEnv = env) =>
      new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: "inherit", env: childEnv });
        child.once("error", reject);
        child.once("exit", (code) => resolve(code ?? 1));
      });
    // The build, then the live build's hashed files added to it (see scripts/asset-generations.ts), then the upload.
    const built = await run("cf", ["build"]);
    // The carry step reaches the network and needs none of the deploy's secrets. Its outcome never decides the deploy.
    if (!built)
      await run(
        "node",
        [
          "scripts/carry-assets.ts",
          ".cloudflare/output/v1/workers/default/assets",
        ],
        { PATH: process.env.PATH },
      ).catch(() => {});
    process.exitCode =
      built ||
      (await run("cf", ["deploy", "--prebuilt", "--secrets-file", file]));
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
