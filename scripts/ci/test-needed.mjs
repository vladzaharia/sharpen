import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { ciGroups, suites, suitesOf } from "./browser-groups.mjs";
import { deal } from "./deal.mjs";
import { share as filmShare } from "./film-files.mjs";
import { counts, inputs, keyOf, needed } from "./needed.mjs";
import { share } from "./test-sequence.ts";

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
  "video/lab/films/folder.py": "",
  "lab/src/lab.ts": "",
  "lab/src/rounds.ts": "",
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
  const site = web.filter(
    (job) => !["video", "lab", "film-house"].includes(job),
  );
  for (const file of ["src/index.ts", "web/new-folder/a.ts"])
    assert.deepEqual(after(file), site);
  assert.deepEqual(
    after("package.json").filter((job) => job !== "lab"),
    site,
  );
  assert.deepEqual(after(".github/workflows/check.yml"), web);
  assert.deepEqual(after("scripts/mobile/products.mjs"), ["static"]);
});

test("notes and other workflows start only the static checks", () => {
  assert.deepEqual(after("AGENTS.md"), ["static"]);
  assert.deepEqual(after(".github/workflows/downloads.yml"), ["static"]);
});

test("a check's own files start only the groups that use them", () => {
  const players = [1, 2, 3, 4, 5].map((hand) => `browser player-${hand}`);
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
    ...players,
    "browser identity",
  ]);
});

test("tests, build scripts and the film processor reach their readers", () => {
  assert.deepEqual(after("src/index.test.ts"), ["static", "tests"]);
  assert.deepEqual(after("scripts/build-themes.mjs"), [
    ...web.filter((job) => !["video", "lab", "film-house"].includes(job)),
  ]);
  assert.deepEqual(after("video/Dockerfile"), [
    "static",
    "build",
    "video",
    "lab",
  ]);
});

test("the film store starts its own job and no build of the app", () => {
  assert.deepEqual(after("lab/src/lab.ts"), ["static", "lab"]);
  assert.deepEqual(after("video/lab/films/folder.py"), ["static", "lab"]);
  assert.ok(after("package-lock.json").includes("lab"));
});

test("the dealing of the film tests starts them again", () => {
  for (const file of [
    "scripts/ci/film-files.mjs",
    "scripts/ci/film-seconds.json",
    "scripts/ci/deal.mjs",
    "scripts/ci/seconds.json",
  ])
    assert.ok(after(file).includes("video"), file);
});

test("the set-up's rehearsal runs for what it installs and tries", () => {
  for (const file of [
    "video/places/own/setup.sh",
    "video/places/own/follow.py",
    "video/places/own/follow.plist",
    "video/tests/test_walls.py",
    "video/tests/test_follow.py",
    "lab/src/rounds.ts",
    "scripts/ci/film-house-rehearsal.sh",
  ])
    assert.ok(after(file).includes("film-house"), file);
  for (const file of ["src/index.ts", "video/Dockerfile", "lab/src/lab.ts"])
    assert.ok(!after(file).includes("film-house"), file);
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

test("only this repository's own branches leave a record", () => {
  const record = (run, more) => ({
    name: "passed-a",
    expired: false,
    workflow_run: {
      repository_id: 1,
      head_repository_id: 1,
      head_branch: "main",
      ...run,
    },
    ...more,
  });
  assert.equal(counts(record(), "a"), true);
  assert.equal(counts(record(), "b"), false);
  assert.equal(counts(record({}, { expired: true }), "a"), false);
  assert.equal(counts(record({ head_repository_id: 2 }), "a"), false);
  assert.equal(counts(record({ head_branch: "dependabot/npm/x" }), "a"), false);
  assert.equal(counts(record({ head_branch: null }), "a"), false);
  assert.equal(counts(record({}, { workflow_run: null }), "a"), false);
});

// A path put together at run time can escape the scan. Name it with new URL(..., import.meta.url).
test("the folders of the browser checks belong to the groups that run them", () => {
  const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
  const jobs = inputs(files, (file) => readFileSync(file, "utf8"));
  for (const [folder, group] of [
    ["scripts/gameday-check/", "gameday-1"],
    ["scripts/hone-check/", "hone-1"],
    ["scripts/parts/", "parts-1"],
    ["scripts/player-checks/", "player-1"],
    ["scripts/sharpen-ui/", "components"],
    ["scripts/tours/", "guides"],
  ]) {
    const list = new Set(jobs[`browser ${group}`]);
    assert.deepEqual(
      files.filter((file) => file.startsWith(folder) && !list.has(file)),
      [],
      folder,
    );
  }
});

test("every check runs in a group, and every hand of a split one", () => {
  const run = ciGroups
    .filter((group) => group !== "firefox")
    .flatMap((group) => suitesOf(group));
  const script = (suite) => suite.split(" ")[0];
  assert.deepEqual(
    suites.filter((suite) => !run.some((own) => script(own) === script(suite))),
    [],
  );
  for (const suite of suites) {
    const own = run.filter((other) => script(other) === script(suite));
    const shards = own.flatMap((one) => one.match(/--shard=(.+)/)?.[1] ?? []);
    if (own.length === 1 && !shards.length) continue;
    if (shards.length)
      assert.deepEqual(
        shards,
        own.map((_, i) => `${i + 1}/${own.length}`),
      );
    else assert.equal(new Set(own).size, own.length, suite);
  }
});

test("the hands of a split check hold each scenario once", () => {
  const names = Array.from({ length: 23 }, (_, i) => `one-${i}`);
  const hands = [1, 2, 3, 4].flatMap((hand) => deal(names, [hand, 4]));
  assert.deepEqual(hands.sort(), names.sort());
  assert.deepEqual(deal(names, [1, 1]), names.sort());
});

test("the hands of the settings check are together its whole list", () => {
  const list = (...args) =>
    execFileSync(
      process.execPath,
      ["scripts/settings-browser-check.mjs", "--list", ...args],
      { encoding: "utf8", env: { PATH: process.env.PATH } },
    )
      .trim()
      .split("\n");
  const whole = list();
  const hands = [list("--shard=1/2"), list("--shard=2/2")];
  assert.deepEqual(hands.flat().sort(), [...whole].sort());
  for (const hand of hands) assert.ok(hand.length > whole.length / 3);
});

test("every test file is in one share, and the slow ones lie apart", () => {
  const seconds = JSON.parse(
    readFileSync(new URL("./test-seconds.json", import.meta.url), "utf8"),
  );
  const files = [
    ...Object.keys(seconds),
    ...Array.from({ length: 400 }, (_, i) => `test/short-${i}.test.ts`),
  ];
  const shares = Array.from({ length: 8 }, (_, i) =>
    share(files, { index: i + 1, count: 8 }),
  );
  assert.deepEqual(shares.flat().sort(), [...files].sort());
  const loads = shares.map((own) =>
    own.reduce((sum, file) => sum + (seconds[file] ?? 1.5) + 5, 0),
  );
  assert.ok(Math.max(...loads) - Math.min(...loads) < 20, loads.join(", "));
});

test("every film test file is in one share, a new one too", () => {
  const printed = [1, 2, 3].map((hand) =>
    execFileSync(
      process.execPath,
      ["scripts/ci/film-files.mjs", `--shard=${hand}/3`],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n"),
  );
  const files = readdirSync("video/tests").filter((name) =>
    /^test_.*\.py$/.test(name),
  );
  assert.deepEqual(printed.flat().sort(), files.sort());
  const more = [...files, "test_new.py"];
  const shares = [1, 2, 3].flatMap((hand) => filmShare(more, [hand, 3]));
  assert.deepEqual(shares.sort(), more.sort());
});
