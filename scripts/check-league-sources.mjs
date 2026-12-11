#!/usr/bin/env node
// Three rules for league sources (design 5.5):
// 1. No file outside a source's own folder names it ("khl", khl:, an import of the khl files), except the
//    registry (src/team/league/sources.ts, sources/runtimes.ts), the names in src/copy.ts and migrations. The
//    rulebook files below still carry the KHL rulebook's stored id: a baseline, per file, that may only shrink.
// 2. Every source is listed: each folder under sources/ is in LEAGUE_SOURCES, LEAGUE_SOURCE_NAMES and
//    SOURCE_RUNTIMES, and each listed source has its folder.
// 3. Every descriptor's bot line is on the bot page (web/bot.html).
// Before scanning, it plants offenders in a temporary directory and fails unless each is caught.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";

// The registry, its runtime list and its names, and the KHL source's own folder.
// sources/khl/refs.ts holds the stored league references the migrations rewrite: stored-value history.
const OWN = [
  join("src", "copy.ts"),
  join("src", "team", "league", "sources.ts"),
  join("src", "team", "league", "sources", "runtimes.ts"),
];
const OWN_DIRS = [join("src", "team", "league", "sources", "khl") + sep];
// Migration bodies hold the literals of data already stored; a landed migration can never lose them.
// They are exempt by rule, not counted in the baseline: any schema.ts, and any migrations folder.
const isMigration = (name) =>
  /(^|[\\/])schema\.ts$/.test(name) || /[\\/]migrations[\\/]/.test(name);
// Occurrences, not lines. In order: an import of a khl file (including inside sources/khl/),
// a quoted id or khl-... name, an object key, a property access, the KHL provider constant, its league reference
// constants, its host and its logo path; then a bare word (an identifier, shorthand, or UI text such as <i>khl</i>),
// char codes, and a letter array. Escapes and joined string pieces are undone first (see plain()).
const SITE =
  /\b(?:from|import)\s*\(?\s*["'][^"']*\/khl(?:[-/.][^"']*)?["']|["'`]khl(?:["'`:]|-)|\bkhl\s*:|\.khl\b|\bkhlProvider\b|\bKHL_(?:LEGACY_)?LEAGUE_REF\b|krakenhockeyleague\.com|\/league-logos\/khl\b|\bkhl\b|fromCharCode\(\s*107\s*,\s*104\s*,\s*108\b|\[\s*["'`]k["'`]\s*,\s*["'`]h["'`]\s*,\s*["'`]l["'`]\s*\]/gi;
// Sites per file today. A ratchet: the count must equal this exactly, so lowering a
// number happens in the same change that removes a site, and a new site cannot hide in a gap.
// The rulebook files hold the KHL rulebook's stored id and its shipped rules until the rulebook packages (R05b, R06) move them to the source.
const BASELINE = {
  "src/team/rules/books/books.ts": 3,
  // One is the rulebook id; one names the league that suggests it, until R05b moves that to the source; one is the refs import path; four are the two refs constants, imported and used.
  "src/team/rules/books/team.ts": 7,
  // Three more than before are the refs constant (imported, used) and the rules file's host, which the guard now sees; one is the league's name in a shipped rule's text (the bare-word check).
  "src/team/rules/seed/khl-2026-09-15.ts": 8,
  "src/team/rules/store.ts": 1,
};
const PLANTED = [
  ['const id = "khl";', 1],
  ["const key = `khl:` + league;", 1],
  ["const p = { khl: provider };", 1],
  ['import { x } from "./khl.ts";', 1],
  ['import { x } from "./khl.js";', 1],
  ['import { x } from "./sources/khl/index";', 1],
  ['import { x } from "./khl/index.ts";', 1],
  ['import { x } from "./seed/khl-2026-09-15";', 1],
  ['const m = await import("./khl-pages");', 1],
  ['const f = "khl-csv";', 1],
  ["const p = khlProvider;", 1],
  ["const p = LEAGUE_SOURCES.khl;", 1],
  ["const n = LEAGUE_SOURCE_NAMES.khl;", 1],
  ["const id = 'KHL';", 1],
  ['const a = "khl", b = "khl";', 2],
  ['const a = x.khl + `khl:` + "khl";', 3],
  ['const id = sourceOf(provider)?.id; // "khl-style" is fine', 0],
  ['/* "khl" */ const id = sourceOf(provider)?.id;', 0],
  ['const url = "https://krakenhockeyleague.com/x"; // khl', 1],
  ['import { KHL_LEAGUE_REF } from "./refs";', 1],
  ["const r = KHL_LEGACY_LEAGUE_REF;", 1],
  ['const p = "/league-logos/khl/x";', 1],
  ['const id = "k" + "hl";', 1],
  ['const id = "kh" + "l";', 1],
  ['const id = "\\x6bhl";', 1],
  ['const id = "\\u006bhl";', 1],
  ['const id = "\\u{6b}hl";', 1],
  ["const khl = 1;", 1],
  ["const p = { khl };", 1],
  ["const a = <i>khl</i>;", 1],
  ["const a = <b>KHL</b>;", 1],
  ["const id = String.fromCharCode(107, 104, 108);", 1],
  ['const id = ["k", "h", "l"].join("");', 1],
  ["const khlish = 1; const mykhl = 2;", 0],
];

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "node_modules" ? [] : files(path);
    return /\.(ts|tsx|mjs|js)$/.test(entry.name) ? [path] : [];
  });
}

/** The text as a reader of the code would see it: no comments, string escapes decoded, adjacent string pieces joined. */
const plain = (text) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(?<![:"'`\w])\/\/.*$/gm, "")
    .replace(
      /\\x([0-9a-f]{2})|\\u([0-9a-f]{4})|\\u\{([0-9a-f]+)\}/gi,
      (_, a, b, c) => String.fromCodePoint(Number.parseInt(a ?? b ?? c, 16)),
    )
    .replace(/(["'`])\s*\+\s*\1/g, "");

const countSites = (text) => (plain(text).match(SITE) ?? []).length;

/** Sites per file, as posix-style paths relative to root. */
function scan(root, dirs) {
  const counts = {};
  for (const dir of dirs)
    for (const file of files(join(root, dir))) {
      const name = relative(root, file);
      if (OWN.includes(name) || OWN_DIRS.some((own) => name.startsWith(own)))
        continue;
      if (isMigration(name)) continue;
      const sites = countSites(readFileSync(file, "utf8"));
      if (sites) counts[name.split(sep).join("/")] = sites;
    }
  return counts;
}

// Sources whose folder exists before the registry lists them. A source leaves this list when it is registered, and the
// check fails while it is on it and listed. ical: registered by L10b, with its link storage and fetch rules.
const UNLISTED = [];

const SOURCES_DIR = join("src", "team", "league", "sources");
const read = (root, ...path) => readFileSync(join(root, ...path), "utf8");
const idsIn = (text, pattern) => [...text.matchAll(pattern)].map((m) => m[1]);

/** Problems with the registry of the tree at `root`: unlisted sources, missing names or runtimes, bot lines not on the bot page. */
function registryProblems(root) {
  const problems = [];
  const registry = read(root, "src", "team", "league", "sources.ts");
  const listed = idsIn(registry, /^ {4}id: "(\w+)",/gm);
  const named = idsIn(
    read(root, "src", "copy.ts").match(
      /LEAGUE_SOURCE_NAMES = \{([^}]*)\}/,
    )?.[1] ?? "",
    /\b(\w+):/g,
  );
  const runtimes = idsIn(
    read(root, SOURCES_DIR, "runtimes.ts").match(
      /SOURCE_RUNTIMES[^=]*=\s*\{([^}]*)\}/,
    )?.[1] ?? "",
    /\b(\w+):/g,
  );
  const folders = readdirSync(join(root, SOURCES_DIR), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  for (const folder of folders)
    if (!listed.includes(folder) && !UNLISTED.includes(folder))
      problems.push(
        `${folder}: a source folder that LEAGUE_SOURCES in sources.ts does not list`,
      );
  for (const id of listed) {
    if (UNLISTED.includes(id))
      problems.push(`${id}: listed, so it leaves UNLISTED in this script`);
    if (!folders.includes(id))
      problems.push(`${id}: listed with no folder under ${SOURCES_DIR}`);
    if (!named.includes(id))
      problems.push(`${id}: no name in LEAGUE_SOURCE_NAMES (src/copy.ts)`);
    if (!runtimes.includes(id))
      problems.push(
        `${id}: no runtime in SOURCE_RUNTIMES (sources/runtimes.ts)`,
      );
  }
  const page = read(root, "web", "bot.html");
  const lines = idsIn(registry, /botLine:\s*"((?:[^"\\]|\\.)*)"/g);
  if (lines.length !== listed.length)
    problems.push(
      `${listed.length} sources are listed but ${lines.length} have a botLine in sources.ts`,
    );
  for (const line of lines)
    if (!page.includes(line))
      problems.push(`bot line missing from web/bot.html: ${line}`);
  return problems;
}

function differ(counts, baseline) {
  return [...new Set([...Object.keys(counts), ...Object.keys(baseline)])]
    .map((name) => [name, counts[name] ?? 0, baseline[name] ?? 0])
    .filter(([, sites, expected]) => sites !== expected);
}

const planted = mkdtempSync(join(tmpdir(), "league-sources-"));
try {
  for (const [index, [line]] of PLANTED.entries())
    writeFileSync(join(planted, `planted${index}.ts`), `${line}\n`);
  const expected = Object.fromEntries(
    PLANTED.flatMap(([, count], index) =>
      count ? [[`planted${index}.ts`, count]] : [],
    ),
  );
  const wrong = differ(scan(planted, ["."]), expected).map(
    ([name]) => PLANTED[Number(name.match(/\d+/)[0])][0],
  );
  if (wrong.length) {
    console.error(
      `check-league-sources: the guard is wrong about:\n${wrong.join("\n")}`,
    );
    process.exit(1);
  }
} finally {
  rmSync(planted, { recursive: true, force: true });
}

// The registry checks must pass a clean tree and catch each plant.
const tree = (change = {}) => {
  const root = mkdtempSync(join(tmpdir(), "league-registry-"));
  const files = {
    "src/team/league/sources.ts": `const X = { alpha: {\n    id: "alpha",\n    botLine: "Alpha line.",\n  } };`,
    "src/copy.ts":
      'export const LEAGUE_SOURCE_NAMES = { alpha: "Alpha" } as const;',
    "src/team/league/sources/runtimes.ts":
      "export const SOURCE_RUNTIMES = { alpha: alphaSource };",
    "src/team/league/sources/alpha/index.ts": "export {};",
    "web/bot.html": "<p>Alpha line.</p>",
    ...change,
  };
  for (const [name, text] of Object.entries(files)) {
    if (text === null) continue;
    const path = join(root, ...name.split("/"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
};
const REGISTRY_PLANTS = [
  [
    "an unlisted source folder",
    { "src/team/league/sources/beta/index.ts": "export {};" },
    "beta: a source folder",
  ],
  [
    "a listed source with no name",
    { "src/copy.ts": "export const LEAGUE_SOURCE_NAMES = { } as const;" },
    "alpha: no name",
  ],
  [
    "a listed source with no runtime",
    {
      "src/team/league/sources/runtimes.ts":
        "export const SOURCE_RUNTIMES = { };",
    },
    "alpha: no runtime",
  ],
  [
    "a bot line missing from the bot page",
    { "web/bot.html": "<p>Nothing.</p>" },
    "bot line missing",
  ],
  [
    "a listed source with no bot line",
    {
      "src/team/league/sources.ts":
        'const X = { alpha: {\n    id: "alpha",\n  } };',
    },
    "have a botLine",
  ],
];
{
  const wrong = [];
  const clean = tree();
  try {
    if (registryProblems(clean).length) wrong.push("a clean registry");
  } finally {
    rmSync(clean, { recursive: true, force: true });
  }
  for (const [label, change, message] of REGISTRY_PLANTS) {
    const root = tree(change);
    try {
      if (!registryProblems(root).some((problem) => problem.includes(message)))
        wrong.push(label);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  if (wrong.length) {
    console.error(
      `check-league-sources: the registry check is wrong about:\n${wrong.join("\n")}`,
    );
    process.exit(1);
  }
}

const problems = registryProblems(process.cwd());
if (problems.length) {
  console.error(
    `Every league source is listed in src/team/league/sources.ts (and named in src/copy.ts, run from sources/runtimes.ts), and its bot line is on web/bot.html:\n${problems.join("\n")}`,
  );
  process.exit(1);
}

const found = scan(process.cwd(), ["src", "web"]);
const off = differ(found, BASELINE);
if (off.length) {
  console.error(
    `Look a league source up with sourceOf() from src/team/league/sources.ts, not by id. The count must equal the baseline: a new site is not allowed, and a removed site lowers its baseline in the same change:\n${off
      .map(
        ([name, sites, expected]) => `${name}: ${sites} (baseline ${expected})`,
      )
      .join("\n")}`,
  );
  process.exit(1);
}
