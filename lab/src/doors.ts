import { hex } from "../../src/bytes";
import { CANONICAL_ORIGIN } from "../../src/origin";
import {
  type DoorEnv,
  doorPath,
  filmDoors,
} from "../../src/team/coaching/places/doors";
import type { Env } from "./index";

// The doors of a machine of our own: the app's own for a place that reads film, at this address and with a second key.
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
