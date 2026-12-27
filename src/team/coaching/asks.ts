/** The questions of a film job. The film program asks, and only this file speaks
 * to OpenAI: it builds the request, counts its money first and hands the answer back. */
import { hex } from "../../bytes";
import type { BudgetQuote } from "./budget";
import {
  openaiPacket,
  screenRates,
  verificationPacket,
} from "./budget-pricing";
import type { FilmProfile } from "./film-limits";
import { highlightNames } from "./replay-highlights";
import { shirtColors } from "./replay-print";
import definitions from "./topics.json" with { type: "json" };

const endpoint = "https://api.openai.com/v1/responses";
const luna = "gpt-6-luna";
const terra = "gpt-6.1-terra";
const sol = "gpt-6.2-sol";
/** Said by the film program before a job, so that an older one gets none. */
export const asksVersion = 1;
/** A search asks this many at once, and so many plays are read at once. */
export const together = 6;
export const askLimits = {
  /** All questions in hand: each is held up to four times over while it is sent. */
  hand: 16 * 1024 ** 2,
  question: 8 * 1024 ** 2,
  picture: 2 * 1024 ** 2,
  text: 32 * 1024,
  answer: 32 * 1024,
};
/** Sent for one question on average, its count included. */
const averageBytes = 8 * 1024 ** 2;
const replyBytes = 256 * 1024;

const screen = { name: "screen", effort: "none", input: 12_000, output: 600 };
const review = { name: "hockey", effort: "low", input: 15_000, output: 1_600 };
export const questions = {
  action: { ...screen, pictures: 32 },
  wide: { ...screen, pictures: 32 },
  read: { ...review, pictures: 9 },
  check: { ...review, pictures: 9 },
};
export type Question = keyof typeof questions;
export type AskForm = {
  metrics: string[];
  session: boolean;
  openIce: boolean;
  rink: boolean;
  event: boolean;
};
type Step = "count" | "answer";
type Ask = {
  id: number;
  step: Step;
  question: Question;
  form: AskForm | null;
  text: string;
  pictures: Uint8Array[];
  bytes: number;
  digest: string;
};
type Reply =
  | { tokens: number }
  | { micros: number; text: string | null }
  | { error: string };
type Row = {
  question: Question;
  digest: string;
  state: "counting" | "counted" | "answering" | "done";
  /** Kept until the film program has it: a paid answer is not lost. */
  reply?: Reply;
};
type Ledger = {
  asked: Record<Question, number>;
  bytes: number;
  paid: number;
  /** Sent without a receipt, at the most it can cost. */
  held: number;
};
type Allowance = Pick<
  BudgetQuote,
  "openaiMicros" | "clips" | "screenWindows" | "profile"
>;

export function askModel(question: Question, profile?: FilmProfile) {
  if (question === "read") return sol;
  if (question === "check") return terra;
  if (question === "action") return profile ? terra : luna;
  return profile === "detailed" ? terra : luna;
}

/** Standard short context in millionths of a dollar. Outputs include reasoning. */
export function askPrice(model: string, inputs: number, outputs: number) {
  if (model === luna) return Math.ceil((inputs + 5 * outputs) / 10);
  return (model === sol ? 2 : 1) * (inputs + 5 * outputs);
}

/** The most one question can cost: what the job's quote holds for it. */
export function askLimit(question: Question, profile?: FilmProfile) {
  if (question === "read") return openaiPacket;
  if (question === "check") return verificationPacket;
  return screenRates(profile)[question];
}

const object = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const choice = (...choices: string[]) => ({ type: "string", enum: choices });
const list = (items: unknown) => ({ type: "array", items });
const integer = { type: "integer" };
const indices = list(integer);

const spans = Array.from({ length: 8 }, (_, i) => i + 1).flatMap((frame) =>
  Array.from({ length: Math.min(frame, 4) }, (_, i, n = Math.min(frame, 4)) =>
    [frame - n + 1 + i, frame].join("-"),
  ),
);
const cues =
  "rush_to_net slot_opens crease_action shot_or_save outlet_opens backcheck coverage_switch screen_or_tip goalie_adjusts pressure turnover zone_exit retrieval contact line_change steady reset obstructed".split(
    " ",
  );
export const screenForm = {
  type: "object",
  additionalProperties: false,
  required: ["windows"],
  properties: {
    windows: list({
      type: "object",
      additionalProperties: false,
      required: ["window", "frames", "cue"],
      properties: {
        window: integer,
        frames: choice(...spans),
        cue: choice(...cues),
      },
    }),
  },
};

export function reviewForm(form: AskForm) {
  const { session } = form;
  const sides = session ? ["session"] : ["home", "away"];
  return object({
    phase: choice("live", "drill", "warmup", "stopped", "missing", "uncertain"),
    quality: integer,
    relevance: integer,
    reads: list(
      object({
        side: choice(...sides),
        metric: choice(...form.metrics),
        before: integer,
        decision: integer,
        after: integer,
        observed: choice("yes", "no", "unknown"),
        confidence: integer,
        sideConfidence: integer,
        kit: indices,
        number: integer,
        ...(session && {
          sweater: { type: "integer", enum: shirtColors.map((_, i) => i) },
        }),
        ...(!form.openIce && { unit: indices }),
        digits: indices,
        numberConfidence: integer,
      }),
    ),
    ...(form.rink && {
      control: object({
        state: list(choice(...sides, "loose", "contested", "unknown")),
        same: list({ type: "boolean" }),
        carrier: indices,
        number: indices,
        ...(session && { sweater: indices }),
        visible: list(indices),
      }),
    }),
    ...(form.event && {
      event: object({
        kind: choice("none", ...Object.keys(highlightNames)),
        frames: indices,
        confidence: integer,
      }),
    }),
  });
}

const whole = (value: unknown, max: number): value is number =>
  Number.isSafeInteger(value) &&
  (value as number) >= 0 &&
  (value as number) <= max;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const exactly = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));

function validForm(value: unknown): value is AskForm {
  if (
    !record(value) ||
    !exactly(value, ["metrics", "session", "openIce", "rink", "event"])
  )
    return false;
  const { metrics, session, openIce, rink, event } = value;
  return (
    [session, openIce, rink, event].every((v) => typeof v === "boolean") &&
    Array.isArray(metrics) &&
    metrics.length > 0 &&
    new Set(metrics).size === metrics.length &&
    metrics.every((m) => typeof m === "string" && Object.hasOwn(definitions, m))
  );
}

/** The parts of one question: a length, a small header, the text and the pictures as bytes. */
export async function readAsk(data: Uint8Array<ArrayBuffer>) {
  const decode = (from: number, to: number) =>
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      data.subarray(from, to),
    );
  const start =
    4 + new DataView(data.buffer, data.byteOffset, data.length).getUint32(0);
  if (start > 16 * 1024 || start > data.length) throw new Error();
  const header: unknown = JSON.parse(decode(4, start));
  if (!record(header)) throw new Error();
  const { id, step, question, form, text, pictures } = header;
  if (!whole(id, 1e6) || (step !== "count" && step !== "answer"))
    throw new Error();
  const refused = { id, step: step as Step, error: "packet_limit" };
  if (
    !exactly(header, ["id", "step", "question", "form", "text", "pictures"]) ||
    typeof question !== "string" ||
    !Object.hasOwn(questions, question) ||
    !whole(text, askLimits.text) ||
    !text ||
    !Array.isArray(pictures) ||
    !pictures.length ||
    pictures.length > questions[question as Question].pictures ||
    !pictures.every((size) => whole(size, askLimits.picture) && size > 3) ||
    data.length > askLimits.question ||
    pictures.reduce((sum, size) => sum + size, start + text) !== data.length
  )
    return refused;
  const screening = question === "action" || question === "wide";
  if (screening ? form !== null : !validForm(form)) return refused;
  let at = start + text;
  const files = pictures.map((size: number) => {
    at += size;
    return data.subarray(at - size, at);
  });
  if (files.some(([a, b, c]) => a !== 0xff || b !== 0xd8 || c !== 0xff))
    return refused;
  let words: string;
  try {
    words = decode(start, start + text);
  } catch {
    return refused;
  }
  // Both steps of a question are the same but for the word of the step.
  const sum = async (bytes: Uint8Array<ArrayBuffer>) =>
    hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  const digest = await sum(
    new TextEncoder().encode(
      JSON.stringify([
        question,
        form,
        text,
        pictures,
        await sum(data.subarray(start)),
      ]),
    ),
  );
  return {
    id,
    step: step as Step,
    question: question as Question,
    form: form as AskForm | null,
    text: words,
    pictures: files,
    bytes: data.length,
    digest,
  };
}

/** In pieces of whole threes, so that only the last one is padded. */
function base64(bytes: Uint8Array) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 24_576)
    text += btoa(String.fromCharCode(...bytes.subarray(at, at + 24_576)));
  return text;
}

export function askBody(ask: Ask, model: string) {
  const { name, effort, output } = questions[ask.question];
  return {
    model,
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: ask.text },
          ...ask.pictures.map((picture) => ({
            type: "input_image",
            detail: "high",
            image_url: `data:image/jpeg;base64,${base64(picture)}`,
          })),
        ],
      },
    ],
    reasoning: { effort },
    text: {
      format: {
        type: "json_schema",
        schema: ask.form ? reviewForm(ask.form) : screenForm,
        name,
        strict: true,
      },
    },
    // The count takes the same words and pictures, and none of what follows.
    ...(ask.step === "answer" && {
      max_output_tokens: output,
      store: false,
      service_tier: "default",
      prompt_cache_options: { mode: "explicit" },
    }),
  };
}

async function limited(response: Response, max: number) {
  const data = new Uint8Array(max);
  let at = 0;
  for await (const part of response.body ?? []) {
    data.set(part, at);
    at += part.length;
  }
  return data.subarray(0, at);
}

function counted(value: unknown, model: string, max: number): Reply {
  if (
    !record(value) ||
    (value.model ?? model) !== model ||
    (value.error ?? null) !== null ||
    !("input_tokens" in value)
  )
    return { error: "preflight_failed" };
  const tokens = value.input_tokens;
  return whole(tokens, max) && tokens ? { tokens } : { error: "packet_limit" };
}

/** What an answer cost, or the reason it cannot be told. */
export function askCost(value: unknown, question: Question, model: string) {
  const lost = "unknown_debit";
  if (!record(value) || !record(value.usage)) return lost;
  const { input, output } = questions[question];
  const { usage } = value;
  const named = typeof value.model === "string" ? value.model : "";
  if (
    !named.startsWith(model) ||
    !/^(-\d{4}-\d{2}-\d{2})?$/.test(named.slice(model.length)) ||
    !("input_tokens" in usage) ||
    !("output_tokens" in usage)
  )
    return lost;
  const { input_tokens: inputs, output_tokens: outputs } = usage;
  if (!whole(inputs, input) || !inputs || !whole(outputs, output))
    return "usage_exceeded";
  const read = usage.input_tokens_details ?? {};
  const wrote = usage.output_tokens_details ?? {};
  if (!record(read) || !record(wrote)) return lost;
  const cached = read.cache_write_tokens_details ?? {};
  if (
    (usage.total_tokens ?? inputs + outputs) !== inputs + outputs ||
    (value.service_tier ?? "default") !== "default" ||
    (read.cached_tokens ?? 0) !== 0 ||
    (read.cache_write_tokens ?? 0) !== 0 ||
    !record(cached) ||
    !Object.values(cached).every((n) => n === 0) ||
    !whole(wrote.reasoning_tokens ?? 0, outputs)
  )
    return lost;
  return askPrice(model, inputs, outputs);
}

/** The words of an answer. None is a paid abstention, and words that cannot be used are empty. */
export function askText(value: Record<string, unknown>) {
  if (value.status !== "completed" || (value.error ?? null) !== null)
    return null;
  if (!Array.isArray(value.output) || !value.output.every(record)) return "";
  const items = value.output.filter((item) => item.type !== "reasoning");
  const [message] = items;
  if (
    items.length !== 1 ||
    message?.type !== "message" ||
    (message.status ?? "completed") !== "completed"
  )
    return null;
  if (!Array.isArray(message.content)) return "";
  const [block] = message.content;
  if (message.content.length !== 1 || block?.type !== "output_text")
    return null;
  return typeof block.text === "string" &&
    new TextEncoder().encode(block.text).length <= askLimits.answer
    ? block.text
    : "";
}

export function validKey(key: unknown): key is string {
  return typeof key === "string" && /^[\x21-\x7e]{1,4096}$/.test(key);
}

type Storage = Pick<DurableObjectStorage, "kv" | "sync">;
const rowKey = (id: number) => `ask:${id}`;

/** Before a job starts. A job without one was started by an older app and paid its own way. */
export function openAsks({ kv }: Storage) {
  kv.put<Ledger>("asks", {
    asked: { action: 0, wide: 0, read: 0, check: 0 },
    bytes: 0,
    paid: 0,
    held: 0,
  });
}

export function clearAsks({ kv }: Storage) {
  for (const [key] of [...kv.list({ prefix: "ask:" })]) kv.delete(key);
  kv.delete("asks");
}

/** The most the questions can have cost. Nothing for a job that paid its own way. */
export function askedMost({ kv }: Storage) {
  const ledger = kv.get<Ledger>("asks");
  return ledger && ledger.paid + ledger.held;
}

/** Whether the film program's bill is what was paid here. */
export function askedFor({ kv }: Storage, openaiMicros: number) {
  const ledger = kv.get<Ledger>("asks");
  return !ledger || (!ledger.held && ledger.paid === openaiMicros);
}

type Work = {
  storage: Storage;
  quote: Allowance;
  key: string;
  container: (path: string, init?: RequestInit) => Promise<Response>;
  signal: AbortSignal;
};

const waitOut = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });

/** How long to wait after OpenAI's "too many requests": what it says, from 1 to
 * 20 s, and not the same for all that were refused together. Nothing when the
 * account has no money left, which no waiting changes. */
function waitAfter({ headers }: Response, value: unknown, waits: number) {
  const { type, code } =
    (record(value) && record(value.error) && value.error) || {};
  if (
    headers.get("x-should-retry") === "false" ||
    /quota|billing|balance|spend|usage/.test(`${type} ${code}`)
  )
    return;
  const after = headers.get("Retry-After") ?? "";
  const said = [
    Number(headers.get("Retry-After-Ms")),
    Number(after) * 1_000,
    Date.parse(after) - Date.now(),
  ].find((ms) => ms > 0);
  const wait = said ?? 1_000 * 2 ** waits;
  return Math.min(Math.max(wait, 1_000), 19_000) + Math.random() * 1_000;
}

/** One question, sent at most once for each step, whatever happens to this object.
 * Only one that OpenAI refused as too many is sent again. */
async function reply(work: Work, ask: Ask): Promise<Reply> {
  const { storage, quote, key, signal } = work;
  const { kv } = storage;
  const ledger = kv.get<Ledger>("asks");
  if (!ledger) throw new Error();
  const { id, step, question, digest } = ask;
  const row = kv.get<Row>(rowKey(id));
  const save = (state: Row["state"], answer?: Reply) => {
    // A job that ended keeps nothing.
    if (kv.get("asks"))
      kv.put<Row>(rowKey(id), { question, digest, state, reply: answer });
    return answer as Reply;
  };
  const counting = step === "count";
  if (counting && row)
    return row.state === "counting"
      ? save("done", { error: "preflight_failed" })
      : (row.reply ?? { error: "preflight_failed" });
  if (!counting) {
    if (row?.state === "answering")
      return save("done", { error: "unknown_debit" });
    if (row?.state === "done") return row.reply ?? { error: "unknown_debit" };
    if (row?.state !== "counted" || row.digest !== digest)
      return { error: "preflight_failed" };
  }
  const batches = Math.ceil((quote.screenWindows ?? 0) / 4);
  const most =
    question === "read" || question === "check" ? quote.clips : batches;
  const limit = askLimit(question, quote.profile);
  const allBytes = 2 * (batches + quote.clips) * averageBytes;
  if (
    ledger.bytes + ask.bytes > allBytes ||
    ledger.paid + ledger.held + limit > quote.openaiMicros ||
    (counting && ledger.asked[question] >= most)
  )
    return { error: "insufficient_budget" };
  ledger.bytes += ask.bytes;
  if (counting) ledger.asked[question]++;
  else ledger.held += limit;
  kv.put("asks", ledger);
  save(counting ? "counting" : "answering");
  await storage.sync();
  signal.throwIfAborted();
  const model = askModel(question, quote.profile);
  // The waits are part of the question's own time.
  const until = AbortSignal.any([
    signal,
    AbortSignal.timeout(counting ? 30_000 : 60_000),
  ]);
  let value: unknown;
  try {
    for (let waits = 0; ; waits++) {
      const response = await fetch(
        endpoint + (counting ? "/input_tokens" : ""),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${key}`,
          },
          body: JSON.stringify(askBody(ask, model)),
          redirect: "error",
          signal: until,
        },
      );
      if (response.status !== 200 && response.status !== 429) throw new Error();
      value = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await limited(response, replyBytes),
        ),
      );
      if (response.status === 200) break;
      const wait = waitAfter(response, value, waits);
      if (!wait || waits === 3) throw new Error();
      await waitOut(wait, until);
    }
  } catch {
    return save("done", {
      error: counting ? "preflight_failed" : "unknown_debit",
    });
  }
  if (counting) {
    const answer = counted(value, model, questions[question].input);
    return save("tokens" in answer ? "counted" : "done", answer);
  }
  const micros = askCost(value, question, model);
  if (typeof micros === "string") return save("done", { error: micros });
  const now = kv.get<Ledger>("asks");
  if (now) {
    now.held -= limit;
    now.paid += micros;
    kv.put("asks", now);
  }
  return save("done", {
    micros,
    text: askText(value as Record<string, unknown>),
  });
}

/** What the film program says it sends. Without a word it may be the largest. */
function askSize(response: Response) {
  const size = Number(
    response.headers.get("Content-Length") ?? askLimits.question,
  );
  if (!whole(size, askLimits.question)) throw new Error();
  return size;
}

const pause = (failures: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, Math.min(250 * 2 ** failures, 5_000));
  });

/** Answers a job's questions until it has none left. One call at a time asks for
 * the next, and what it brings is answered beside the others. */
export async function answerAsks(work: Work) {
  const { storage, container, signal } = work;
  const { kv } = storage;
  const inHand = new Map<string, Promise<void>>();
  let bytes = 0;
  // A question goes to one reader once. A new name asks for all that are open.
  let by = crypto.randomUUID();
  // Longer than the film program holds a call that has no question for it.
  const soon = () => AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  const deliver = async (id: number, step: Step, answer: Reply) => {
    const body = JSON.stringify({ id, step, ...answer });
    for (let failures = 0; !signal.aborted; failures++) {
      const status = await container("/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: soon(),
      }).then(
        (sent) => sent.status,
        () => 500,
      );
      // 409: the film program no longer waits for it.
      if (status < 500) {
        const row = kv.get<Row>(rowKey(id));
        if (step === "answer" && row?.reply)
          kv.put<Row>(rowKey(id), { ...row, reply: undefined });
        return;
      }
      await pause(failures);
    }
  };
  const handle = async (
    ask: Awaited<ReturnType<typeof readAsk>>,
    name: string,
    size: number,
  ) => {
    try {
      await deliver(
        ask.id,
        ask.step,
        "error" in ask ? { error: ask.error } : await reply(work, ask),
      );
    } catch {
      by = crypto.randomUUID();
    } finally {
      inHand.delete(name);
      bytes -= size;
    }
  };
  let failures = 0;
  while (!signal.aborted) {
    if (inHand.size === together) {
      await Promise.race(inHand.values());
      continue;
    }
    let size = 0;
    try {
      const response = await container(`/ask?by=${by}`, { signal: soon() });
      if (response.status === 409) break;
      if (response.status === 200) {
        const said = askSize(response);
        while (bytes + said > askLimits.hand)
          await Promise.race(inHand.values());
        size = said;
        bytes += size;
        const ask = await readAsk(await limited(response, size));
        const name = `${ask.id}:${ask.step}`;
        if (inHand.has(name)) bytes -= size;
        else inHand.set(name, handle(ask, name, size));
      } else if (response.status !== 204) throw new Error();
      failures = 0;
    } catch {
      bytes -= size;
      by = crypto.randomUUID();
      await pause(failures++);
    }
  }
  await Promise.all(inHand.values());
}
