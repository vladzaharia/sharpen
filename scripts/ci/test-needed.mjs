import assert from "node:assert/strict";
import { test } from "node:test";
import { inputs, keyOf, needed } from "./needed.mjs";

const repo = {
  "package.json": "{}",
  "AGENTS.md": "",
  ".github/workflows/check.yml": "",
  ".github/workflows/mobile.yml": "",
  ".github/workflows/downloads.yml": "",
  "src/index.ts": "// `scripts/hosts-browser-check.mjs` opens this.",
  "src/index.test.ts": "",
  "src/team/coaching/topics.json": "{}",
  "test/helpers.ts": "",
  "test/fixtures/player.json": "{}",
  "video/Dockerfile": "",
  "ios/Stride/App.swift": "",
  "android/app/Main.java": "",
  "scripts/build-client.mjs": 'import "./build-themes.mjs";',
  "scripts/build-themes.mjs": "",
  "scripts/mobile/products.mjs": "",
  "scripts/mobile/simulator.sh": "",
  "scripts/player-browser-check.mjs":
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the text of a script.
    'import(`./player-checks/${name}.mjs`); read("test/fixtures/player.json");',
  "scripts/player-checks/story.mjs": 'import { open } from "../browsers.mjs";',
  "scripts/browsers.mjs": "",
  "scripts/hosts-browser-check.mjs": 'import "./browsers.mjs";',
};

function keys(files) {
  const tree = new Map(Object.entries(files));
  const jobs = inputs([...tree.keys()], (file) => files[file]);
  return Object.fromEntries(
    Object.entries(jobs).map(([job, list]) => [job, keyOf(job, list, tree)]),
  );
}
const before = keys(repo);
const web = Object.keys(before).filter((job) => !/^(android|ios)/.test(job));

// The jobs that run again after one file changed.
function after(file, text = "changed") {
  const now = keys({ ...repo, [file]: text });
  return Object.keys(now).filter((job) => now[job] !== before[job]);
}

test("a phone app starts its own build and nothing of the website", () => {
  assert.deepEqual(after("ios/Stride/App.swift"), ["static", "ios"]);
  assert.deepEqual(after("scripts/mobile/simulator.sh"), ["static", "ios"]);
  assert.deepEqual(after("android/app/Main.java"), [
    "static",
    "android",
    "android-instrumented",
  ]);
});

test("the website and its workflow start no phone build", () => {
  for (const file of ["src/index.ts", "package.json", "web/new-folder/a.ts"])
    assert.deepEqual(
      after(file),
      web.filter((job) => job !== "video"),
    );
  assert.deepEqual(after(".github/workflows/check.yml"), web);
  assert.deepEqual(after("scripts/mobile/products.mjs"), ["static"]);
});

test("notes and other workflows start only the static checks", () => {
  assert.deepEqual(after("AGENTS.md"), ["static"]);
  assert.deepEqual(after(".github/workflows/downloads.yml"), ["static"]);
});

test("a check's own files start only the groups that use them", () => {
  const players = ["players-1", "players-2", "players-3"].map(
    (group) => `browser ${group}`,
  );
  assert.deepEqual(after("scripts/player-checks/story.mjs"), [
    "static",
    ...players,
  ]);
  assert.deepEqual(after("test/fixtures/player.json"), [
    "static",
    "tests",
    ...players,
  ]);
  assert.deepEqual(after("scripts/browsers.mjs"), [
    "static",
    "browser identity",
    ...players,
  ]);
});

test("tests, build scripts and the film processor reach their readers", () => {
  assert.deepEqual(after("src/index.test.ts"), ["static", "tests"]);
  assert.deepEqual(after("scripts/build-themes.mjs"), [
    ...web.filter((job) => job !== "video"),
  ]);
  assert.deepEqual(after("video/Dockerfile"), ["static", "build", "video"]);
});

test("a removed or renamed file counts as a change", () => {
  const { "src/index.ts": text, ...rest } = repo;
  assert.notEqual(keys(rest).tests, before.tests);
  assert.notEqual(keys({ ...rest, "src/main.ts": text }).tests, before.tests);
});

test("a job that passed is skipped, and main still builds what it deploys", async () => {
  const all = Object.keys(before);
  const every = () => true;
  assert.deepEqual(await needed(all, before, every), {});
  assert.deepEqual(await needed(all, before, every, { push: true }), {
    build: before.build,
  });
  const film = (key) => key !== before.video;
  assert.deepEqual(Object.keys(await needed(all, before, film)).sort(), [
    "build",
    "video",
  ]);
  assert.deepEqual(await needed(all, before, () => false), before);
});
