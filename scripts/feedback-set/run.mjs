// node scripts/feedback-set/run.mjs set.txt: asks the app's model about a set, inside one `cf` process whose signed
// request is repeated, so no key is read. Writes out-<set>.json: answers, tokens and seconds, never reasoning.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { fileURLToPath } from "node:url";

const here = (file) => fileURLToPath(new URL(file, import.meta.url));
const set = process.env.FEEDBACK_SET;

if (!set) {
  const name = process.argv[2];
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!name || !account)
    throw new Error("Name a set, and set CLOUDFLARE_ACCOUNT_ID.");
  const { status } = spawnSync(
    "node_modules/.bin/cf",
    ["ai", "run", "@cf/baai/bge-m3", "--body", '{"text":["x"]}'],
    {
      stdio: ["ignore", "ignore", "inherit"],
      timeout: 540_000,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: "C.UTF-8",
        CLOUDFLARE_ACCOUNT_ID: account,
        FEEDBACK_SET: name,
        NODE_OPTIONS: `--network-family-autoselection-attempt-timeout=5000 --import=${import.meta.url}`,
      },
    },
  );
  process.exitCode = status ?? 1;
} else {
  const app = readFileSync(
    here("../../src/team/coaching/feedback-read.ts"),
    "utf8",
  );
  const model = /MODEL = "([^"]+)"/.exec(app)[1];
  const system = /SYSTEM = `([^`]*)`/.exec(app)[1];
  const codes = JSON.parse(
    `{${/const CODES = \{([\s\S]*?)\} as const;/
      .exec(app)[1]
      .replace(/(\w+):/g, '"$1":')
      .replace(/,(\s*[\]}]|\s*$)/g, "$1")}}`,
  );
  const properties = Object.fromEntries([
    ...Object.entries(codes).map(([key, values]) => [
      key,
      { type: "string", enum: values },
    ]),
    ["private", { type: "boolean" }],
    ["instruction", { type: "boolean" }],
  ]);
  const schema = {
    type: "object",
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  };
  const request = (input) => ({
    messages: [
      { role: "system", content: system },
      { role: "user", content: input },
    ],
    temperature: 0,
    max_tokens: 2500,
    response_format: {
      type: "json_schema",
      json_schema: { name: "reading", strict: true, schema },
    },
    chat_template_kwargs: { enable_thinking: true, thinking: true },
  });
  const out = here(`out-${basename(set, extname(set))}.json`);
  const send = globalThis.fetch;
  let taken = false;
  globalThis.fetch = async (url, options) => {
    const first = new Request(url, options);
    if (taken || !first.url.includes("/ai/run")) return send(first);
    taken = true;
    const own = await first.text();
    const rows = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : [];
    const done = new Set(rows.map((row) => row.id));
    const jobs = JSON.parse(
      execFileSync("python3", [here("load.py"), "--jobs", set], {
        encoding: "utf8",
      }),
    );
    const todo = jobs.filter((job) => !done.has(job.id));
    let next = 0;
    let stop = false;
    let failed = 0;
    const ask = async (job) => {
      const from = performance.now();
      const reply = await send(
        new Request(first.url, {
          method: "POST",
          headers: first.headers,
          body: JSON.stringify({ model, input: request(job.input) }),
          signal: AbortSignal.timeout(45_000),
        }),
      );
      // Too many requests: nothing more tonight.
      if (reply.status === 429) stop = true;
      if (!reply.ok) throw new Error(String(reply.status));
      const body = await reply.json();
      const { choices, usage } = body.result ?? body;
      rows.push({
        id: job.id,
        answer: choices?.[0]?.message?.content ?? "",
        input: usage?.prompt_tokens ?? 0,
        output: usage?.completion_tokens ?? 0,
        seconds: Math.round((performance.now() - from) / 10) / 100,
      });
      writeFileSync(out, JSON.stringify(rows));
    };
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        while (next < todo.length && !stop)
          await ask(todo[next++]).catch(() => failed++);
      }),
    );
    process.stderr.write(
      `left ${jobs.length - rows.length} of ${jobs.length}, failed ${failed}${stop ? ", stopped on 429" : ""}\n`,
    );
    return send(
      new Request(first.url, {
        method: "POST",
        headers: first.headers,
        body: own,
      }),
    );
  };
}
