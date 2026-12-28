#!/usr/bin/env node
// Fails when `how` or `off` of a game's record is read outside the two record
// folders. What may be judged and what may be shown is asked of the opened
// record, so a filled-in place can never count. Before scanning, it checks that
// planted reads are caught and clean ones are left alone.
//
// A body in a record is for drawing only, so outside those folders nothing but
// the page's reader, stance.ts, names its rows, nothing takes _summed, which
// adds up their steps, and nothing in src/ takes anything from that reader. The
// reader may read how a body is known, only from `row.how`; every other
// rule holds for it too.
//
// The teaching program's judge is frozen: rules.json names its SHA-256. It skips
// filled-in places itself, and any change to it brings it under these rules.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const HOMES = ["video/vision/record/", "src/team/coaching/record/"];
const FROZEN = "video/teach/judge.py";
// Hone is where a record can be at hand. Elsewhere `how` is another word.
const NEAR = /^(src\/team\/coaching|web\/apps\/hone|video)\//;

const READER = "web/apps/hone/replay/world/stance.ts";
const ROWS = /\b(BodyFile|BodyRow|_summed)\b/;
const DRAWING = [
  /(\bfrom|\bimport\s*\(?|\brequire\s*\()\s*["'`][^"'`\n]*\/stance(\.[jt]s)?["'`]/,
];

// `how` as a field, and in the page's reader as any but a body row's.
const HOW = /\.\s*how\b(?!\s*\()/;
const ROW_HOW = /(?<!\brow)\.\s*how\b(?!\s*\()/;
const LISTS =
  "at|length|slice|map|filter|reduce|forEach|every|some|find|findIndex|indexOf|includes|entries|values|join|charAt|split|startsWith|endsWith";
const RULES = {
  ts: [
    // The types that hold the lists, and the lists by name.
    /\b(PathMinute|MoveMinute)\b/,
    HOW,
    /\[\s*["'`](how|off)["'`]\s*\]/,
    // By id it is a table of what is switched off, by moment the list.
    new RegExp(
      `\\boff\\s*(\\?\\.)?\\s*\\[(?!id\\])|\\boff\\s*\\??\\.\\s*(${LISTS})\\b`,
    ),
    // Taken out of a row, there or in a function's head; off under another name.
    /\{[^{}]*\bhow\b[^{}]*\}\s*(=(?!=|>)|of\b)/,
    /\(\s*\{[^{}]*\bhow\b[^{}]*\}\s*(:(?![^()]*\bhow\??:(?!\s*string))[^()]*)?\)\s*(=>|\{)/,
    /\{[^{}]*\boff\s*:\s*\w+[^{}]*\}\s*(=(?!=|>)(?![^;\n]*\b(spot|rink|cam|values)\b)|of\b)/,
    /\(\s*\{[^{}]*\boff\s*:\s*\w+[^{}]*\}\s*(:[^()]*)?\)\s*(=>|\{)/,
    /\.\.\.\s*[\w.]+\.off\b/,
  ],
  py: [
    /\b(PathMinute|MoveMinute)\b/,
    /(?<!values)(?<!\[["'](?:rink|cam|values)["']\])\s*\[\s*["'](how|off)["']\s*\](?!\s*=(?!=))/,
    /(?<!values)(?<!\[["'](?:rink|cam|values)["']\])\.(get|pop)\(\s*["'](how|off)["']/,
    /itemgetter\([^)]*["'](how|off)["']/,
    /\bcase\b[^\n]*["'](how|off)["']\s*:/,
  ],
};
// Unpacked files are `unknown` (`object` in Python): they are handed on, not
// looked into. A file that unpacks or checks them may go through the parts and
// their files, but not give them a form or go through a row's fields.
const RECORD =
  /\brecord[/.](form|judge|body)\b|\brecord import (form|judge|body)\b/;
const HOLDS =
  /\b(unpackPart|validPart|checkParts|Loaded|unpack|check_part|check_parts)\b/;
const KEYS = "(?!(?:i|n|m|id|at|name|part|minute)\\s*\\])[a-z_]\\w*";
const WHOLE = "(?!(?:[\\w.]+\\.)?(?:parts|files|loaded|minutes)\\s*\\))";
const HELD = {
  ts: [
    new RegExp(`\\bObject\\s*\\.\\s*(values|entries)\\(\\s*${WHOLE}`),
    new RegExp(`[\\w)\\]]\\s*(\\?\\.)?\\[\\s*${KEYS}\\s*\\]`),
    /\bas\s+(any\b|Record\s*<\s*string|\{)/,
  ],
  py: [
    /(?<!\b(?:parts|files|loaded|minutes))\.(values|items)\(\)/,
    new RegExp(`[\\w)\\]]\\[\\s*${KEYS}\\s*\\]`),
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
    "const { how: letters } = row;",
    "const { id, off: feet } = row;",
    "for (const { off: feet } of rows)",
    "rows.map(({ id, how }) => how)",
    "rows.map(({ off: feet }) => feet)",
    "function one({ how }: Row) {",
    "function one({ how }: { how: string }) {",
    "import { unpackPart } from './record/form';\nObject.values(row)",
    "import { unpackPart } from './record/form';\nObject.entries(rows[0])",
    "import { unpackPart } from './record/form';\nrow[k]",
    "import { unpackPart } from './record/form';\nrow as any",
    "import type { Loaded } from './record/form';\nloaded.places as { x: number[] }",
  ],
  py: [
    'if row["how"][i] == "s":',
    "feet = row['off'][i] / 10",
    'row.get("how")',
    "from .record.form import PathMinute",
    'rows.sort(key=itemgetter("off"))',
    'case {"id": id, "how": letters}:',
    "case {'off': feet}:",
    "from vision.record.form import unpack\nfor k, v in row.items(): pass",
    "from vision.record.form import unpack\nlist(row.values())",
    "from vision.record.form import unpack\nrow[k]",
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
    "function Failed({ how }: { how: Remark }) {",
    "const { off: feet } = spot;",
    'draw({ how: "fast", off: 2 });',
    "import { unpackPart } from './record/form';\nObject.entries(head.parts); files[n]",
    "Object.values(row); row[k]",
  ],
  py: [
    "spot.off < 2",
    'head["rink"]["off"]["ends"]',
    'head["cam"]["off"]',
    'values["off"]',
    'play["values"]["off"]',
    '{"off": len(left), "on": len(came)}',
    '# row["how"]',
    "from vision.record.form import unpack\nfor n, file in files.items(): parts[name][n] = file",
    "row.items(); row[k]",
  ],
};

const PLANTED_BODIES = [
  [READER, "const row = _summed(file);"],
  [
    "src/team/coaching/tally.ts",
    "import type { BodyRow } from './record/body';",
  ],
  ["web/apps/hone/replay/world/load.ts", "const file = files[0] as BodyFile;"],
  ["video/vision/tally.py", "from .record.body import BodyRow"],
  ["video/vision/tally.py", "from .record.body import (\n    _summed,\n)"],
  ["video/vision/film.py", "values = body._summed(row[name], limits)"],
  [
    "src/team/coaching/replays.ts",
    'import { openBodies } from "../../../web/apps/hone/replay/world/stance";',
  ],
  [
    "src/team/coaching/replays.ts",
    'export * from "../../../web/apps/hone/replay/world/stance.ts";',
  ],
  [
    "src/team/coaching/replays.ts",
    'await import("../../../web/apps/hone/replay/world/stance")',
  ],
];
const CLEAN_BODIES = [
  [READER, "import type { BodyFile } from '.../record/body';"],
  [
    "web/apps/hone/replay/world/floor.ts",
    'import type { Drawing } from "./stance";',
  ],
  ["src/team/coaching/replays.ts", "// BodyRow are the page's"],
  ["src/team/coaching/replays.ts", 'const feet = "stance";'],
];

const HOLDING = "import { validPart } from './record/form';\n";
const PLANTED_HOW = [[READER, "const size = row.how[0].length;"]].map(
  ([name, code]) => [name, code, false],
);
PLANTED_HOW.push(
  ...[
    [READER, "import type { PathMinute } from './record/form';"],
    [READER, "const feet = row.off[i] / 10;"],
    [READER, `${HOLDING}row as any`],
    [READER, `${HOLDING}row[key]`],
    [READER, "const seen = minute.how;"],
    [READER, "const known = m.way.how[n];"],
    ["web/apps/hone/replay/world/load.ts", "const size = row.how[0].length;"],
    ["web/apps/hone/replay/world/place.ts", "const known = m.way.how[n];"],
  ].map(([name, code]) => [name, code, true]),
);

/** Comments are blanked, and keep their lines. */
const bare = (source, kind) =>
  source.replace(
    kind === "ts"
      ? /\/\*[\s\S]*?\*\/|(?<![:"'`\\])\/\/[^\n]*/g
      : /(?<=^|\s)#[^\n]*/g,
    (comment) => comment.replace(/[^\n]/g, " "),
  );
const found_in = (code, rules) =>
  rules.flatMap((rule) =>
    [...code.matchAll(new RegExp(rule, "g"))].map(
      ({ index }) => code.slice(0, index).split("\n").length,
    ),
  );
const reads = (source, kind, name) => {
  const code = bare(source, kind);
  return found_in(code, [
    ...(name === READER
      ? RULES[kind].map((rule) => (rule === HOW ? ROW_HOW : rule))
      : RULES[kind]),
    ...(RECORD.test(code) && HOLDS.test(code) ? HELD[kind] : []),
  ]);
};
const opens = (source, name) =>
  found_in(bare(source, name.endsWith(".py") ? "py" : "ts"), [
    name === READER ? /\b_summed\b/ : ROWS,
    ...(name.startsWith("src/") ? DRAWING : []),
  ]);

const wrong = [
  ...["ts", "py"].flatMap((kind) => [
    ...PLANTED[kind]
      .filter((code) => !reads(code, kind).length)
      .map((code) => `missed: ${code}`),
    ...CLEAN[kind]
      .filter((code) => reads(code, kind).length)
      .map((code) => `refused: ${code}`),
  ]),
  ...PLANTED_HOW.filter(
    ([name, code, caught]) => reads(code, "ts", name).length > 0 !== caught,
  ).map(
    ([name, code, caught]) =>
      `${caught ? "missed" : "refused"} in ${name}: ${code}`,
  ),
  ...PLANTED_BODIES.filter(([name, code]) => !opens(code, name).length).map(
    ([name, code]) => `missed in ${name}: ${code}`,
  ),
  ...CLEAN_BODIES.filter(([name, code]) => opens(code, name).length).map(
    ([name, code]) => `refused in ${name}: ${code}`,
  ),
];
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
const { judge } = JSON.parse(
  readFileSync(join(root, "video/teach/rules.json"), "utf8"),
);
const frozen = (name, source) =>
  name === FROZEN &&
  createHash("sha256").update(source).digest("hex") === judge;
const found = [];
let homes = 0;
for (const path of ["src", "web", "video"].flatMap((dir) =>
  files(join(root, dir)),
)) {
  const name = relative(root, path).split("\\").join("/");
  if (HOMES.some((home) => name.startsWith(home))) {
    homes++;
    if (name.startsWith("src/")) {
      const imports = found_in(bare(readFileSync(path, "utf8"), "ts"), DRAWING);
      found.push(...imports.map((line) => `${name}:${line}`));
    }
    continue;
  }
  const source = readFileSync(path, "utf8");
  if (frozen(name, source)) continue;
  const lines = opens(source, name);
  if (NEAR.test(name) || RECORD.test(source))
    lines.push(...reads(source, name.endsWith(".py") ? "py" : "ts", name));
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
