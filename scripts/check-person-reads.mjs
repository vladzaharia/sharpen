#!/usr/bin/env node
// Fails when SQL outside src/people reads `people.name`: a name is asked of
// src/people/facts.ts, so one person has one name everywhere. Before scanning,
// it checks that planted reads are caught and clean ones are left alone.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// The reads that stay, each for the reason above it: how many a file holds.
const ALLOWED = new Map([
  // The person's own form, which edits what they registered.
  ["src/profiles.ts", 1],
  ["src/player/registration.ts", 1],
  // A join moves the stored name from one record to the other.
  ["src/team/merge.ts", 1],
  // The Results list's one statement, in namesOf's order, to stay within its query cap.
  ["src/team/result.ts", 1],
]);
const PLANTED = [
  "SELECT name FROM people WHERE id = ?",
  "SELECT id, name, number FROM people",
  "SELECT people.name FROM profiles JOIN people ON people.id = profiles.person_id",
  "SELECT a.slot, p.name AS who FROM answers a LEFT JOIN people p ON p.id = a.person_id",
  "SELECT t.id FROM teams t JOIN people AS x ON x.id = t.id ORDER BY x.name",
  "SELECT people.*, teams.name FROM people JOIN teams ON teams.id = people.team_id",
  "SELECT * FROM people WHERE id = ?",
];
const CLEAN = [
  "SELECT id, number FROM people",
  "SELECT teams.name FROM people JOIN teams ON teams.id = people.team_id",
  "UPDATE people SET name = ? WHERE id = ?",
  "INSERT INTO people (id, name) VALUES (?, ?)",
  "SELECT name FROM members",
  "SELECT id FROM people WHERE id IN (SELECT person_id FROM team_players)",
];

/** Whether one statement, or a piece of one, reads a person's registered name. */
function reads(sql) {
  if (/\bpeople\.(name\b|\*)/.test(sql)) return true;
  for (const [, alias] of sql.matchAll(
    /\b(?:FROM|JOIN)\s+people\s+(?:AS\s+)?(?!(?:WHERE|ON|JOIN|LEFT|INNER|ORDER|GROUP|LIMIT|UNION)\b)([A-Za-z_]\w*)/gi,
  ))
    if (new RegExp(`\\b${alias}\\.(name\\b|\\*)`).test(sql)) return true;
  // Unqualified, in a select whose own table is people.
  for (const [, columns] of sql.matchAll(
    /\bSELECT\b((?:(?!\bSELECT\b|\bFROM\b)[\s\S])*)\bFROM\s+people\b/gi,
  ))
    if (/(^|,)\s*(DISTINCT\s+)?(name\b|\*)/i.test(columns)) return true;
  return false;
}

// Comments are matched too, so that a quote in one opens no string.
const TOKENS =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g;

/** The text of every string in a file, with its line; a template's holes read as `?`. */
function strings(source) {
  return [...source.matchAll(TOKENS)]
    .filter(([token]) => !token.startsWith("/"))
    .map((match) => ({
      text: match[0].slice(1, -1).replace(/\$\{[^}]*\}/g, "?"),
      line: source.slice(0, match.index).split("\n").length,
    }));
}

const wrong = [
  ...PLANTED.filter((sql) => !reads(sql)).map((sql) => `missed: ${sql}`),
  ...CLEAN.filter(reads).map((sql) => `refused: ${sql}`),
];
if (wrong.length) {
  console.error(`check-person-reads: the guard is wrong:\n${wrong.join("\n")}`);
  process.exit(1);
}

const root = join(import.meta.dirname, "..");
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
const found = [];
for (const path of files(join(root, "src"))) {
  const name = relative(root, path).split("\\").join("/");
  if (name.startsWith("src/people/")) continue;
  const lines = strings(readFileSync(path, "utf8"))
    .filter(({ text }) => reads(text))
    .map(({ line }) => `${name}:${line}`);
  if (lines.length > (ALLOWED.get(name) ?? 0)) found.push(...lines);
}
const stale = [...ALLOWED.keys()].filter(
  (name) => !files(join(root, "src")).includes(join(root, name)),
);
if (found.length || stale.length) {
  if (found.length)
    console.error(
      `check-person-reads: people.name is read outside src/people; use namesOf or nameOf:\n${found.join("\n")}`,
    );
  if (stale.length)
    console.error(
      `check-person-reads: allowed but missing: ${stale.join(", ")}`,
    );
  process.exit(1);
}
