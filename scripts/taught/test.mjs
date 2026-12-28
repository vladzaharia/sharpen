// The taught-network job with made-up answers of the store and of gh. No network.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  apply,
  ask,
  candidate,
  download,
  graphics,
  issue,
  lay,
  made,
  TITLE,
  tell,
} from "../taught.mjs";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const weights = JSON.parse(
  readFileSync(join(repo, "video/weights.json"), "utf8"),
);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const network = Buffer.from("a made-up network");
const form = Buffer.from("a made-up form");
const compared = {
  sha256: sha(form),
  bytes: form.length,
  cuts: 64,
  far: 0.01,
  sure: 59,
  same: 59,
  digits: 11,
};

const answer = (change = {}) => {
  const scores = { answered: 100, sure_players: 40, open: 17, off_roster: 1 };
  return {
    part: "numbers",
    base: weights.numbers.live,
    live: weights.numbers.live,
    sha256: sha(network),
    bytes: network.length,
    judge: "a".repeat(64),
    package: "",
    games: 3,
    before: { choosing: scores, exam: scores },
    after: {
      choosing: { ...scores, tried: { run: 1 }, game: 398913 },
      exam: {
        ...scores,
        answered: 130,
        agree_where_sure: 97.5,
        cuts: { cuts: 900, gain: 30, range: [2, 50], who: "someone" },
      },
    },
    bars: {
      "cuts answered +10": true,
      "sure time +2": true,
      "off the roster not higher": true,
      "hidden looks agree": true,
      "the open exam": true,
    },
    form: null,
    ...change,
  };
};

const folder = mkdtempSync(join(tmpdir(), "taught-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const fresh = () => mkdtempSync(join(folder, "run-"));
const env = (extra = {}) => ({
  HONE_TAUGHT_KEY: "k".repeat(32),
  GITHUB_OUTPUT: join(fresh(), "output"),
  ...extra,
});
const outputs = (e) => {
  try {
    return Object.fromEntries(
      readFileSync(e.GITHUB_OUTPUT, "utf8")
        .trim()
        .split("\n")
        .map((line) => [
          line.slice(0, line.indexOf("=")),
          line.slice(line.indexOf("=") + 1),
        ]),
    );
  } catch {
    return {};
  }
};
// A store that gives the listed answers in order and remembers what was asked.
const store = (...answers) => {
  const asked = [];
  const fetcher = async (url, init) => {
    asked.push(`${init.method ?? "GET"} ${new URL(url).pathname}`);
    assert.equal(init.redirect, "error");
    return answers.shift();
  };
  return { asked, fetcher };
};
const json = (value) => new Response(JSON.stringify(value));
const status = (code) => new Response(null, { status: code });
// gh with the given issues. Keeps what it was asked to write.
const hub = (list = []) => {
  const calls = [];
  const run = (args, input) => {
    calls.push({ args, input });
    if (args[1] === "list") return JSON.stringify(list);
    return "https://github.com/o/r/issues/7\n";
  };
  return { calls, run };
};
const told = (state, extra) => ({
  number: 4,
  title: TITLE,
  state: "OPEN",
  stateReason: "",
  body: `<!-- taught:${sha(network)}:${state} -->`,
  ...extra,
});
const quiet = () => {};
const nothing = "0".repeat(64);
const asking = async (s, list, e = env()) => {
  const lines = [];
  await ask({
    env: e,
    fetcher: s.fetcher,
    run: hub(list).run,
    say: (line) => lines.push(line),
  });
  return { lines, out: outputs(e) };
};

test("without a key nothing is asked", async () => {
  const s = store();
  const { lines, out } = await asking(s, [], env({ HONE_TAUGHT_KEY: "" }));
  assert.deepEqual(lines, ["No key for the learning store: nothing to ask."]);
  assert.deepEqual([s.asked, out], [[], {}]);
});

test("nothing waits", async () => {
  const { lines, out } = await asking(store(status(204)));
  assert.deepEqual([lines, out], [["Nothing waits."], {}]);
});

test("only checked values go on", async () => {
  const { out } = await asking(store(json(answer())));
  assert.equal(out.form, "true");
  assert.equal(out.go, "true");
  const found = JSON.parse(out.candidate);
  assert.equal(found.after.exam.answered, 130);
  assert.deepEqual(found.after.exam.cuts, {
    cuts: 900,
    gain: 30,
    range: [2, 50],
  });
  assert.doesNotMatch(out.candidate, /398913|someone|tried/);
});

test("a hostile answer is refused by its shape", () => {
  for (const change of [
    { part: "finder" },
    { part: "__proto__" },
    { sha256: "$(id)" },
    { base: `${"a".repeat(64)}\n` },
    { live: null },
    { package: "`x`" },
    { bytes: 30_000_001 },
    { bytes: "12" },
    { games: 398913 },
    { before: null },
    { bars: { "cuts answered +10": true } },
    { bars: { ...answer().bars, "the open exam": false } },
    { form: { sha256: "x", bytes: 1 } },
  ])
    assert.throws(() => candidate(answer(change)), /Not the shape/);
  assert.throws(() => made({ ...compared, far: "0 | x" }), /Not the shape/);
});

const closed = (stateReason) => ({ state: "CLOSED", stateReason });

test("an issue closed as not planned refuses the network", async () => {
  const s = store(json(answer()), status(200));
  const { out } = await asking(s, [told("ready", closed("NOT_PLANNED"))]);
  assert.deepEqual(s.asked, [
    "GET /taught",
    `POST /taught/${sha(network)}/refused`,
  ]);
  assert.deepEqual(out, {});
});

test("closed any other way, the waiting network is told again", async () => {
  for (const reason of ["COMPLETED", "DUPLICATE"]) {
    const s = store(json(answer()));
    const { out } = await asking(s, [told("ready", closed(reason))]);
    assert.deepEqual([s.asked.length, out.go], [1, "true"]);
  }
});

test("an open issue that says it all is left alone", async () => {
  const { out } = await asking(store(json(answer())), [told("ready")]);
  assert.deepEqual(out, {});
});

test("an issue without its number is taken up again", async () => {
  const half = told("ready");
  half.body += " gh issue view <number>";
  const laid = answer({ form: { sha256: sha(form), bytes: form.length } });
  const { out } = await asking(store(json(laid)), [half]);
  assert.equal(out.go, "true");
  const h = hub([half]);
  tell({
    env: { CANDIDATE: out.candidate },
    run: h.run,
    say: quiet,
  });
  assert.deepEqual(
    h.calls.map((c) => c.args[1]),
    ["list", "edit"],
  );
  assert.equal(h.calls[1].input, half.body.replace("<number>", "4"));
});

test("what no longer waits has its issue closed", async () => {
  const old = told("ready", {
    number: 3,
    body: `<!-- taught:${nothing}:ready -->`,
  });
  // Nothing waits: only tell's close. No issue: nothing at all.
  assert.deepEqual((await asking(store(status(204)), [old])).out, {
    go: "true",
  });
  assert.deepEqual((await asking(store(status(204)), [])).out, {});
  const gone = hub([old]);
  tell({ env: { CANDIDATE: "" }, run: gone.run, say: quiet });
  assert.deepEqual(
    gone.calls.map((c) => c.args.slice(1, 3)),
    [
      ["list", "--app"],
      ["close", "3"],
    ],
  );
  // Another waits: the old one is closed, and the new one gets its own.
  const next = await asking(store(json(answer())), [old]);
  const other = hub([old]);
  tell({
    env: { CANDIDATE: next.out.candidate },
    run: other.run,
    say: quiet,
  });
  assert.deepEqual(
    other.calls.map((c) => c.args[1]),
    ["list", "close", "create", "edit"],
  );
  assert.equal(other.calls[3].args[2], "7");
});

test("a failed form is tried again, a stale network gets none", async () => {
  const again = await asking(store(json(answer())), [told("noform")]);
  assert.equal(again.out.form, "true");
  const stale = await asking(store(json(answer({ live: "b".repeat(64) }))));
  assert.equal(stale.out.form, "false");
  assert.equal(stale.out.go, "true");
  // main no longer lists what it was taught from: stale, and still told.
  const unlisted = await asking(store(json(answer({ base: "b".repeat(64) }))));
  assert.equal(unlisted.out.form, "false");
  const gone = hub();
  tell({
    env: { CANDIDATE: unlisted.out.candidate },
    run: gone.run,
    say: quiet,
  });
  assert.match(gone.calls.at(-1).input, /:stale -->/);
  assert.ok(gone.calls[0].args.includes(`in:title "${TITLE}"`));
});

test("the network is kept only if it is the one named", async () => {
  const e = env({ CANDIDATE: JSON.stringify(candidate(answer())) });
  const path = join(fresh(), "network.onnx");
  await assert.rejects(
    download(path, {
      env: e,
      fetcher: store(new Response("another network!!")).fetcher,
    }),
    /not the one/,
  );
  await download(path, {
    env: e,
    fetcher: store(new Response(network)).fetcher,
  });
  assert.deepEqual(readFileSync(path), network);
  await download(path, {
    env: e,
    fetcher: store(status(404)).fetcher,
    say: quiet,
  });
  assert.equal(outputs(e).gone, "true");
});

test("the form is laid, again once if it was damaged", async () => {
  const at = fresh();
  writeFileSync(join(at, `${sha(form)}.coreml`), form);
  writeFileSync(join(at, "made.json"), JSON.stringify(compared));
  const found = JSON.stringify(candidate(answer()));
  const run = async (...codes) => {
    const e = env({ CANDIDATE: found });
    const s = store(...codes.map(status));
    await lay(join(at, "made.json"), at, {
      env: e,
      fetcher: s.fetcher,
      say: quiet,
    });
    return { asked: s.asked, out: outputs(e) };
  };
  const laid = await run(422, 200);
  assert.equal(laid.asked.length, 2);
  assert.deepEqual(JSON.parse(laid.out.form), compared);
  for (const code of [404, 409, 503]) {
    const quietly = await run(code);
    assert.deepEqual(
      [quietly.asked.length, quietly.out],
      [1, { gone: "true" }],
    );
  }
  assert.equal((await run(422, 503)).out.gone, "true");
  await assert.rejects(run(400), /answered 400/);
  const linked = fresh();
  symlinkSync(
    join(at, `${sha(form)}.coreml`),
    join(linked, `${sha(form)}.coreml`),
  );
  await assert.rejects(
    lay(join(at, "made.json"), linked, { env: env({ CANDIDATE: found }) }),
    /not a file/,
  );
});

test("an issue is opened, and somebody is told when the form comes", () => {
  const e = {
    CANDIDATE: JSON.stringify(candidate(answer())),
    FORM: JSON.stringify(compared),
  };
  const first = hub();
  tell({ env: e, run: first.run, say: quiet });
  assert.deepEqual(
    first.calls.map((c) => c.args[1]),
    ["list", "create", "edit"],
  );
  const written = first.calls[2].input;
  assert.match(written, /Closes #7/);
  assert.match(written, /gh issue view 7 --json author,body,state/);
  assert.match(written, /\| cuts answered \+10 \| 100 \| 130 \| yes \|/);
  assert.ok(written.includes(`"${sha(form)}",\n        ${form.length},`));
  assert.ok(written.includes(graphics(sha(network), sha(form))));

  const next = hub([told("noform")]);
  tell({ env: e, run: next.run, say: quiet });
  assert.deepEqual(
    next.calls.map((c) => c.args[1]),
    ["list", "edit", "comment"],
  );

  const failed = hub();
  tell({ env: { ...e, FORM: "" }, run: failed.run, say: quiet });
  assert.match(failed.calls[2].input, /:noform -->/);
  assert.doesNotMatch(failed.calls[2].input, /taught\.mjs apply/);
});

test("a closed issue is opened again, unless it refuses", () => {
  const e = { CANDIDATE: JSON.stringify(candidate(answer())) };
  const done = hub([told("noform", closed("COMPLETED"))]);
  tell({ env: e, run: done.run, say: quiet });
  assert.deepEqual(
    done.calls.map((c) => c.args[1]),
    ["list", "reopen", "edit"],
  );
  const no = hub([told("ready", closed("NOT_PLANNED"))]);
  tell({ env: e, run: no.run, say: quiet });
  assert.deepEqual(
    no.calls.map((c) => c.args[1]),
    ["list"],
  );
});

const judged = Object.fromEntries(
  [
    "seen in play +5",
    "seen by the record's figure +5",
    "wrong fast not higher",
    "two places not higher",
    "wrong outside not higher",
    "wrong hidden not higher",
    "drawn games, right",
    "drawn games, wrong",
  ].map((name) => [name, true]),
);
// A copy of what apply and record-versions.mjs read.
const copy = () => {
  const root = fresh();
  for (const name of [
    "scripts/record-versions.mjs",
    "video/record-versions.json",
    "video/weights.json",
    "video/Dockerfile",
    "video/places/own/parts.txt",
    "video/places/own/requirements.txt",
    "video/vision",
    "video/processor",
  ])
    cpSync(join(repo, name), join(root, name), { recursive: true });
  return root;
};
const read = (root, name) => readFileSync(join(root, name), "utf8");
const viewed = (body, login = "app/github-actions", state = "OPEN") =>
  JSON.stringify({ author: { login }, body, state });

test("apply makes the change the issue names", () => {
  const root = copy();
  const found = candidate(answer());
  const body = issue(found, compared, "ready", root, 7);
  const said = [];
  apply(viewed(body.replaceAll("\n", "\r\n")), {
    root,
    say: (line) => said.push(line),
  });
  assert.ok(said.join("\n").includes(graphics(found.sha256, sha(form))));
  const changed = JSON.parse(read(root, "video/weights.json")).numbers;
  assert.equal(changed.live, found.sha256);
  assert.equal(changed.previous, found.base);
  assert.deepEqual(changed.versions[found.sha256], {
    ...weights.numbers.versions[found.base],
    bytes: network.length,
    chip: { sha256: sha(form), bytes: form.length },
  });
  const chip = read(root, "video/vision/chip.py");
  assert.ok(chip.includes(`    "${found.base}": _Form(`));
  assert.match(
    chip,
    new RegExp(
      `"${found.sha256}": _Form\\(\\n {8}"${sha(form)}",\\n {8}${form.length},\\n {8}_\\w+,\\n {8}"input",`,
    ),
  );
  const raises = JSON.parse(read(root, "video/record-versions.json"));
  assert.match(raises.places.at(-1).gain, /answered 100 to 130/);
  assert.throws(() => apply(viewed(body), { root }), /no longer the one/);
});

test("apply changes only the list for a part without a chip form", () => {
  const root = copy();
  const found = candidate(
    answer({
      part: "puck-judge",
      base: weights["puck-judge"].live,
      live: weights["puck-judge"].live,
      bars: judged,
    }),
  );
  const before = read(root, "video/vision/chip.py");
  apply(viewed(issue(found, null, "ready", root, 7)), { root, say: quiet });
  assert.equal(read(root, "video/vision/chip.py"), before);
  const changed = JSON.parse(read(root, "video/weights.json"))["puck-judge"];
  assert.equal(changed.live, found.sha256);
});

test("apply goes back to what was taught from, not to what is online", () => {
  const root = copy();
  const all = JSON.parse(read(root, "video/weights.json"));
  const part = all["puck-judge"];
  const older = "e".repeat(64);
  part.versions[older] = { ...part.versions[part.live], file: "older.onnx" };
  writeFileSync(
    join(root, "video/weights.json"),
    `${JSON.stringify(all, null, 2)}\n`,
  );
  const found = candidate(
    answer({ part: "puck-judge", base: older, live: part.live, bars: judged }),
  );
  // An older base that main still lists is not stale.
  const gh = hub();
  tell({
    env: { CANDIDATE: JSON.stringify(found) },
    run: gh.run,
    root,
    say: quiet,
  });
  assert.match(gh.calls.at(-1).input, /:ready -->/);
  apply(viewed(issue(found, null, "ready", root, 7)), { root, say: quiet });
  const changed = JSON.parse(read(root, "video/weights.json"))["puck-judge"];
  assert.equal(changed.previous, older);
  assert.equal(changed.versions[found.sha256].file, "older.onnx");
});

test("the conversion's box refuses the network and writes outside its folder", {
  skip: process.platform !== "darwin" && "the box is macOS's",
}, () => {
  const [box, out] = [fresh(), join(fresh(), "outside")];
  const python = execFileSync("python3", [
    "-c",
    "import sys; print(sys.executable)",
  ]);
  const tried = [
    join(repo, "scripts/taught/probe.py"),
    box,
    out,
    join(repo, "scripts/taught.mjs"),
  ];
  const said = execFileSync("sh", [
    join(repo, "scripts/taught/boxed.sh"),
    box,
    String(python).trim(),
    ...tried,
  ]);
  assert.equal(String(said).trim(), "The box holds.");
  // Without the box the same program finds both open.
  assert.throws(
    () => execFileSync(String(python).trim(), tried, { stdio: "pipe" }),
    /let through/,
  );
});

test("apply reads only the job's own open issue", () => {
  const body = issue(candidate(answer()), compared, "ready", repo, 7);
  assert.throws(() => apply(viewed(body, "someone")), /not opened by the job/);
  assert.throws(
    () => apply(viewed(body, undefined, "CLOSED")),
    /issue is closed/,
  );
});
