#!/usr/bin/env node
// Fails when `how` or `off` of a game's record is read outside the two record
// folders. What may be judged and what may be shown is asked of the opened
// record, so a filled-in place can never count. Before scanning, it checks that
// planted reads are caught and clean ones are left alone.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const HOMES = ["video/vision/record/", "src/team/coaching/record/"];
// Hone is where a record can be at hand. Elsewhere `how` is another word.
const NEAR = /^(src\/team\/coaching|web\/apps\/hone|video)\//;

const LISTS =
  "at|length|slice|map|filter|reduce|forEach|every|some|find|findIndex|indexOf|includes|entries|values|join|charAt|split|startsWith|endsWith";
const RULES = {
  ts: [
    // The types that hold the lists, and the lists by name.
    /\b(PathMinute|MoveMinute)\b/,
    /\.\s*how\b(?!\s*\()/,
    /\[\s*["'`](how|off)["'`]\s*\]/,
    // By id it is a table of what is switched off, by moment the list.
    new RegExp(
      `\\boff\\s*(\\?\\.)?\\s*\\[(?!id\\])|\\boff\\s*\\??\\.\\s*(${LISTS})\\b`,
    ),
    /\{[^{}]*\bhow\b[^{}]*\}\s*(=(?!=|>)|of\b)/,
    /\.\.\.\s*[\w.]+\.off\b/,
  ],
  py: [
    /\b(PathMinute|MoveMinute)\b/,
    /(?<!values)(?<!\[["'](?:rink|cam|values)["']\])\s*\[\s*["'](how|off)["']\s*\](?!\s*=(?!=))/,
    /(?<!values)(?<!\[["'](?:rink|cam|values)["']\])\.(get|pop)\(\s*["'](how|off)["']/,
    /itemgetter\([^)]*["'](how|off)["']/,
  ],
};
const PLANTED = {
  ts: [
    'if (row.how[i] === "s") count++;',
    "const seen = row.how;",
    'row["off"]',
    "const feet = row.off[i] / 10;",
    "row.off.map((n) => n / 10)",
    "const { id, how } = row;",
    "for (const { how, x } of rows)",
    "import type { PathMinute } from './record/form';",
    "Math.max(...row.off)",
  ],
  py: [
    'if row["how"][i] == "s":',
    "feet = row['off'][i] / 10",
    'row.get("how")',
    "from .record.form import PathMinute",
    'rows.sort(key=itemgetter("off"))',
  ],
};
const CLEAN = {
  ts: [
    "const near = spot.off < 2;",
    "head.rink.off.middle",
    "head.cam.off",
    "// how it is known: row.how[i]",
    "const { x, y, off } = spot;",
    "play.values.off",
    "disabled={off[id]}",
  ],
  py: [
    "spot.off < 2",
    'head["rink"]["off"]["ends"]',
    'head["cam"]["off"]',
    'values["off"]',
    'play["values"]["off"]',
    '{"off": len(left), "on": len(came)}',
    '# row["how"]',
  ],
};

/** Comments are blanked, and keep their lines. */
const bare = (source, kind) =>
  source.replace(
    kind === "ts"
      ? /\/\*[\s\S]*?\*\/|(?<![:"'`\\])\/\/[^\n]*/g
      : /(?<=^|\s)#[^\n]*/g,
    (comment) => comment.replace(/[^\n]/g, " "),
  );
const reads = (source, kind) => {
  const code = bare(source, kind);
  return RULES[kind].flatMap((rule) =>
    [...code.matchAll(new RegExp(rule, "g"))].map(
      ({ index }) => code.slice(0, index).split("\n").length,
    ),
  );
};

const wrong = ["ts", "py"].flatMap((kind) => [
  ...PLANTED[kind]
    .filter((code) => !reads(code, kind).length)
    .map((code) => `missed: ${code}`),
  ...CLEAN[kind]
    .filter((code) => reads(code, kind).length)
    .map((code) => `refused: ${code}`),
]);
if (wrong.length) {
  console.error(
    `check-record-readers: the guard is wrong:\n${wrong.join("\n")}`,
  );
  process.exit(1);
}

const root = join(import.meta.dirname, "..");
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return ["node_modules", "tests", "generated", ".venv"].includes(
        entry.name,
      )
        ? []
        : files(path);
    return /(?<!\.test)\.(tsx?|mjs|js|py)$/.test(entry.name) ? [path] : [];
  });
const found = [];
let homes = 0;
for (const path of ["src", "web", "video"].flatMap((dir) =>
  files(join(root, dir)),
)) {
  const name = relative(root, path).split("\\").join("/");
  if (HOMES.some((home) => name.startsWith(home))) {
    homes++;
    continue;
  }
  const source = readFileSync(path, "utf8");
  if (!NEAR.test(name) && !/\brecord\/(form|judge)\b/.test(source)) continue;
  const lines = reads(source, name.endsWith(".py") ? "py" : "ts");
  found.push(...new Set(lines.map((line) => `${name}:${line}`)));
}
if (found.length || !homes) {
  console.error(
    homes
      ? `check-record-readers: read outside the record; ask judge, movement, show or present:\n${found.join("\n")}`
      : "check-record-readers: the record's folders are missing",
  );
  process.exit(1);
}
