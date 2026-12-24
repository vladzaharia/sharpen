#!/usr/bin/env node
// Keeps one form for each thing in every app (AGENTS.md, "One form"). Each rule
// names a break and where to find the shared form. A file that no hand has
// reached yet stands in WAITING under its rule, with how often it breaks it. A
// count may only fall, a file that keeps the rule must leave the list, and a new
// file never enters. Code is read with the parser that Vite builds with, so that
// no way of writing an import or a call slips through.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseSync } from "vite";

const APP = /^web\/(apps|parts\/season|shell)\//;
const all = (text, pattern) => [...text.matchAll(pattern)].map((m) => m.index);

function* walk(node) {
  if (Array.isArray(node)) for (const one of node) yield* walk(one);
  else if (node && typeof node === "object") {
    if (typeof node.type === "string") yield node;
    for (const one of Object.values(node))
      if (one && typeof one === "object") yield* walk(one);
  }
}

let parsed = {};
/** The file as nodes and comments, read once for all rules. */
function read(path, text) {
  if (parsed.path !== path || parsed.text !== text) {
    const { program, comments, errors } = parseSync(path, text);
    if (errors.length) throw new Error(`${path}: ${errors[0].message}`);
    parsed = { path, text, nodes: [...walk(program)], comments };
  }
  return parsed;
}
const starts = (nodes, test) => nodes.filter(test).map((node) => node.start);

const nameOf = (node) => node?.name ?? node?.value;
const stringOf = (node) =>
  node?.type === "Literal"
    ? node.value
    : node?.type === "TemplateLiteral"
      ? node.quasis[0].value.raw
      : undefined;

/** What makes a `toLocaleString` a date and not a number. */
const DATE_PARTS = /^(month|day|weekday|year|hour|minute|dateStyle|timeStyle)$/;
const MONTH =
  /^(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)$/;
const DATE_NAME = /^(at|date|day|time|when|now)$|(At|Date|Day|Time)$/;
const unwrapped = (node) =>
  /^TS(As|Satisfies)Expression$/.test(node?.type)
    ? unwrapped(node.expression)
    : node;

function datesIn({ nodes }) {
  const asked = new Set(
    nodes
      .filter((node) => nameOf(node.property) === "resolvedOptions")
      .map((node) => node.object),
  );
  const declared = new Map(
    nodes
      .filter((node) => node.type === "VariableDeclarator" && node.id.name)
      .map((node) => [node.id.name, unwrapped(node.init)]),
  );
  const newDate = (node) =>
    node?.type === "NewExpression" && node.callee.name === "Date";
  const aDate = (node) =>
    newDate(node) ||
    newDate(declared.get(node.name)) ||
    DATE_NAME.test(nameOf(node.property ?? node));
  return starts(nodes, (node) => {
    if (node.type === "ConditionalExpression")
      return (
        stringOf(node.consequent) === "AM" && stringOf(node.alternate) === "PM"
      );
    // Intl taken apart, month names written out, and a clock built by hand.
    if (node.type === "VariableDeclarator")
      return (
        node.init?.name === "Intl" &&
        !!node.id.properties?.some(
          (one) => nameOf(one.key) === "DateTimeFormat",
        )
      );
    if (node.type === "ArrayExpression")
      return (
        node.elements.filter((one) => MONTH.test(stringOf(one))).length >= 3
      );
    // A twelve-hour clock. A duration and a stored "18:30" are not this.
    if (node.type === "TemplateLiteral") {
      const inside = [...walk(node.expressions)];
      return (
        node.quasis.some((one) => one.value.raw.startsWith(":")) &&
        inside.some((one) => nameOf(one.property) === "padStart") &&
        inside.some((one) => one.operator === "%" && one.right.value === 12)
      );
    }
    if (node.type !== "CallExpression" && node.type !== "NewExpression")
      return false;
    const { callee } = node;
    if (callee.type !== "MemberExpression") return false;
    const method = nameOf(callee.property);
    if (method === "DateTimeFormat" && nameOf(callee.object) === "Intl")
      return !asked.has(node);
    if (method === "toLocaleDateString" || method === "toLocaleTimeString")
      return true;
    if (method !== "toLocaleString") return false;
    if (!node.arguments.length) return aDate(callee.object);
    const given = unwrapped(node.arguments[1]);
    const options = given?.name ? declared.get(given.name) : given;
    return !!options?.properties?.some((one) =>
      DATE_PARTS.test(nameOf(one.key)),
    );
  });
}

const LAYER = /^(Sheet|Modal)$/;
/** Every way a page can take hold of a layer: an import, a re-export, a member of
 * a namespace or of an awaited module, and a key taken out of one. */
function layersIn({ nodes }) {
  // Only our own parts are layers: an icon or a type of the same name is not.
  const skipped = new Set(
    nodes
      .filter(
        (node) =>
          node.source &&
          (node.importKind === "type" ||
            node.exportKind === "type" ||
            !/^(\.|@sharpen\/ui)/.test(node.source.value)),
      )
      .flatMap((node) => node.specifiers ?? []),
  );
  return starts(
    nodes,
    (node) =>
      (node.type === "ImportSpecifier" &&
        !skipped.has(node) &&
        node.importKind !== "type" &&
        LAYER.test(nameOf(node.imported))) ||
      (node.type === "ExportSpecifier" &&
        !skipped.has(node) &&
        LAYER.test(nameOf(node.local))) ||
      ((node.type === "MemberExpression" ||
        node.type === "JSXMemberExpression") &&
        LAYER.test(nameOf(node.property))) ||
      (node.type === "ImportExpression" &&
        /\/(sheet|modal)(\.[jt]sx?)?$/.test(stringOf(node.source))) ||
      (node.type === "Property" &&
        node.value?.type === "Identifier" &&
        !node.computed &&
        LAYER.test(nameOf(node.key)) &&
        node.value.name === nameOf(node.key) &&
        node.shorthand),
  );
}

/** A menu entry is `add(group, sign, …)`, an object with a group and a sign, or
 * any sign in a file of places. */
function signsIn({ path, nodes }) {
  const icons = new Set(
    nodes
      .filter(
        (node) =>
          node.type === "ImportDeclaration" &&
          node.source.value === "lucide-react",
      )
      .flatMap((node) => node.specifiers.map((one) => one.local.name)),
  );
  const drawn = (node) =>
    icons.has(node?.name) || icons.has(node?.openingElement?.name.name);
  const entries = nodes.flatMap((node) => {
    if (node.type === "CallExpression" && nameOf(node.callee) === "add")
      return drawn(node.arguments[1]) ? [node.arguments[1].start] : [];
    if (node.type !== "ObjectExpression") return [];
    const keys = node.properties.map((one) => nameOf(one.key));
    if (!keys.includes("group") && !/places\.tsx?$/.test(path)) return [];
    return node.properties
      .filter(
        (one) => /^(sign|icon)$/.test(nameOf(one.key)) && drawn(one.value),
      )
      .map((one) => one.start);
  });
  const written = starts(nodes, (node) =>
    /^icon:[a-z0-9-]+$/.test(stringOf(node)),
  );
  return [...entries, ...written];
}

export const RULES = {
  dates: {
    say: "a date or time is written in src/core/game-clock.ts only",
    // A zone's name is asked of the runtime in zones.ts. The film importer
    // compares a date that another site wrote.
    allowed: [
      "src/core/game-clock.ts",
      "src/zones.ts",
      "src/team/film-import.ts",
    ],
    find: datesIn,
  },
  layers: {
    say: "a page opens a Task from web/shell/side.tsx, never a Sheet or Modal",
    // web/parts holds the component gallery; its season pages are pages.
    where: /^web\/(?!parts\/(?!season\/))/,
    // The task and the yes-or-no are what the layers are for.
    allowed: ["web/shell/side.tsx"],
    find: layersIn,
  },
  signs: {
    say: "a menu entry names its meaning with signFor() from web/shell/meanings.ts",
    where: APP,
    find: signsIn,
  },
  words: {
    say: "say Save, Suspensions, Walk-in and Drop-in",
    // A rink's own page may write Drop-In.
    allowed: ["src/stick-puck/adapters/"],
    find: ({ text, comments }) => {
      let code = text;
      for (const { start, end } of comments)
        code =
          code.slice(0, start) +
          code.slice(start, end).replace(/[^\n]/g, " ") +
          code.slice(end);
      return all(
        code,
        /Save changes|\bAd-hoc\b|\bDrop-In\b|\bDrop in\b|\bWalk-up\b|\b(?:title|name|label)(?:=|:\s*)"Discipline"/g,
      );
    },
  },
  switches: {
    say: "one page has one switch of views: narrow a list with Chips",
    where: APP,
    find: ({ nodes }) =>
      starts(
        nodes,
        (node) =>
          node.type === "JSXOpeningElement" &&
          node.name.name === "Slab" &&
          node.attributes.some((one) => one.name?.name === "views"),
      ).slice(1),
  },
  sweaters: {
    say: "a sweater takes the whole name: sweaterName writes the surname",
    find: sweaterNamesIn,
  },
  segmented: {
    say: "a value in a form is Segmented from packages/ui, not web/team/segmented.tsx",
    find: ({ nodes }) =>
      starts(nodes, (node) => /\/segmented(\.tsx?)?$/.test(node.source?.value)),
  },
};

/** Files that still break a rule, with how often, until their hand has been. */
export const WAITING = {
  dates: {
    "web/parts/chart.tsx": 1,
    "web/apps/calendar/dates.ts": 3,
    "web/apps/calendar/find-ice-page.tsx": 2,
    "web/apps/calendar/ice-board.ts": 1,
    "web/apps/calendar/ice-listings.ts": 1,
    "web/apps/calendar/month.tsx": 1,
    "web/apps/calendar/pane.tsx": 1,
    "web/apps/calendar/row.tsx": 1,
    "web/apps/calendar/words.ts": 4,
    "web/apps/device/calendar-trip.tsx": 1,
    "web/apps/device/drive.tsx": 1,
    "web/apps/device/timeline.tsx": 3,
    "web/apps/device/trip-alarms.tsx": 1,
    "web/apps/device/trip-night.tsx": 1,
    "web/apps/device/trip-widgets.tsx": 1,
    "web/apps/device/trip-words.ts": 1,
    "web/apps/device/trips.tsx": 1,
    "web/apps/home/facts.ts": 1,
    "web/apps/hone/credit-view.ts": 1,
    "web/apps/hone/credits.tsx": 1,
    "web/apps/hone/hub/states.tsx": 1,
    "web/apps/hone/jobs.ts": 1,
    "web/apps/hone/library-log.tsx": 1,
    "web/apps/hone/library-side.tsx": 1,
    "web/apps/hone/workouts/model.ts": 1,
    "web/apps/office/settings-facts.ts": 2,
    "web/apps/office/settings-sections/pictures.tsx": 1,
    "web/apps/office/settings-sections/reads.ts": 1,
    "web/apps/office/setup/fields.tsx": 1,
    "web/apps/player/next/training.tsx": 1,
    "web/apps/player/shared.tsx": 1,
    "web/rinks/shelf.ts": 1,
    "web/settings/fields.tsx": 1,
  },
  layers: {
    "web/apps/calendar/filters.tsx": 1,
    "web/apps/calendar/head.tsx": 1,
    "web/apps/calendar/training.tsx": 1,
    "web/apps/device/phone.tsx": 2,
    "web/apps/gameday/attendance.tsx": 1,
    "web/apps/gameday/film.tsx": 1,
    "web/apps/gameday/find-player.tsx": 1,
    "web/apps/gameday/game-actions.tsx": 1,
    "web/apps/gameday/game-changes.tsx": 1,
    "web/apps/gameday/review.tsx": 1,
    "web/apps/header-menu.tsx": 1,
    "web/apps/home/sign-in.tsx": 1,
    "web/apps/hone/away/options.tsx": 2,
    "web/apps/hone/away/sets.tsx": 2,
    "web/apps/hone/credits.tsx": 1,
    "web/apps/hone/draft.tsx": 1,
    "web/apps/hone/focus/chooser.tsx": 1,
    "web/apps/hone/ice/session.tsx": 1,
    "web/apps/hone/practice/planner.tsx": 1,
    "web/apps/hone/practice/skate.tsx": 1,
    "web/apps/hone/scrimmages/link.tsx": 1,
    "web/apps/hone/video/replay-colors.tsx": 1,
    "web/apps/office/setup/finish.tsx": 1,
    "web/apps/office/team-dialog.tsx": 1,
    "web/apps/page-actions.tsx": 1,
    "web/apps/player/game/details.tsx": 1,
    "web/apps/player/game/room.tsx": 1,
    "web/apps/player/game/who.tsx": 1,
    "web/apps/player/next/night.tsx": 1,
    "web/apps/player/shared.tsx": 2,
    "web/apps/shell.tsx": 1,
    "web/operations.tsx": 1,
    "web/profile-form.tsx": 2,
    "web/settings/controls.tsx": 1,
    "web/sharpening.tsx": 1,
    "web/shell/account/center.tsx": 1,
    "web/staff-profile-edit.tsx": 2,
    "web/staff-profile.tsx": 2,
  },
  words: {
    "web/apps/hone/away/editor.tsx": 1,
    "web/apps/hone/practice/setup.tsx": 1,
    "web/apps/player/profile-sheet.tsx": 1,
    "web/apps/player/season-tasks.tsx": 1,
    "web/apps/player/shared.tsx": 1,
    "web/apps/player/skates/pair-form.tsx": 1,
    "web/apps/player/skates/skate-form.tsx": 1,
  },
  segmented: {
    "web/apps/hone/away/editor.tsx": 1,
    "web/apps/hone/lesson/lesson.tsx": 1,
    "web/apps/hone/practice/setup.tsx": 1,
    "web/list.tsx": 1,
    "web/operations.tsx": 1,
    "web/positions.tsx": 1,
    "web/team/game-form.tsx": 1,
  },
  signs: {
    "web/apps/hone/places.ts": 31,
    "web/apps/player/places.ts": 28,
  },
};

/** The name of a sweater cut down by its caller, which only the sweater itself may do. */
function sweaterNamesIn({ nodes }) {
  const cuts = /^(firstName|lastName|split)$/;
  return nodes
    .filter(
      (node) =>
        node.type === "JSXOpeningElement" && /Sweater/.test(node.name.name),
    )
    .flatMap((node) =>
      starts(
        node.attributes.filter((one) => one.name?.name === "name"),
        (one) =>
          [...walk(one.value)].some((part) =>
            part.type === "CallExpression"
              ? cuts.test(nameOf(part.callee.property ?? part.callee))
              : /^(first|last)$/.test(part.name),
          ),
      ),
    );
}

/** The breaks of one file: `{ rule, line }`. The path uses slashes, from the root. */
export function breaks(path, text) {
  return Object.entries(RULES).flatMap(
    ([rule, { where, allowed = [], find }]) =>
      (where && !where.test(path)) ||
      allowed.some((one) => path.startsWith(one))
        ? []
        : find(read(path, text)).map((index) => ({
            rule,
            line: text.slice(0, index).split("\n").length,
          })),
  );
}

/** What to say of the files read, against the counts of those that wait. */
export function verdict(files, waiting = WAITING) {
  const said = [];
  const met = new Map();
  for (const [path, text] of files)
    for (const { rule, line } of breaks(path, text)) {
      const key = `${rule} ${path}`;
      met.set(key, [...(met.get(key) ?? []), line]);
    }
  for (const [key, lines] of met) {
    const [rule, path] = key.split(" ");
    const may = waiting[rule]?.[path] ?? 0;
    if (lines.length > may)
      for (const line of lines)
        said.push(
          `${path}:${line} ${RULES[rule].say}${may ? ` (${lines.length} here, ${may} may wait)` : ""}`,
        );
  }
  for (const [rule, paths] of Object.entries(waiting))
    for (const [path, may] of Object.entries(paths)) {
      const now = met.get(`${rule} ${path}`)?.length ?? 0;
      if (!now)
        said.push(`${path} keeps the rule "${rule}": take it off WAITING`);
      else if (now < may)
        said.push(`${path} is down to ${now} on "${rule}": lower its count`);
    }
  return said;
}

const SKIPPED =
  /(^|\/)(node_modules|generated|dist)\/|^web\/(docs|site)\/|\.test\.tsx?$/;
function sources(root, dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = relative(root, join(root, dir, entry.name))
        .split(sep)
        .join("/");
      if (SKIPPED.test(entry.isDirectory() ? `${path}/` : path)) return [];
      if (entry.isDirectory()) return sources(root, path);
      return /\.tsx?$/.test(path)
        ? [[path, readFileSync(join(root, path), "utf8")]]
        : [];
    },
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const root = join(import.meta.dirname, "..");
  const files = ["src", "web", "packages/ui/src"].flatMap((dir) =>
    sources(root, dir),
  );
  const said = verdict(files);
  if (said.length) {
    console.error(said.join("\n"));
    process.exitCode = 1;
  } else console.log(`One form: ${files.length} files keep it.`);
}
