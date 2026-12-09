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
  [
    /\{[^}]*\bstate\b[^}]*\}\s*=\s*[^;]*\bteam\b/,
    "legacy team state (destructured)",
  ],
  [/=\s*\w*[sS]ettings\w*\??\.team\s*;?\s*$/, "an alias of settings.team"],
  [/\bteam\??\.?\[\s*["'`]state["'`]\s*\]/, "legacy team state (bracket)"],
  [/\bteamState\s*\(/, "teamState()"],
  [/\bteamTransition\s*\(/, "teamTransition()"],
  [/["']modules["']|\bMODULES_KEY\b/, "kv modules"],
  [/\bmodules\s*\??\.\s*(team|sharpening)\b/, "a module's switch"],
  [/\bmodules\s*\??\.?\s*\[/, "a module's switch (indexed)"],
];
// Each form the guard must catch, and one use it must leave alone.
const PLANTED = [
  'if (settings.team.state === "on") send();',
  'const { state } = settings.team; if (state === "off") stop();',
  "const t = settings.team;",
  'settings.team["state"]',
  'const m = storage.kv.get("modules");',
  'const K = "modules"; storage.kv.get(K);',
  "const on = data.modules.team?.on;",
  'const on = data.modules["team"].on;',
];
const CLEAN = 'if (moduleOn(source, "team")) send();';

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
  for (const [index, line] of [...PLANTED, CLEAN].entries())
    writeFileSync(join(planted, `planted${index}.ts`), `${line}\n`);
  const caught = new Set(scan(planted, ["."]).map((hit) => hit.split(":")[0]));
  const missed = [...PLANTED, CLEAN].filter(
    (_line, index) =>
      caught.has(`planted${index}.ts`) !== index < PLANTED.length,
  );
  if (missed.length) {
    console.error(
      `check-module-reads: the guard is wrong about:\n${missed.join("\n")}`,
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
