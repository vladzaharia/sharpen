import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const names = [
  "DISCORD_APPLICATION_ID",
  "DISCORD_PUBLIC_KEY",
  "DISCORD_BOT_TOKEN",
];
const missing = names.filter((name) => !process.env[name]);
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
  if (!existing.some((secret) => secret.name === "SESSION_SECRET")) {
    if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)
      throw new Error("Set SESSION_SECRET before the first deployment.");
    names.push("SESSION_SECRET");
  }
  // Optional: who may open /platform. Sent when .env has it; created empty (nobody) the first time so the deploy has every declared secret.
  const operators = process.env.PLATFORM_OPERATORS;
  const sendOperators =
    operators !== undefined ||
    !existing.some((secret) => secret.name === "PLATFORM_OPERATORS");
  // Calendar settings keep their deployed value unless supplied. A new binding starts empty.
  const optional = [
    "LEAGUE_LINK_KEY",
    "LEAGUE_URL_SERVERS",
    "LEAGUE_URL_DENY",
  ].filter(
    (name) =>
      process.env[name] !== undefined ||
      !existing.some((secret) => secret.name === name),
  );
  const temporary = await fs.mkdtemp(
    path.join(os.tmpdir(), "sharpen-secrets-"),
  );
  const file = path.join(temporary, "secrets.json");
  try {
    await fs.writeFile(
      file,
      JSON.stringify({
        ...Object.fromEntries(names.map((name) => [name, process.env[name]])),
        ...(sendOperators ? { PLATFORM_OPERATORS: operators ?? "" } : {}),
        ...Object.fromEntries(
          optional.map((name) => [name, process.env[name] ?? ""]),
        ),
      }),
      { mode: 0o600 },
    );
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
