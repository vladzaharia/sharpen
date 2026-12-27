import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";

import {
  ACCOUNTS_DATABASE,
  databaseIdFrom,
  migrationArgs,
} from "./deploy-accounts.ts";
import { deploymentSecrets, discordSecrets } from "./deploy-secrets.ts";

// The client bundler, cf build and asset carry must never inherit deploy credentials.
const buildEnv = {
  PATH: process.env.PATH,
  CF_SEND_TELEMETRY: "false",
};
const run = (command, args, env) =>
  execFileSync(command, args, { env, stdio: "inherit" });

function build() {
  const commit = execFileSync("git", ["rev-parse", "HEAD"], {
    env: buildEnv,
    encoding: "utf8",
  }).trim();
  run(process.execPath, ["scripts/build-client.mjs"], buildEnv);
  const env = { ...buildEnv, SHARPEN_COMMIT: commit };
  // The package is a file of the same release that names it. A rollback's older commit has none.
  if (existsSync("scripts/ci/film-package.sh"))
    try {
      env.HONE_PACKAGE = execFileSync(
        "bash",
        ["scripts/ci/film-package.sh", "public/film"],
        { env: buildEnv, encoding: "utf8" },
      ).trim();
    } catch {
      // The app always goes out. Without a name our own place gets no job.
      console.log(
        "::warning::No film package. Our own place gets no job from this release.",
      );
    }
  run("cf", ["build"], env);
}

function carryAssets() {
  try {
    run(
      process.execPath,
      [
        "scripts/carry-assets.ts",
        ".cloudflare/output/v1/workers/default/assets",
      ],
      buildEnv,
    );
  } catch {
    console.warn("Shipping without assets from the previous build.");
  }
}

async function upload() {
  // A rollback runs this driver on an older commit, which has no such check.
  if (existsSync("scripts/check-emojis.ts"))
    run(process.execPath, ["scripts/check-emojis.ts"], buildEnv);
  // Read the local deploy file only after the build. Exported variables take precedence.
  const local = await fs.readFile(".env", "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return "";
  });
  const values = { ...parseEnv(local), ...process.env };
  const missing = discordSecrets.filter((name) => !values[name]);
  if (missing.length)
    throw new Error(`Missing deployment values: ${missing.join(", ")}.`);
  if (
    !/^[a-f\d]{64}$/i.test(values.DISCORD_PUBLIC_KEY) ||
    !/^\d{17,20}$/.test(values.DISCORD_APPLICATION_ID)
  )
    throw new Error("Check the Discord application ID and public key.");

  // Local operators may also use cf's saved login. Worker secrets travel only in the 0600 file.
  const cfEnv = {
    ...buildEnv,
    HOME: process.env.HOME,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    CLOUDFLARE_ACCOUNT_ID: values.CLOUDFLARE_ACCOUNT_ID,
    CLOUDFLARE_API_TOKEN: values.CLOUDFLARE_API_TOKEN,
  };
  let existing = [];
  try {
    existing = JSON.parse(
      execFileSync(
        "cf",
        ["workers", "secrets", "list", "--worker", "sharpen", "--quiet"],
        { env: cfEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ),
    );
  } catch (error) {
    if (!/404|not found/i.test(String(error.stderr ?? "")))
      throw new Error("Unable to inspect deployed secret names.");
  }
  const secrets = deploymentSecrets(values, existing);
  // A failed migration aborts here, before the new Worker goes live.
  const databaseId = databaseIdFrom(
    execFileSync(
      "cf",
      [
        "d1",
        "list",
        "--name",
        ACCOUNTS_DATABASE,
        "--fields",
        "uuid,name",
        "--quiet",
      ],
      { env: cfEnv, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
    ),
    ACCOUNTS_DATABASE,
  );
  run("cf", migrationArgs(databaseId), cfEnv);
  const temporary = await fs.mkdtemp(
    path.join(os.tmpdir(), "sharpen-secrets-"),
  );
  const file = path.join(temporary, "secrets.json");
  try {
    await fs.writeFile(file, JSON.stringify(secrets), { mode: 0o600 });
    run("cf", ["deploy", "--prebuilt", "--secrets-file", file], cfEnv);
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

switch (process.argv[2]) {
  case "--build-only":
    build();
    break;
  case "--carry-only":
    carryAssets();
    break;
  case "--upload-only":
    await upload();
    break;
  case undefined:
    build();
    carryAssets();
    await upload();
    break;
  default:
    throw new Error(
      "Expected --build-only, --carry-only, --upload-only, or no argument.",
    );
}
