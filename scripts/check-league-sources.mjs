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
const OWN = [
  join("src", "copy.ts"),
  join("src", "team", "league", "sources.ts"),
  join("src", "team", "league", "khl.ts"),
  join("src", "team", "league", "khl-pages.ts"),
];
const OWN_DIRS = [join("src", "team", "league", "sources") + sep];
const SITE =
  /["'`]khl["'`:]|\bkhl\s*:|\bkhlProvider\b|\/khl(?:-pages)?(?:\.ts)?["']/;
// Sites per file today. Lower a number when a site is removed; never raise one.
const BASELINE = {
  "src/team/league/feed.ts": 2,
  "src/team/league/images.ts": 1,
  "src/team/league/jobs.ts": 3,
  "src/team/league/provider.ts": 1,
  "src/team/league/sheet.ts": 1,
  "src/team/league/upload.ts": 1,
  "src/team/players.ts": 6,
  "src/team/rules/seed/khl-2026-09-15.ts": 2,
};
const PLANTED = [
  'const id = "khl";',
  "const key = `khl:` + league;",
  "const p = { khl: provider };",
  'import { x } from "./khl.ts";',
  "const p = khlProvider;",
];
const CLEAN = 'const id = sourceOf(provider)?.id; // "khl-style" is fine';

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "node_modules" ? [] : files(path);
    return /\.(ts|tsx|mjs|js)$/.test(entry.name) ? [path] : [];
  });
}

/** Sites per file, as posix-style paths relative to root. */
function scan(root, dirs) {
  const counts = {};
  for (const dir of dirs)
    for (const file of files(join(root, dir))) {
      const name = relative(root, file);
      if (OWN.includes(name) || OWN_DIRS.some((own) => name.startsWith(own)))
        continue;
      const sites = readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => SITE.test(line)).length;
      if (sites) counts[name.split(sep).join("/")] = sites;
    }
  return counts;
}

function over(counts, baseline) {
  return Object.entries(counts).filter(
    ([name, sites]) => sites > (baseline[name] ?? 0),
  );
}

const planted = mkdtempSync(join(tmpdir(), "league-sources-"));
try {
  const lines = [...PLANTED, CLEAN];
  for (const [index, line] of lines.entries())
    writeFileSync(join(planted, `planted${index}.ts`), `${line}\n`);
  const caught = new Set(over(scan(planted, ["."]), {}).map(([n]) => n));
  const missed = lines.filter(
    (_line, index) =>
      caught.has(`planted${index}.ts`) !== index < PLANTED.length,
  );
  if (missed.length) {
    console.error(
      `check-league-sources: the guard is wrong about:\n${missed.join("\n")}`,
    );
    process.exit(1);
  }
} finally {
  rmSync(planted, { recursive: true, force: true });
}

const found = scan(process.cwd(), ["src", "web"]);
const excess = over(found, BASELINE);
if (excess.length) {
  console.error(
    `Look a league source up with sourceOf() from src/team/league/sources.ts, not by id. New or more sites than the baseline:\n${excess
      .map(
        ([name, sites]) =>
          `${name}: ${sites} (baseline ${BASELINE[name] ?? 0})`,
      )
      .join("\n")}`,
  );
  process.exit(1);
}
for (const [name, sites] of Object.entries(BASELINE))
  if ((found[name] ?? 0) < sites)
    console.log(
      `check-league-sources: ${name} is down to ${found[name] ?? 0}; lower its baseline.`,
    );
