#!/usr/bin/env node
// A booking system is named only in its own adapter file: no file under src/stick-puck/ outside it may carry its
// id, its name or one of its domains. Exempt: the registry (adapters/index.ts), the pack data files (packs/), and
// the DaySmart games and team-search job (jobs/daysmart-games.ts).
// No file under src/ imports the test registry (testing.ts). Comments do not count. Before scanning it plants offenders in a temporary directory and fails unless each is caught.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";

// The app's own imports leave off ".ts" (the bundler resolves them); plain node needs it. Folder imports are not resolved: import index files by name.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      // A file and a folder may share a name ("sources.ts" beside "sources/"): the file is meant.
      const missing =
        error?.code === "ERR_MODULE_NOT_FOUND" ||
        error?.code === "ERR_UNSUPPORTED_DIR_IMPORT";
      if (!missing || !specifier.startsWith(".")) throw error;
      return next(`${specifier}.ts`, context);
    }
  },
});

const DIR = join("src", "stick-puck");
const REGISTRY = join(DIR, "adapters", "index.ts");
const PACKS = join(DIR, "packs") + sep;
// System id → files outside its adapter that may still name it.
const GAMES = { daysmart: [join(DIR, "jobs", "daysmart-games.ts")] };

const quote = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The words that name a system: its id, its name and its domains. */
const termsOf = (adapter) => [adapter.id, adapter.name, ...adapter.domains];
const stripComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(?<![:"'`\w])\/\/.*$/gm, "");

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory()
      ? files(path)
      : /\.(ts|tsx|mjs|js)$/.test(entry.name)
        ? [path]
        : [];
  });
}

/** `file: system` for each file that names a system it may not. */
function offences(root, adapters) {
  const found = [];
  for (const file of files(join(root, DIR))) {
    const name = relative(root, file);
    if (name === REGISTRY || name.startsWith(PACKS)) continue;
    const text = stripComments(readFileSync(file, "utf8"));
    for (const adapter of adapters) {
      if (name === join(DIR, "adapters", `${adapter.id}.ts`)) continue;
      if (GAMES[adapter.id]?.includes(name)) continue;
      const pattern = new RegExp(
        `(?<![\\w-])(?:${termsOf(adapter).map(quote).join("|")})(?![\\w-])`,
        "i",
      );
      if (pattern.test(text)) found.push(`${name}: ${adapter.id}`);
    }
  }
  return found;
}

const TESTING = join(DIR, "testing.ts");
const TESTING_IMPORT =
  /from\s+["'][^"']*\/testing(?:\.ts)?["']|import\s*\(\s*["'][^"']*\/testing(?:\.ts)?["']/;
/** Files under src/ that import the test registry. */
function testingImports(root) {
  return files(join(root, "src"))
    .filter((file) => relative(root, file) !== TESTING)
    .filter((file) =>
      TESTING_IMPORT.test(stripComments(readFileSync(file, "utf8"))),
    )
    .map((file) => relative(root, file));
}

const sample = [
  { id: "alpha", name: "Alpha Sports", domains: ["alpha.example"] },
  { id: "beta", name: "Beta", domains: ["beta.example"] },
];
const PLANTED = [
  ["adapters/alpha.ts", 'const id = "alpha";', false],
  ["adapters/beta.ts", 'const id = "alpha";', true],
  ["feed.ts", 'if (a === "alpha") run();', true],
  ["feed.ts", 'const url = "https://api.alpha.example/x";', true],
  ["feed.ts", "const n = `Alpha Sports`;", true],
  ["feed.ts", "// alpha is fine in a comment\nconst x = 1;", false],
  ["feed.ts", "const alphabet = 1;", false],
  ["packs/one.ts", 'const source = { adapter: "alpha" };', false],
  ["adapters/index.ts", "export const ADAPTERS = { alpha, beta };", false],
];
const planted = mkdtempSync(join(tmpdir(), "rink-sources-"));
try {
  const wrong = [];
  for (const [index, [name, text, offends]] of PLANTED.entries()) {
    const root = join(planted, String(index));
    const path = join(root, DIR, ...name.split("/"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${text}\n`);
    if (offences(root, sample).length > 0 !== offends)
      wrong.push(`${name}: ${text}`);
  }
  for (const [index, [text, offends]] of [
    ['import { registerForTests } from "../testing";', true],
    ['import { registerForTests } from "./stick-puck/testing";', true],
    ['import { x } from "./testing-tools";', false],
    ['// import { x } from "./testing";', false],
  ].entries()) {
    const root = join(planted, `testing-${index}`);
    const path = join(root, "src", "feed.ts");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${text}\n`);
    if (testingImports(root).length > 0 !== offends) wrong.push(text);
  }
  if (wrong.length) {
    console.error(
      `check-rink-sources: the guard is wrong about:\n${wrong.join("\n")}`,
    );
    process.exit(1);
  }
} finally {
  rmSync(planted, { recursive: true, force: true });
}

const imported = testingImports(process.cwd());
if (imported.length) {
  console.error(
    `Only tests import src/stick-puck/testing.ts:\n${imported.join("\n")}`,
  );
  process.exit(1);
}

const { ADAPTERS } = await import(
  join(process.cwd(), "src", "stick-puck", "adapters", "index.ts")
);
const found = offences(process.cwd(), Object.values(ADAPTERS));
if (found.length) {
  console.error(
    `A booking system is named only in its own adapter file (src/stick-puck/adapters/<id>.ts), the registry and the pack data files. Look an adapter up in ADAPTERS by the id a request or config carries:\n${found.join("\n")}`,
  );
  process.exit(1);
}
