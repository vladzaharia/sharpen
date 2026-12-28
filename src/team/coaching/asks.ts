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
import type { PassedOver } from "./video-api";

const endpoint = "https://api.openai.com/v1/responses";
const luna = "gpt-6-luna";
const terra = "gpt-6.1-terra";
const sol = "gpt-6.2-sol";
/** Said by the film program before a job, so that an older one gets none. */
export const asksVersion = 1;
/** A search asks this many at once, and so many plays are read at once. */
export const together = 6;
export const askLimits = {
  /** All questions in hand in this process, whose memory two jobs can share:
   * each is held up to four times over while it is sent. */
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
/** One question about one marked skater: no choices, the answer alone. */
type MomentForm = { moment: true };
type Step = "count" | "answer";
type Ask = {
  id: number;
  step: Step;
  question: Question;
  form: AskForm | MomentForm | null;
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
  /** Refused: OpenAI did no work for it, and it was not sent again since. */
  state: "counting" | "counted" | "answering" | "refused" | "done";
  /** Kept until the film program has it: a paid answer is not lost. */
  reply?: Reply;
};
/** What OpenAI said to a question, kept until the job ends so that a film program
 * that starts again is not paid for a second time. */
type Kept = ({ tokens: number } | { micros: number; text: string | null }) & {
  /** The start whose bill has its price. */
  start?: number;
};
type Ledger = {
  /** Which film program of the job asks. `asked` and `bytes` are its own. */
  start?: number;
  /** Asked twice by one film program: on its bill again, but not paid again. */
  again?: number;
  /** The part of `paid` that is on this film program's bill. */
  own?: number;
  /** The part of `held` left by film programs before this one. */
  before?: number;
  asked: Record<Question, number>;
  bytes: number;
  paid: number;
  /** Sent without a receipt, at the most it can cost. */
  held: number;
  /** The film program asks the cheaper reader first. One from before asks the
   * dearer one as `read`, and its job ends as it began. */
  cheapFirst?: boolean;
  /** The film program asks a failed question once more, and goes on without it. */
  passesOver?: boolean;
  /** The film program's bill, and what it became here when it was first read. */
  bill?: { said: Bill; is: Bill };
};
type Bill = [openaiMicros: number, micros: number, heldMicros: number];
type Allowance = Pick<
  BudgetQuote,
  "openaiMicros" | "clips" | "screenWindows" | "profile"
>;

export function askModel(question: Question, profile?: FilmProfile) {
  if (question === "read") return terra;
  if (question === "check") return sol;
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

const momentForm = object({
  answer: choice("yes", "no", "unknown"),
  confidence: integer,
  before: integer,
  decision: integer,
  after: integer,
  follow: { type: "boolean" },
});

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

function validForm(value: unknown): value is AskForm | MomentForm {
  if (record(value) && exactly(value, ["moment"])) return value.moment === true;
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
    form: form as AskForm | MomentForm | null,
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
        schema: !ask.form
          ? screenForm
          : "moment" in ask.form
            ? momentForm
            : reviewForm(ask.form),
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

const json = async (response: Response): Promise<unknown> =>
  JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(
      await limited(response, replyBytes),
    ),
  );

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

function readable(text: string) {
  try {
    return record(JSON.parse(text));
  } catch {
    return false;
  }
}

export function validKey(key: unknown): key is string {
  return typeof key === "string" && /^[\x21-\x7e]{1,4096}$/.test(key);
}

type Storage = Pick<DurableObjectStorage, "kv" | "sync">;
const rowKey = (id: number) => `ask:${id}`;

/** A page at a time: kept answers are large. */
function drop({ kv }: Storage, prefix: string) {
  for (;;) {
    const page = [...kv.list({ prefix, limit: 128 })];
    if (!page.length) return;
    for (const [key] of page) kv.delete(key);
  }
}

/** Before a film program starts. A job without one was started by an older app and
 * paid its own way. What was paid, held and answered belongs to the job; the new
 * program numbers its questions from the beginning. What is still held stays
 * counted as spent, and no longer keeps this program's bill from being believed:
 * an answer under way turns it into what was paid, a lost one never does. */
export function openAsks(
  storage: Storage,
  cheapFirst = true,
  passesOver = false,
) {
  const before = storage.kv.get<Ledger>("asks");
  drop(storage, "ask:");
  storage.kv.put<Ledger>("asks", {
    start: (before?.start ?? 0) + 1,
    cheapFirst,
    passesOver,
    asked: { action: 0, wide: 0, read: 0, check: 0 },
    bytes: 0,
    paid: before?.paid ?? 0,
    own: 0,
    held: before?.held ?? 0,
    before: before?.held ?? 0,
  });
}

export function clearAsks(storage: Storage) {
  drop(storage, "ask:");
  drop(storage, "kept:");
  storage.kv.delete("asks");
}

/** The most the questions can have cost. Nothing for a job that paid its own way. */
export function askedMost({ kv }: Storage) {
  const ledger = kv.get<Ledger>("asks");
  return ledger && ledger.paid + ledger.held;
}

/** Whether the film program's bill is no more than what was paid here. One that
 * started again may not ask all of it again. With questions that were passed over
 * it is what this film program was told, and no less: an answer that came too late
 * for it is a hold there and has its price here. The bill then takes what is
 * written here, which is never more. Read again, it stays the same, whatever price
 * has come since. */
export function askedFor(
  { kv }: Storage,
  bill: { openaiMicros: number; passedOver?: PassedOver },
) {
  const ledger = kv.get<Ledger>("asks");
  const { openaiMicros, passedOver } = bill;
  if (!passedOver)
    return (
      !ledger ||
      (ledger.held === (ledger.before ?? 0) &&
        openaiMicros <= ledger.paid + (ledger.again ?? 0))
    );
  const { micros, heldMicros } = passedOver;
  if (
    !ledger?.passesOver ||
    !whole(openaiMicros, Number.MAX_SAFE_INTEGER) ||
    !whole(micros, openaiMicros) ||
    !whole(heldMicros, micros)
  )
    return false;
  const said: Bill = [openaiMicros, micros, heldMicros];
  const first = ledger.bill;
  if (first) {
    if (said.some((n, i) => n !== first.said[i])) return false;
    [bill.openaiMicros, passedOver.micros, passedOver.heldMicros] = first.is;
    return true;
  }
  const own = ledger.own ?? ledger.paid;
  const held = ledger.held - (ledger.before ?? 0);
  if (
    held > heldMicros ||
    openaiMicros < own + held ||
    openaiMicros - heldMicros > own + (ledger.again ?? 0)
  )
    return false;
  // No more than its holds: an answer it has twice is on its bill twice.
  const less = Math.min(openaiMicros - own, heldMicros) - held;
  bill.openaiMicros -= less;
  passedOver.micros -= less;
  passedOver.heldMicros = held;
  kv.put<Ledger>("asks", {
    ...ledger,
    bill: { said, is: [bill.openaiMicros, passedOver.micros, held] },
  });
  return true;
}

/** Whose model and limit: from a film program of before, `read` is the check. */
function askRole(ledger: Ledger | undefined, question: Question): Question {
  if (ledger?.cheapFirst || (question !== "read" && question !== "check"))
    return question;
  return question === "read" ? "check" : "read";
}

/** All that is sent but the words and pictures, which the digest has. */
async function keptKey(ask: Ask, model: string) {
  const sent = [
    ask.step,
    ask.digest,
    askBody({ ...ask, text: "", pictures: [] }, model),
  ];
  const sum = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(sent)),
  );
  return `kept:${hex(new Uint8Array(sum))}`;
}

/** The questions now out, by what they say: the same one waits for the first. */
export type Out = Map<string, { start?: number; reply: Promise<Reply> }>;
type Work = {
  storage: Storage;
  quote: Allowance;
  key: string;
  container: (path: string, init?: RequestInit) => Promise<Response>;
  signal: AbortSignal;
  /** Shared by the places a job had. */
  out?: Out;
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

/** Whether the account has no money left, which no waiting changes. */
function creditSpent(value: unknown) {
  const { type, code } =
    (record(value) && record(value.error) && value.error) || {};
  return /quota|billing|balance|spend|usage/.test(`${type} ${code}`);
}

/** How long to wait after OpenAI's "too many requests": what it says, from 1 to
 * 20 s, and not the same for all that were refused together. */
function waitAfter({ headers }: Response, value: unknown, waits: number) {
  if (headers.get("x-should-retry") === "false" || creditSpent(value)) return;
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
 * Only one that OpenAI refused as too many is sent again, and one already answered
 * is not sent. `lost`: the same words just left, and their price is not known. */
async function reply(
  work: Work,
  ask: Ask,
  { since, start }: InHand,
  name: string,
  lost: boolean,
): Promise<Reply> {
  const { storage, quote, key, signal } = work;
  const { kv } = storage;
  const ledger = kv.get<Ledger>("asks");
  if (!ledger) throw new Error();
  // Its film program is gone, and nothing has left for it.
  if (ledger.start !== start) return { error: "preflight_failed" };
  const { id, step, question, digest } = ask;
  const row = kv.get<Row>(rowKey(id));
  const save = (state: Row["state"], answer?: Reply) => {
    // A job that ended keeps nothing, and a new film program has its own rows.
    if (kv.get<Ledger>("asks")?.start === start)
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
  // It runs in the film program since it gave the question.
  const time = since + (counting ? 30_000 : 60_000) - Date.now();
  if (time <= 0) return { error: "preflight_failed" };
  const batches = Math.ceil((quote.screenWindows ?? 0) / 4);
  const most =
    question === "read" || question === "check" ? quote.clips : batches;
  const role = askRole(ledger, question);
  const limit = askLimit(role, quote.profile);
  const tries = ledger.passesOver ? 2 : 1;
  const allBytes = tries * 2 * (batches + quote.clips) * averageBytes;
  const kept = kv.get<Kept>(name);
  if (
    (counting && ledger.asked[question] >= tries * most) ||
    (!kept &&
      (ledger.bytes + ask.bytes > allBytes ||
        ledger.paid + ledger.held + limit > quote.openaiMicros))
  )
    return { error: "insufficient_budget" };
  if (kept) {
    if ("tokens" in kept) {
      ledger.asked[question]++;
      kv.put("asks", ledger);
      return save("counted", { tokens: kept.tokens });
    }
    const { micros, text } = kept;
    if (kept.start === start) ledger.again = (ledger.again ?? 0) + micros;
    else ledger.own = (ledger.own ?? ledger.paid) + micros;
    kv.put("asks", ledger);
    kv.put<Kept>(name, { micros, text, start });
    return save("done", { micros, text });
  }
  if (lost) return save("done", { error: "unknown_debit" });
  ledger.bytes += ask.bytes;
  if (counting) ledger.asked[question]++;
  else ledger.held += limit;
  kv.put("asks", ledger);
  save(counting ? "counting" : "answering");
  await storage.sync();
  signal.throwIfAborted();
  const model = askModel(role, quote.profile);
  // The waits are part of the question's own time.
  const until = AbortSignal.any([signal, AbortSignal.timeout(time)]);
  const book = (held: number, micros = 0) => {
    const now = kv.get<Ledger>("asks");
    if (!now) return;
    now.held += held;
    if (now.start !== start) now.before = (now.before ?? 0) + held;
    else now.own = (now.own ?? now.paid) + micros;
    now.paid += micros;
    kv.put("asks", now);
  };
  // A job that ended keeps nothing.
  const keep = (answer: Kept) => {
    if (kv.get("asks")) kv.put<Kept>(name, answer);
  };
  let value: unknown;
  let holding = !counting;
  // What no other question would get past either: the film program ends the review.
  let end: string | undefined;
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
      if (response.status === 200) {
        value = await json(response);
        break;
      }
      if (response.status === 401 || response.status === 403)
        end = "key_refused";
      if (response.status !== 429) throw new Error();
      console.log(
        JSON.stringify({ event: "openai_refused", step, try: waits + 1 }),
      );
      // Free, so nothing is held for it while it waits.
      if (!counting) {
        book(-limit);
        holding = false;
        save("refused");
      }
      const why = await json(response).catch(() => null);
      if (creditSpent(why)) end = "credit_spent";
      const wait = waitAfter(response, why, waits);
      if (!wait || waits === 3) throw new Error();
      await waitOut(wait, until);
      if (counting) continue;
      if ((askedMost(storage) ?? Infinity) + limit > quote.openaiMicros)
        throw new Error();
      book(limit);
      holding = true;
      save("answering");
      await storage.sync();
      until.throwIfAborted();
    }
  } catch {
    return save("done", {
      error:
        (ledger.passesOver && end) ||
        (holding ? "unknown_debit" : "preflight_failed"),
    });
  }
  if (counting) {
    const answer = counted(value, model, questions[question].input);
    if ("tokens" in answer) keep(answer);
    return save("tokens" in answer ? "counted" : "done", answer);
  }
  const micros = askCost(value, question, model);
  if (typeof micros === "string") return save("done", { error: micros });
  book(-limit, micros);
  const text = askText(value as Record<string, unknown>);
  // Words that cannot be read may be better the second time.
  if (text === null || !ledger.passesOver || readable(text))
    keep({ micros, text, start });
  return save("done", { micros, text });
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

/** After this long the film program has given up a question that it gave. */
const given = 64_000;
type InHand = { bytes: number; since: number; start: number | undefined };
/** The questions of all jobs in this process, in the order they came. */
const hand = new Set<InHand>();

/** Whether it fits beside those before it. The first always does: the largest is
 * half the room. One whose object went away is not counted for ever. */
function fits(question: InHand) {
  let before = 0;
  for (const other of hand) {
    if (other === question) break;
    if (Date.now() - other.since > given) hand.delete(other);
    else before += other.bytes;
  }
  return before + question.bytes <= askLimits.hand;
}

/** Answers a job's questions until it has none left. One call at a time asks for
 * the next, and what it brings is answered beside the others. */
export async function answerAsks(work: Work) {
  const { storage, container, signal, out = new Map() as Out } = work;
  const { kv } = storage;
  const inHand = new Map<string, Promise<void>>();
  const once = async (ask: Ask, mine: InHand) => {
    // The model that is asked, not the word: a new film program can use the other order.
    const role = askRole(kv.get<Ledger>("asks"), ask.question);
    const model = askModel(role, work.quote.profile);
    const name = await keptKey(ask, model);
    const first = out.get(name);
    const answer = (async () => {
      const got = await first?.reply.catch(() => undefined);
      // One that passes over asks again on purpose, with a hold of its own.
      const lost =
        !kv.get<Ledger>("asks")?.passesOver &&
        first?.start === mine.start &&
        !!got &&
        "error" in got &&
        got.error === "unknown_debit";
      return reply(work, ask, mine, name, lost);
    })();
    const next = { start: mine.start, reply: answer };
    out.set(name, next);
    try {
      return await answer;
    } finally {
      if (out.get(name) === next) out.delete(name);
    }
  };
  // A question goes to one reader once. A new name asks for all that are open.
  let by = crypto.randomUUID();
  const soon = () => AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  // Only to the film program that asked: the next one reuses its numbers.
  const stale = (start: number | undefined) =>
    kv.get<Ledger>("asks")?.start !== start;
  const deliver = async (
    id: number,
    step: Step,
    answer: Reply,
    start: number | undefined,
  ) => {
    const body = JSON.stringify({ id, step, ...answer });
    for (let failures = 0; !signal.aborted && !stale(start); failures++) {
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
        if (stale(start)) return;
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
    mine: InHand,
  ) => {
    try {
      await deliver(
        ask.id,
        ask.step,
        "error" in ask ? { error: ask.error } : await once(ask, mine),
        mine.start,
      );
    } catch {
      by = crypto.randomUUID();
    } finally {
      inHand.delete(name);
      hand.delete(mine);
    }
  };
  let failures = 0;
  while (!signal.aborted) {
    if (inHand.size === together) {
      await Promise.race(inHand.values());
      continue;
    }
    // Before it is asked: the wait for room can outlast this film program.
    const { start } = kv.get<Ledger>("asks") ?? {};
    const mine: InHand = { bytes: 0, since: 0, start };
    const late = new AbortController();
    // Longer than the film program holds a call that has no question for it.
    let end = setTimeout(() => late.abort(), 30_000);
    const until = AbortSignal.any([signal, late.signal]);
    try {
      const response = await container(`/ask?by=${by}`, { signal: until });
      if (response.status === 409) break;
      if (response.status === 200) {
        // It can wait for room as long as the film program waits for it.
        clearTimeout(end);
        end = setTimeout(() => late.abort(), given);
        mine.bytes = askSize(response);
        mine.since = Date.now();
        hand.add(mine);
        // Room made by another job is seen by looking again.
        while (!fits(mine)) {
          await Promise.race([...inHand.values(), pause(0)]);
          until.throwIfAborted();
        }
        const ask = await readAsk(await limited(response, mine.bytes));
        const name = `${mine.start}:${ask.id}:${ask.step}`;
        if (inHand.has(name)) hand.delete(mine);
        else inHand.set(name, handle(ask, name, mine));
      } else if (response.status !== 204) throw new Error();
      failures = 0;
    } catch {
      hand.delete(mine);
      by = crypto.randomUUID();
      await pause(failures++);
    } finally {
      clearTimeout(end);
    }
  }
  await Promise.all(inHand.values());
}
