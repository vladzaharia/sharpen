#!/usr/bin/env node
// Keeps one form for each thing in every app (AGENTS.md, "One form"). Each rule
// names a break and where to find the shared form. A file that no hand has
// reached yet stands in WAITING under its rule. The list only gets shorter: a
// file that keeps the rule must leave it, and a new file never enters.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

const APP = /^web\/(apps|parts\/season|shell)\//;
const all = (text, pattern) => [...text.matchAll(pattern)].map((m) => m.index);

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
    find: (text) =>
      all(
        text,
        /\bIntl\.DateTimeFormat\((?!\)\s*\.resolvedOptions)|\.toLocale(?:Date|Time)String\(|\.toLocaleString\(\s*"en-[A-Z]{2}",|\?\s*"AM"\s*:\s*"PM"/g,
      ),
  },
  layers: {
    say: "a page opens a Task from web/shell/side.tsx, never a Sheet or Modal",
    where: /^web\/(apps|parts\/season)\//,
    find: (text) =>
      [...text.matchAll(/^import\s*\{([^}]*)\}\s*from/gm)]
        .filter(([, names]) =>
          names.split(",").some((name) => /^\s*(Sheet|Modal)\b/.test(name)),
        )
        .map((match) => match.index),
  },
  signs: {
    say: "a menu entry names its meaning with signFor() from web/shell/meanings.ts",
    where: APP,
    find: (text) => all(text, /["'`]icon:[a-z0-9-]+["'`]/g),
  },
  words: {
    say: "say Save, Suspensions, Walk-in and Drop-in",
    // A rink's own page may write Drop-In.
    allowed: ["src/stick-puck/adapters/"],
    find: (text) =>
      all(
        text.replace(/^\s*(\/\/|\/?\*).*$/gm, (line) =>
          " ".repeat(line.length),
        ),
        /Save changes|\bAd-hoc\b|\bDrop-In\b|\bWalk-up\b|\b(?:title|name|label)(?:=|:\s*)"Discipline"/g,
      ),
  },
  switches: {
    say: "one page has one switch of views: narrow a list with Chips",
    where: APP,
    find: (text) => all(text, /<Slab\b(?:=>|[^>])*?\sviews\b/g).slice(1),
  },
  segmented: {
    say: "a value in a form is Segmented from packages/ui, not web/team/segmented.tsx",
    find: (text) => all(text, /from "[^"]*\/segmented"/g),
  },
};

/** Files that still break a rule, until their hand has been. */
export const WAITING = {
  dates: [
    "web/apps/calendar/dates.ts",
    "web/apps/calendar/find-ice-page.tsx",
    "web/apps/calendar/ice-board.ts",
    "web/apps/calendar/ice-listings.ts",
    "web/apps/calendar/month.tsx",
    "web/apps/calendar/pane.tsx",
    "web/apps/calendar/row.tsx",
    "web/apps/calendar/words.ts",
    "web/apps/device/calendar-trip.tsx",
    "web/apps/device/drive.tsx",
    "web/apps/device/timeline.tsx",
    "web/apps/device/trip-alarms.tsx",
    "web/apps/device/trip-night.tsx",
    "web/apps/device/trip-widgets.tsx",
    "web/apps/device/trip-words.ts",
    "web/apps/device/trips.tsx",
    "web/apps/home/facts.ts",
    "web/apps/hone/credit-view.ts",
    "web/apps/hone/credits.tsx",
    "web/apps/hone/hub/states.tsx",
    "web/apps/hone/jobs.ts",
    "web/apps/hone/library-log.tsx",
    "web/apps/hone/library-side.tsx",
    "web/apps/hone/workouts/model.ts",
    "web/apps/office/settings-facts.ts",
    "web/apps/office/settings-sections/pictures.tsx",
    "web/apps/office/settings-sections/reads.ts",
    "web/apps/office/setup/fields.tsx",
    "web/apps/player/next/training.tsx",
    "web/apps/player/next/words.ts",
    "web/apps/player/shared.tsx",
    "web/rinks/shelf.ts",
    "web/settings/fields.tsx",
  ],
  layers: [
    "web/apps/calendar/filters.tsx",
    "web/apps/calendar/head.tsx",
    "web/apps/calendar/training.tsx",
    "web/apps/device/phone.tsx",
    "web/apps/gameday/attendance.tsx",
    "web/apps/gameday/film.tsx",
    "web/apps/gameday/find-player.tsx",
    "web/apps/gameday/game-actions.tsx",
    "web/apps/gameday/game-changes.tsx",
    "web/apps/gameday/review.tsx",
    "web/apps/header-menu.tsx",
    "web/apps/home/sign-in.tsx",
    "web/apps/hone/away/options.tsx",
    "web/apps/hone/away/sets.tsx",
    "web/apps/hone/credits.tsx",
    "web/apps/hone/draft.tsx",
    "web/apps/hone/focus/chooser.tsx",
    "web/apps/hone/ice/session.tsx",
    "web/apps/hone/practice/planner.tsx",
    "web/apps/hone/practice/skate.tsx",
    "web/apps/hone/scrimmages/link.tsx",
    "web/apps/hone/video/replay-colors.tsx",
    "web/apps/office/setup/finish.tsx",
    "web/apps/office/team-dialog.tsx",
    "web/apps/page-actions.tsx",
    "web/apps/player/game/details.tsx",
    "web/apps/player/game/room.tsx",
    "web/apps/player/game/who.tsx",
    "web/apps/player/next/night.tsx",
    "web/apps/player/shared.tsx",
    "web/apps/sharpening/pair-page.tsx",
    "web/apps/sharpening/schedule.tsx",
    "web/apps/sharpening/session-editor.tsx",
    "web/apps/sharpening/sessions.tsx",
    "web/apps/sharpening/stock-parts.tsx",
    "web/apps/shell.tsx",
  ],
  words: [
    "web/apps/hone/away/editor.tsx",
    "web/apps/hone/practice/setup.tsx",
    "web/apps/player/profile-sheet.tsx",
    "web/apps/player/season-tasks.tsx",
    "web/apps/player/shared.tsx",
    "web/apps/player/skates/pair-form.tsx",
    "web/apps/player/skates/skate-form.tsx",
  ],
  segmented: [
    "web/apps/hone/away/editor.tsx",
    "web/apps/hone/lesson/lesson.tsx",
    "web/apps/hone/practice/setup.tsx",
    "web/list.tsx",
    "web/operations.tsx",
    "web/positions.tsx",
    "web/team/game-form.tsx",
  ],
  signs: ["web/apps/player/places.ts"],
};

/** The breaks of one file: `{ rule, line }`. The path uses slashes, from the root. */
export function breaks(path, text) {
  return Object.entries(RULES).flatMap(
    ([rule, { where, allowed = [], find }]) =>
      (where && !where.test(path)) ||
      allowed.some((one) => path.startsWith(one))
        ? []
        : find(text).map((index) => ({
            rule,
            line: text.slice(0, index).split("\n").length,
          })),
  );
}

/** What to say of the files read, against the list of those that wait. */
export function verdict(files, waiting = WAITING) {
  const said = [];
  const met = new Set();
  for (const [path, text] of files)
    for (const { rule, line } of breaks(path, text)) {
      met.add(`${rule} ${path}`);
      if (!waiting[rule]?.includes(path))
        said.push(`${path}:${line} ${RULES[rule].say}`);
    }
  for (const [rule, paths] of Object.entries(waiting))
    for (const path of paths)
      if (!met.has(`${rule} ${path}`))
        said.push(`${path} keeps the rule "${rule}": take it off WAITING`);
  return said;
}

const SKIPPED =
  /(^|\/)(node_modules|generated|dist)\/|^web\/(docs|site)\/|\.test\.tsx?$/;
function read(root, dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = relative(root, join(root, dir, entry.name))
        .split(sep)
        .join("/");
      if (SKIPPED.test(entry.isDirectory() ? `${path}/` : path)) return [];
      if (entry.isDirectory()) return read(root, path);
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
    read(root, dir),
  );
  const said = verdict(files);
  if (said.length) {
    console.error(said.join("\n"));
    process.exitCode = 1;
  } else console.log(`One form: ${files.length} files keep it.`);
}
