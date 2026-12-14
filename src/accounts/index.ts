import { betterAuth } from "better-auth";
import type { Env } from "../env";
import { originOf } from "../hosts";
import { accountsOptions } from "./options";

type Instance = ReturnType<typeof create>;
const create = (env: Env, origin: string) =>
  betterAuth(accountsOptions(env, origin));

const instances = new WeakMap<object, Map<string, Instance>>();

/** Single-host mode keeps any Host as its own origin, so only the most recently used few stay built. */
const CACHED_ORIGINS = 8;

/** The Better Auth instance for this environment and auth origin, built once. */
export function accounts(env: Env, origin: string): Instance {
  const key = originOf(origin, "auth");
  const byOrigin = instances.get(env) ?? new Map<string, Instance>();
  instances.set(env, byOrigin);
  const instance = byOrigin.get(key) ?? create(env, origin);
  byOrigin.delete(key);
  byOrigin.set(key, instance);
  for (const oldest of byOrigin.keys()) {
    if (byOrigin.size <= CACHED_ORIGINS) break;
    byOrigin.delete(oldest);
  }
  return instance;
}

export type Accounts = Instance;

/** The library context, for `internalAdapter` access. */
export async function accountsContext(env: Env, origin: string) {
  return await accounts(env, origin).$context;
}
