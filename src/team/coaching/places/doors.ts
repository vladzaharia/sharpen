import { constantTimeEqual } from "better-auth/crypto";
import { readBody } from "../../../body-stream";
import { hex } from "../../../bytes";
import { fault } from "../../../fault";
import { hostMode, hostRole } from "../../../hosts";
import { sha256Hex } from "../../../sha256";
import { asksVersion } from "../asks";
import { filmProtocol } from "../budget-pricing";
import {
  type Answer,
  endings,
  type Handed,
  type Held,
  inHand,
  type Message,
  maxInline,
  maxPiece,
  maxPieces,
  type Piece,
  saidHeaders,
} from "./lease";
import {
  oldestCourier,
  type Report,
  reportOf,
  type StopWord,
  spareCourier,
} from "./report";

/** `spare`: it works for the learning store, and anything of ours comes first. */
export type WorkState = "free" | "busy" | "paused" | "spare";
/** What the runner's object answers: `Leases.hand` and `Leases.answer`. */
export interface LeaseRunner extends Rpc.DurableObjectBranded {
  hand(place: "own"): Handed | null | Promise<Handed | null>;
  lease(n: number, hash: string, message: Message): Promise<Answer>;
  /** `Leases.drop`. */
  drop(place: "own", offered?: boolean): boolean | Promise<boolean>;
}
export type Said = {
  state: WorkState;
  package: string | null;
  report?: Report;
  origin?: string;
};
export type Found = {
  package: string;
  /** Its open lease waits for the place. */
  runner?: string;
  /** Holds `own`, where no `runner` is named. */
  holder?: string;
  /** It is no film job: once lost, its runner finds that out by itself. */
  other?: true;
  /** The stop word, where it is not `all`. */
  word?: StopWord;
  /** Until when the place may work for the learning store, in milliseconds since 1970. */
  spare?: number;
};
/** What the coordinator answers a place that asks for work. */
export interface WorkCoordinator extends Rpc.DurableObjectBranded {
  /** Notes what the place says, names the package it should have, and the runner whose open lease waits for it. */
  work(said: Said): Found | Promise<Found>;
  /** Whether a listed key still opens: the old one only for an hour from the new one's first use. */
  keyed(hash: string, listed: string[]): boolean | Promise<boolean>;
  /** A question came while the place had a lease. */
  lost(): void | Promise<void>;
}
export type DoorEnv = {
  HONE_FILM: R2Bucket;
  HONE_RUNNERS: DurableObjectNamespace<LeaseRunner>;
  HONE_COORDINATOR: DurableObjectNamespace<WorkCoordinator>;
  /** The SHA-256 of the lasting key, two while it is changed. Without one no key opens the door. */
  HONE_OWN_KEY_HASH?: string;
};

export const doorPath = "/api/film/";
const maxJson = 4096;
const callId = /^[0-9a-f]{16}$/;
const packageId = /^[0-9a-f]{64}$/;
const secret = /^Bearer ([A-Za-z0-9_-]{43})$/;

const say = (status: number, headers?: HeadersInit, body?: BodyInit) => {
  const answer = new Response(body ?? null, { status, headers });
  answer.headers.set("Cache-Control", "no-store");
  return answer;
};
/** Told with 410, so that the courier knows a result from a job taken away. */
const gone = (delivered?: true): Record<string, string> =>
  delivered ? { "X-Delivered": "1" } : {};
const json = (value: object) =>
  say(200, { "Content-Type": "application/json" }, JSON.stringify(value));

function length(request: Request) {
  const value = request.headers.get("Content-Length");
  return value !== null && /^\d{1,15}$/.test(value) ? Number(value) : null;
}
/** The object in the body, or the status that refuses it. */
async function form(
  request: Request,
): Promise<Record<string, unknown> | number> {
  const size = length(request);
  if (size === null) return 411;
  if (size > maxJson) return 413;
  const bytes = await readBody(new Response(request.body), maxJson);
  if (!bytes) return 413;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : 400;
  } catch {
    return 400;
  }
}

/** One piece of an answer, or the status that refuses it. */
function pieceOf(request: Request, query: URLSearchParams): Piece | number {
  const size = length(request);
  if (size === null) return 411;
  if (size > maxPiece) return 413;
  const k = Number(query.get("piece") ?? Number.NaN);
  const of = Number(query.get("of") ?? Number.NaN);
  const status = Number(request.headers.get("X-Status") ?? Number.NaN);
  const type = request.headers.get("Content-Type") ?? "";
  const whole = [k, of, status].every(Number.isInteger);
  if (!whole || k < 1 || k > of || of > maxPieces) return 400;
  if (status < 200 || status > 599 || type.length > 128) return 400;
  if (size && [204, 205, 304].includes(status)) return 400;
  const headers = Object.fromEntries(
    Object.entries(saidHeaders).flatMap(([name, most]) => {
      const value = request.headers.get(name);
      return value && value.length <= most ? [[name, value]] : [];
    }),
  );
  return { k, of, size, status, type, headers };
}

const bad = (status: number): Message => ({ do: "bad", status });
/** The message in the body of a request. */
async function saidIn(request: Request, door: string): Promise<Message> {
  const said = await form(request);
  if (typeof said === "number") return bad(said);
  if (door === "end") {
    const why = endings.find((ending) => ending === said.why);
    return why ? { do: "end", why } : bad(400);
  }
  const { protocol, asks, package: has, program, walls } = said;
  return protocol === filmProtocol &&
    asks === asksVersion &&
    typeof has === "string" &&
    packageId.test(has) &&
    typeof program === "string" &&
    /^[A-Za-z0-9_-]{1,64}$/.test(program) &&
    typeof walls === "boolean"
    ? { do: "begin", package: has, program, walls }
    : bad(400);
}
/** The message in a request, its body not read yet, or null where there is no door. */
function messageOf(
  request: Request,
  door: string,
  query: URLSearchParams,
): Message | null {
  const { method } = request;
  if (method === "POST" && (door === "begin" || door === "end"))
    return { do: "enter" };
  if (method === "GET" && door === "calls") {
    const have = (query.get("have") ?? "").split(",").filter(Boolean);
    const state = request.headers.get("X-State");
    return have.length <= inHand &&
      have.every((id) => callId.test(id)) &&
      (state === "working" || state === "paused")
      ? { do: "calls", have, paused: state === "paused" }
      : bad(400);
  }
  const id = /^calls\/([^/]+)$/.exec(door)?.[1];
  if (!id || (method !== "GET" && method !== "PUT")) return null;
  if (!callId.test(id)) return bad(400);
  if (method === "GET") return { do: "body", id };
  const piece = pieceOf(request, query);
  return typeof piece === "number" ? bad(piece) : { do: "piece", id, piece };
}

/** Takes a small piece as it is and streams a larger one to R2. Null when it is not as long as it says. */
async function store(
  film: R2Bucket,
  key: string,
  request: Request,
  size: number,
): Promise<Held | null> {
  if (size <= maxInline) {
    const bytes = await readBody(new Response(request.body), size);
    if (bytes?.length !== size) return null;
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return { mark: hex(new Uint8Array(digest)), bytes };
  }
  const { readable, writable } = new FixedLengthStream(size);
  const stop = new AbortController();
  const [put] = await Promise.allSettled([
    // A bucket that fails leaves nobody to read the rest.
    film.put(key, readable).finally(() => stop.abort()),
    (request.body ?? new Blob([]).stream()).pipeTo(writable, {
      signal: stop.signal,
    }),
  ]);
  if (put.status === "fulfilled")
    return { mark: (put.value as R2Object).etag, key };
  // The runtime tells a wrong length only in words.
  if (`${put.reason}`.includes("FixedLengthStream")) return null;
  throw put.reason;
}

/** The listed hashes, where the hash is one of them. Both are compared, whichever fits. */
function opens(hash: string, kept = "") {
  const listed = kept
    .split(/[\s,]+/)
    .filter(Boolean)
    .slice(0, 2);
  return listed.map((one) => constantTimeEqual(hash, one)).includes(true)
    ? listed
    : null;
}

async function work(
  request: Request,
  env: DoorEnv,
  hash: string,
  origin: string,
) {
  const listed = opens(hash, env.HONE_OWN_KEY_HASH);
  if (!listed) return say(404);
  const coordinator = env.HONE_COORDINATOR.getByName("installation");
  if (!(await coordinator.keyed(hash, listed))) return say(404);
  const said = await form(request);
  if (typeof said === "number") return say(said);
  const { protocol, state, package: has } = said;
  // An old courier's other numbers may be of another shape: its version alone counts.
  const version = (said.report as { courier?: unknown } | null)?.courier;
  const old = Number.isInteger(version) && Number(version) < oldestCourier;
  const report = old ? { courier: Number(version) } : reportOf(said.report);
  const spare = state === "spare" && Number(version) >= spareCourier;
  if (
    !old &&
    (protocol !== filmProtocol ||
      (state !== "free" && state !== "busy" && state !== "paused" && !spare) ||
      (has !== null && !(typeof has === "string" && packageId.test(has))))
  )
    return say(400);
  const found = await coordinator.work({
    state: old ? "busy" : (state as WorkState),
    package: old ? null : (has as string | null),
    // Numbers that are refused are dropped: the question still counts.
    ...(report && { report }),
    origin,
  });
  const runnerOf = (id: string) =>
    env.HONE_RUNNERS.get(env.HONE_RUNNERS.idFromString(id));
  // The place runs one job at a time and asks only between them. `spare` says nothing of that: its question
  // may be late, and arrive after the game that followed it has begun.
  const holder = found.runner ?? found.holder;
  const lost = !spare && !!holder && (await runnerOf(holder).drop("own"));
  if (lost && !found.other) await coordinator.lost();
  const word = found.word ?? "all";
  if (old) return say(426, { "X-Word": word });
  const runner =
    !lost && state === "free" && has === found.package
      ? found.runner
      : undefined;
  const handed = runner && (await runnerOf(runner).hand("own"));
  return handed
    ? say(
        200,
        { "Content-Type": "application/json", "X-Word": word },
        JSON.stringify(handed),
      )
    : say(204, {
        "X-Package": found.package,
        "X-Word": word,
        ...(found.spare && { "X-Spare": String(found.spare) }),
      });
}

async function lease(request: Request, env: DoorEnv, url: URL, hash: string) {
  const path = /^leases\/([0-9a-f]{64})\.([1-3])\/(.+)$/.exec(
    url.pathname.slice(doorPath.length),
  );
  if (!path) return say(404);
  const [, name, number, door] = path as unknown as string[];
  let id: DurableObjectId;
  try {
    id = env.HONE_RUNNERS.idFromString(name as string);
  } catch {
    // No runner's: none is woken for it.
    return say(404);
  }
  const message = messageOf(request, door as string, url.searchParams);
  if (!message) return say(404);
  const n = Number(number);
  const runner = env.HONE_RUNNERS.get(id);
  let answer = await runner.lease(n, hash, message);
  // The pass counts, so the body is read.
  if (message.do === "enter" && answer.status === 204)
    answer = await runner.lease(n, hash, await saidIn(request, door as string));
  if (message.do === "piece" && answer.key) {
    const { id: call, piece } = message;
    const held = await store(env.HONE_FILM, answer.key, request, piece.size);
    if (!held) return say(400);
    // The lease may have ended meanwhile. When this fails the piece may count, so it stays until its folder goes.
    const { status, kept, delivered } = await runner.lease(n, hash, {
      do: "landed",
      id: call,
      piece,
      held,
    });
    if (held.key && !kept) await env.HONE_FILM.delete(held.key);
    return say(status, gone(delivered));
  }
  if (answer.json) return json(answer.json);
  if (answer.body)
    return say(
      answer.status,
      {
        ...(answer.type && { "Content-Type": answer.type }),
        "Content-Length": String(answer.length ?? 0),
      },
      answer.body.pipeThrough(new FixedLengthStream(answer.length ?? 0)),
    );
  return say(answer.status, gone(answer.delivered));
}

/** The doors for a place that reads film. No session, no cookie and no page counts here. */
export async function filmDoors(
  request: Request,
  env: DoorEnv,
): Promise<Response> {
  const url = new URL(request.url);
  const pass = secret.exec(request.headers.get("Authorization") ?? "")?.[1];
  // Elsewhere an unknown host counts as the app's own. Not here.
  const own =
    hostRole(url.hostname) === "apex" && hostMode(url.hostname) !== "single";
  if (!own || request.headers.has("Origin")) return say(404);
  if (!pass) return say(404);
  const hash = sha256Hex(new TextEncoder().encode(pass));
  try {
    if (url.pathname === `${doorPath}work`)
      return request.method === "POST"
        ? await work(request, env, hash, url.origin)
        : say(404);
    return await lease(request, env, url, hash);
  } catch (error) {
    console.error(
      JSON.stringify({ event: "film_door_failed", fault: fault(error) }),
    );
    return say(503);
  }
}
