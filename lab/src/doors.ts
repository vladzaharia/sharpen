import { hex } from "../../src/bytes";
import { CANONICAL_ORIGIN } from "../../src/origin";
import {
  type DoorEnv,
  doorPath,
  filmDoors,
} from "../../src/team/coaching/places/doors";
import type { Env } from "./index";

// The doors of the machine at home: the app's own for a place that reads film, at this address and with a second key.
// A pass opens one lease and nothing else, the key only the question for work.

const KEY_LENGTH = 32;
const nothing = () =>
  new Response(null, {
    status: 404,
    headers: { "Cache-Control": "no-store" },
  });

export const isDoor = (path: string) =>
  path === "/work" || path.startsWith("/leases/");

const text = new TextEncoder();
async function opens(request: Request, kept: string) {
  const [, key = ""] =
    /^Bearer (.+)$/.exec(request.headers.get("Authorization") ?? "") ?? [];
  if (key.length < KEY_LENGTH) return false;
  const digest = await crypto.subtle.digest("SHA-256", text.encode(key));
  return crypto.subtle.timingSafeEqual(
    text.encode(hex(new Uint8Array(digest))),
    text.encode(kept),
  );
}

const hashOf = (kept = "") => (/^[0-9a-f]{64}$/.test(kept) ? kept : null);
/** The hash of the one key, or null: then there is no machine, so no lease either. */
export const keyHash = (env: Env) => hashOf(env.LAB_MINI_KEY_HASH);

export async function doors(request: Request, env: Env): Promise<Response> {
  const kept = keyHash(env);
  if (!kept) return nothing();
  const url = new URL(request.url);
  if (url.pathname === "/work" && !(await opens(request, kept)))
    return nothing();
  const lab = env.HONE_LAB.getByName("lab");
  const coordinator = {
    keyed: () => true,
    work: (said: Parameters<typeof lab.work>[0]) => lab.work(said),
    // The try itself reports its end.
    lost: () => {},
  };
  const to: DoorEnv = {
    HONE_FILM: env.FILMS,
    HONE_RUNNERS: env.LAB_RUNNERS as unknown as DoorEnv["HONE_RUNNERS"],
    HONE_COORDINATOR: {
      getByName: () => coordinator,
    } as unknown as DoorEnv["HONE_COORDINATOR"],
    HONE_OWN_KEY_HASH: kept,
  };
  const path = `${doorPath}${url.pathname.slice(1)}${url.search}`;
  return filmDoors(new Request(new URL(path, CANONICAL_ORIGIN), request), to);
}

/** A network's form for Apple's chip is smaller than the network. */
const MAX_FORM = 100_000_000;
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const isTaught = (path: string) => /^\/taught(\/|$)/.test(path);

/**
 * The doors of taught.yml, with a key of their own: ask for the candidate that waits for its review, fetch it, lay one
 * form beside it, and say that it was refused. That key opens nothing else, and names no other file.
 */
export async function taught(request: Request, env: Env): Promise<Response> {
  const kept = hashOf(env.LAB_TAUGHT_KEY_HASH);
  if (!kept || !(await opens(request, kept))) return nothing();
  const lab = env.HONE_LAB.getByName("lab");
  const { pathname } = new URL(request.url);
  if (pathname === "/taught" && request.method === "GET") {
    const candidate = await lab.waiting();
    return candidate ? json(candidate) : new Response(null, { status: 204 });
  }
  const [, onnx = "", refused, form = ""] =
    /^\/taught\/([0-9a-f]{64})(?:\/(refused)|\/form\/([0-9a-f]{64}))?$/.exec(
      pathname,
    ) ?? [];
  if (!onnx) return nothing();
  if (refused)
    return request.method === "POST" && (await lab.refuse(onnx))
      ? json({})
      : nothing();
  if (form)
    return request.method === "PUT" ? lay(request, env, onnx, form) : nothing();
  if (request.method !== "GET" || !(await lab.isWaiting(onnx)))
    return nothing();
  const object = await env.HONE_WEIGHTS.get(onnx);
  if (!object) return nothing();
  return new Response(object.body, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(object.size),
      "Cache-Control": "no-store",
    },
  });
}

/** Written under its hash, which the bucket checks. */
async function lay(request: Request, env: Env, onnx: string, form: string) {
  const lab = env.HONE_LAB.getByName("lab");
  const length = Number(request.headers.get("Content-Length") ?? "");
  if (
    !request.body ||
    !Number.isInteger(length) ||
    length < 1 ||
    length > MAX_FORM
  )
    return json({ error: "bad_request" }, 400);
  const place = await lab.form(onnx, form, length);
  if (place === "gone") return nothing();
  if (place === "other") return json({ error: "has_form" }, 409);
  if (place === "stored") return json({});
  try {
    await env.HONE_WEIGHTS.put(form, request.body, { sha256: form });
  } catch (error) {
    // R2's own word for a wrong hash. Everything else passes by itself.
    return String(error).includes("(10037)")
      ? json({ error: "bad_copy" }, 422)
      : json({ error: "not_stored" }, 503);
  }
  return (await lab.formLaid(onnx, form)) ? json({}) : nothing();
}
