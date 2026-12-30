// Which CI jobs still have to run. A job is keyed by the files it reads: once it has passed on them,
// it is skipped wherever the same files come up again, on a pull request and on main alike.
// Usage: node scripts/ci/needed.mjs <check|native>, inside a workflow run.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path/posix";
import { taken } from "../../lab/version.ts";
import { ciGroups, suitesOf } from "./browser-groups.mjs";

// A file that no rule sets aside counts for every job, so a new folder is never overlooked.
const native = /^(ios|android)\/|^scripts\/mobile\//;
const github = /^\.github\//;
const notes = /^(LICENSE|[^/]+\.md|biome\.json|\.gitignore)$/;
const tests =
  /^test\/|\.test\.[cm]?[jt]sx?$|^vitest\.|^scripts\/ci\/sample-load\.sh$/;
const code = /\.([cm]?[jt]s|[jt]sx)$/;
// These name files only at run time, so what they name is given below or belongs to the static checks.
const last = /^scripts\/(run-browser-checks|check-ui)\.mjs$/;
const sources = [".js", ".mjs", ".ts", ".tsx", ".json", ".css"];

// The files under scripts/ and test/ that these files name, and the ones that those name in turn.
export function reached(roots, files, read) {
  const all = new Set(files);
  const found = new Set(roots);
  const queue = [...roots];
  while (queue.length) {
    const file = queue.pop();
    if (!code.test(file) || last.test(file) || !all.has(file)) continue;
    // A script named in a comment is not read.
    const text = read(file).replace(/^\s*(\/?\*|\/\/).*$/gm, "");
    const names = [
      ...text.matchAll(
        /["'`](\.{1,2}\/[^"'`\n]*|(?:scripts|test)\/[^"'`\n]*)/g,
      ),
      ...text.matchAll(
        /new URL\(\s*["'`]([^"'`\n]*)["'`],\s*import\.meta\.url/g,
      ),
    ];
    for (const [, name] of names) {
      // A name completed at run time stands for everything it can become.
      const known = name.split(/\$\{|[*?]/)[0];
      const path = /^(scripts|test)\//.test(known)
        ? known
        : join(dirname(file), known);
      if (!/^(scripts|test)(\/|$)/.test(path)) continue;
      const exact = [path, ...sources.map((end) => path + end)].filter((at) =>
        all.has(at),
      );
      const start =
        known === name ? `${normalize(path).replace(/\/$/, "")}/` : path;
      const named = exact.length
        ? exact
        : files.filter((other) => other.startsWith(start));
      for (const next of named)
        if (!found.has(next)) {
          found.add(next);
          queue.push(next);
        }
    }
  }
  return found;
}

// The files each job reads. Changing one of them runs the job again.
export function inputs(files, read) {
  const aside = (file) => native.test(file) || github.test(file);
  const site = files.filter(
    (file) =>
      !aside(file) &&
      !notes.test(file) &&
      !tests.test(file) &&
      !/^(scripts|video|lab)\//.test(file),
  );
  const how = [
    ".github/workflows/check.yml",
    ".github/actions/setup/action.yml",
  ].filter((file) => files.includes(file));
  // The film image holds nothing of video/lab.
  const film = files.filter((file) =>
    /^video\/(?!lab\/)|^\.dockerignore$/.test(file),
  );
  const built = reached([...site, "scripts/build-client.mjs"], files, read);
  const jobs = {
    static: files,
    build: [
      ...how,
      ...built,
      ...film,
      "scripts/ci/film-image.sh",
      "scripts/ci/film-package.sh",
    ],
    video: [
      ...how,
      ...film,
      "cloudflare.config.ts",
      "scripts/ci/film-image.sh",
      // What deals the test files to the runners.
      "scripts/ci/film-files.mjs",
      "scripts/ci/film-seconds.json",
      "scripts/ci/deal.mjs",
      "scripts/ci/seconds.json",
      "src/team/coaching/topics.json",
      // Mounted for the film tests, which the image does not hold.
      ...files.filter((file) =>
        /^(test\/fixtures\/((record|asks|bodies|places|save)\/|places-report\.json$)|src\/team\/coaching\/record\/form\.ts$|video\/lab\/weights\/upload\.py$)/.test(
          file,
        ),
      ),
    ],
    lab: [
      ...how,
      ...taken,
      "cloudflare.config.ts",
      ...files.filter((file) =>
        /^(lab|video)\/|^test\/fixtures\/thumb-rows\.ts$|^(package(-lock)?|tsconfig)\.json$|^\.nvmrc$|^scripts\/ci\/film-package\.sh$/.test(
          file,
        ),
      ),
    ],
    tests: [
      ...how,
      ...reached(
        [...built, ...files.filter((file) => tests.test(file) && !aside(file))],
        files,
        read,
      ),
    ],
  };
  // What the set-up of our own machine installs, its rehearsal and the tests it runs.
  jobs["film-house"] = [
    ...how,
    ...files.filter((file) =>
      /^video\/(places|teach|vision|livebarn|processor|reviewer)\/|^video\/tests\/(test_walls|test_teach_round|tiny_onnx|record_made_up|test_follow)\.py$/.test(
        file,
      ),
    ),
    // Which files the store keeps of a second reading, for test_teach_round.
    "lab/src/rounds.ts",
    "src/team/coaching/topics.json",
    "scripts/ci/film-house-rehearsal.sh",
  ];
  for (const group of ciGroups) {
    const plan = suitesOf(group);
    const suites = plan.map((suite) => `scripts/${suite.split(" ")[0]}.mjs`);
    jobs[`browser ${group}`] = [
      ...how,
      ...built,
      ...reached(suites, files, read),
      "scripts/run-browser-checks.mjs",
      JSON.stringify(plan),
    ];
  }
  // The static checks compare the files generated for the apps and test the release scripts, so
  // shared code starts no phone build.
  const app = (own, more) =>
    files.filter(
      (file) =>
        own.test(file) ||
        more.test(file) ||
        /^assets\/(native|widget-drills)[./]/.test(file) ||
        file === ".github/workflows/mobile.yml",
    );
  jobs.android = app(
    /^android\//,
    /^\.github\/actions\/fdroid-tools\/|^scripts\/mobile\/(android\.sh|fdroid-)/,
  );
  jobs["android-instrumented"] = app(
    /^android\//,
    /^scripts\/mobile\/android\.sh$/,
  );
  jobs.ios = app(
    /^ios\//,
    /^\.github\/actions\/setup\/|^scripts\/mobile\/(xcode\.sh|simulator\.sh|apple\.py)$|^src\/native-certificates\.json$/,
  );
  return jobs;
}

export function keyOf(job, list, tree, stamp = "") {
  const hash = createHash("sha256").update(`${job}\n${stamp}\n`);
  for (const file of [...new Set(list)].sort())
    hash.update(`${tree.get(file) ?? ""} ${file}\n`);
  return hash.digest("hex").slice(0, 40);
}

// The jobs to start, with their keys. `passed` answers whether a key has passed before.
export async function needed(names, keys, passed, { push = false } = {}) {
  const done = await Promise.all(names.map((name) => passed(keys[name])));
  const run = Object.fromEntries(
    names.filter((_, at) => !done[at]).map((name) => [name, keys[name]]),
  );
  // A deploy uploads the Worker and the film image of its own run, and a film test needs that image.
  if (names.includes("build") && (push || run.video)) run.build = keys.build;
  return run;
}

// A record counts only when a branch of this repository wrote it, never a fork's pull request.
// Dependabot's branches run new outside code, so an update runs its jobs once more on main.
export function counts({ name, expired, workflow_run: from }, key) {
  return (
    name === `passed-${key}` &&
    !expired &&
    from?.repository_id > 0 &&
    from.repository_id === from.head_repository_id &&
    typeof from.head_branch === "string" &&
    !from.head_branch.startsWith("dependabot/")
  );
}

async function recorded(key) {
  const {
    GITHUB_API_URL: api,
    GITHUB_REPOSITORY: repo,
    GH_TOKEN,
  } = process.env;
  try {
    const answer = await fetch(
      `${api}/repos/${repo}/actions/artifacts?name=passed-${key}&per_page=100`,
      {
        headers: { Authorization: `Bearer ${GH_TOKEN}` },
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
    const { artifacts } = await answer.json();
    return artifacts.some((artifact) => counts(artifact, key));
  } catch (error) {
    console.log(`::notice::No answer about an earlier pass: ${error.message}`);
    return false;
  }
}

if (process.argv[1]?.endsWith("/needed.mjs")) {
  const {
    GITHUB_EVENT_NAME: event,
    GITHUB_OUTPUT,
    GITHUB_STEP_SUMMARY,
  } = process.env;
  const tree = new Map(
    execFileSync("git", ["ls-tree", "-r", "-z", "HEAD"], {
      encoding: "utf8",
      maxBuffer: 2 ** 28,
    })
      .split("\0")
      .filter(Boolean)
      .map((line) => {
        const [info, file] = line.split("\t");
        return [file, info];
      }),
  );
  const jobs = inputs([...tree.keys()], (file) => readFileSync(file, "utf8"));
  const phones = ["android", "android-instrumented", "ios"];
  const native = process.argv[2] === "native";
  const names = native
    ? phones.filter((name) => name.startsWith(process.env.PLATFORM ?? ""))
    : Object.keys(jobs).filter((name) => !phones.includes(name));
  const keys = Object.fromEntries(
    names.map((name) => [
      name,
      // The film image takes the current Debian packages, so its test is repeated every week.
      keyOf(
        name,
        jobs[name],
        tree,
        name === "video" ? Math.floor(Date.now() / 6048e5) : "",
      ),
    ]),
  );
  // Only a pull request and a push skip. A release, the weekly check and a run by hand do all their jobs.
  const skips = event === "pull_request" || event === "push";
  const run = await needed(names, keys, skips ? recorded : () => false, {
    push: event === "push",
  });
  const browser = ciGroups.filter((group) => run[`browser ${group}`]);
  appendFileSync(
    GITHUB_OUTPUT,
    `run=${JSON.stringify(run)}\nbrowser=${JSON.stringify(browser)}\n`,
  );
  const line = (title, list) =>
    list.length ? `${title}: ${list.join(", ")}\n\n` : "";
  const report =
    line("To run", Object.keys(run)) +
    line(
      "Passed before on the same files",
      names.filter((name) => !run[name]),
    );
  console.log(report);
  appendFileSync(GITHUB_STEP_SUMMARY, report);
}
