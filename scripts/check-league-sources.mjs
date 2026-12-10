#!/usr/bin/env node
// Fails when code names a league source by a hard-coded id ("khl", khl:, an
// import of the khl files) outside the registry (src/team/league/sources.ts)
// and the source's own files. Today's remaining sites are a baseline, per file,
// that may only shrink: a file may not have more sites than listed, and a file
// not listed may have none. Before scanning, it plants a source id in a
// temporary directory and fails unless that is caught.
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

// The registry, its names, and the KHL source's own files (they move to sources/khl/ in L02a).
// refs.ts holds the stored league references the migrations rewrite: stored-value history.
const OWN = [
  join("src", "copy.ts"),
  join("src", "team", "league", "sources.ts"),
  join("src", "team", "league", "refs.ts"),
  join("src", "team", "league", "khl.ts"),
  join("src", "team", "league", "khl-pages.ts"),
];
const OWN_DIRS = [join("src", "team", "league", "sources") + sep];
// Migration bodies hold the literals of data already stored; a landed migration can never lose them.
// They are exempt by rule, not counted in the baseline: any schema.ts, and any migrations folder.
const isMigration = (name) =>
  /(^|[\\/])schema\.ts$/.test(name) || /[\\/]migrations[\\/]/.test(name);
// Occurrences, not lines. In order: an import of a khl file (including inside sources/khl/),
// a quoted id or khl-... name, an object key, a property access, the KHL provider constant.
const SITE =
  /\b(?:from|import)\s*\(?\s*["'][^"']*\/khl(?:[-/.][^"']*)?["']|["'`]khl(?:["'`:]|-)|\bkhl\s*:|\.khl\b|\bkhlProvider\b/gi;
// Sites per file today. A ratchet: the count must equal this exactly, so lowering a
// number happens in the same change that removes a site, and a new site cannot hide in a gap.
const BASELINE = {
  "src/team/league/feed.ts": 2,
  "src/team/league/images.ts": 1,
  "src/team/league/jobs.ts": 6,
  "src/team/league/provider.ts": 1,
  "src/team/league/sheet.ts": 1,
  "src/team/league/upload.ts": 4,
  "src/team/players.ts": 4,
  "src/team/rules/books/books.ts": 3,
  // One is the rulebook id; the other names the league that suggests it, until R05b moves that to the source.
  "src/team/rules/books/team.ts": 2,
  "src/team/rules/seed/khl-2026-09-15.ts": 3,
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
  ['const url = "https://krakenhockeyleague.com/x"; // khl', 0],
];

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "node_modules" ? [] : files(path);
    return /\.(ts|tsx|mjs|js)$/.test(entry.name) ? [path] : [];
  });
}

const countSites = (text) =>
  (
    text
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(?<![:"'`\w])\/\/.*$/gm, "")
      .match(SITE) ?? []
  ).length;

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
