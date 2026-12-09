#!/usr/bin/env node
// Fails when code learns whether a module is on any other way than moduleOn()
// from src/core/module-registry.ts: a read of the legacy team state, or of kv
// `modules` outside the registry. Run with no arguments for the repo, or with
// directories to scan. Before scanning, it plants a direct read in a temporary
// directory and fails unless that read is caught.
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

const ALLOWED = new Set([join("src", "core", "module-registry.ts")]);
const RULES = [
  [/\bteam\??\.state\b/, "legacy team state"],
  [/\bteamModule\??\.state\b/, "legacy team state"],
  [/\bteamState\s*\(/, "teamState()"],
  [/\bteamTransition\s*\(/, "teamTransition()"],
  [/\.get\s*(<[^>]*>)?\(\s*(["'`]modules["'`]|MODULES_KEY)/, "kv modules"],
];

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "node_modules" ? [] : files(path);
    return /\.(ts|tsx|mjs|js)$/.test(entry.name) ? [path] : [];
  });
}

function scan(root, dirs) {
  const found = [];
  for (const dir of dirs)
    for (const file of files(join(root, dir))) {
      const name = relative(root, file).split("/").join(sep);
      if (ALLOWED.has(name)) continue;
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, index) => {
          for (const [rule, what] of RULES)
            if (rule.test(line))
              found.push(`${name}:${index + 1}: ${what}: ${line.trim()}`);
        });
    }
  return found;
}

const planted = mkdtempSync(join(tmpdir(), "module-reads-"));
try {
  writeFileSync(
    join(planted, "planted.ts"),
    'if (settings.team.state === "on") send();\nconst m = storage.kv.get("modules");\n',
  );
  if (scan(planted, ["."]).length !== 2) {
    console.error(
      "check-module-reads: the planted direct reads were not caught",
    );
    process.exit(1);
  }
} finally {
  rmSync(planted, { recursive: true, force: true });
}

const args = process.argv.slice(2);
const found = scan(process.cwd(), args.length ? args : ["src", "web"]);
if (found.length) {
  console.error(
    `Read a module's switch with moduleOn() from src/core/module-registry.ts:\n${found.join("\n")}`,
  );
  process.exit(1);
}
