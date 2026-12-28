import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  type AskForm,
  answerAsks,
  askBody,
  askCost,
  askedFor,
  askedMost,
  askLimit,
  askLimits,
  askModel,
  askPrice,
  askText,
  clearAsks,
  openAsks,
  type Question,
  questions,
  readAsk,
  reviewForm,
  screenForm,
  together,
  validKey,
} from "../src/team/coaching/asks";
import advice from "./fixtures/advice/example.json" with { type: "json" };
import example from "./fixtures/asks/example.json" with { type: "json" };

const key = "test-only-openai";
const names = Object.keys(questions) as Question[];
const profiles = {
  focused: undefined,
  balanced: "balanced",
  detailed: "detailed",
} as const;
const quote = {
  openaiMicros: 2 * 69_000 + 60_000,
  clips: 2,
  screenWindows: 8,
  profile: "detailed" as const,
};
const bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const pictures = example.question.pictures.map(bytes);
const form = example.question.header.form;

/** Each number has words of its own, of the same length, unless `words` says whose. */
function pack(
  change: Record<string, unknown> = {},
  files = pictures,
  words = Number(change.id ?? 7),
) {
  const text = new TextEncoder().encode(example.question.text);
  if (words !== 7) text[text.length - 1] = 48 + (words % 64);
  const header = new TextEncoder().encode(
    JSON.stringify({
      ...example.question.header,
      pictures: files.map((p) => p.length),
      ...change,
    }),
  );
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, header.length);
  const parts = [size, header, text, ...files];
  const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    data.set(part, at);
    at += part.length;
  }
  return data;
}
const paid = (model: string, inputs = 1_000, outputs = 100, more = {}) => ({
  model,
  status: "completed",
  output: [
    {
      type: "message",
      status: "completed",
      content: [{ type: "output_text", text: '{"phase":"live"}' }],
    },
  ],
  usage: { input_tokens: inputs, output_tokens: outputs, ...more },
});

type Files = Uint8Array<ArrayBuffer>[];
type Sent = { url: string; init: RequestInit; body: Record<string, unknown> };
let sent: Sent[] = [];
let openai: (call: Sent) => Response | Promise<Response>;
let logs: string[] = [];
let hours = 0;
beforeEach(() => {
  // The process is the same for all: what an earlier test left open is long over.
  vi.setSystemTime(Date.now() + ++hours * 3_600_000);
  sent = [];
  logs = [];
  openai = ({ url, body }) =>
    Response.json(
      url.endsWith("/input_tokens")
        ? { input_tokens: 1_000 }
        : paid(String(body.model)),
    );
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const call = { url, init, body: JSON.parse(String(init.body)) };
    sent.push(call);
    return openai(call);
  });
  for (const level of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, level).mockImplementation((...parts) => {
      logs.push(parts.map(String).join(" "));
    });
});
afterEach(() => {
  expect(logs).toEqual([]);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let object = 0;
const inObject = (body: (storage: DurableObjectStorage) => Promise<void>) =>
  runInDurableObject(
    env.HONE_RUNNERS.get(env.HONE_RUNNERS.idFromName(`asks-${object++}`)),
    (_: unknown, state: DurableObjectState) => body(state.storage),
  );

/** The film program's list: these questions in this order, then the job is over. */
function program(list: Uint8Array[], accept = () => 204) {
  const waiting = [...list];
  const answers: Record<string, unknown>[] = [];
  const container = async (path: string, init?: RequestInit) => {
    if (path === "/answer") {
      const status = accept();
      if (status === 204) answers.push(JSON.parse(String(init?.body)));
      return new Response(null, { status });
    }
    const next = waiting.shift();
    return next
      ? new Response(next as Uint8Array<ArrayBuffer>, {
          headers: { "Content-Length": String(next.length) },
        })
      : new Response(null, { status: 409 });
  };
  return { answers, container };
}
async function run(
  storage: DurableObjectStorage,
  list: Uint8Array[],
  allowed = quote as Omit<typeof quote, "profile">,
  accept?: () => number,
) {
  const { answers, container } = program(list, accept);
  await answerAsks({
    storage,
    quote: allowed,
    key,
    container,
    signal: new AbortController().signal,
  });
  return answers;
}

test("both programs agree on the forms, models, limits and prices", () => {
  expect(JSON.stringify(screenForm)).toBe(example.screen);
  for (const row of example.forms)
    expect(JSON.stringify(reviewForm(row.form))).toBe(row.schema);
  for (const { model, inputs, outputs, micros } of example.prices)
    expect(askPrice(model, inputs, outputs)).toBe(micros);
  expect(askLimits).toEqual(example.bytes);
  expect(together).toBe(example.together);
  for (const name of names) {
    const { input, output, pictures } = questions[name];
    expect([input, output]).toEqual(example.tokens[name]);
    expect(pictures).toBe(example.pictures[name]);
    for (const [word, profile] of Object.entries(profiles)) {
      const at = word as keyof typeof profiles;
      const model = askModel(name, profile);
      const screens = example.limits.screens[at];
      const limit = {
        read: example.limits.read,
        check: example.limits.check,
        action: screens[0],
        wide: screens[1],
      }[name];
      expect(askLimit(name, profile)).toBe(limit);
      expect(askPrice(model, input, output)).toBe(limit);
      const expected = example.models[name];
      expect(model).toBe(
        typeof expected === "string" ? expected : expected[at],
      );
    }
  }
});

test("a question is read as its parts and sent as our own request", async () => {
  const data = bytes(example.question.bytes);
  expect(pack()).toEqual(data);
  const ask = await readAsk(data);
  if ("error" in ask) throw new Error("refused");
  expect(ask).toMatchObject({
    id: 7,
    step: "answer",
    question: "read",
    form,
    text: example.question.text,
    pictures,
  });
  const model = askModel("read");
  const body = {
    model,
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: example.question.text },
          ...example.question.pictures.map((data) => ({
            type: "input_image",
            detail: "high",
            image_url: `data:image/jpeg;base64,${data}`,
          })),
        ],
      },
    ],
    reasoning: { effort: "low" },
    text: {
      format: {
        type: "json_schema",
        schema: reviewForm(form),
        name: "hockey",
        strict: true,
      },
    },
  };
  expect(askBody({ ...ask, step: "count" }, model)).toEqual(body);
  // No tools, files, earlier answer or field of the film program's own.
  expect(askBody(ask, model)).toEqual({
    ...body,
    max_output_tokens: 1_600,
    store: false,
    service_tier: "default",
    prompt_cache_options: { mode: "explicit" },
  });
});

test("a moment's question is read with its own form and asked as agreed", async () => {
  const form = advice.ask.form as { moment: true };
  const ask = await readAsk(
    pack(
      { question: advice.ask.question, form },
      Array(advice.ask.pictures).fill(pictures[0]),
    ),
  );
  if ("error" in ask) throw new Error(ask.error);
  expect(askBody(ask, "m").text.format).toMatchObject({
    name: advice.ask.name,
    schema: advice.ask.schema,
  });
  expect(await readAsk(pack({ form: { moment: false } }))).toMatchObject({
    error: "packet_limit",
  });
});

test("a large picture is written out whole", async () => {
  const large = new Uint8Array(100_001).fill(77);
  large.set([0xff, 0xd8, 0xff]);
  const ask = await readAsk(pack({}, [large]));
  if ("error" in ask) throw new Error("refused");
  const [message] = askBody(ask, "m").input;
  const picture = message?.content[1];
  if (!picture || !("image_url" in picture)) throw new Error("no picture");
  expect(bytes(picture.image_url.split(",")[1] ?? "")).toEqual(large);
});

const text = (words: string) =>
  new TextEncoder().encode(words) as Uint8Array<ArrayBuffer>;
test.each<[string, Record<string, unknown>, Files?]>([
  ["an address for a picture", {}, [text("https://example.invalid/a.jpg")]],
  ["another kind of picture", {}, [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1)]],
  ["a picture given as words", { pictures: ["https://example.invalid"] }],
  ["no picture", {}, []],
  ["too many pictures", {}, Array(10).fill(pictures[0])],
  ["a picture that is too large", { pictures: [askLimits.picture + 1] }],
  ["text that is too long", { text: askLimits.text + 1 }],
  ["a size that is not the size", { text: 3 }],
  ["a tool", { tools: [{ type: "web_search" }] }],
  ["an earlier answer", { previous_response_id: "resp_1" }],
  ["a model", { model: "gpt-6.2-sol" }],
  ["an unknown question", { question: "constructor" }],
  ["a form of its own", { form: { type: "object" } }],
  ["an address in the form", { form: { ...form, metrics: ["https://x"] } }],
  ["a field more in the form", { form: { ...form, tools: [] } }],
  ["a review's form on a search", { question: "wide" }],
])("a question with %s is refused and never sent", async (_, change, files) => {
  await inObject(async (storage) => {
    openAsks(storage);
    const data = pack({ step: "count", ...change }, files);
    expect(await run(storage, [data])).toEqual([
      { id: 7, step: "count", error: "packet_limit" },
    ]);
    expect(sent).toEqual([]);
  });
});

test("a question is counted, then answered, and paid once", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    openai = ({ url, init, body }) => {
      expect(url).toBe(
        `https://api.openai.com/v1/responses${sent.length === 1 ? "/input_tokens" : ""}`,
      );
      expect(new Headers(init.headers).get("Authorization")).toBe(
        `Bearer ${key}`,
      );
      expect(init.redirect).toBe("error");
      // The most it can cost is in storage before the call leaves.
      expect(storage.kv.get("asks")).toMatchObject(
        sent.length === 1
          ? { asked: { read: 1 }, held: 0 }
          : { asked: { read: 1 }, held: 23_000 },
      );
      return Response.json(
        sent.length === 1 ? { input_tokens: 9 } : paid(String(body.model)),
      );
    };
    expect(await run(storage, [pack({ step: "count" })])).toEqual([
      { id: 7, step: "count", tokens: 9 },
    ]);
    expect(await run(storage, [pack()])).toEqual([
      { id: 7, step: "answer", micros: 1_500, text: '{"phase":"live"}' },
    ]);
    expect(sent).toHaveLength(2);
    expect(askedFor(storage, { openaiMicros: 1_500 })).toBe(true);
    expect(askedFor(storage, { openaiMicros: 1_501 })).toBe(false);
    // A late second delivery is not sent.
    expect(await run(storage, [pack()])).toEqual([
      { id: 7, step: "answer", error: "unknown_debit" },
    ]);
    expect(sent).toHaveLength(2);
    clearAsks(storage);
    expect([...storage.kv.list()]).toEqual([]);
  });
});

test("an answer is sent only for the question that was counted", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    expect(await run(storage, [pack()])).toMatchObject([
      { error: "preflight_failed" },
    ]);
    await run(storage, [pack({ step: "count" })]);
    for (const other of [
      pack({}, [...pictures].reverse()),
      pack({ question: "check" }),
      pack({ form: { ...form, event: false } }),
    ])
      expect(await run(storage, [other])).toMatchObject([
        { error: "preflight_failed" },
      ]);
    expect(sent).toHaveLength(1);
  });
});

test("one picture counted is not nine pictures bought", async () => {
  await inObject(async (storage) => {
    const jpeg = pictures[0] as Files[0];
    const join = (...files: Files) => {
      const all = new Uint8Array(files.reduce((n, f) => n + f.length, 0));
      let at = 0;
      for (const file of files) {
        all.set(file, at);
        at += file.length;
      }
      return all;
    };
    const step = (id: number, name: string, files: Files) =>
      pack({ id, step: name, question: "check" }, files);
    const nine = Array.from({ length: 9 }, () => jpeg);
    openAsks(storage);
    await run(storage, [step(1, "count", [join(...nine)])]);
    expect(await run(storage, [step(1, "answer", nine)])).toMatchObject([
      { error: "preflight_failed" },
    ]);
    expect(sent).toHaveLength(1);
    // The same bytes in all, with the border between two pictures moved.
    await run(storage, [step(2, "count", [jpeg, join(jpeg, jpeg)])]);
    await run(storage, [step(2, "answer", [join(jpeg, jpeg), jpeg])]);
    expect(sent).toHaveLength(2);
  });
});

test.each([
  [true, ["gpt-6.1-terra", "gpt-6.2-sol"], 1_500, 3_000, 23_000],
  // A film program from before asks the dearer reader first, to its job's end.
  [false, ["gpt-6.2-sol", "gpt-6.1-terra"], 3_000, 1_500, 46_000],
])(
  "cheap first %s asks in its order and the ledger adds up",
  async (cheapFirst, models, read, check, limit) => {
    await inObject(async (storage) => {
      if (cheapFirst) openAsks(storage);
      else {
        // As an app from before stored it, without the word.
        openAsks(storage);
        const { cheapFirst: _, ...old } =
          storage.kv.get<Record<string, unknown>>("asks") ?? {};
        storage.kv.put("asks", old);
      }
      const ask = (id: number, step: string, question: Question) =>
        run(storage, [pack({ id, step, question })]);
      await ask(1, "count", "read");
      openai = ({ body }) => {
        expect(storage.kv.get("asks")).toMatchObject({ held: limit });
        return Response.json(paid(String(body.model)));
      };
      expect(await ask(1, "answer", "read")).toMatchObject([{ micros: read }]);
      // Where nothing was found no check is asked, and nothing is paid for one.
      expect(storage.kv.get("asks")).toMatchObject({
        asked: { read: 1, check: 0 },
        paid: read,
        held: 0,
      });
      openai = ({ url, body }) =>
        Response.json(
          url.endsWith("/input_tokens")
            ? { input_tokens: 1_000 }
            : paid(String(body.model)),
        );
      await ask(2, "count", "check");
      expect(await ask(2, "answer", "check")).toMatchObject([
        { micros: check },
      ]);
      expect(sent.map((call) => call.body.model)).toEqual(
        models.flatMap((model) => [model, model]),
      );
      expect(storage.kv.get("asks")).toMatchObject({ paid: 4_500, held: 0 });
      expect(askedFor(storage, { openaiMicros: 4_500 })).toBe(true);
    });
  },
);

test("one question too many is not sent", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    const count = (id: number, question: Question, form: AskForm | null) =>
      pack({ id, step: "count", question, form });
    const list = [
      count(1, "read", form),
      count(2, "read", form),
      count(3, "read", form),
      count(4, "wide", null),
      count(5, "wide", null),
      count(6, "wide", null),
    ];
    const answers = await run(storage, list);
    const refused = answers.filter((a) => a.error === "insufficient_budget");
    expect(refused.map((a) => a.id).sort()).toEqual([3, 6]);
    expect(sent).toHaveLength(4);
  });
});

test("more money or bytes than the job has are not sent", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    const poor = { ...quote, openaiMicros: 24_000 };
    const count = (id: number) => pack({ id, step: "count" });
    await run(storage, [count(1), count(2)], poor);
    await run(storage, [pack({ id: 1 })], poor);
    expect(await run(storage, [pack({ id: 2 })], poor)).toEqual([
      { id: 2, step: "answer", error: "insufficient_budget" },
    ]);
    expect(sent).toHaveLength(3);
    const ledger = storage.kv.get<{ bytes: number }>("asks");
    storage.kv.put("asks", { ...ledger, bytes: 64 * 1024 ** 2 });
    expect(await run(storage, [pack({ id: 2 })])).toMatchObject([
      { error: "insufficient_budget" },
    ]);
    expect(sent).toHaveLength(3);
  });
});

test.each([
  ["count", "preflight_failed", 0],
  ["answer", "unknown_debit", 23_000],
] as const)(
  "after a restart a cut off %s is not sent again",
  async (step, error, held) => {
    await inObject(async (storage) => {
      openAsks(storage);
      if (step === "answer") await run(storage, [pack({ step: "count" })]);
      const before = sent.length;
      // The object goes away with the call under way: nothing more is written.
      let gone = () => {};
      const left = new Promise<void>((resolve) => {
        gone = resolve;
      });
      openai = () => {
        gone();
        return new Promise<Response>(() => {});
      };
      void run(storage, [pack({ step })]);
      await left;
      expect(sent).toHaveLength(before + 1);
      expect(await run(storage, [pack({ step })])).toEqual([
        { id: 7, step, error },
      ]);
      expect(sent).toHaveLength(before + 1);
      expect(storage.kv.get("asks")).toMatchObject({ held, paid: 0 });
      // Unanswered counts as paid at its limit, so no lower bill is believed.
      expect(askedFor(storage, { openaiMicros: 0 })).toBe(!held);
      expect(askedMost(storage)).toBe(held);
    });
  },
);

test("a paid answer whose delivery failed is delivered again, not sent again", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    await run(storage, [pack({ step: "count" })]);
    // The object goes away while the film program does not answer.
    const gone = new AbortController();
    const { answers, container } = program([pack()], () => {
      gone.abort();
      return 500;
    });
    const { signal } = gone;
    const done = answerAsks({ storage, quote, key, container, signal });
    await vi.runAllTimersAsync();
    await done;
    expect(answers).toEqual([]);
    expect(await run(storage, [pack()])).toEqual([
      { id: 7, step: "answer", micros: 1_500, text: '{"phase":"live"}' },
    ]);
    expect(sent).toHaveLength(2);
  });
});

test("the same question given twice at once is sent once", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    const count = pack({ step: "count" });
    expect(await run(storage, [count, count])).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });
});

/** Answers once this many calls are under way together, so fewer never end. */
function atOnce(calls: number) {
  let open = 0;
  let most = 0;
  let waiting: (() => void)[] = [];
  openai = async ({ url, body }) => {
    most = Math.max(most, ++open);
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
      if (waiting.length < calls) return;
      for (const go of waiting) go();
      waiting = [];
    });
    open--;
    return Response.json(
      url.endsWith("/input_tokens")
        ? { input_tokens: 5 }
        : paid(String(body.model)),
    );
  };
  return () => most;
}

test("a last search leaves whole, and no more than six are in hand", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    const roomy = { ...quote, openaiMicros: 1e6, clips: 12 };
    const most = atOnce(6);
    const wave = (step: string) =>
      Array.from({ length: 12 }, (_, i) => pack({ id: i + 1, step }));
    expect(await run(storage, wave("count"), roomy)).toHaveLength(12);
    const answers = await run(storage, wave("answer"), roomy);
    expect(answers.filter((a) => a.micros === 1_500)).toHaveLength(12);
    expect(most()).toBe(6);
  });
});

test("one play lost among six leaves only its own cost open", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    const exact = { ...quote, openaiMicros: 6 * 69_000, clips: 6 };
    const wave = (step: string) =>
      Array.from({ length: 6 }, (_, i) =>
        pack({ id: i + 1, step, question: "check" }),
      );
    await run(storage, wave("count"), exact);
    const most = atOnce(5);
    const others = openai;
    let calls = 0;
    openai = (call) =>
      ++calls === 3 ? new Response(null, { status: 500 }) : others(call);
    const answers = await run(storage, wave("answer"), exact);
    expect(answers.filter((a) => a.micros === 3_000)).toHaveLength(5);
    expect(answers.filter((a) => a.error === "unknown_debit")).toHaveLength(1);
    expect([most(), calls]).toEqual([5, 6]);
    expect(storage.kv.get("asks")).toMatchObject({
      held: 46_000,
      paid: 15_000,
    });
  });
});

const refusal = (
  headers: Record<string, string> = {},
  error: object = { type: "requests", code: "rate_limit_exceeded" },
) => Response.json({ error }, { status: 429, headers });

/** The log has a line for each refusal, with the number of the try and no more. */
function logged(step: string, ...tries: number[]) {
  expect(logs.splice(0)).toEqual(
    tries.map((n) => `{"event":"openai_refused","step":"${step}","try":${n}}`),
  );
}

/** Lets what is under way go on, without time passing. */
async function until(done: () => boolean) {
  while (!done()) await scheduler.wait(1);
}

/** Runs them with time passing, and says how long it was. */
async function timed(answers: Promise<Record<string, unknown>[]>) {
  const start = Date.now();
  await vi.runAllTimersAsync();
  return { answers: await answers, ms: Date.now() - start };
}

test.each(["count", "answer"] as const)(
  "a %s refused once is sent again, for the same money",
  async (step) => {
    await inObject(async (storage) => {
      openAsks(storage);
      if (step === "answer") await run(storage, [pack({ step: "count" })]);
      const before = sent.length;
      const usual = openai;
      openai = (call) => {
        // Held before it leaves, each time.
        const held = step === "count" ? 0 : 23_000;
        expect(storage.kv.get("asks")).toMatchObject({ held, paid: 0 });
        return sent.length === before + 1
          ? refusal({ "Retry-After": "7" })
          : usual(call);
      };
      const { answers, ms } = await timed(run(storage, [pack({ step })]));
      logged(step, 1);
      expect(answers).toMatchObject([
        step === "count" ? { tokens: 1_000 } : { micros: 1_500 },
      ]);
      expect(ms).toBeGreaterThanOrEqual(7_000);
      expect(ms).toBeLessThanOrEqual(8_000);
      const [first, again] = sent.slice(before);
      expect(sent).toHaveLength(before + 2);
      expect(again?.body).toEqual(first?.body);
      expect(storage.kv.get("asks")).toMatchObject({
        asked: { read: 1 },
        held: 0,
        paid: step === "count" ? 0 : 1_500,
      });
    });
  },
);

test.each<[Record<string, string>, number]>([
  [{ "Retry-After-Ms": "2500", "Retry-After": "9" }, 2_500],
  [{ "Retry-After": "Tue, 01 Jan 2030 12:00:05 GMT" }, 5_000],
  [{ "Retry-After": "0" }, 1_000],
  [{ "Retry-After-Ms": "20" }, 1_000],
  [{ "Retry-After": "600" }, 19_000],
  [{ "Retry-After": "soon" }, 1_000],
  [{}, 1_000],
])("after a refusal with %j the wait is right", async (headers, least) => {
  await inObject(async (storage) => {
    openAsks(storage);
    const usual = openai;
    openai = (call) => (sent.length === 1 ? refusal(headers) : usual(call));
    vi.setSystemTime(new Date("2030-01-01T12:00:00Z"));
    const { ms } = await timed(run(storage, [pack({ step: "count" })]));
    logged("count", 1);
    expect(sent).toHaveLength(2);
    expect(ms).toBeGreaterThanOrEqual(least);
    expect(ms).toBeLessThanOrEqual(least + 1_000);
  });
});

test.each([
  ["nothing", ""],
  ["a page", "<html>Too many requests</html>"],
  ["more than is read", "x".repeat(262_145)],
])("a refusal that says %s is one all the same", async (_, body) => {
  await inObject(async (storage) => {
    openAsks(storage);
    await run(storage, [pack({ step: "count" })]);
    const usual = openai;
    openai = (call) =>
      sent.length === 2
        ? new Response(body, { status: 429, headers: { "Retry-After": "1" } })
        : usual(call);
    const { answers, ms } = await timed(run(storage, [pack()]));
    logged("answer", 1);
    expect(answers).toMatchObject([{ micros: 1_500 }]);
    expect(ms).toBeGreaterThanOrEqual(1_000);
    expect(ms).toBeLessThanOrEqual(2_000);
    expect(askedFor(storage, { openaiMicros: 1_500 })).toBe(true);
  });
});

test.each(["count", "answer"] as const)(
  "a %s refused four times in a row is not sent a fifth time, and costs nothing",
  async (step) => {
    await inObject(async (storage) => {
      openAsks(storage);
      if (step === "answer") await run(storage, [pack({ step: "count" })]);
      const before = sent.length;
      openai = () => refusal();
      const { answers } = await timed(run(storage, [pack({ step })]));
      logged(step, 1, 2, 3, 4);
      expect(answers).toEqual([{ id: 7, step, error: "preflight_failed" }]);
      expect(sent).toHaveLength(before + 4);
      expect(askedFor(storage, { openaiMicros: 0 })).toBe(true);
    });
  },
);

test.each<[string, () => Response, number?]>([
  [
    "no quota",
    () =>
      refusal({}, { type: "insufficient_quota", code: "insufficient_quota" }),
  ],
  [
    "no credit",
    () => refusal({ "Retry-After": "2" }, { code: "credit_balance_exhausted" }),
  ],
  [
    "a spend limit",
    () => refusal({}, { code: "organization_spend_limit_exceeded" }),
  ],
  ["a word not to", () => refusal({ "x-should-retry": "false" })],
  ["an overload", () => Response.json({}, { status: 503 }), 23_000],
])("with %s nothing is sent again", async (_, answer, held = 0) => {
  await inObject(async (storage) => {
    openAsks(storage);
    await run(storage, [pack({ step: "count" })]);
    openai = answer;
    const count = pack({ id: 8, step: "count" });
    expect(await timed(run(storage, [count]))).toEqual({
      answers: [{ id: 8, step: "count", error: "preflight_failed" }],
      ms: 0,
    });
    logged("count", ...(held ? [] : [1]));
    const error = held ? "unknown_debit" : "preflight_failed";
    expect(await timed(run(storage, [pack()]))).toEqual({
      answers: [{ id: 7, step: "answer", error }],
      ms: 0,
    });
    logged("answer", ...(held ? [] : [1]));
    expect(sent).toHaveLength(3);
    expect(storage.kv.get("asks")).toMatchObject({ held, paid: 0 });
  });
});

test.each([
  ["a refused key", 401, {}, "key_refused", 23_000],
  ["a forbidden key", 403, {}, "key_refused", 23_000],
  ["no credit", 429, { code: "insufficient_quota" }, "credit_spent", 0],
  ["an overload", 503, {}, "unknown_debit", 23_000],
] as const)(
  "%s has its own word for a film program that passes over",
  async (_, status, why, error, held) => {
    await inObject(async (storage) => {
      openAsks(storage, true, true);
      await run(storage, [pack({ step: "count" })]);
      openai = () => Response.json({ error: why }, { status });
      expect(await run(storage, [pack()])).toMatchObject([{ error }]);
      if (status === 429) logged("answer", 1);
      expect(storage.kv.get("asks")).toMatchObject({ held, paid: 0 });
    });
  },
);

test("each question can be asked once more, and not a third time", async () => {
  await inObject(async (storage) => {
    openAsks(storage, true, true);
    // Two clips.
    for (const id of [1, 2, 3, 4])
      expect(await run(storage, [pack({ id, step: "count" })])).toMatchObject([
        { tokens: expect.any(Number) },
      ]);
    expect(await run(storage, [pack({ id: 5, step: "count" })])).toMatchObject([
      { error: "insufficient_budget" },
    ]);
  });
});

test("a bill with an unconfirmed question is the ledger's or refused", async () => {
  await inObject(async (storage) => {
    const bill = (
      openaiMicros: number,
      micros: number,
      heldMicros: number,
    ) => ({
      openaiMicros,
      passedOver: {
        plays: 1,
        action: 0,
        wide: 0,
        lost: { action: 0, wide: 0, read: 1, check: 0 },
        micros,
        heldMicros,
      },
    });
    const ledger = (paid: number, held: number, passesOver = true) => {
      openAsks(storage, true, passesOver);
      storage.kv.put("asks", {
        ...Object(storage.kv.get("asks")),
        paid,
        own: paid,
        held,
        before: 0,
      });
    };
    const exact = bill(24_500, 23_000, 23_000);
    ledger(1_500, 23_000);
    expect(askedFor(storage, { openaiMicros: 24_500 })).toBe(false);
    expect(askedFor(storage, exact)).toBe(true);
    expect(exact).toEqual(bill(24_500, 23_000, 23_000));
    // A price that lands after the bill was read leaves it as it was.
    storage.kv.put("asks", {
      ...Object(storage.kv.get("asks")),
      paid: 3_000,
      held: 0,
    });
    expect(askedFor(storage, exact)).toBe(true);
    expect(exact).toEqual(bill(24_500, 23_000, 23_000));
    expect(askedFor(storage, bill(24_501, 23_000, 22_999))).toBe(false);
    // The answer came after the film program had given it up.
    ledger(3_000, 0);
    expect(askedFor(storage, exact)).toBe(true);
    expect(exact).toEqual(bill(3_000, 1_500, 0));
    ledger(1_500, 23_000);
    for (const wrong of [
      bill(24_499, 23_000, 23_000),
      bill(24_500, 23_000, 22_999),
      bill(24_501, 23_000, 23_000),
      bill(24_500, 22_999, 23_000),
      bill(24_500, 24_501, 23_000),
      bill(24_500.5, 23_000, 23_000),
    ])
      expect(askedFor(storage, wrong)).toBe(false);
    ledger(1_500, 23_000, false);
    expect(askedFor(storage, bill(24_500, 23_000, 23_000))).toBe(false);
  });
});

test.each(["the job is cancelled", "the question's time ends"])(
  "when %s during a wait nothing is sent again",
  async (why) => {
    await inObject(async (storage) => {
      openAsks(storage);
      await run(storage, [pack({ step: "count" })]);
      const job = new AbortController();
      const time = new AbortController();
      const cancelled = why === "the job is cancelled";
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
        ms === 60_000 ? time.signal : new AbortController().signal,
      );
      openai = () => refusal({ "Retry-After": "20" });
      const { answers, container } = program([pack()]);
      const { signal } = job;
      const done = answerAsks({ storage, quote, key, container, signal });
      await until(() => logs.length > 0);
      logged("answer", 1);
      (cancelled ? job : time).abort();
      // The job's end reads its cost at once.
      expect(askedMost(storage)).toBe(0);
      // No time passes any more: the wait ends by itself.
      await done;
      expect(vi.getTimerCount()).toBe(0);
      expect(sent).toHaveLength(2);
      expect(answers).toEqual(
        cancelled ? [] : [{ id: 7, step: "answer", error: "preflight_failed" }],
      );
      expect(askedFor(storage, { openaiMicros: 0 })).toBe(true);
    });
  },
);

test.each([
  ["while it waits", 2, "preflight_failed", 0],
  ["once it was sent again", 3, "unknown_debit", 23_000],
] as const)(
  "a refused answer that a restart finds %s is not sent again",
  async (_, calls, error, held) => {
    await inObject(async (storage) => {
      openAsks(storage);
      await run(storage, [pack({ step: "count" })]);
      openai = () =>
        sent.length === 2 ? refusal() : new Promise<Response>(() => {});
      void run(storage, [pack()]);
      await until(() => logs.length > 0);
      logged("answer", 1);
      if (calls === 3) await vi.advanceTimersByTimeAsync(2_000);
      await until(() => sent.length === calls);
      expect(await run(storage, [pack()])).toEqual([
        { id: 7, step: "answer", error },
      ]);
      expect(sent).toHaveLength(calls);
      expect(storage.kv.get("asks")).toMatchObject({ held, paid: 0 });
    });
  },
);

test("money given back is taken again only when it is still there", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    // Enough for one answer at a time.
    const poor = { ...quote, openaiMicros: 24_000 };
    const wave = (step: string) => [1, 2].map((id) => pack({ id, step }));
    await run(storage, wave("count"), poor);
    const [first, second] = wave("answer") as [Uint8Array, Uint8Array];
    let answer = (_: Response) => {};
    openai = () =>
      sent.length === 3
        ? refusal()
        : new Promise<Response>((resolve) => {
            answer = resolve;
          });
    const refused = run(storage, [first], poor);
    await until(() => logs.length > 0);
    logged("answer", 1);
    const other = run(storage, [second], poor);
    await until(() => sent.length === 4);
    expect(await timed(refused)).toMatchObject({
      answers: [{ id: 1, error: "preflight_failed" }],
    });
    answer(Response.json(paid(askModel("read"))));
    expect(await other).toMatchObject([{ id: 2, micros: 1_500 }]);
    expect(sent).toHaveLength(4);
    expect(askedFor(storage, { openaiMicros: 1_500 })).toBe(true);
  });
});

test("six refused at once come back apart, with the same answers and money", async () => {
  const exact = { ...quote, openaiMicros: 6 * 69_000, clips: 6 };
  const jpeg = pictures[0] as Files[0];
  // Each play has its own number of pictures, and so its own price.
  const wave = (step: string) =>
    Array.from({ length: 6 }, (_, i) =>
      pack({ id: i + 1, step, question: "check" }, Array(i + 1).fill(jpeg)),
    );
  const size = ({ body }: Sent) =>
    (body.input as { content: unknown[] }[])[0]?.content.length ?? 0;
  const play = async (refused: boolean) => {
    let result: unknown;
    await inObject(async (storage) => {
      openAsks(storage);
      for (const step of ["count", "answer"]) {
        const before = sent.length;
        const at: number[] = [];
        openai = (call) => {
          if (refused && sent.length <= before + 6) return refusal();
          at.push(Date.now());
          return Response.json(
            step === "count"
              ? { input_tokens: 5 }
              : paid(String(call.body.model), 1_000 * size(call)),
          );
        };
        const { answers } = await timed(run(storage, wave(step), exact));
        logged(step, ...(refused ? Array(6).fill(1) : []));
        expect(sent.slice(before, before + 6).map(size)).toEqual([
          2, 3, 4, 5, 6, 7,
        ]);
        expect(sent).toHaveLength(before + (refused ? 12 : 6));
        if (refused) expect(new Set(at).size).toBeGreaterThan(1);
        answers.sort((a, b) => Number(a.id) - Number(b.id));
        result = { answers, ledger: storage.kv.get("asks") };
      }
    });
    return result;
  };
  expect(await play(true)).toEqual(await play(false));
});

/** A job whose questions say this is their size. `early` has, for each one that
 * was read, how many were then in hand. */
function sized(ids: number[], size?: number) {
  const list = ids.map((id) => pack({ id, step: "count" }));
  const { answers, container } = program(list);
  const early: number[] = [];
  let given = 0;
  const job = (storage: DurableObjectStorage, end = new AbortController()) => {
    openAsks(storage);
    return answerAsks({
      storage,
      quote: { ...quote, clips: 4 },
      key,
      signal: end.signal,
      container: async (path, init) => {
        const response = await container(path, init);
        if (path === "/answer" || response.status !== 200) return response;
        const data = new Uint8Array(await response.arrayBuffer());
        const body = new ReadableStream(
          {
            pull(stream) {
              early.push(early.length + 1 - answers.length);
              stream.enqueue(data);
              stream.close();
            },
          },
          { highWaterMark: 0 },
        );
        const headers = size ? { "Content-Length": String(size) } : undefined;
        given++;
        return new Response(body, { headers });
      },
    });
  };
  return { answers, early, given: () => given, job };
}

test.each([
  ["two of the largest", askLimits.question],
  ["two that do not say their size", undefined],
])("%s are in hand, and a third is not read before", async (_, size) => {
  await inObject(async (storage) => {
    const most = atOnce(2);
    const { answers, early, job } = sized([1, 2, 3, 4], size);
    await job(storage);
    expect(answers).toHaveLength(4);
    expect(most()).toBe(2);
    expect(Math.max(...early)).toBe(2);
  });
});

type Sized = ReturnType<typeof sized>;
/** One job with the room full, and another in the same process that wants in. */
async function neighbours(
  body: (
    full: Sized,
    next: Sized,
    answer: (calls: number) => void,
    end: AbortController,
  ) => Promise<void>,
) {
  const full = sized([1, 2], askLimits.question);
  const next = sized([3], askLimits.question);
  let answered = 0;
  // Each object looks for itself: one cannot wake the other.
  openai = async () => {
    const call = sent.length;
    await until(() => answered >= call);
    return Response.json({ input_tokens: 5 });
  };
  const first = inObject((storage) => full.job(storage));
  await until(() => sent.length === 2);
  await inObject(async (storage) => {
    const end = new AbortController();
    const second = next.job(storage, end);
    await until(() => next.given() === 1);
    const answer = (calls: number) => {
      answered = calls;
    };
    await body(full, next, answer, end);
    answer(3);
    await second;
  });
  await first;
}
/** Until the job has looked again and read its question. */
async function letIn(next: Sized) {
  while (!next.early.length) await vi.advanceTimersByTimeAsync(250);
}

test("two jobs in one process share the room for questions", async () => {
  await neighbours(async (full, next, answer) => {
    await vi.advanceTimersByTimeAsync(5_000);
    expect(next.early).toEqual([]);
    expect(sent).toHaveLength(2);
    answer(1);
    await until(() => full.answers.length === 1);
    await letIn(next);
    await until(() => sent.length === 3);
  });
});

test("a question that waited its whole time for room is not sent", async () => {
  await neighbours(async (full, next, answer) => {
    await vi.advanceTimersByTimeAsync(30_000);
    answer(1);
    await until(() => full.answers.length === 1);
    await letIn(next);
    await until(() => next.answers.length === 1);
    expect(next.answers).toEqual([
      { id: 3, step: "count", error: "preflight_failed" },
    ]);
    expect(sent).toHaveLength(2);
  });
});

test("a job that ends does not go on waiting for room", async () => {
  await neighbours(async (_, next, __, end) => {
    end.abort();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(next.early).toEqual([]);
    expect(sent).toHaveLength(2);
  });
});

test("an object that went away with the room full does not keep it", async () => {
  const start = Date.now();
  openai = () => new Promise<Response>(() => {});
  await inObject(async (storage) => {
    void sized([1, 2], askLimits.question).job(storage);
    await until(() => sent.length === 2);
  });
  openai = () => Response.json({ input_tokens: 5 });
  await inObject(async (storage) => {
    await vi.advanceTimersByTimeAsync(50_000);
    const next = sized([3], askLimits.question);
    const done = next.job(storage);
    await letIn(next);
    await done;
    expect(next.answers).toEqual([{ id: 3, step: "count", tokens: 5 }]);
  });
  expect(Date.now() - start).toBeGreaterThan(64_000);
  expect(Date.now() - start).toBeLessThan(66_000);
});

test("a question longer than the largest is not read", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    const statuses = [200, 409];
    const done = answerAsks({
      storage,
      quote,
      key,
      signal: new AbortController().signal,
      container: async () =>
        new Response(null, {
          status: statuses.shift(),
          headers: { "Content-Length": String(askLimits.question + 1) },
        }),
    });
    await vi.runAllTimersAsync();
    await done;
    expect(sent).toEqual([]);
  });
});

test("the answer step is taken while the count's delivery is still under way", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    const list = [pack({ step: "count" })];
    const { answers, container } = program(list);
    let next = (_: Response) => {};
    let slow = () => {};
    const paths: string[] = [];
    await answerAsks({
      storage,
      quote,
      key,
      signal: new AbortController().signal,
      container: async (path, init) => {
        paths.push(path);
        if (path === "/answer") {
          const response = await container(path, init);
          if (answers.length === 1) {
            // The container has the count and opens the answer step at once.
            next(new Response(pack()));
            await new Promise<void>((resolve) => {
              slow = resolve;
            });
          } else slow();
          return response;
        }
        if (paths.length !== 2) return container(path, init);
        return new Promise<Response>((resolve) => {
          next = resolve;
        });
      },
    });
    expect(answers).toMatchObject([
      { id: 7, step: "count", tokens: 1_000 },
      { id: 7, step: "answer", micros: 1_500 },
    ]);
    expect(sent).toHaveLength(2);
  });
});

test("after many failures the questions are still answered", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    const { answers, container } = program([pack({ step: "count" })]);
    let calls = 0;
    const done = answerAsks({
      storage,
      quote,
      key,
      signal: new AbortController().signal,
      container: async (path, init) => {
        if (++calls <= 5) throw new Error("gone");
        if (calls <= 10) return new Response(null, { status: 503 });
        return container(path, init);
      },
    });
    await vi.runAllTimersAsync();
    await done;
    expect(answers).toMatchObject([{ step: "count", tokens: 1_000 }]);
  });
});

test.each<[string, () => Response, string]>([
  ["fails", () => new Response(null, { status: 500 }), "unknown_debit"],
  ["is too long", () => new Response("x".repeat(262_145)), "unknown_debit"],
  ["is no JSON", () => new Response("no"), "unknown_debit"],
  [
    "is over its limit",
    () => Response.json(paid(askModel("read"), 15_001)),
    "usage_exceeded",
  ],
])("an answer that %s stays held at its limit", async (_, answer, error) => {
  await inObject(async (storage) => {
    openAsks(storage);
    await run(storage, [pack({ step: "count" })]);
    openai = answer;
    expect(await run(storage, [pack()])).toEqual([
      { id: 7, step: "answer", error },
    ]);
    expect(storage.kv.get("asks")).toMatchObject({ held: 23_000, paid: 0 });
  });
});

test.each<[unknown, Record<string, unknown>]>([
  [{ input_tokens: 0 }, { error: "packet_limit" }],
  [{ input_tokens: 15_001 }, { error: "packet_limit" }],
  [{ input_tokens: "9" }, { error: "packet_limit" }],
  [{ error: { message: "x" }, input_tokens: 9 }, { error: "preflight_failed" }],
  [{ model: "other", input_tokens: 9 }, { error: "preflight_failed" }],
  [{}, { error: "preflight_failed" }],
  [{ input_tokens: 15_000 }, { tokens: 15_000 }],
])("a count of %j is %j", async (value, answer) => {
  await inObject(async (storage) => {
    openAsks(storage);
    openai = () => Response.json(value);
    expect(await run(storage, [pack({ step: "count" })])).toEqual([
      { id: 7, step: "count", ...answer },
    ]);
  });
});

test("only a receipt that can be checked has a price", () => {
  const model = askModel("read");
  const cost = (value: unknown) => askCost(value, "read", model);
  const usage = (more: object) => cost(paid(model, 1_000, 100, more));
  expect(cost(paid(model))).toBe(1_500);
  expect(cost(paid(`${model}-2026-10-01`))).toBe(1_500);
  expect(usage({ total_tokens: 1_100 })).toBe(1_500);
  expect(usage({ output_tokens_details: { reasoning_tokens: 100 } })).toBe(
    1_500,
  );
  for (const bad of [
    paid(`${model}-mini`),
    { ...paid(model), usage: undefined },
    { ...paid(model), service_tier: "priority" },
  ])
    expect(cost(bad)).toBe("unknown_debit");
  for (const bad of [
    { total_tokens: 1_101 },
    { input_tokens_details: { cached_tokens: 1 } },
    { input_tokens_details: { cache_write_tokens: 1 } },
    { input_tokens_details: { cache_write_tokens_details: { a: 1 } } },
    { output_tokens_details: { reasoning_tokens: 101 } },
  ])
    expect(usage(bad)).toBe("unknown_debit");
  for (const [inputs, outputs] of [
    [0, 1],
    [15_001, 1],
    [1, 1_601],
    [1.5, 1],
  ])
    expect(cost(paid(model, inputs, outputs))).toBe("usage_exceeded");
});

test("an answer goes back as words of limited length", () => {
  const said = (content: unknown, more = {}) =>
    askText({
      status: "completed",
      output: [{ type: "reasoning" }, { type: "message", content }],
      ...more,
    });
  const words = (value: unknown) => [{ type: "output_text", text: value }];
  expect(said(words("{}"))).toBe("{}");
  expect(said(words("x".repeat(askLimits.answer)))).toHaveLength(
    askLimits.answer,
  );
  expect(said(words("é".repeat(askLimits.answer)))).toBe("");
  expect(said(words(4))).toBe("");
  expect(said([{ type: "refusal", refusal: "no" }])).toBeNull();
  expect(said(words("{}"), { status: "incomplete" })).toBeNull();
});

test("a job that ended keeps nothing of a late answer", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    await run(storage, [pack({ step: "count" })]);
    openai = ({ body }) => {
      clearAsks(storage);
      return Response.json(paid(String(body.model)));
    };
    await run(storage, [pack()]);
    expect([...storage.kv.list({ prefix: "ask" })]).toEqual([]);
  });
});

test("a key is printable and without a space", () => {
  expect(validKey(key)).toBe(true);
  for (const bad of ["", " a", "a\nb", "é", "a".repeat(4_097), undefined])
    expect(validKey(bad)).toBe(false);
});

const both = (id: number) => [
  pack({ id, step: "count" }, pictures, 7),
  pack({ id, step: "answer" }, pictures, 7),
];
const said = { micros: 1_500, text: '{"phase":"live"}' };

test("a film program that starts again is answered from what is kept", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    const [count, answer] = both(1) as [Uint8Array, Uint8Array];
    await run(storage, [count]);
    await run(storage, [answer]);
    openAsks(storage);
    // No money is left for a question, and none is needed.
    const poor = { ...quote, openaiMicros: 1_500 };
    const [again, then] = both(9) as [Uint8Array, Uint8Array];
    expect(await run(storage, [again], poor)).toMatchObject([{ id: 9 }]);
    expect(await run(storage, [then], poor)).toEqual([
      { id: 9, step: "answer", ...said },
    ]);
    expect(sent).toHaveLength(2);
    expect(storage.kv.get("asks")).toMatchObject({ paid: 1_500, held: 0 });
    expect(askedFor(storage, { openaiMicros: 1_500 })).toBe(true);
    expect(askedFor(storage, { openaiMicros: 1_501 })).toBe(false);
    // One that asks less than was paid for is confirmed too.
    openAsks(storage);
    expect(askedFor(storage, { openaiMicros: 0 })).toBe(true);
    expect(askedMost(storage)).toBe(1_500);
    clearAsks(storage);
    expect([...storage.kv.list()]).toEqual([]);
  });
});

test("the same question twice at once is one request", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    const two = (step: string) =>
      [1, 2].map((id) => pack({ id, step }, pictures, 7));
    expect(await run(storage, two("count"))).toHaveLength(2);
    expect(await run(storage, two("answer"))).toEqual(
      expect.arrayContaining([
        { id: 1, step: "answer", ...said },
        { id: 2, step: "answer", ...said },
      ]),
    );
    expect(sent).toHaveLength(2);
    expect(storage.kv.get("asks")).toMatchObject({ paid: 1_500, held: 0 });
    // Both are on the program's bill.
    expect(askedFor(storage, { openaiMicros: 3_000 })).toBe(true);
    expect(askedFor(storage, { openaiMicros: 3_001 })).toBe(false);
  });
});

test("another profile is another question", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    const wide = pack({ step: "count", question: "wide", form: null });
    await run(storage, [wide]);
    openAsks(storage);
    const balanced = {
      ...quote,
      profile: "balanced",
    } as unknown as typeof quote;
    await run(storage, [wide], balanced);
    openAsks(storage);
    await run(storage, [wide]);
    expect(sent).toHaveLength(2);
  });
});

test.each([true, false])(
  "a film program with the other order is not handed the other reader's answer: %s",
  async (cheapFirst) => {
    await inObject(async (storage) => {
      const read = async () => {
        await run(storage, [pack({ step: "count" })]);
        return run(storage, [pack()]);
      };
      openAsks(storage, cheapFirst);
      await read();
      openAsks(storage, !cheapFirst);
      await read();
      const models = ["gpt-6.1-terra", "gpt-6.2-sol"];
      if (!cheapFirst) models.reverse();
      expect(sent.map((call) => call.body.model)).toEqual(
        models.flatMap((model) => [model, model]),
      );
      // The order of before again: nothing is paid twice.
      openAsks(storage, cheapFirst);
      await read();
      expect(sent).toHaveLength(4);
    });
  },
);

test("an answer under way when the program dies is kept, not handed to the next", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    await run(storage, [pack({ step: "count" })]);
    let answer = (_: Response) => {};
    openai = () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      });
    const { answers, container } = program([pack()]);
    const { signal } = new AbortController();
    const done = answerAsks({ storage, quote, key, container, signal });
    await until(() => sent.length === 2);
    openAsks(storage);
    answer(Response.json(paid(askModel("read"))));
    await done;
    expect(answers).toEqual([]);
    expect(await run(storage, [pack({ step: "count" })])).toHaveLength(1);
    expect(await run(storage, [pack()])).toEqual([
      { id: 7, step: "answer", ...said },
    ]);
    expect(sent).toHaveLength(2);
    expect(storage.kv.get("asks")).toMatchObject({ paid: 1_500, held: 0 });
    expect(askedFor(storage, { openaiMicros: 1_500 })).toBe(true);
  });
});

test("a question lost with the program stays counted and holds up nothing", async () => {
  await inObject(async (storage) => {
    openAsks(storage);
    await run(storage, [pack({ step: "count" })]);
    const usual = openai;
    openai = () => new Promise<Response>(() => {});
    void run(storage, [pack()]);
    await until(() => sent.length === 2);
    expect(askedFor(storage, { openaiMicros: 0 })).toBe(false);
    openAsks(storage);
    openai = usual;
    expect(askedFor(storage, { openaiMicros: 0 })).toBe(true);
    expect(askedMost(storage)).toBe(23_000);
    // The same number for another question is that question's own.
    const other = (step: string) =>
      pack({ step, form: { ...form, event: false } });
    await run(storage, [other("count")]);
    expect(await run(storage, [other("answer")])).toEqual([
      { id: 7, step: "answer", ...said },
    ]);
    expect(sent).toHaveLength(4);
    expect(storage.kv.get("asks")).toMatchObject({ held: 23_000, paid: 1_500 });
    expect(askedFor(storage, { openaiMicros: 1_500 })).toBe(true);
    expect(askedFor(storage, { openaiMicros: 1_501 })).toBe(false);
    expect(askedMost(storage)).toBe(24_500);
  });
});

test("a failed question with the same words is sent and held a second time", async () => {
  await inObject(async (storage) => {
    openAsks(storage, true, true);
    const [count, answer] = both(1) as [Uint8Array, Uint8Array];
    const [again, then] = both(2) as [Uint8Array, Uint8Array];
    await run(storage, [count]);
    const usual = openai;
    openai = () => new Response(null, { status: 503 });
    expect(await run(storage, [answer])).toMatchObject([
      { error: "unknown_debit" },
    ]);
    // Its words are counted once.
    await run(storage, [again]);
    expect(await run(storage, [then])).toMatchObject([
      { error: "unknown_debit" },
    ]);
    expect(sent).toHaveLength(3);
    expect(storage.kv.get("asks")).toMatchObject({ paid: 0, held: 46_000 });
    openai = usual;
  });
});

test.each(["", "[]", "{"])(
  "an answer that cannot be read is asked and paid a second time: %j",
  async (words) => {
    await inObject(async (storage) => {
      openAsks(storage, true, true);
      const [count, answer] = both(1) as [Uint8Array, Uint8Array];
      const [again, then] = both(2) as [Uint8Array, Uint8Array];
      await run(storage, [count]);
      const usual = openai;
      const content = [{ type: "output_text", text: words }];
      const output = [{ type: "message", status: "completed", content }];
      openai = () => Response.json({ ...paid(askModel("read")), output });
      expect(await run(storage, [answer])).toMatchObject([{ text: words }]);
      openai = usual;
      await run(storage, [again]);
      expect(await run(storage, [then])).toMatchObject([said]);
      expect(sent).toHaveLength(3);
      expect(storage.kv.get("asks")).toMatchObject({ paid: 3_000, held: 0 });
    });
  },
);

test("a price that comes late answers the same words, and is paid once", async () => {
  await inObject(async (storage) => {
    openAsks(storage, true, true);
    const [count, answer] = both(1) as [Uint8Array, Uint8Array];
    const [again, then] = both(2) as [Uint8Array, Uint8Array];
    await run(storage, [count]);
    await run(storage, [again]);
    let land = (_: Response) => {};
    openai = () =>
      new Promise<Response>((resolve) => {
        land = resolve;
      });
    const { answers, container } = program([answer, then]);
    const { signal } = new AbortController();
    const done = answerAsks({ storage, quote, key, container, signal });
    await until(() => sent.length === 2);
    land(Response.json(paid(askModel("read"))));
    await done;
    expect(answers).toHaveLength(2);
    expect(sent).toHaveLength(2);
    // The film program gave the first one up: a hold there, and a price for the second.
    const bill = {
      openaiMicros: 24_500,
      passedOver: {
        plays: 0,
        action: 0,
        wide: 0,
        lost: { action: 0, wide: 0, read: 1, check: 0 },
        micros: 23_000,
        heldMicros: 23_000,
      },
    };
    expect(askedFor(storage, bill)).toBe(true);
    expect(bill).toMatchObject({
      openaiMicros: 1_500,
      passedOver: { micros: 0, heldMicros: 0 },
    });
  });
});

test("a bill that passed over is its own film program's, whatever one before it left", async () => {
  await inObject(async (storage) => {
    openAsks(storage, true, true);
    storage.kv.put("asks", {
      ...Object(storage.kv.get("asks")),
      paid: 9_000,
      held: 23_000,
    });
    openAsks(storage, true, true);
    const [count, answer] = both(1) as [Uint8Array, Uint8Array];
    await run(storage, [count]);
    await run(storage, [answer]);
    const bill = (openaiMicros: number, heldMicros: number) => ({
      openaiMicros,
      passedOver: {
        plays: 1,
        action: 0,
        wide: 0,
        lost: { action: 0, wide: 0, read: 1, check: 0 },
        micros: heldMicros,
        heldMicros,
      },
    });
    // What the one before paid or held does not make up for a wrong bill.
    expect(askedFor(storage, bill(1_499, 0))).toBe(false);
    expect(askedFor(storage, bill(3_000, 0))).toBe(false);
    // Nothing of its own is held: the lost one was refused in the end.
    const mine = bill(24_500, 23_000);
    expect(askedFor(storage, mine)).toBe(true);
    expect(mine).toEqual(bill(1_500, 0));
    // A new film program has no bill yet.
    openAsks(storage, true, true);
    expect(askedFor(storage, bill(0, 0))).toBe(true);
  });
});
