// Brings a newly taught network from the learning store to one reviewed line.
// .github/workflows/taught.yml runs ask, fetch, lay and tell. Whoever opens the
// request runs apply with the values of the issue, so no hash is typed by hand:
//
//   gh issue view <number> --json author,body,state | node scripts/taught.mjs apply
//
// The repository is public: what is printed or written into an issue is a part
// name, hashes, sizes and scores. Everything the store says is checked by shape.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  lstatSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const STORE = "https://hone-lab.sharpen.here";
const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const TITLE = "A taught network waits for review";
const MOST = 30_000_000; // A network and its form, as in taught/form.py.

const PARTS = {
  numbers: {
    raise: "places",
    gain: ["answered", "sure_players"],
    bars: {
      "cuts answered +10": "answered",
      "sure time +2": "sure_players",
      "off the roster not higher": "off_roster",
      "hidden looks agree": "agree_where_sure",
      "the open exam": "open",
    },
  },
  "puck-judge": {
    raise: "puck",
    gain: ["seen_in_play", "record"],
    bars: {
      "seen in play +5": "seen_in_play",
      "seen by the record's figure +5": "record",
      "wrong fast not higher": "wrong_fast",
      "two places not higher": "two_places",
      "wrong outside not higher": "wrong_outside",
      "wrong hidden not higher": "wrong_hidden",
      "drawn games, right": "drawn_right",
      "drawn games, wrong": "drawn_wrong",
    },
  },
};
const METRICS = [
  "answered",
  "sure_players",
  "off_roster",
  "looks_agree",
  "looks_unsure",
  "agree_where_sure",
  "open",
  "seen_in_play",
  "record",
  "wrong_fast",
  "two_places",
  "wrong_outside",
  "wrong_hidden",
  "drawn_right",
  "drawn_wrong",
  "tried",
  "held",
];
const CUTS = ["cuts", "skaters", "today", "wrong", "new", "gain", "line"];

/** An error in fixed words, safe to print. */
export class Said extends Error {}
const need = (ok, what) => {
  if (!ok) throw new Said(`Not the shape expected: ${what}.`);
};
const object = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const hash = (v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const count = (v, most) => Number.isInteger(v) && v > 0 && v <= most;
// Small enough that no id of a game fits in a score.
const score = (v) =>
  v === null || (Number.isFinite(v) && Math.abs(v) < 100_000);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const scores = (v, names) =>
  Object.fromEntries(
    names
      .filter((name) => Object.hasOwn(v, name) && score(v[name]))
      .map((name) => [name, v[name]]),
  );

/** The known scores of one reading. Anything else the store said is dropped. */
function reading(v) {
  need(object(v), "a reading");
  const kept = scores(v, METRICS);
  if (object(v.cuts)) {
    const { range } = v.cuts;
    kept.cuts = scores(v.cuts, CUTS);
    if (Array.isArray(range) && range.length === 2 && range.every(score))
      kept.cuts.range = [...range];
  }
  return kept;
}

/** A copy of the store's candidate that holds only checked values. */
export function candidate(v) {
  need(object(v) && Object.hasOwn(PARTS, v.part), "the part");
  for (const name of ["base", "live", "sha256", "judge"])
    need(hash(v[name]), name);
  need(v.package === "" || hash(v.package), "package");
  need(count(v.bytes, MOST), "bytes");
  need(count(v.games, 1000), "games");
  const names = Object.keys(PARTS[v.part].bars);
  need(
    object(v.bars) &&
      Object.keys(v.bars).length === names.length &&
      names.every((name) => v.bars[name] === true),
    "every bar of the part, met",
  );
  const sides = {};
  for (const side of ["before", "after"]) {
    need(object(v[side]), side);
    sides[side] = {
      choosing: reading(v[side].choosing),
      exam: reading(v[side].exam),
    };
  }
  const { form } = v;
  if (form !== null)
    need(object(form) && hash(form.sha256) && count(form.bytes, MOST), "form");
  return {
    part: v.part,
    base: v.base,
    live: v.live,
    sha256: v.sha256,
    bytes: v.bytes,
    judge: v.judge,
    package: v.package,
    games: v.games,
    ...sides,
    bars: Object.fromEntries(names.map((name) => [name, true])),
    form: form && { sha256: form.sha256, bytes: form.bytes },
  };
}

/** The line form.py or lay printed about the chip's form. */
export function made(v) {
  need(object(v) && hash(v.sha256) && count(v.bytes, MOST), "the chip's form");
  need(
    ["cuts", "far", "sure", "same", "digits"].every(
      (n) => score(v[n]) && v[n] !== null,
    ),
    "the comparison",
  );
  const { sha256, bytes, cuts, far, sure, same, digits } = v;
  return { sha256, bytes, cuts, far, sure, same, digits };
}

const manifest = (root) =>
  JSON.parse(readFileSync(join(root, "video/weights.json"), "utf8"));

async function body(response, most) {
  const parts = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    size += part.length;
    if (size > most) throw new Said("The store sent more than it may.");
    parts.push(part);
  }
  return Buffer.concat(parts);
}

function store(env, fetcher, path, init = {}) {
  return fetcher(`${STORE}${path}`, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(300_000),
    headers: { Authorization: `Bearer ${env.HONE_TAUGHT_KEY}` },
  });
}
const unexpected = (response) =>
  new Said(`The store answered ${Number(response.status)}.`);

function output(env, values) {
  for (const [name, value] of Object.entries(values))
    appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

const gh = (args, input) =>
  execFileSync("gh", args, { encoding: "utf8", input });

const marker = (sha, state) => `<!-- taught:${sha}:${state} -->`;

const marked = (issue) => /<!-- taught:([0-9a-f]{64}):/.exec(issue.body)?.[1];

/** The job's own issues: those still open, and the one of this network. */
function issues(run, sha) {
  const all = JSON.parse(
    run([
      "issue",
      "list",
      "--app",
      "github-actions",
      "--state",
      "all",
      // By title: the job is not the only one opening issues as this app.
      "--search",
      `in:title "${TITLE}"`,
      "--limit",
      "100",
      "--json",
      "number,title,state,stateReason,body",
    ]),
  ).filter((issue) => issue.title === TITLE);
  const open = all.filter((issue) => issue.state === "OPEN");
  const mine =
    sha &&
    (open.find((issue) => marked(issue) === sha) ??
      all.find((issue) => marked(issue) === sha));
  return { mine, others: open.filter((issue) => marked(issue) !== sha) };
}

/** Whether main has moved past what the candidate waits against, or dropped what it came from. */
const outdated = (part, found) =>
  part.live !== found.live || !Object.hasOwn(part.versions, found.base);

/** Whether tell would change nothing in this open issue. */
const told = (issue, sha, state) =>
  issue?.state === "OPEN" &&
  state !== "noform" &&
  issue.body.includes(marker(sha, state)) &&
  !issue.body.includes("<number>");

export async function ask({
  env = process.env,
  fetcher = fetch,
  run = gh,
  root = ROOT,
  say = console.log,
} = {}) {
  if (!env.HONE_TAUGHT_KEY)
    return say("No key for the learning store: nothing to ask.");
  const response = await store(env, fetcher, "/taught");
  if (![200, 204].includes(response.status)) throw unexpected(response);
  const found =
    response.status === 200
      ? candidate(JSON.parse(await body(response, 65_536)))
      : null;
  const part = found && manifest(root)[found.part];
  const merged = !!found && part.live === found.sha256;
  const waits = found && !merged ? found : null;
  const { mine, others } = issues(run, waits?.sha256);
  // tell closes the issues of networks that no longer wait.
  const close = (why) => {
    if (others.length) output(env, { go: "true" });
    say(why);
  };
  if (!waits)
    return close(
      merged ? "Merged: it waits for the release." : "Nothing waits.",
    );
  if (mine && mine.state !== "OPEN") {
    if (mine.stateReason === "NOT_PLANNED") {
      const path = `/taught/${waits.sha256}/refused`;
      const refused = await store(env, fetcher, path, { method: "POST" });
      if (![200, 404].includes(refused.status)) throw unexpected(refused);
      return close("Its issue is closed as not planned: the store is told.");
    }
    if (Object.hasOwn(part.versions, waits.sha256))
      return close("It was taken before: nothing to do.");
  }
  // Not `part.live !== base`: after a game was taken out, a round starts from an older network.
  const stale = outdated(part, waits);
  if (!others.length && told(mine, waits.sha256, stale ? "stale" : "ready"))
    return say("Already told.");
  output(env, {
    candidate: JSON.stringify(waits),
    form: String(waits.part === "numbers" && !waits.form && !stale),
    go: "true",
  });
  say("A network waits.");
}

export async function download(
  path,
  { env = process.env, fetcher = fetch, say = console.log } = {},
) {
  const found = candidate(JSON.parse(env.CANDIDATE));
  const response = await store(env, fetcher, `/taught/${found.sha256}`);
  if (response.status === 404) {
    output(env, { gone: "true" });
    return say("It no longer waits.");
  }
  if (response.status !== 200) throw unexpected(response);
  const data = await body(response, found.bytes);
  if (data.length !== found.bytes || sha256(data) !== found.sha256)
    throw new Said("The network is not the one that was named.");
  writeFileSync(path, data);
}

export async function lay(
  line,
  folder,
  { env = process.env, fetcher = fetch, say = console.log } = {},
) {
  const found = candidate(JSON.parse(env.CANDIDATE));
  const form = made(JSON.parse(readFileSync(line, "utf8")));
  const file = join(folder, `${form.sha256}.coreml`);
  // The conversion wrote this folder: a link could point anywhere.
  if (!lstatSync(file).isFile()) throw new Said("The form is not a file.");
  const data = readFileSync(file);
  if (data.length !== form.bytes || sha256(data) !== form.sha256)
    throw new Said("The form is not the one that was compared.");
  const path = `/taught/${found.sha256}/form/${form.sha256}`;
  const put = () => store(env, fetcher, path, { method: "PUT", body: data });
  let response = await put();
  if (response.status === 422) response = await put(); // Damaged on the way.
  const later = {
    404: "It no longer waits.",
    409: "Another form lies there: the next run tells.",
    503: "The store could not keep the form: the next run tries again.",
  }[response.status];
  if (later) {
    output(env, { gone: "true" });
    return say(later);
  }
  if (response.status !== 200) throw unexpected(response);
  output(env, { form: JSON.stringify(form) });
  say(JSON.stringify(form));
}

const grouped = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, "_");

/** The new weights.json and, for a part with a chip form, the new chip.py. */
export function change(root, found, form) {
  const weights = manifest(root);
  const part = weights[found.part];
  if (part.live !== found.live)
    throw new Said("The live network is no longer the one this waits against.");
  if (!Object.hasOwn(part.versions, found.base))
    throw new Said("weights.json no longer lists what this was taught from.");
  const version = {
    ...part.versions[found.base],
    bytes: found.bytes,
    ...(form && { chip: { sha256: form.sha256, bytes: form.bytes } }),
  };
  if (version.chip && !form) throw new Said("The chip's form is missing.");
  // The way back: what it was taught from, which saw no game that was taken out.
  part.previous = found.base;
  part.live = found.sha256;
  part.versions[found.sha256] = version;
  const files = {
    "video/weights.json": `${JSON.stringify(weights, null, 2)}\n`,
  };
  let entry = "";
  if (form) {
    const chip = readFileSync(join(root, "video/vision/chip.py"), "utf8");
    const old = chip.match(
      new RegExp(
        `^    "${found.base}": _Form\\(\\n        "[0-9a-f]{64}",\\n        [0-9_]+,\\n([\\s\\S]*?\\n    \\),\\n)`,
        "m",
      ),
    );
    if (!old)
      throw new Said(
        "vision/chip.py lists no form of what this was taught from.",
      );
    entry = `    "${found.sha256}": _Form(\n        "${form.sha256}",\n        ${grouped(form.bytes)},\n${old[1]}`;
    const at = old.index + old[0].length;
    files["video/vision/chip.py"] = chip.slice(0, at) + entry + chip.slice(at);
  }
  return { files, version, entry, previous: found.base };
}

function table(head, rows) {
  return [head, head.map(() => "---"), ...rows]
    .map((row) => `| ${row.join(" | ")} |`)
    .join("\n");
}
const shown = (v) => (v === undefined || v === null ? "-" : String(v));
const flat = ({ cuts = {}, ...rest }) => ({
  ...rest,
  ...Object.fromEntries(
    Object.entries(cuts).map(([name, v]) => [
      `cuts.${name}`,
      Array.isArray(v) ? v.join(" to ") : v,
    ]),
  ),
});

/** The one command that compares the form where it runs. */
export const graphics = (sha, form) =>
  `uv run --no-project --python 3.13 --with-requirements scripts/taught/requirements.txt scripts/taught/form.py --graphics ${sha} ${form}`;

function block(language, text) {
  return `\`\`\`${language}\n${text.replace(/\n$/, "")}\n\`\`\``;
}

/** The whole issue. `number` is empty until the issue exists. */
export function issue(found, form, state, root = ROOT, number = "<number>") {
  const metric = PARTS[found.part].bars;
  const sections = [
    marker(found.sha256, state),
    `Part \`${found.part}\`, taught on ${found.games} games.`,
    table(
      ["bar", "today", "candidate", "met"],
      Object.entries(metric).map(([bar, name]) => [
        bar,
        shown(found.before.exam[name]),
        shown(found.after.exam[name]),
        "yes",
      ]),
    ),
  ];
  for (const set of ["choosing", "exam"]) {
    const before = flat(found.before[set]);
    const after = flat(found.after[set]);
    sections.push(
      `### ${set === "exam" ? "Exam" : "Choosing"}`,
      table(
        ["score", "today", "candidate"],
        Object.keys({ ...before, ...after }).map((name) => [
          name,
          shown(before[name]),
          shown(after[name]),
        ]),
      ),
    );
  }
  sections.push(
    block(
      "text",
      [
        `network ${found.sha256} ${found.bytes} bytes`,
        `taught from ${found.base}`,
        `judge ${found.judge}`,
        `package ${found.package || "-"}`,
      ].join("\n"),
    ),
  );
  const stored = form ?? found.form;
  if (found.part === "numbers")
    sections.push(
      form
        ? `Chip form ${form.sha256}, ${form.bytes} bytes: on ${form.cuts} made-up cuts at most ${form.far} apart, ${form.same} of ${form.sure} sure answers the same (${form.digits} of them numbers).`
        : stored
          ? `Chip form ${stored.sha256}, ${stored.bytes} bytes: laid by an earlier run and not compared in this one.`
          : "The chip's form could not be made. The next run tries again; close this as not planned to refuse the network.",
    );
  if (state === "stale")
    sections.push(
      "The networks on main are no longer those this waits against. Close this as not planned.",
    );
  if (state === "ready") {
    const lines = change(root, found, found.part === "numbers" && stored);
    sections.push(
      `### video/weights.json, part \`${found.part}\``,
      block(
        "json",
        `"live": "${found.sha256}",\n"previous": "${lines.previous}",\n"${found.sha256}": ${JSON.stringify(lines.version, null, 2)}`,
      ),
    );
    if (lines.entry)
      sections.push(
        "### video/vision/chip.py, in `_FORMS`",
        block("python", lines.entry),
      );
    sections.push(
      "### Open the request",
      block(
        "sh",
        [
          "git fetch origin && git switch -c taught/" +
            `${found.sha256.slice(0, 12)} origin/main`,
          `gh issue view ${number} --json author,body,state | node scripts/taught.mjs apply`,
          `git commit -am "Take the taught ${found.part} network"`,
          "git push -u origin HEAD",
          `gh pr create --title "Take the taught ${found.part} network" --body "Closes #${number}"`,
        ].join("\n"),
      ),
      "To refuse the network, close this as not planned. Closed any other way while the network waits, it is opened again. Closing the request alone says nothing to the store.",
    );
    if (found.part === "numbers")
      sections.push(
        "Before the merge, compare the form on graphics, on a Mac with Apple silicon:",
        block("sh", graphics(found.sha256, stored.sha256)),
      );
  }
  sections.push(
    "### Values",
    block("json taught", JSON.stringify({ ...found, form: stored || null })),
  );
  return `${sections.join("\n\n")}\n`;
}

export function tell({
  env = process.env,
  run = gh,
  root = ROOT,
  say = console.log,
} = {}) {
  const found = env.CANDIDATE ? candidate(JSON.parse(env.CANDIDATE)) : null;
  const { mine, others } = issues(run, found?.sha256);
  for (const { number } of others) {
    run([
      "issue",
      "close",
      String(number),
      "--comment",
      "This network no longer waits for a review. Unless its request is already merged, do not open or merge one.",
    ]);
    say(`Closed issue ${number}.`);
  }
  if (!found) return;
  // Closed as not planned since ask looked: the next run tells the store.
  if (mine?.stateReason === "NOT_PLANNED" && mine.state !== "OPEN") return;
  const form = env.FORM ? made(JSON.parse(env.FORM)) : null;
  const stale = outdated(manifest(root)[found.part], found);
  const missing = found.part === "numbers" && !form && !found.form;
  const state = stale ? "stale" : missing ? "noform" : "ready";
  const edit = (number, text) =>
    run(["issue", "edit", String(number), "--body-file", "-"], text);
  let number = mine?.number;
  if (!number) {
    const url = run(
      ["issue", "create", "--title", TITLE, "--body-file", "-"],
      issue(found, form, state, root),
    );
    number = Number(url.trim().split("/").pop());
    need(count(number, 1e9), "the number of the issue");
    edit(number, issue(found, form, state, root, number));
  } else {
    if (mine.state !== "OPEN") run(["issue", "reopen", String(number)]);
    if (mine.body.includes(marker(found.sha256, state)) && state !== "noform") {
      // It says this already. Only a number that never got in is missing.
      if (mine.body.includes("<number>"))
        edit(number, mine.body.replaceAll("<number>", String(number)));
    } else {
      edit(number, issue(found, form, state, root, number));
      // An edit tells nobody.
      if (state === "ready" && mine.body.includes(":noform -->"))
        run([
          "issue",
          "comment",
          String(number),
          "--body",
          "The chip's form is made: the request can be opened.",
        ]);
    }
  }
  say(`Told in issue ${number}.`);
}

/** Makes the change the issue names, from what `gh issue view` printed. */
export function apply(text, { root = ROOT, say = console.log } = {}) {
  const read = JSON.parse(text);
  // Anyone may open an issue that looks like this one.
  if (read.author?.login !== "app/github-actions")
    throw new Said("The issue was not opened by the job.");
  // The job closes it when the store no longer holds the network.
  if (read.state !== "OPEN") throw new Said("The issue is closed.");
  const values = String(read.body).match(/^```json taught\r?\n(.*?)\r?\n```/m);
  if (!values) throw new Said("The issue holds no values.");
  const found = candidate(JSON.parse(values[1]));
  const chip = found.part === "numbers";
  if (chip && !found.form) throw new Said("The chip's form is missing.");
  const { files } = change(root, found, chip && found.form);
  for (const [name, content] of Object.entries(files))
    writeFileSync(join(root, name), content);
  const { raise, gain } = PARTS[found.part];
  const gained = gain
    .map(
      (name) =>
        `${name} ${shown(found.before.exam[name])} to ${shown(found.after.exam[name])}`,
    )
    .join(", ");
  execFileSync(
    process.execPath,
    [
      join(root, "scripts/record-versions.mjs"),
      raise,
      `A taught ${found.part} network: ${gained}`,
    ],
    { stdio: "inherit" },
  );
  say(`Changed: ${Object.keys(files).join(", ")}, video/record-versions.json.`);
  if (chip)
    say(
      `Before the merge, on a Mac with Apple silicon:\n${graphics(found.sha256, found.form.sha256)}`,
    );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (command === "ask") await ask();
    else if (command === "fetch") await download(rest[0]);
    else if (command === "lay") await lay(rest[0], rest[1]);
    else if (command === "tell") tell();
    else if (command === "apply") apply(readFileSync(0, "utf8"));
    else throw new Said("ask, fetch, lay, tell or apply.");
  } catch (error) {
    // Other errors may quote an address or the answer: only their kind is told.
    console.error(
      error instanceof Said ? error.message : `It failed: ${error.name}.`,
    );
    process.exit(1);
  }
}
