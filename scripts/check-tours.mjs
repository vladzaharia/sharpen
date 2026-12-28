// Fails when a tour step points at an anchor its page's source does not draw, names a page that
// is not a route, an unknown module or rank, or has copy over the limits. Anchors are read from
// each file's compiled JSX, so one in a comment or a string does not count. Before checking the
// real tours it plants a bad one and fails unless that is caught.
// Usage: node scripts/check-tours.mjs [web dir]
import { readdir, readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { transformSync } from "esbuild";

// The app's own imports leave off ".ts" (the bundler resolves them); plain node needs it.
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
const { BODY_WORDS, DEMO_TOUR, KNOWN_TOURS, TITLE_WORDS, tourProblems } =
  await import("../src/core/tours.ts");
const { NEWS } = await import("../src/core/news.ts");

const root = resolve(process.argv[2] ?? join(import.meta.dirname, "../web"));
const ATTRIBUTE = /"data-tour":\s*((?:[^,}"]|"[^"]*")*)/g;
// The `tour="..."` prop of a ListRow, DateField, CalendarHead, Block or MainButton draws the same attribute.
const PROP =
  /\b(?:ListRow|DateField|CalendarHead|Block|MainButton),\s*\{(?:(?!\b(?:ListRow|DateField|CalendarHead|Block|MainButton),)[\s\S]){0,800}?(?<=[{,\s])tour:\s*((?:[^,}"]|"[^"]*")*)/g;

// The `openMark` prop of a Block draws it on the open line.
const MARK = /\bopenMark:\s*\{\s*tour:\s*("[^"]*")/g;

/** The `data-tour` values a file's JSX sets, literal or chosen by a condition. */
function anchorsIn(source, loader = "tsx") {
  const { code } = transformSync(source, {
    loader,
    jsx: "automatic",
    legalComments: "none",
  });
  const found = new Set();
  for (const [, value] of code.matchAll(ATTRIBUTE))
    for (const [, literal] of value.matchAll(/"([\w-]+)"/g)) found.add(literal);
  for (const pattern of [PROP, MARK])
    for (const [, value] of code.matchAll(pattern))
      for (const [, literal] of value.matchAll(/"([\w-]+)"/g))
        found.add(literal);
  return found;
}

const anchors = new Map();
for (const entry of await readdir(root, {
  recursive: true,
  withFileTypes: true,
})) {
  if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue;
  const path = join(entry.parentPath, entry.name);
  anchors.set(
    relative(root, path).split(sep).join("/"),
    anchorsIn(
      await readFile(path, "utf8"),
      entry.name.endsWith(".tsx") ? "tsx" : "ts",
    ),
  );
}
const router = await readFile(join(root, "router.tsx"), "utf8").catch(() => "");
// The route tables include re-exports shared with the installed clients.
const routes = await import(pathToFileURL(join(root, "routes.ts")).href);
const pages = new Set([
  // An index route is written with a slash at its end.
  ...Array.from(
    router.matchAll(/path:\s*"(\/[^"\s]*?)\/?"/g),
    ([, path]) => path || "/",
  ),
  ...Object.values(routes.routePaths),
  ...Object.values(routes.grindPaths),
  ...Object.values(routes.playerPaths),
]);

// A child route names only its own part of the path.
const declared = new Map();
for (const [, name, parent, path] of router.matchAll(
  /const (\w+) = createRoute\(\{\s*getParentRoute: \(\) => (\w+),\s*path:\s*"([^"\s]+)"/g,
)) {
  const full = path.startsWith("/") ? path : `${declared.get(parent)}/${path}`;
  declared.set(name, full);
  if (declared.has(parent)) pages.add(full);
}

// The guard must catch a planted anchor that exists only in a comment and a string.
const plant = new Map(anchors);
plant.set(
  "apps/sharpening/rings-page.tsx",
  anchorsIn(
    `// <li data-tour="planted-anchor">\nconst text = 'data-tour="planted-anchor"';\nexport const A = () => <p>data-tour="planted-anchor"</p>;`,
  ),
);
// The prop form is no wider: a `tour:` key on anything but a ListRow, DateField, CalendarHead or Block is no anchor.
const stray = anchorsIn(
  `export const A = { tour: "planted-prop" };\nexport const B = () => <Other tour="planted-prop" />;`,
);
const strayRow = anchorsIn(
  `export const C = () => <ListRow name="x" tour="planted-prop" />;`,
);
const dates = anchorsIn(
  `export const E = ({ inline }) => <DateField tour={inline ? "inline-date" : "new-date"} />;`,
);
if (
  !dates.has("inline-date") ||
  !dates.has("new-date") ||
  stray.has("planted-prop") ||
  !strayRow.has("planted-prop")
) {
  console.error("check-tours: the tour prop scan is too wide or too narrow");
  process.exit(1);
}
const planted = tourProblems(
  [
    {
      ...DEMO_TOUR,
      id: "planted",
      steps: [{ ...DEMO_TOUR.steps[0], anchor: "planted-anchor" }],
    },
  ],
  plant,
  pages,
);
if (!planted.some((problem) => problem.includes("planted-anchor"))) {
  console.error("check-tours: a planted bad tour passed; the check is broken");
  process.exit(1);
}

const problems = tourProblems(KNOWN_TOURS, anchors, pages);

// A do step's button says what the press does. Its anchor may be a whole line, so the word is the
// step's own and starts with a verb, never what the page happens to write there.
const VERBS = new Set([
  "Add",
  "Choose",
  "Open",
  "Register",
  "Save",
  "Schedule",
]);
const verbless = (tours) =>
  tours.flatMap(({ id, steps }) =>
    steps
      .filter(
        (step) => step.kind === "do" && !VERBS.has(step.act?.split(" ")[0]),
      )
      .map((step) => `${id} ${step.anchor}: a do step needs its own verb`),
  );
const wordless = [{ id: "planted", steps: [{ kind: "do", anchor: "row" }] }];
if (!verbless(wordless).length) {
  console.error("check-tours: a do step without a verb passed");
  process.exit(1);
}
problems.push(...verbless(KNOWN_TOURS));

// "What's new" keeps to the tours' word limits and names only tours and pages that exist.
const over = (text, limit) => text.trim().split(/\s+/).length > limit;
for (const [app, { items }] of Object.entries(NEWS)) {
  if (items.length > 3) problems.push(`news ${app}: more than three rows`);
  for (const { name, say, tour, page, open } of items) {
    const where = `news ${app} "${name}"`;
    if (over(name, TITLE_WORDS)) problems.push(`${where}: name too long`);
    if (over(say, BODY_WORDS)) problems.push(`${where}: line too long`);
    if (tour && !KNOWN_TOURS.some(({ id }) => id === tour))
      problems.push(`${where}: unknown tour "${tour}"`);
    if (
      page &&
      !(pages.has(page) || pages.has(page.replace(/[^/]+$/, "$view")))
    )
      problems.push(`${where}: unknown page "${page}"`);
    if (page && !open) problems.push(`${where}: a page without a button word`);
  }
}
if (problems.length) {
  for (const problem of problems) console.error(`check-tours: ${problem}`);
  process.exit(1);
}
// The Captain tour points only into Game Day's own files, and every one of its steps is there.
const captain = KNOWN_TOURS.find((tour) => tour.id === "gameday-captain");
if (!captain) {
  console.error("check-tours: the Game Day Captain tour is missing");
  process.exit(1);
}
for (const step of captain.steps) {
  const there = [...anchors].some(
    ([file, set]) => file.startsWith("apps/gameday/") && set.has(step.anchor),
  );
  if (!there) problems.push(`${step.anchor}: not in a Game Day file`);
}
if (problems.length) {
  for (const problem of problems) console.error(`check-tours: ${problem}`);
  process.exit(1);
}
const count = [...anchors.values()].reduce((sum, set) => sum + set.size, 0);
console.log(`check-tours: ${KNOWN_TOURS.length} tours, ${count} anchors`);
